"""Standard Home Assistant entity-domain adapters (`fan`, `light`, `switch`, etc.)."""

from __future__ import annotations

import math
import re
from datetime import datetime
from typing import Any, Final

from homeassistant.components.climate import ClimateEntityFeature, HVACMode
from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.humidifier import HumidifierEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.const import (
    ATTR_ENTITY_ID,
    SERVICE_CLOSE_COVER,
    SERVICE_CLOSE_VALVE,
    SERVICE_OPEN_COVER,
    SERVICE_OPEN_VALVE,
    SERVICE_SET_COVER_POSITION,
    SERVICE_SET_VALVE_POSITION,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
    STATE_CLOSED,
    STATE_CLOSING,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.util.unit_conversion import TemperatureConverter

from ..const import DEFAULT_MIN_DIM_PERCENT
from ..engine.models import ActuatorCommand, ActuatorRole
from .base import AdapterWriteResult, HardwareAdapter


def apply_min_dim_floor(level_pct: float | None, *, min_dim_percent: float) -> float:
    """Clamp active dimmer output into ``[min_dim_percent, 100.0]%`` above driver cutoff."""
    if level_pct is None or not math.isfinite(level_pct):
        return 100.0
    clamped = min(100.0, max(0.0, level_pct))
    if clamped <= 0.0:
        return 0.0
    floor = min(100.0, max(1.0, min_dim_percent))
    return max(floor, clamped)


class SwitchActuatorAdapter(HardwareAdapter):
    """Binary ``switch.*`` adapter (smart plugs, heaters, humidifiers, pumps)."""

    def __init__(self, hass: HomeAssistant, *, entity_id: str, **kwargs: Any) -> None:
        self._entity_id = entity_id
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        is_on = state.state == STATE_ON
        return is_on, (100.0 if is_on else 0.0), state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        service = SERVICE_TURN_ON if command.turn_on else SERVICE_TURN_OFF
        expected = STATE_ON if command.turn_on else STATE_OFF
        await self._hass.services.async_call(
            "switch",
            service,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=self._new_context(expected_state=expected),
        )
        return AdapterWriteResult(dispatched=True)


class FanActuatorAdapter(HardwareAdapter):
    """Standard ``fan.*`` adapter supporting percentage speed, presets, or binary on/off."""

    def __init__(self, hass: HomeAssistant, *, entity_id: str, **kwargs: Any) -> None:
        self._entity_id = entity_id
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        is_on = state.state == STATE_ON
        raw_pct = _finite_num(state.attributes.get("percentage"))
        pct = raw_pct if raw_pct is not None else (100.0 if is_on else 0.0)
        return is_on, pct, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        level = _finite_num(command.level_pct)
        if not command.turn_on or (level is not None and level <= 0.0):
            return state.state != STATE_ON
        if state.state != STATE_ON:
            return False
        features = _supported_features(state)
        if command.preset_mode is not None and (features & FanEntityFeature.PRESET_MODE):
            return str(state.attributes.get("preset_mode")) == command.preset_mode
        if level is not None and (features & FanEntityFeature.SET_SPEED):
            raw_pct = _finite_num(state.attributes.get("percentage"))
            target_pct = round(min(100.0, max(1.0, level)))
            step = _finite_num(state.attributes.get("percentage_step"))
            deadband = self._write_guard.level_deadband_pct
            # Stepped fans quantize set_percentage to the nearest step; widen deadband to half a
            # step so quantized reports do not re-trigger dispatch on every tick.
            if step is not None and step > 0.0:
                deadband = max(deadband, step / 2.0)
            return raw_pct is not None and abs(raw_pct - target_pct) <= deadband
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = _supported_features(state)
        level = _finite_num(command.level_pct)

        if not command.turn_on or (level is not None and level <= 0.0):
            await self._hass.services.async_call(
                "fan",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_OFF),
            )
            return AdapterWriteResult(dispatched=True)

        ctx = self._new_context(expected_state=STATE_ON)
        if command.preset_mode is not None and (features & FanEntityFeature.PRESET_MODE):
            await self._hass.services.async_call(
                "fan",
                "set_preset_mode",
                {ATTR_ENTITY_ID: self._entity_id, "preset_mode": command.preset_mode},
                blocking=True,
                context=ctx,
            )
            return AdapterWriteResult(dispatched=True)

        if level is not None and (features & FanEntityFeature.SET_SPEED):
            # HA fan.set_percentage treats 0% as turn_off, so active commands floor at 1%.
            pct = round(min(100.0, max(1.0, level)))
            await self._hass.services.async_call(
                "fan",
                "set_percentage",
                {ATTR_ENTITY_ID: self._entity_id, "percentage": pct},
                blocking=True,
                context=ctx,
            )
            return AdapterWriteResult(dispatched=True)

        await self._hass.services.async_call(
            "fan",
            SERVICE_TURN_ON,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=ctx,
        )
        return AdapterWriteResult(dispatched=True)


class LightActuatorAdapter(HardwareAdapter):
    """Dimmable or binary ``light.*`` adapter with ``min_dim_percent`` driver protection."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT,
        **kwargs: Any,
    ) -> None:
        self._entity_id = entity_id
        self._min_dim_percent = min_dim_percent
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        is_on = state.state == STATE_ON
        raw_brightness = _finite_num(state.attributes.get("brightness"))
        if raw_brightness is not None:
            pct = round((raw_brightness / 255.0) * 100.0, 1)
        else:
            pct = 100.0 if is_on else 0.0
        return is_on, pct, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        level = _finite_num(command.level_pct)
        if not command.turn_on or (level is not None and level <= 0.0):
            return state.state != STATE_ON
        if state.state != STATE_ON:
            return False
        # HA determines dimming support from supported_color_modes (non-onoff/unknown modes).
        raw_modes = state.attributes.get("supported_color_modes")
        color_modes = raw_modes if isinstance(raw_modes, (list, tuple, set, frozenset)) else ()
        supports_dimming = any(mode not in ("onoff", "unknown") for mode in color_modes)
        if level is not None and supports_dimming:
            raw_brightness = _finite_num(state.attributes.get("brightness"))
            if raw_brightness is None:
                return False
            current_pct = (raw_brightness / 255.0) * 100.0
            target_pct = round(apply_min_dim_floor(level, min_dim_percent=self._min_dim_percent))
            # HA 8-bit brightness (0..255) adds rounding error; floor deadband at 1%.
            return abs(current_pct - target_pct) <= max(1.0, self._write_guard.level_deadband_pct)
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        level = _finite_num(command.level_pct)
        if not command.turn_on or (level is not None and level <= 0.0):
            await self._hass.services.async_call(
                "light",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_OFF),
            )
            return AdapterWriteResult(dispatched=True)

        state = self._hass.states.get(self._entity_id)
        raw_modes = state.attributes.get("supported_color_modes") if state else None
        color_modes = raw_modes if isinstance(raw_modes, (list, tuple, set, frozenset)) else ()
        supports_dimming = any(mode not in ("onoff", "unknown") for mode in color_modes)

        payload: dict[str, Any] = {ATTR_ENTITY_ID: self._entity_id}
        if level is not None and supports_dimming:
            effective_pct = apply_min_dim_floor(
                level,
                min_dim_percent=self._min_dim_percent,
            )
            payload["brightness_pct"] = round(effective_pct)

        await self._hass.services.async_call(
            "light",
            SERVICE_TURN_ON,
            payload,
            blocking=True,
            context=self._new_context(expected_state=STATE_ON),
        )
        return AdapterWriteResult(dispatched=True)


class NumberActuatorAdapter(HardwareAdapter):
    """Continuous ``number.*`` adapter (0-10V / PWM LED dimmers, EC fans)."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        min_dim_percent: float = 0.0,
        **kwargs: Any,
    ) -> None:
        self._entity_id = entity_id
        self._min_dim_percent = min_dim_percent
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _bounds(self, state: State | None) -> tuple[float, float, float]:
        if state is None:
            return 0.0, 100.0, 1.0
        min_v = _attr_float(state, "min", 0.0)
        max_v = _attr_float(state, "max", 100.0)
        step = _attr_float(state, "step", 1.0)
        # Guard against malformed entity metadata (max <= min or step <= 0) before dividing.
        return min_v, max(min_v + 1e-6, max_v), max(1e-6, step)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        try:
            raw_val = float(state.state)
        except ValueError:
            return False, None, None
        if not math.isfinite(raw_val):
            return False, None, None
        min_v, max_v, _ = self._bounds(state)
        pct = round(((raw_val - min_v) / (max_v - min_v)) * 100.0, 1)
        pct = min(100.0, max(0.0, pct))
        return pct > 0.0, pct, state.last_changed

    def _compute_target_value(self, state: State | None, command: ActuatorCommand) -> float:
        min_v, max_v, step = self._bounds(state)
        level = _finite_num(command.level_pct)
        if not command.turn_on or (level is not None and level <= 0.0):
            return min_v
        effective_pct = (
            apply_min_dim_floor(level, min_dim_percent=self._min_dim_percent)
            if self._min_dim_percent > 0.0
            else (100.0 if level is None else min(100.0, max(0.0, level)))
        )
        raw_target = min_v + (effective_pct / 100.0) * (max_v - min_v)
        steps = round((raw_target - min_v) / step)
        # Active commands must not snap down to min_v (off) if at least one step fits.
        if steps < 1 and min_v + step <= max_v:
            steps = 1
        return min(max_v, max(min_v, round(min_v + steps * step, 4)))

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        try:
            raw_val = float(state.state)
        except ValueError:
            return False
        if not math.isfinite(raw_val):
            return False
        _, _, step = self._bounds(state)
        target_val = self._compute_target_value(state, command)
        return abs(raw_val - target_val) <= max(step * 0.5, 1e-6)

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        target_val = self._compute_target_value(state, command)

        await self._hass.services.async_call(
            "number",
            "set_value",
            {ATTR_ENTITY_ID: self._entity_id, "value": target_val},
            blocking=True,
            context=self._new_context(),
        )
        return AdapterWriteResult(dispatched=True)


_OFF_OPTION_TOKENS: Final[frozenset[str]] = frozenset(
    {
        "off",
        "inactive",
        "none",
        "standby",
        "stop",
        "stopped",
        "aus",
        "0",
        "0%",
        "level 0",
        "speed 0",
    }
)
_AUTO_OPTION_TOKENS: Final[frozenset[str]] = frozenset({"auto", "automatic", "schedule", "smart"})
_NUMERIC_OPTION_RE: Final = re.compile(
    r"^(?:(?:level|speed|step|stage|stufe)\s*)?(\d+(?:\.\d+)?)\s*%?$"
)


def _numeric_option_value(option: str) -> float | None:
    match = _NUMERIC_OPTION_RE.match(option.strip().lower())
    if match is None:
        return None
    val = float(match.group(1))
    return val if math.isfinite(val) else None


class SelectActuatorAdapter(HardwareAdapter):
    """Discrete ``select.*`` adapter mapping ``off`` and ordered speed/preset options."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        off_option: str = "inactive",
        active_options: tuple[str, ...] = ("low", "medium", "high"),
        **kwargs: Any,
    ) -> None:
        self._entity_id = entity_id
        self._off_option = off_option
        self._active_options = active_options
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _resolve_options(self, state: State | None) -> tuple[str | None, tuple[str, ...]]:
        if state is not None:
            raw_opts = state.attributes.get("options")
            if isinstance(raw_opts, (list, tuple)) and len(raw_opts) >= 2:
                opts = [str(o) for o in raw_opts]
                off_opt = self._find_off_option(opts)
                candidates = [o for o in opts if o != off_opt]
                active = self._order_active_options(
                    candidates, matched_default=(off_opt == self._off_option)
                )
                if off_opt is not None:
                    return off_opt, active
                return None, active
        return self._off_option, self._active_options

    def _find_off_option(self, opts: list[str]) -> str | None:
        if self._off_option in opts:
            return self._off_option
        target_lower = self._off_option.strip().lower()
        for opt in opts:
            if opt.strip().lower() == target_lower:
                return opt
        for opt in opts:
            if opt.strip().lower() in _OFF_OPTION_TOKENS:
                return opt
        return None

    def _order_active_options(
        self,
        candidates: list[str],
        *,
        matched_default: bool,
    ) -> tuple[str, ...]:
        if matched_default:
            preferred = tuple(o for o in self._active_options if o in candidates)
            if preferred:
                return preferred
        # Exclude autonomous modes (auto/schedule) from the speed ladder unless no others exist,
        # and sort purely numeric options numerically so level_pct scales monotonically.
        non_auto = [o for o in candidates if o.strip().lower() not in _AUTO_OPTION_TOKENS]
        pool = non_auto if non_auto else candidates
        parsed = [_numeric_option_value(o) for o in pool]
        if pool and all(v is not None for v in parsed):
            paired = sorted(
                zip(pool, parsed, strict=True),
                key=lambda item: float(item[1] or 0.0),
            )
            return tuple(opt for opt, _ in paired)
        return tuple(pool)

    def _target_option(self, state: State | None, command: ActuatorCommand) -> str | None:
        # Without live state options, avoid guessing defaults that HA select_option would reject.
        if state is None and command.preset_mode is None:
            return None
        off_opt, active_opts = self._resolve_options(state)
        level = _finite_num(command.level_pct)
        if not command.turn_on or (level is not None and level <= 0.0):
            return off_opt
        if command.preset_mode is not None:
            if state is not None:
                raw_opts = state.attributes.get("options")
                if isinstance(raw_opts, (list, tuple)):
                    wanted = command.preset_mode.strip().lower()
                    for opt in raw_opts:
                        if str(opt).strip().lower() == wanted:
                            return str(opt)
            return command.preset_mode
        if level is not None and active_opts:
            # Map (0%, 100%] into ceiling buckets; 0.01 floor keeps tiny levels at index 0.
            scaled = min(1.0, max(0.01, level / 100.0))
            idx = min(len(active_opts) - 1, math.ceil(scaled * len(active_opts)) - 1)
            return active_opts[idx]
        return active_opts[0] if active_opts else STATE_ON

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        off_opt, active_opts = self._resolve_options(state)
        current = state.state
        if current == off_opt or current.strip().lower() in _OFF_OPTION_TOKENS:
            return False, 0.0, state.last_changed
        if current in active_opts and active_opts:
            idx = active_opts.index(current) + 1
            pct = round((idx / len(active_opts)) * 100.0, 1)
            return True, pct, state.last_changed
        return True, 100.0, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        target = self._target_option(state, command)
        return target is not None and state.state == target

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        option = self._target_option(state, command)
        if option is None:
            return AdapterWriteResult(
                dispatched=False,
                reason="entity_unavailable" if state is None else "no_off_option",
            )

        await self._hass.services.async_call(
            "select",
            "select_option",
            {ATTR_ENTITY_ID: self._entity_id, "option": option},
            blocking=True,
            context=self._new_context(expected_state=option),
        )
        return AdapterWriteResult(dispatched=True)


class HumidifierActuatorAdapter(HardwareAdapter):
    """Native ``humidifier.*`` entity adapter (humidifiers and hygrostats/dehumidifiers)."""

    def __init__(self, hass: HomeAssistant, *, entity_id: str, **kwargs: Any) -> None:
        self._entity_id = entity_id
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        is_on = state.state == STATE_ON
        target_hum = _finite_num(state.attributes.get("humidity"))
        return is_on, target_hum, state.last_changed

    def _clamped_humidity(self, state: State | None, level_pct: float) -> int:
        min_h = _attr_float(state, "min_humidity", 0.0)
        max_h = _attr_float(state, "max_humidity", 100.0)
        if max_h < min_h:
            min_h, max_h = 0.0, 100.0
        return round(min(max_h, max(min_h, level_pct)))

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        if not command.turn_on:
            return state.state != STATE_ON
        if state.state != STATE_ON:
            return False
        features = _supported_features(state)
        if command.preset_mode is not None and (features & HumidifierEntityFeature.MODES):
            if str(state.attributes.get("mode")) != command.preset_mode:
                return False
        level = _finite_num(command.level_pct)
        if level is not None:
            raw_hum = _finite_num(state.attributes.get("humidity"))
            if raw_hum is not None:
                target_h = self._clamped_humidity(state, level)
                return abs(raw_hum - target_h) <= max(1.0, self._write_guard.level_deadband_pct)
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if not command.turn_on:
            await self._hass.services.async_call(
                "humidifier",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_OFF),
            )
            return AdapterWriteResult(dispatched=True)

        ctx = self._new_context(expected_state=STATE_ON)
        state = self._hass.states.get(self._entity_id)
        features = _supported_features(state)

        # Order matters: many humidifier integrations ignore set_humidity/set_mode while off;
        # reusing ctx keeps all follow-up state updates in one override-tracker echo window.
        await self._hass.services.async_call(
            "humidifier",
            SERVICE_TURN_ON,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=ctx,
        )
        level = _finite_num(command.level_pct)
        if level is not None:
            await self._hass.services.async_call(
                "humidifier",
                "set_humidity",
                {
                    ATTR_ENTITY_ID: self._entity_id,
                    "humidity": self._clamped_humidity(state, level),
                },
                blocking=True,
                context=ctx,
            )
        if command.preset_mode is not None and (features & HumidifierEntityFeature.MODES):
            await self._hass.services.async_call(
                "humidifier",
                "set_mode",
                {ATTR_ENTITY_ID: self._entity_id, "mode": command.preset_mode},
                blocking=True,
                context=ctx,
            )
        return AdapterWriteResult(dispatched=True)


class ClimateActuatorAdapter(HardwareAdapter):
    """Native ``climate.*`` entity adapter (split ACs, heaters, TRVs, dry-mode units)."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        dual_mode: bool = False,
        **kwargs: Any,
    ) -> None:
        self._entity_id = entity_id
        self._dual_mode = dual_mode
        super().__init__(hass, **kwargs)

    @property
    def is_dual_mode(self) -> bool:
        """Return True when this climate entity serves both heating and cooling."""
        return self._dual_mode

    def update_climate_role(self, role: ActuatorRole, *, dual_mode: bool) -> None:
        """Update resolved climate role & dual-mode flag once live capabilities arrive."""
        self._role = role
        self._dual_mode = dual_mode

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _target_hvac_mode(self, role: ActuatorRole | None = None) -> HVACMode:
        effective_role = self._role if role is None else role
        if effective_role is ActuatorRole.COOLER:
            return HVACMode.COOL
        if effective_role is ActuatorRole.DEHUMIDIFIER:
            return HVACMode.DRY
        return HVACMode.HEAT

    def _to_ha_temp(self, temp_c: float) -> float:
        # Engine commands carry climate target temps in °C; HA services expect configured units.
        if self._hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT:
            return round(
                TemperatureConverter.convert(
                    temp_c, UnitOfTemperature.CELSIUS, UnitOfTemperature.FAHRENHEIT
                ),
                1,
            )
        return round(temp_c, 1)

    def _from_ha_temp(self, temp_ha: float) -> float:
        if self._hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT:
            return round(
                TemperatureConverter.convert(
                    temp_ha, UnitOfTemperature.FAHRENHEIT, UnitOfTemperature.CELSIUS
                ),
                2,
            )
        return temp_ha

    def _clamped_ha_temp(self, state: State | None, temp_c: float) -> float:
        target = self._to_ha_temp(temp_c)
        if state is None:
            return target
        min_t = _finite_num(state.attributes.get("min_temp"))
        max_t = _finite_num(state.attributes.get("max_temp"))
        if min_t is not None and max_t is not None and max_t < min_t:
            return target
        if min_t is not None:
            target = max(min_t, target)
        if max_t is not None:
            target = min(max_t, target)
        return round(target, 1)

    def _supports_hvac_mode(self, state: State | None, hvac_mode: str) -> bool:
        if state is None:
            return True
        raw_modes = state.attributes.get("hvac_modes")
        if isinstance(raw_modes, (list, tuple)) and raw_modes:
            return hvac_mode in {str(m) for m in raw_modes}
        return True

    def _can_set_target_temp(self, state: State | None) -> bool:
        return (
            state is None
            or "supported_features" not in state.attributes
            or bool(_supported_features(state) & ClimateEntityFeature.TARGET_TEMPERATURE)
        )

    def _effective_setback_mode(
        self,
        state: State,
        command: ActuatorCommand | None = None,
    ) -> HVACMode | None:
        """Resolve the safe thermal direction (HEAT -> 15 °C, COOL -> 30 °C) for idle setback."""
        if command is not None and command.preset_mode in (HVACMode.HEAT, HVACMode.COOL):
            return HVACMode(command.preset_mode)
        if state.state == HVACMode.HEAT:
            return HVACMode.HEAT
        if state.state == HVACMode.COOL:
            return HVACMode.COOL
        raw_modes = state.attributes.get("hvac_modes")
        if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
            norm = {str(m).lower() for m in raw_modes}
            can_heat = HVACMode.HEAT.value in norm
            can_cool = HVACMode.COOL.value in norm
            if can_heat and not can_cool:
                return HVACMode.HEAT
            if can_cool and not can_heat:
                return HVACMode.COOL
            if can_heat and can_cool:
                last_cmd = self._last_applied_command
                if last_cmd is not None and last_cmd.role is ActuatorRole.HEATER:
                    return HVACMode.HEAT
                if last_cmd is not None and last_cmd.role is ActuatorRole.COOLER:
                    return HVACMode.COOL
                # Dual-mode entity in neutral state: return None rather than risk writing a
                # setback in the wrong thermal direction (e.g. 15 °C while cooling).
                return None
        return HVACMode.HEAT if self._role is ActuatorRole.HEATER else HVACMode.COOL

    def _idle_setback_ha_temp(
        self,
        state: State | None,
        *,
        command: ActuatorCommand | None = None,
    ) -> float | None:
        """Return an idle setback setpoint when HVACMode.OFF is unsupported on a TRV/AC."""
        # Require explicit TARGET_TEMPERATURE support before using setback as a fallback for OFF.
        if (
            state is None
            or self._role not in (ActuatorRole.HEATER, ActuatorRole.COOLER)
            or "supported_features" not in state.attributes
            or not bool(_supported_features(state) & ClimateEntityFeature.TARGET_TEMPERATURE)
        ):
            return None
        min_t = _finite_num(state.attributes.get("min_temp"))
        max_t = _finite_num(state.attributes.get("max_temp"))
        if min_t is not None and max_t is not None and max_t < min_t:
            return None
        setback_mode = self._effective_setback_mode(state, command)
        if setback_mode is None:
            return None
        idle_c = 15.0 if setback_mode is HVACMode.HEAT else 30.0
        return self._clamped_ha_temp(state, idle_c)

    def _temp_deadband(self, state: State | None) -> float:
        step = _finite_num(state.attributes.get("target_temp_step")) if state is not None else None
        if step is not None and step > 0.0:
            return max(0.25, step / 2.0)
        return 0.25

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        if self._dual_mode:
            is_on = state.state in (HVACMode.HEAT, HVACMode.COOL, HVACMode.HEAT_COOL, HVACMode.AUTO)
        else:
            target_mode = self._target_hvac_mode().value
            is_on = state.state == target_mode or (
                self._role in (ActuatorRole.HEATER, ActuatorRole.COOLER)
                and state.state in (HVACMode.HEAT_COOL, HVACMode.AUTO)
            )
        raw_temp = _finite_num(state.attributes.get("temperature"))
        # Without HVACMode.OFF, units stay in heat/cool while idling at setback temperature;
        # report is_on=False once within deadband of the setback so the engine sees them idle.
        if (
            is_on
            and raw_temp is not None
            and not self._supports_hvac_mode(state, HVACMode.OFF)
            and (setback := self._idle_setback_ha_temp(state)) is not None
        ):
            setback_mode = self._effective_setback_mode(state)
            deadband = self._temp_deadband(state)
            if setback_mode is HVACMode.HEAT and raw_temp <= setback + deadband:
                is_on = False
            elif setback_mode is HVACMode.COOL and raw_temp >= setback - deadband:
                is_on = False
        temp = self._from_ha_temp(raw_temp) if raw_temp is not None else None
        return is_on, temp, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        deadband = self._temp_deadband(state)
        if not command.turn_on:
            if self._supports_hvac_mode(state, HVACMode.OFF):
                return state.state == HVACMode.OFF
            if (setback := self._idle_setback_ha_temp(state, command=command)) is not None:
                raw_temp = _finite_num(state.attributes.get("temperature"))
                return raw_temp is not None and abs(raw_temp - setback) <= deadband
            return False
        expected_mode = command.preset_mode or self._target_hvac_mode(command.role).value
        if not self._supports_hvac_mode(state, expected_mode):
            return False
        if state.state != expected_mode:
            return False
        level = _finite_num(command.level_pct)
        if (
            level is not None
            and command.role in (ActuatorRole.HEATER, ActuatorRole.COOLER)
            and self._can_set_target_temp(state)
        ):
            raw_temp = _finite_num(state.attributes.get("temperature"))
            if raw_temp is None:
                return False
            target_ha = self._clamped_ha_temp(state, level)
            return abs(raw_temp - target_ha) <= deadband
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        if not command.turn_on:
            if self._supports_hvac_mode(state, HVACMode.OFF):
                await self._hass.services.async_call(
                    "climate",
                    "set_hvac_mode",
                    {ATTR_ENTITY_ID: self._entity_id, "hvac_mode": HVACMode.OFF},
                    blocking=True,
                    context=self._new_context(expected_state=HVACMode.OFF),
                )
                return AdapterWriteResult(dispatched=True)
            if (setback := self._idle_setback_ha_temp(state, command=command)) is not None:
                # Omit expected_state: setback changes target temperature, not the HVAC mode state.
                await self._hass.services.async_call(
                    "climate",
                    "set_temperature",
                    {ATTR_ENTITY_ID: self._entity_id, "temperature": setback},
                    blocking=True,
                    context=self._new_context(),
                )
                return AdapterWriteResult(dispatched=True)
            return AdapterWriteResult(dispatched=False, reason="unsupported_hvac_mode")

        hvac_mode = command.preset_mode or self._target_hvac_mode(command.role).value
        if not self._supports_hvac_mode(state, hvac_mode):
            return AdapterWriteResult(dispatched=False, reason="unsupported_hvac_mode")

        # Order matters: switch HVAC mode before set_temperature, sharing one echo-window ctx.
        ctx = self._new_context(expected_state=hvac_mode)
        await self._hass.services.async_call(
            "climate",
            "set_hvac_mode",
            {ATTR_ENTITY_ID: self._entity_id, "hvac_mode": hvac_mode},
            blocking=True,
            context=ctx,
        )
        level = _finite_num(command.level_pct)
        if (
            level is not None
            and command.role in (ActuatorRole.HEATER, ActuatorRole.COOLER)
            and self._can_set_target_temp(state)
        ):
            await self._hass.services.async_call(
                "climate",
                "set_temperature",
                {
                    ATTR_ENTITY_ID: self._entity_id,
                    "temperature": self._clamped_ha_temp(state, level),
                },
                blocking=True,
                context=ctx,
            )
        return AdapterWriteResult(dispatched=True)


class ValveActuatorAdapter(HardwareAdapter):
    """Solenoid or motorized ``valve.*`` adapter for modular irrigation zones."""

    def __init__(self, hass: HomeAssistant, *, entity_id: str, **kwargs: Any) -> None:
        self._entity_id = entity_id
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        is_open = state.state not in (STATE_CLOSED, STATE_CLOSING)
        raw_pos = _finite_num(state.attributes.get("current_position"))
        pos = raw_pos if raw_pos is not None else (100.0 if is_open else 0.0)
        return is_open, pos, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        is_open, current_pos, _ = self._read_hardware_state()
        level = _finite_num(command.level_pct)
        if not command.turn_on or (level is not None and level <= 0.0):
            return not is_open
        if not is_open:
            return False
        features = _supported_features(state)
        if (
            level is not None
            and (features & ValveEntityFeature.SET_POSITION)
            and current_pos is not None
        ):
            target = round(min(100.0, max(1.0, level)))
            return abs(current_pos - target) <= max(1.0, self._write_guard.level_deadband_pct)
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = _supported_features(state)
        level = _finite_num(command.level_pct)

        # Accept transitional opening/closing states in expected_state so slow motorized valves
        # do not trigger false manual-override holds while moving.
        if not command.turn_on or (level is not None and level <= 0.0):
            await self._hass.services.async_call(
                "valve",
                SERVICE_CLOSE_VALVE,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=(STATE_CLOSED, STATE_CLOSING)),
            )
            return AdapterWriteResult(dispatched=True)

        if level is not None and (features & ValveEntityFeature.SET_POSITION):
            await self._hass.services.async_call(
                "valve",
                SERVICE_SET_VALVE_POSITION,
                {
                    ATTR_ENTITY_ID: self._entity_id,
                    "position": round(min(100.0, max(1.0, level))),
                },
                blocking=True,
                context=self._new_context(expected_state=("open", "opening")),
            )
            return AdapterWriteResult(dispatched=True)

        await self._hass.services.async_call(
            "valve",
            SERVICE_OPEN_VALVE,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=self._new_context(expected_state=("open", "opening")),
        )
        return AdapterWriteResult(dispatched=True)


class CoverActuatorAdapter(HardwareAdapter):
    """Lung-room window shutter ``cover.*`` adapter for solar heat-gain protection."""

    def __init__(self, hass: HomeAssistant, *, entity_id: str, **kwargs: Any) -> None:
        self._entity_id = entity_id
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        raw_pos = _finite_num(state.attributes.get("current_position"))
        # For solar shading, "active shading" means shutter closed/lowered (< 100% open)
        if raw_pos is not None:
            shading_pct = round(100.0 - raw_pos, 1)
            return shading_pct > 0.0, shading_pct, state.last_changed
        is_shading = state.state in (STATE_CLOSED, STATE_CLOSING)
        return is_shading, (100.0 if is_shading else 0.0), state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False
        is_shading, current_shading, _ = self._read_hardware_state()
        level = _finite_num(command.level_pct)
        if not command.turn_on or (level is not None and level <= 0.0):
            return not is_shading
        if not is_shading:
            return False
        features = _supported_features(state)
        if (
            level is not None
            and (features & CoverEntityFeature.SET_POSITION)
            and current_shading is not None
        ):
            target = round(min(100.0, max(0.0, level)))
            return abs(current_shading - target) <= max(1.0, self._write_guard.level_deadband_pct)
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = _supported_features(state)
        level = _finite_num(command.level_pct)

        if not command.turn_on or (level is not None and level <= 0.0):
            await self._hass.services.async_call(
                "cover",
                SERVICE_OPEN_COVER,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=("open", "opening")),
            )
            return AdapterWriteResult(dispatched=True)

        if level is not None and (features & CoverEntityFeature.SET_POSITION):
            # Invert shading % to HA open position (0=closed, 100=open) and omit expected_state
            # because partial moves stay "open" or transition in either direction.
            open_pos = round(100.0 - min(100.0, max(0.0, level)))
            await self._hass.services.async_call(
                "cover",
                SERVICE_SET_COVER_POSITION,
                {ATTR_ENTITY_ID: self._entity_id, "position": open_pos},
                blocking=True,
                context=self._new_context(),
            )
            return AdapterWriteResult(dispatched=True)

        await self._hass.services.async_call(
            "cover",
            SERVICE_CLOSE_COVER,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=self._new_context(expected_state=(STATE_CLOSED, STATE_CLOSING)),
        )
        return AdapterWriteResult(dispatched=True)


def _finite_num(raw: Any) -> float | None:
    if isinstance(raw, (int, float)) and not isinstance(raw, bool) and math.isfinite(raw):
        return float(raw)
    return None


def _attr_float(state: State | None, key: str, default: float) -> float:
    if state is None:
        return default
    val = _finite_num(state.attributes.get(key))
    return val if val is not None else default


def _supported_features(state: State | None) -> int:
    if state is None:
        return 0
    raw = state.attributes.get("supported_features", 0)
    return int(raw) if isinstance(raw, int) else 0
