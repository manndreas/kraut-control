"""Native ``climate.*`` entity adapter (split ACs, heaters, TRVs, dry-mode units)."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any

from homeassistant.components.climate import ClimateEntityFeature, HVACMode
from homeassistant.const import (
    ATTR_ENTITY_ID,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.util.unit_conversion import TemperatureConverter

from ..engine.models import ActuatorCommand, ActuatorRole
from ..entity_state import supported_features
from .base import AdapterWriteResult, HardwareAdapter, UiCapabilityKind


def _finite_num(raw: Any) -> float | None:
    if isinstance(raw, (int, float)) and not isinstance(raw, bool) and math.isfinite(raw):
        return float(raw)
    return None


class ClimateActuatorAdapter(HardwareAdapter):
    """Native ``climate.*`` entity adapter (split ACs, heaters, TRVs, dry-mode units)."""

    def __init__(
        self,
        hass: HomeAssistant,
        *,
        entity_id: str,
        dual_mode: bool = False,
        supports_dry: bool = False,
        **kwargs: Any,
    ) -> None:
        self._entity_id = entity_id
        self._dual_mode = dual_mode
        super().__init__(hass, **kwargs)
        self._supports_dry = supports_dry or (self._role is ActuatorRole.DEHUMIDIFIER)

    @property
    def is_dual_mode(self) -> bool:
        """Return True when this climate entity serves both heating and cooling."""
        return self._dual_mode

    @property
    def supports_dry(self) -> bool:
        """Return True when this climate entity also handles dehumidification (``dry`` mode)."""
        return self._supports_dry

    def ui_capability_kind(self) -> UiCapabilityKind:
        return "temperature"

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
        if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
            return hvac_mode in {str(m) for m in raw_modes}
        return True

    def _can_set_target_temp(self, state: State | None) -> bool:
        return (
            state is None
            or "supported_features" not in state.attributes
            or bool(supported_features(state) & ClimateEntityFeature.TARGET_TEMPERATURE)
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
            or not bool(supported_features(state) & ClimateEntityFeature.TARGET_TEMPERATURE)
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

    def _read_preset_mode(self) -> str | None:
        state = self._hass.states.get(self._entity_id)
        if state is not None and (
            state.state in (HVACMode.HEAT, HVACMode.COOL)
            or (self._supports_dry and state.state == HVACMode.DRY)
        ):
            return str(state.state)
        return None

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._hass.states.get(self._entity_id)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return False, None, None
        if self._dual_mode:
            is_on = state.state in (
                HVACMode.HEAT,
                HVACMode.COOL,
                HVACMode.HEAT_COOL,
                HVACMode.AUTO,
            ) or (self._supports_dry and state.state == HVACMode.DRY)
        else:
            target_mode = self._target_hvac_mode().value
            is_on = (
                state.state == target_mode
                or (self._supports_dry and state.state == HVACMode.DRY)
                or (
                    self._role in (ActuatorRole.HEATER, ActuatorRole.COOLER)
                    and state.state in (HVACMode.HEAT_COOL, HVACMode.AUTO)
                )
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
        # Skip redundant set_hvac_mode writes when the unit is already in the target mode.
        already_in_mode = state is not None and state.state == hvac_mode
        level = _finite_num(command.level_pct)
        needs_temp = (
            level is not None
            and command.role in (ActuatorRole.HEATER, ActuatorRole.COOLER)
            and self._can_set_target_temp(state)
        )
        if already_in_mode and not needs_temp:
            return AdapterWriteResult(dispatched=False, coalesced=True, reason="already_converged")
        ctx = self._new_context(expected_state=None if already_in_mode else hvac_mode)
        if not already_in_mode:
            await self._hass.services.async_call(
                "climate",
                "set_hvac_mode",
                {ATTR_ENTITY_ID: self._entity_id, "hvac_mode": hvac_mode},
                blocking=True,
                context=ctx,
            )
        if needs_temp and level is not None:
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
