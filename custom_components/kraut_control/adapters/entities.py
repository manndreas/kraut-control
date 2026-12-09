"""Standard Home Assistant entity-domain adapters (`fan`, `light`, `switch`, etc.)."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any

from homeassistant.components.climate import HVACMode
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
)
from homeassistant.core import HomeAssistant, State

from ..const import DEFAULT_MIN_DIM_PERCENT
from ..engine.models import ActuatorCommand, ActuatorRole
from .base import AdapterWriteResult, HardwareAdapter


def apply_min_dim_floor(level_pct: float | None, *, min_dim_percent: float) -> float:
    """Clamp active dimmer output into ``[min_dim_percent, 100.0]%`` above driver cutoff."""
    if level_pct is None:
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
        raw_pct = state.attributes.get("percentage")
        pct = float(raw_pct) if isinstance(raw_pct, (int, float)) else (100.0 if is_on else 0.0)
        return is_on, pct, state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = _supported_features(state)

        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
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

        if command.level_pct is not None and (features & FanEntityFeature.SET_SPEED):
            pct = round(min(100.0, max(1.0, command.level_pct)))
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
        raw_brightness = state.attributes.get("brightness")
        if isinstance(raw_brightness, (int, float)):
            pct = round((float(raw_brightness) / 255.0) * 100.0, 1)
        else:
            pct = 100.0 if is_on else 0.0
        return is_on, pct, state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            await self._hass.services.async_call(
                "light",
                SERVICE_TURN_OFF,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_OFF),
            )
            return AdapterWriteResult(dispatched=True)

        state = self._hass.states.get(self._entity_id)
        color_modes = state.attributes.get("supported_color_modes", ()) if state else ()
        supports_dimming = any(mode not in ("onoff", "unknown") for mode in color_modes)

        payload: dict[str, Any] = {ATTR_ENTITY_ID: self._entity_id}
        if command.level_pct is not None and supports_dimming:
            effective_pct = apply_min_dim_floor(
                command.level_pct,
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
        min_v = float(state.attributes.get("min", 0.0))
        max_v = float(state.attributes.get("max", 100.0))
        step = float(state.attributes.get("step", 1.0))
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

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        min_v, max_v, step = self._bounds(state)
        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            target_val = min_v
        else:
            effective_pct = (
                apply_min_dim_floor(command.level_pct, min_dim_percent=self._min_dim_percent)
                if self._min_dim_percent > 0.0
                else (
                    100.0 if command.level_pct is None else min(100.0, max(0.0, command.level_pct))
                )
            )
            raw_target = min_v + (effective_pct / 100.0) * (max_v - min_v)
            steps = round((raw_target - min_v) / step)
            target_val = min(max_v, max(min_v, round(min_v + steps * step, 4)))

        await self._hass.services.async_call(
            "number",
            "set_value",
            {ATTR_ENTITY_ID: self._entity_id, "value": target_val},
            blocking=True,
            context=self._new_context(),
        )
        return AdapterWriteResult(dispatched=True)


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

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        current = state.state
        if current in (self._off_option, STATE_OFF):
            return False, 0.0, state.last_changed
        if current in self._active_options and self._active_options:
            idx = self._active_options.index(current) + 1
            pct = round((idx / len(self._active_options)) * 100.0, 1)
            return True, pct, state.last_changed
        return True, 100.0, state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            option = self._off_option
        elif command.preset_mode is not None:
            option = command.preset_mode
        elif command.level_pct is not None and self._active_options:
            scaled = min(1.0, max(0.01, command.level_pct / 100.0))
            idx = min(
                len(self._active_options) - 1, math.ceil(scaled * len(self._active_options)) - 1
            )
            option = self._active_options[idx]
        else:
            option = self._active_options[0] if self._active_options else STATE_ON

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
        raw_hum = state.attributes.get("humidity")
        target_hum = float(raw_hum) if isinstance(raw_hum, (int, float)) else None
        return is_on, target_hum, state.last_changed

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

        await self._hass.services.async_call(
            "humidifier",
            SERVICE_TURN_ON,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=ctx,
        )
        if command.level_pct is not None:
            await self._hass.services.async_call(
                "humidifier",
                "set_humidity",
                {
                    ATTR_ENTITY_ID: self._entity_id,
                    "humidity": round(min(100.0, max(0.0, command.level_pct))),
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

    def __init__(self, hass: HomeAssistant, *, entity_id: str, **kwargs: Any) -> None:
        self._entity_id = entity_id
        super().__init__(hass, **kwargs)

    @property
    def watched_entity_ids(self) -> tuple[str, ...]:
        return (self._entity_id,)

    def _target_hvac_mode(self) -> HVACMode:
        if self._role is ActuatorRole.COOLER:
            return HVACMode.COOL
        if self._role is ActuatorRole.DEHUMIDIFIER:
            return HVACMode.DRY
        return HVACMode.HEAT

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        is_on = state.state != HVACMode.OFF
        raw_temp = state.attributes.get("temperature")
        temp = float(raw_temp) if isinstance(raw_temp, (int, float)) else None
        return is_on, temp, state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        if not command.turn_on:
            await self._hass.services.async_call(
                "climate",
                "set_hvac_mode",
                {ATTR_ENTITY_ID: self._entity_id, "hvac_mode": HVACMode.OFF},
                blocking=True,
                context=self._new_context(expected_state=HVACMode.OFF),
            )
            return AdapterWriteResult(dispatched=True)

        hvac_mode = command.preset_mode or self._target_hvac_mode().value
        ctx = self._new_context(expected_state=hvac_mode)
        await self._hass.services.async_call(
            "climate",
            "set_hvac_mode",
            {ATTR_ENTITY_ID: self._entity_id, "hvac_mode": hvac_mode},
            blocking=True,
            context=ctx,
        )
        if command.level_pct is not None:
            await self._hass.services.async_call(
                "climate",
                "set_temperature",
                {ATTR_ENTITY_ID: self._entity_id, "temperature": round(command.level_pct, 1)},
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
        raw_pos = state.attributes.get("current_position")
        pos = float(raw_pos) if isinstance(raw_pos, (int, float)) else (100.0 if is_open else 0.0)
        return is_open, pos, state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = _supported_features(state)

        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            await self._hass.services.async_call(
                "valve",
                SERVICE_CLOSE_VALVE,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state=STATE_CLOSED),
            )
            return AdapterWriteResult(dispatched=True)

        if command.level_pct is not None and (features & ValveEntityFeature.SET_POSITION):
            await self._hass.services.async_call(
                "valve",
                SERVICE_SET_VALVE_POSITION,
                {
                    ATTR_ENTITY_ID: self._entity_id,
                    "position": round(min(100.0, max(1.0, command.level_pct))),
                },
                blocking=True,
                context=self._new_context(expected_state="open"),
            )
            return AdapterWriteResult(dispatched=True)

        await self._hass.services.async_call(
            "valve",
            SERVICE_OPEN_VALVE,
            {ATTR_ENTITY_ID: self._entity_id},
            blocking=True,
            context=self._new_context(expected_state="open"),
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
        raw_pos = state.attributes.get("current_position")
        # For solar shading, "active shading" means shutter closed/lowered (< 100% open)
        if isinstance(raw_pos, (int, float)):
            shading_pct = round(100.0 - float(raw_pos), 1)
            return shading_pct > 0.0, shading_pct, state.last_changed
        is_shading = state.state in (STATE_CLOSED, STATE_CLOSING)
        return is_shading, (100.0 if is_shading else 0.0), state.last_changed

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        features = _supported_features(state)

        if not command.turn_on or (command.level_pct is not None and command.level_pct <= 0.0):
            await self._hass.services.async_call(
                "cover",
                SERVICE_OPEN_COVER,
                {ATTR_ENTITY_ID: self._entity_id},
                blocking=True,
                context=self._new_context(expected_state="open"),
            )
            return AdapterWriteResult(dispatched=True)

        if command.level_pct is not None and (features & CoverEntityFeature.SET_POSITION):
            open_pos = round(100.0 - min(100.0, max(0.0, command.level_pct)))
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
            context=self._new_context(expected_state=STATE_CLOSED),
        )
        return AdapterWriteResult(dispatched=True)


def _supported_features(state: State | None) -> int:
    if state is None:
        return 0
    raw = state.attributes.get("supported_features", 0)
    return int(raw) if isinstance(raw, int) else 0
