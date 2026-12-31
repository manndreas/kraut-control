"""Standard Home Assistant entity-domain adapters (`fan`, `light`, `switch`, etc.)."""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from datetime import datetime
from typing import Any, Final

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
    STATE_OPEN,
    STATE_OPENING,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er

from ..advisors.capabilities import is_grow_light_dimmable
from ..coercion import strict_finite_float
from ..const import DEFAULT_MIN_DIM_PERCENT
from ..engine.models import ActuatorCommand, PriorityTier
from ..entity_state import is_state_unavailable
from ._helpers import attr_float, command_wants_off, match_option, supported_features
from .base import AdapterWriteResult, SingleEntityAdapter, UiCapabilityKind, variable_if_feature

_STEP_HYST_MIN_STEP_PCT: Final = 5.0
_STEP_HYST_MAX_STEP_PCT: Final = 50.0
_STEP_HYST_ENDPOINT_LOW_PCT: Final = 1.5
_STEP_HYST_ENDPOINT_HIGH_PCT: Final = 99.5
_STEP_HYST_MAX_EXTRA_STEPS: Final = 0.20
_STEP_HYST_MAX_EXTRA_PCT: Final = 3.0
_STEP_HYST_FLOAT_EPSILON: Final = 1e-9


def _step_hysteresis_steps(step_pct: float) -> float | None:
    """Return Schmitt hysteresis radius in step units for coarse-stepped actuators, else None."""
    if not (_STEP_HYST_MIN_STEP_PCT <= step_pct <= _STEP_HYST_MAX_STEP_PCT):
        return None
    # Cap extra margin to ±3% absolute so 2-/3-/4-step fans never starve top speed at 80% caps.
    extra_steps = min(_STEP_HYST_MAX_EXTRA_STEPS, _STEP_HYST_MAX_EXTRA_PCT / step_pct)
    return 0.5 + extra_steps


def apply_min_dim_floor(level_pct: float | None, *, min_dim_percent: float) -> float:
    """Clamp active dimmer output into ``[min_dim_percent, 100.0]%`` above driver cutoff."""
    safe_level = strict_finite_float(level_pct)
    if safe_level is None:
        return 100.0
    clamped = min(100.0, max(0.0, safe_level))
    if clamped <= 0.0:
        return 0.0
    safe_floor = strict_finite_float(min_dim_percent)
    floor = min(100.0, max(1.0, safe_floor if safe_floor is not None else 1.0))
    return max(floor, clamped)


class SwitchActuatorAdapter(SingleEntityAdapter):
    """Binary ``switch.*`` adapter (smart plugs, heaters, humidifiers, pumps)."""

    def ui_capability_kind(self) -> UiCapabilityKind:
        return "binary"

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        is_on = state.state == STATE_ON
        return is_on, (100.0 if is_on else 0.0), state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        return (state.state == STATE_ON) == (not command_wants_off(command))

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        # Respect command_wants_off so level_pct=0 matches base.py and never energizes a switch.
        want_on = not command_wants_off(command)
        service = SERVICE_TURN_ON if want_on else SERVICE_TURN_OFF
        expected = STATE_ON if want_on else STATE_OFF
        await self._hass.services.async_call(
            "switch",
            service,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=self._new_context(expected_state=expected),
        )
        return AdapterWriteResult(dispatched=True)


class FanActuatorAdapter(SingleEntityAdapter):
    """Standard ``fan.*`` adapter supporting percentage speed, presets, or binary on/off."""

    def ui_capability_kind(self) -> UiCapabilityKind:
        return variable_if_feature(
            self._hass,
            self._entity_id,
            FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE,
        )

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        is_on = state.state == STATE_ON
        if not is_on:
            return False, 0.0, state.last_changed
        raw_pct = attr_float(state, "percentage")
        pct = min(100.0, max(0.0, raw_pct)) if raw_pct is not None else 100.0
        return True, pct, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        if command_wants_off(command):
            return state.state != STATE_ON
        if state.state != STATE_ON:
            return False
        level = strict_finite_float(command.level_pct)
        features = supported_features(state)
        if command.preset_mode is not None and (features & FanEntityFeature.PRESET_MODE):
            resolved_preset = match_option(state, "preset_modes", command.preset_mode)
            if resolved_preset is not None:
                return state.attributes.get("preset_mode") == resolved_preset
        if level is not None and (features & FanEntityFeature.SET_SPEED):
            raw_pct = attr_float(state, "percentage")
            target_pct = round(min(100.0, max(1.0, level)))
            step = attr_float(state, "percentage_step")
            deadband = self._write_guard.level_deadband_pct
            # Stepped fans quantize set_percentage to the nearest step; widen deadband to half a
            # step so quantized reports do not re-trigger dispatch on every tick.
            if step is not None and 0.0 < step <= 100.0:
                deadband = max(deadband, step / 2.0)
            # Require raw_pct > 0 so an ON fan reporting 0% never converges to an active low speed.
            return raw_pct is not None and raw_pct > 0.0 and abs(raw_pct - target_pct) <= deadband
        return True

    def _is_within_step_hysteresis(self, command: ActuatorCommand) -> bool:
        if command_wants_off(command):
            return False
        state = self._live_state()
        if state is None or state.state != STATE_ON:
            return False
        level = strict_finite_float(command.level_pct)
        features = supported_features(state)
        if level is None or not (features & FanEntityFeature.SET_SPEED):
            return False
        if (
            command.preset_mode is not None
            and (features & FanEntityFeature.PRESET_MODE)
            and match_option(state, "preset_modes", command.preset_mode) is not None
        ):
            return False
        raw_pct = attr_float(state, "percentage")
        if raw_pct is None or raw_pct <= 0.0:
            return False
        step_pct = attr_float(state, "percentage_step")
        if step_pct is None or (hyst_steps := _step_hysteresis_steps(step_pct)) is None:
            return False
        clamped_pct = min(100.0, max(1.0, level))
        if (
            clamped_pct >= _STEP_HYST_ENDPOINT_HIGH_PCT
            or clamped_pct <= _STEP_HYST_ENDPOINT_LOW_PCT
        ):
            return False
        return abs(clamped_pct - raw_pct) <= (step_pct * hyst_steps) + _STEP_HYST_FLOAT_EPSILON

    async def _async_dispatch_command(
        self,
        command: ActuatorCommand,
        *,
        optimistic_features: bool = False,
    ) -> AdapterWriteResult:
        if command_wants_off(command):
            await self._hass.services.async_call(
                "fan",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_OFF),
            )
            return AdapterWriteResult(dispatched=True)

        state = self._hass.states.get(self._entity_id)
        if optimistic_features and (state is None or "supported_features" not in state.attributes):
            can_preset = True
            can_speed = True
        else:
            features = self._entity_features(state)
            can_preset = bool(features & FanEntityFeature.PRESET_MODE)
            can_speed = bool(features & FanEntityFeature.SET_SPEED)

        level = strict_finite_float(command.level_pct)
        ctx = self._new_context(expected_state=STATE_ON)
        if command.preset_mode is not None and can_preset:
            resolved_preset = match_option(state, "preset_modes", command.preset_mode)
            if resolved_preset is not None:
                await self._hass.services.async_call(
                    "fan",
                    "set_preset_mode",
                    {ATTR_ENTITY_ID: self._entity_id, "preset_mode": resolved_preset},
                    blocking=True,
                    context=ctx,
                )
                return AdapterWriteResult(dispatched=True)

        if level is not None and can_speed:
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


class LightActuatorAdapter(SingleEntityAdapter):
    """Dimmable or binary ``light.*`` adapter with ``min_dim_percent`` driver protection."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT,
        **kwargs: Any,
    ) -> None:
        safe_dim = strict_finite_float(min_dim_percent)
        self._min_dim_percent = (
            min(100.0, max(0.0, safe_dim)) if safe_dim is not None else DEFAULT_MIN_DIM_PERCENT
        )
        super().__init__(hass, entity_id=entity_id, **kwargs)

    def ui_capability_kind(self) -> UiCapabilityKind:
        return "variable" if is_grow_light_dimmable(self._hass, self._entity_id) else "binary"

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        is_on = state.state == STATE_ON
        if not is_on:
            return False, 0.0, state.last_changed
        raw_brightness = attr_float(state, "brightness")
        if raw_brightness is not None:
            pct = min(100.0, max(0.0, round((raw_brightness / 255.0) * 100.0, 1)))
        else:
            pct = 100.0
        return True, pct, state.last_changed

    def _supports_dimming(self, state: State | None) -> bool:
        # HA determines dimming support from supported_color_modes (non-onoff/unknown modes);
        # fall back to entity registry capabilities during cold boot or while unavailable.
        raw_modes: Any = (
            state.attributes.get("supported_color_modes") if state is not None else None
        )
        if raw_modes is None and is_state_unavailable(state):
            reg_entry = er.async_get(self._hass).async_get(self._entity_id)
            if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
                raw_modes = reg_entry.capabilities.get("supported_color_modes")
        color_modes = raw_modes if isinstance(raw_modes, (list, tuple, set, frozenset)) else ()
        return any(
            isinstance(mode, str) and mode.strip().lower() not in ("onoff", "unknown", "")
            for mode in color_modes
        )

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        if command_wants_off(command):
            return state.state != STATE_ON
        if state.state != STATE_ON:
            return False
        level = strict_finite_float(command.level_pct)
        if level is not None and self._supports_dimming(state):
            raw_brightness = attr_float(state, "brightness")
            # Treat brightness <= 0 as unlit so low active commands never converge on dark output.
            if raw_brightness is None or raw_brightness <= 0.0:
                return False
            current_pct = (raw_brightness / 255.0) * 100.0
            target_pct = round(apply_min_dim_floor(level, min_dim_percent=self._min_dim_percent))
            # HA 8-bit brightness (0..255) adds rounding error; floor deadband at 1%.
            return abs(current_pct - target_pct) <= max(1.0, self._write_guard.level_deadband_pct)
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if command_wants_off(command):
            await self._hass.services.async_call(
                "light",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_OFF),
            )
            return AdapterWriteResult(dispatched=True)

        state = self._hass.states.get(self._entity_id)
        payload: dict[str, Any] = {ATTR_ENTITY_ID: self._entity_id}
        level = strict_finite_float(command.level_pct)
        if level is not None and self._supports_dimming(state):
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


class NumberActuatorAdapter(SingleEntityAdapter):
    """Continuous ``number.*`` adapter (0-10V / PWM LED dimmers, EC fans, UIS 0-10 ports)."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        min_dim_percent: float = 0.0,
        default_max: float = 100.0,
        integer_steps: bool = False,
        **kwargs: Any,
    ) -> None:
        safe_dim = strict_finite_float(min_dim_percent)
        self._min_dim_percent = min(100.0, max(0.0, safe_dim)) if safe_dim is not None else 0.0
        safe_max = strict_finite_float(default_max)
        self._default_max = safe_max if (safe_max is not None and safe_max > 0.0) else 100.0
        self._integer_steps = integer_steps
        super().__init__(hass, entity_id=entity_id, **kwargs)

    def _bounds(self, state: State | None) -> tuple[float, float, float]:
        if self._integer_steps:
            min_v = max(0.0, attr_float(state, "min", 0.0))
            raw_max = attr_float(state, "max", self._default_max)
            if raw_max < min_v:
                return 0.0, max(1.0, self._default_max), 1.0
            return min_v, max(min_v + 1.0, raw_max), 1.0
        if state is None:
            return 0.0, self._default_max, 1.0
        min_v = attr_float(state, "min", 0.0)
        raw_max = attr_float(state, "max", self._default_max)
        raw_step = attr_float(state, "step", 1.0)
        # Guard against malformed entity metadata (inverted bounds, max == min, or step <= 0).
        if raw_max < min_v:
            min_v, raw_max = 0.0, self._default_max
        step = 1.0 if raw_step <= 0.0 else max(1e-6, raw_step)
        if raw_max > min_v:
            return min_v, raw_max, min(step, raw_max - min_v)
        return min_v, min_v + 1e-6, step

    def _read_live_numeric_state(self) -> tuple[State, float] | None:
        state = self._live_state()
        if state is None:
            return None
        try:
            raw_val = float(state.state)
        except ValueError:
            return None
        if not math.isfinite(raw_val):
            return None
        return state, raw_val

    def _effective_level_pct(self, command: ActuatorCommand) -> float:
        level = strict_finite_float(command.level_pct)
        if self._integer_steps:
            raw_pct = 100.0 if level is None else min(100.0, max(1.0, level))
            return max(self._min_dim_percent, raw_pct)
        return (
            apply_min_dim_floor(level, min_dim_percent=self._min_dim_percent)
            if self._min_dim_percent > 0.0
            else (100.0 if level is None else min(100.0, max(0.0, level)))
        )

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        live = self._read_live_numeric_state()
        if live is None:
            return False, None, None
        state, raw_val = live
        min_v, max_v, _ = self._bounds(state)
        pct = round(((raw_val - min_v) / (max_v - min_v)) * 100.0, 1)
        pct = min(100.0, max(0.0, pct))
        return pct > 0.0, pct, state.last_changed

    def _compute_target_value(self, state: State | None, command: ActuatorCommand) -> float | int:
        min_v, max_v, step = self._bounds(state)
        if command_wants_off(command):
            return round(min_v) if self._integer_steps else (min_v + 0.0)
        effective_pct = self._effective_level_pct(command)
        if self._integer_steps:
            # Floor ON requests at min_v + 1 so low percentages never round down to step 0 (off).
            return max(
                round(min_v) + 1,
                min(round(max_v), round(min_v + (effective_pct / 100.0) * (max_v - min_v))),
            )
        raw_target = min_v + (effective_pct / 100.0) * (max_v - min_v)
        steps = round((raw_target - min_v) / step)
        # Active commands must not snap down to min_v (off) if at least one step fits.
        if steps < 1 and min_v + step <= max_v:
            steps = 1
        return min(max_v, max(min_v, round(min_v + steps * step, 4))) + 0.0

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        live = self._read_live_numeric_state()
        if live is None:
            return False
        state, raw_val = live
        _, _, step = self._bounds(state)
        target_val = self._compute_target_value(state, command)
        if self._integer_steps:
            return round(raw_val) == target_val
        return abs(raw_val - target_val) <= max(step * 0.5, 1e-6)

    def _is_within_step_hysteresis(self, command: ActuatorCommand) -> bool:
        if command_wants_off(command):
            return False
        live = self._read_live_numeric_state()
        if live is None:
            return False
        state, raw_val = live
        min_v, max_v, step = self._bounds(state)
        span = max_v - min_v
        if not math.isfinite(span) or span <= 0.0:
            return False
        # Never coalesce while hardware sits at OFF (min_v, including non-zero min_v ranges).
        cur_steps = (
            round(raw_val) - round(min_v)
            if self._integer_steps
            else round((raw_val - min_v) / step)
        )
        if cur_steps < 1:
            return False
        hyst_steps = _step_hysteresis_steps((step / span) * 100.0)
        if hyst_steps is None:
            return False
        effective_pct = self._effective_level_pct(command)
        if (
            effective_pct >= _STEP_HYST_ENDPOINT_HIGH_PCT
            or effective_pct <= _STEP_HYST_ENDPOINT_LOW_PCT
        ):
            return False
        target_val = min_v + (effective_pct / 100.0) * span
        return abs(target_val - raw_val) <= (step * hyst_steps) + _STEP_HYST_FLOAT_EPSILON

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


_TRUE_OFF_OPTION_TOKENS: Final[frozenset[str]] = frozenset(
    {"off", "aus", "0", "0%", "stop", "stopped"}
)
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
    r"^(?:(?:level|speed|step|stage|stufe)[\s_-]*)?(\d+(?:\.\d+)?)\s*%?$"
)


def _numeric_option_value(option: str) -> float | None:
    match = _NUMERIC_OPTION_RE.match(option.strip().lower())
    if match is None:
        return None
    val = float(match.group(1))
    return val if math.isfinite(val) else None


def _is_off_option_token(option: str) -> bool:
    return option.strip().lower() in _OFF_OPTION_TOKENS or _numeric_option_value(option) == 0.0


class SelectActuatorAdapter(SingleEntityAdapter):
    """Discrete ``select.*`` adapter mapping ``off`` and ordered speed/preset options."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        off_option: str = "inactive",
        active_options: tuple[str, ...] = ("low", "medium", "high"),
        meltem_inactive_semantics: bool = False,
        **kwargs: Any,
    ) -> None:
        self._off_option = off_option
        self._active_options = active_options
        self._meltem_inactive_semantics = meltem_inactive_semantics
        super().__init__(hass, entity_id=entity_id, **kwargs)

    def _resolve_options(self, state: State | None) -> tuple[str | None, tuple[str, ...]]:
        if state is not None:
            raw_opts = state.attributes.get("options")
            if isinstance(raw_opts, (list, tuple)) and len(raw_opts) >= 2:
                opts = [str(o) for o in raw_opts]
                if self._meltem_inactive_semantics:
                    if self._off_option in opts:
                        active = tuple(o for o in self._active_options if o in opts) or tuple(
                            o for o in opts if o != self._off_option
                        )
                        return self._off_option, active
                    return opts[0], tuple(opts[1:])
                off_opt = self._find_off_option(opts)
                candidates = [o for o in opts if o != off_opt]
                active = self._order_active_options(
                    candidates, matched_default=(off_opt == self._off_option)
                )
                return off_opt, active
        return self._off_option, self._active_options

    def _find_off_option(self, opts: list[str]) -> str | None:
        if self._off_option in opts:
            return self._off_option
        target_lower = self._off_option.strip().lower()
        for opt in opts:
            if opt.strip().lower() == target_lower:
                return opt
        for opt in opts:
            if _is_off_option_token(opt):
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
        parsed_pairs: list[tuple[str, float]] = []
        for opt in pool:
            val = _numeric_option_value(opt)
            if val is None:
                break
            parsed_pairs.append((opt, val))
        else:
            if parsed_pairs:
                parsed_pairs.sort(key=lambda item: item[1])
                return tuple(opt for opt, _ in parsed_pairs)
        return tuple(pool)

    @staticmethod
    def _find_true_off_option(state: State | None) -> str | None:
        """Return the first live select option that represents an actual fan/device stop."""
        if state is None:
            return None
        raw_opts = state.attributes.get("options")
        if not isinstance(raw_opts, (list, tuple)):
            return None
        for raw in raw_opts:
            opt = str(raw)
            if opt.strip().lower() in _TRUE_OFF_OPTION_TOKENS:
                return opt
        return None

    def _target_option(self, state: State | None, command: ActuatorCommand) -> str | None:
        # Without live state options, avoid guessing defaults that HA select_option would reject.
        if (
            not self._meltem_inactive_semantics
            and is_state_unavailable(state)
            and command.preset_mode is None
        ):
            return None
        off_opt, active_opts = self._resolve_options(state)
        if command_wants_off(command):
            # P0 emergency shutdown prioritizes a true airflow-stop option over "inactive"
            # (which on Meltem selects merely returns control to local Individual mode).
            if (
                command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
                and (true_off := self._find_true_off_option(state)) is not None
            ):
                return true_off
            # Meltem "inactive" reverts to Individual mode instead of throttling airflow; when
            # allow_full_off is False (humidification throttle), keep the lowest active step.
            if (
                self._meltem_inactive_semantics
                and not command.allow_full_off
                and off_opt is not None
                and off_opt.strip().lower() == "inactive"
                and active_opts
            ):
                return active_opts[0]
            return off_opt
        if command.preset_mode is not None:
            return match_option(state, "options", command.preset_mode) or command.preset_mode
        level = strict_finite_float(command.level_pct)
        if level is not None and active_opts:
            # Map (0%, 100%] into ceiling buckets; 0.01 floor keeps tiny levels at index 0.
            scaled = min(1.0, max(0.01, level / 100.0))
            idx = min(len(active_opts) - 1, math.ceil(scaled * len(active_opts)) - 1)
            return active_opts[idx]
        return active_opts[0] if active_opts else STATE_ON

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        off_opt, active_opts = self._resolve_options(state)
        current = state.state
        is_off = (
            (current in (off_opt, STATE_OFF) or current.strip().lower() in _TRUE_OFF_OPTION_TOKENS)
            if self._meltem_inactive_semantics
            else (current == off_opt or _is_off_option_token(current))
        )
        if is_off:
            # On Meltem KWL selects, "inactive" means Individual mode (not 0 m³/h);
            # report level_pct=None so UI/logbook does not falsely display 0%.
            if (
                self._meltem_inactive_semantics
                and current == off_opt
                and off_opt is not None
                and off_opt.strip().lower() == "inactive"
            ):
                return False, None, state.last_changed
            return False, 0.0, state.last_changed
        if current in active_opts and active_opts:
            idx = active_opts.index(current) + 1
            pct = round((idx / len(active_opts)) * 100.0, 1)
            return True, pct, state.last_changed
        return True, 100.0, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        target = self._target_option(state, command)
        return target is not None and state.state == target

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        option = self._target_option(state, command)
        if option is None:
            return AdapterWriteResult(
                dispatched=False,
                reason="entity_unavailable" if is_state_unavailable(state) else "no_off_option",
            )

        await self._hass.services.async_call(
            "select",
            "select_option",
            {ATTR_ENTITY_ID: self._entity_id, "option": option},
            blocking=True,
            context=self._new_context(expected_state=option),
        )
        return AdapterWriteResult(dispatched=True)


class HumidifierActuatorAdapter(SingleEntityAdapter):
    """Native ``humidifier.*`` entity adapter (humidifiers and hygrostats/dehumidifiers)."""

    def ui_capability_kind(self) -> UiCapabilityKind:
        return "humidity"

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        is_on = state.state == STATE_ON
        target_hum = attr_float(state, "humidity")
        return is_on, target_hum, state.last_changed

    def _clamped_humidity(self, state: State | None, level_pct: float) -> int:
        min_h = attr_float(state, "min_humidity", 0.0)
        max_h = attr_float(state, "max_humidity", 100.0)
        if max_h < min_h or min_h > 100.0 or max_h < 0.0:
            min_h, max_h = 0.0, 100.0
        else:
            min_h = max(0.0, min_h)
            max_h = min(100.0, max_h)
        return round(min(max_h, max(min_h, level_pct)))

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        if not command.turn_on:
            return state.state != STATE_ON
        if state.state != STATE_ON:
            return False
        features = supported_features(state)
        if command.preset_mode is not None and (features & HumidifierEntityFeature.MODES):
            resolved_mode = match_option(state, "available_modes", command.preset_mode)
            if resolved_mode is not None and state.attributes.get("mode") != resolved_mode:
                return False
        level = strict_finite_float(command.level_pct)
        if level is not None:
            raw_hum = attr_float(state, "humidity")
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
        features = self._entity_features(state)

        # Order matters: many humidifier integrations ignore set_humidity/set_mode while off;
        # reusing ctx keeps all follow-up state updates in one override-tracker echo window.
        await self._hass.services.async_call(
            "humidifier",
            SERVICE_TURN_ON,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=ctx,
        )
        level = strict_finite_float(command.level_pct)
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
            resolved_mode = match_option(state, "available_modes", command.preset_mode)
            if resolved_mode is not None:
                await self._hass.services.async_call(
                    "humidifier",
                    "set_mode",
                    {ATTR_ENTITY_ID: self._entity_id, "mode": resolved_mode},
                    blocking=True,
                    context=ctx,
                )
        return AdapterWriteResult(dispatched=True)


class ValveActuatorAdapter(SingleEntityAdapter):
    """Solenoid or motorized ``valve.*`` adapter for modular irrigation zones."""

    def ui_capability_kind(self) -> UiCapabilityKind:
        return variable_if_feature(self._hass, self._entity_id, ValveEntityFeature.SET_POSITION)

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        is_open = state.state not in (STATE_CLOSED, STATE_CLOSING)
        raw_pos = attr_float(state, "current_position")
        pos = min(100.0, max(0.0, raw_pos)) if raw_pos is not None else (100.0 if is_open else 0.0)
        return is_open, pos, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        is_open, current_pos, _ = self._read_hardware_state()
        if command_wants_off(command):
            return not is_open
        if not is_open:
            return False
        level = strict_finite_float(command.level_pct)
        features = supported_features(state)
        if (
            level is not None
            and (features & ValveEntityFeature.SET_POSITION)
            and current_pos is not None
        ):
            target = round(min(100.0, max(1.0, level)))
            return current_pos > 0.0 and abs(current_pos - target) <= max(
                1.0, self._write_guard.level_deadband_pct
            )
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = self._entity_features(state)

        # Accept transitional opening/closing states in expected_state so slow motorized valves
        # do not trigger false manual-override holds while moving.
        if command_wants_off(command):
            await self._hass.services.async_call(
                "valve",
                SERVICE_CLOSE_VALVE,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=(STATE_CLOSED, STATE_CLOSING)),
            )
            return AdapterWriteResult(dispatched=True)

        level = strict_finite_float(command.level_pct)
        if level is not None and (features & ValveEntityFeature.SET_POSITION):
            await self._hass.services.async_call(
                "valve",
                SERVICE_SET_VALVE_POSITION,
                {
                    ATTR_ENTITY_ID: self._entity_id,
                    "position": round(min(100.0, max(1.0, level))),
                },
                blocking=True,
                context=self._new_context(expected_state=(STATE_OPEN, STATE_OPENING)),
            )
            return AdapterWriteResult(dispatched=True)

        await self._hass.services.async_call(
            "valve",
            SERVICE_OPEN_VALVE,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=self._new_context(expected_state=(STATE_OPEN, STATE_OPENING)),
        )
        return AdapterWriteResult(dispatched=True)


class CoverActuatorAdapter(SingleEntityAdapter):
    """Lung-room window shutter ``cover.*`` adapter for solar heat-gain protection."""

    def ui_capability_kind(self) -> UiCapabilityKind:
        return variable_if_feature(
            self._hass,
            self._entity_id,
            CoverEntityFeature.SET_POSITION,
            attr_fallback="current_position",
        )

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        raw_pos = attr_float(state, "current_position")
        # For solar shading, "active shading" means shutter closed/lowered (< 100% open)
        if raw_pos is not None:
            clamped_pos = min(100.0, max(0.0, raw_pos))
            shading_pct = round(100.0 - clamped_pos, 1)
            return shading_pct > 0.0, shading_pct, state.last_changed
        is_shading = state.state in (STATE_CLOSED, STATE_CLOSING)
        return is_shading, (100.0 if is_shading else 0.0), state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        is_shading, current_shading, _ = self._read_hardware_state()
        if command_wants_off(command):
            # Treat actively opening shutters as converged with OFF to prevent echo-window churn.
            return not is_shading or state.state == STATE_OPENING
        if not is_shading:
            return False
        level = strict_finite_float(command.level_pct)
        features = supported_features(state)
        if (
            level is not None
            and (features & CoverEntityFeature.SET_POSITION)
            and current_shading is not None
        ):
            target = round(min(100.0, max(1.0, level)))
            return abs(current_shading - target) <= max(1.0, self._write_guard.level_deadband_pct)
        return True

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = self._entity_features(state)

        if command_wants_off(command):
            await self._hass.services.async_call(
                "cover",
                SERVICE_OPEN_COVER,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=(STATE_OPEN, STATE_OPENING)),
            )
            return AdapterWriteResult(dispatched=True)

        level = strict_finite_float(command.level_pct)
        if level is not None and (features & CoverEntityFeature.SET_POSITION):
            # Floor active shading at 1% so tiny requests never round to 100% open (0% shading),
            # and omit expected_state because partial moves transition in either direction.
            open_pos = 100 - round(min(100.0, max(1.0, level)))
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
