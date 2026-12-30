"""Native ``climate.*`` entity adapter (split ACs, heaters, TRVs, dry-mode units)."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any, Final

from homeassistant.components.climate import DOMAIN as CLIMATE_DOMAIN
from homeassistant.components.climate import (
    ClimateEntityCapabilityAttribute,
    ClimateEntityFeature,
    ClimateEntityStateAttribute,
    ClimateService,
    ClimateServiceArgument,
    HVACMode,
)
from homeassistant.const import (
    ATTR_ENTITY_ID,
    ATTR_TEMPERATURE,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er
from homeassistant.util.unit_conversion import TemperatureConverter

from ..coercion import is_strict_int
from ..engine.models import ActuatorCommand, ActuatorRole, PriorityTier
from ..entity_state import is_state_unavailable
from ._helpers import attr_float, finite_num, supported_features
from .base import AdapterWriteResult, SingleEntityAdapter, UiCapabilityKind

_IDLE_HEAT_SETBACK_C: Final = 15.0
_IDLE_COOL_SETBACK_C: Final = 30.0
_DEFAULT_TEMP_DEADBAND_C: Final = 0.25
# Whole-degree Fahrenheit thermostats without target_temp_step quantize to 1 °F (±0.5 °F ≈ 0.28 °C).
_DEFAULT_TEMP_DEADBAND_F: Final = 0.5
_FLOAT_EPSILON: Final = 1e-9
_THERMAL_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.HEATER, ActuatorRole.COOLER}
)
_TEMP_CONTROLLED_MODES: Final[frozenset[str]] = frozenset(
    {HVACMode.HEAT, HVACMode.COOL, HVACMode.HEAT_COOL, HVACMode.AUTO}
)


class ClimateActuatorAdapter(SingleEntityAdapter):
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
        self._dual_mode = dual_mode
        super().__init__(hass, entity_id=entity_id, **kwargs)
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
        # Dedicated climate dehumidifiers operate in on/off dry mode (never temperature setpoints).
        if self._role is ActuatorRole.DEHUMIDIFIER:
            return "binary"
        return "temperature"

    def update_climate_role(self, role: ActuatorRole, *, dual_mode: bool) -> None:
        """Update resolved climate role & dual-mode flag once live capabilities arrive."""
        self._role = role
        self._dual_mode = dual_mode
        self._supports_dry = self._supports_dry or (role is ActuatorRole.DEHUMIDIFIER)

    def _is_fahrenheit(self) -> bool:
        return self._hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT

    def _target_hvac_mode(self, role: ActuatorRole | None = None) -> HVACMode:
        effective_role = self._role if role is None else role
        if effective_role is ActuatorRole.COOLER:
            return HVACMode.COOL
        if effective_role is ActuatorRole.DEHUMIDIFIER:
            return HVACMode.DRY
        return HVACMode.HEAT

    def _resolve_hvac_mode(self, command: ActuatorCommand) -> str:
        """Return normalized lowercase target HVAC mode for an active command."""
        if command.preset_mode is not None and (normalized := command.preset_mode.strip().lower()):
            return normalized
        return self._target_hvac_mode(command.role).value

    def _to_ha_temp(self, temp_c: float) -> float:
        # Engine commands carry climate target temps in °C; HA services expect configured units.
        if self._is_fahrenheit():
            return (
                round(
                    TemperatureConverter.convert(
                        temp_c, UnitOfTemperature.CELSIUS, UnitOfTemperature.FAHRENHEIT
                    ),
                    1,
                )
                + 0.0
            )
        return round(temp_c, 1) + 0.0

    def _from_ha_temp(self, temp_ha: float) -> float:
        if self._is_fahrenheit():
            return (
                round(
                    TemperatureConverter.convert(
                        temp_ha, UnitOfTemperature.FAHRENHEIT, UnitOfTemperature.CELSIUS
                    ),
                    2,
                )
                + 0.0
            )
        return temp_ha + 0.0

    def _clamped_ha_temp(self, state: State | None, temp_c: float) -> float:
        target = self._to_ha_temp(temp_c)
        if state is None:
            return target
        min_t = attr_float(state, ClimateEntityCapabilityAttribute.MIN_TEMP)
        max_t = attr_float(state, ClimateEntityCapabilityAttribute.MAX_TEMP)
        if min_t is not None and max_t is not None and max_t < min_t:
            return target
        # Keep exact entity bounds when clamping so rounding never pushes outside [min_t, max_t].
        if min_t is not None and target < min_t:
            target = min_t
        if max_t is not None and target > max_t:
            target = max_t
        return target + 0.0

    def _normalized_hvac_modes(self, state: State | None) -> frozenset[str] | None:
        """Return normalized lowercase ``hvac_modes`` from live state or entity registry."""
        raw_modes: object = (
            state.attributes.get(ClimateEntityCapabilityAttribute.HVAC_MODES)
            if state is not None
            else None
        )
        if not (isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes):
            reg_entry = er.async_get(self._hass).async_get(self._entity_id)
            if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
                raw_modes = reg_entry.capabilities.get(ClimateEntityCapabilityAttribute.HVAC_MODES)
        if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
            modes = frozenset(norm for m in raw_modes if (norm := str(m).strip().lower()))
            return modes or None
        return None

    def _supports_hvac_mode(self, state: State | None, hvac_mode: str) -> bool:
        modes = self._normalized_hvac_modes(state)
        if modes is None:
            return True
        return hvac_mode.strip().lower() in modes

    def _can_set_target_temp(self, state: State | None) -> bool:
        if state is not None and "supported_features" in state.attributes:
            return bool(supported_features(state) & ClimateEntityFeature.TARGET_TEMPERATURE)
        reg_entry = er.async_get(self._hass).async_get(self._entity_id)
        if (
            reg_entry is not None
            and is_strict_int(reg_entry.supported_features)
            and reg_entry.supported_features >= 0
        ):
            return bool(reg_entry.supported_features & ClimateEntityFeature.TARGET_TEMPERATURE)
        return True

    def _last_active_thermal_mode(self) -> HVACMode | None:
        """Infer heating/cooling direction only from the last active (turn_on) command."""
        last_cmd = self._last_applied_command
        if last_cmd is None or not last_cmd.turn_on:
            return None
        mode = self._resolve_hvac_mode(last_cmd)
        if mode == HVACMode.HEAT:
            return HVACMode.HEAT
        if mode == HVACMode.COOL:
            return HVACMode.COOL
        return None

    def _effective_setback_mode(
        self,
        state: State,
        command: ActuatorCommand | None = None,
    ) -> HVACMode | None:
        """Resolve the safe thermal direction (HEAT -> 15 °C, COOL -> 30 °C) for idle setback."""
        if command is not None and command.preset_mode is not None:
            requested = command.preset_mode.strip().lower()
            if requested in (HVACMode.HEAT, HVACMode.COOL) and self._supports_hvac_mode(
                state, requested
            ):
                return HVACMode(requested)
        if state.state == HVACMode.HEAT:
            return HVACMode.HEAT
        if state.state == HVACMode.COOL:
            return HVACMode.COOL
        modes = self._normalized_hvac_modes(state)
        if modes is not None:
            can_heat = HVACMode.HEAT.value in modes
            can_cool = HVACMode.COOL.value in modes
            if can_heat != can_cool:
                return HVACMode.HEAT if can_heat else HVACMode.COOL
            if can_heat:
                # Dual-mode entity in neutral state: infer only from last active command rather
                # than risking a setback in the wrong thermal direction (e.g. 15 °C while cooling).
                return self._last_active_thermal_mode()
        if self._dual_mode:
            return self._last_active_thermal_mode()
        return HVACMode.HEAT if self._role is ActuatorRole.HEATER else HVACMode.COOL

    def _setback_ha_temp(
        self,
        state: State | None,
        setback_mode: HVACMode,
        *,
        command: ActuatorCommand | None = None,
    ) -> float:
        """Compute idle or P0 emergency setback temperature in HA's configured unit.

        For P0 emergency OFF commands on units lacking ``HVACMode.OFF`` (e.g. TRVs), drive
        directly to the entity's ``min_temp`` (heat) / ``max_temp`` (cool) when finite so
        valves close completely instead of stopping at the 15 °C / 30 °C routine setback.
        """
        if (
            state is not None
            and command is not None
            and command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        ):
            min_t = attr_float(state, ClimateEntityCapabilityAttribute.MIN_TEMP)
            max_t = attr_float(state, ClimateEntityCapabilityAttribute.MAX_TEMP)
            bound_t = min_t if setback_mode is HVACMode.HEAT else max_t
            if bound_t is not None and (min_t is None or max_t is None or min_t <= max_t):
                return bound_t + 0.0
        idle_c = _IDLE_HEAT_SETBACK_C if setback_mode is HVACMode.HEAT else _IDLE_COOL_SETBACK_C
        return self._clamped_ha_temp(state, idle_c)

    def _idle_setback(
        self,
        state: State | None,
        *,
        command: ActuatorCommand | None = None,
    ) -> tuple[HVACMode, float] | None:
        """Return ``(setback_mode, setpoint_ha)`` when ``HVACMode.OFF`` is unsupported."""
        # Require a live state with explicit TARGET_TEMPERATURE support before using setback.
        if (
            state is None
            or is_state_unavailable(state)
            or self._role not in _THERMAL_ROLES
            or not (supported_features(state) & ClimateEntityFeature.TARGET_TEMPERATURE)
        ):
            return None
        min_t = attr_float(state, ClimateEntityCapabilityAttribute.MIN_TEMP)
        max_t = attr_float(state, ClimateEntityCapabilityAttribute.MAX_TEMP)
        if min_t is not None and max_t is not None and max_t < min_t:
            return None
        setback_mode = self._effective_setback_mode(state, command)
        if setback_mode is None:
            return None
        return setback_mode, self._setback_ha_temp(state, setback_mode, command=command)

    def _idle_setback_ha_temp(
        self,
        state: State | None,
        *,
        command: ActuatorCommand | None = None,
    ) -> float | None:
        """Return an idle setback setpoint when ``HVACMode.OFF`` is unsupported on a TRV/AC."""
        resolved = self._idle_setback(state, command=command)
        return None if resolved is None else resolved[1]

    def _temp_deadband(self, state: State | None) -> float:
        default_deadband = (
            _DEFAULT_TEMP_DEADBAND_F if self._is_fahrenheit() else _DEFAULT_TEMP_DEADBAND_C
        )
        step = attr_float(state, ClimateEntityCapabilityAttribute.TARGET_TEMP_STEP)
        if step is not None and step > 0.0:
            return max(default_deadband, step / 2.0)
        return default_deadband

    @staticmethod
    def _is_at_idle_setback(
        raw_temp: float,
        setback_mode: HVACMode,
        setback_ha: float,
        deadband: float,
    ) -> bool:
        """Return True when ``raw_temp`` is already at or beyond the idle setback boundary."""
        if setback_mode is HVACMode.HEAT:
            return raw_temp <= setback_ha + deadband + _FLOAT_EPSILON
        return raw_temp >= setback_ha - deadband - _FLOAT_EPSILON

    def _command_temp_c(self, command: ActuatorCommand, hvac_mode: str) -> float | None:
        """Return finite command target temperature in °C when role and mode use a setpoint."""
        if command.role not in _THERMAL_ROLES or hvac_mode not in _TEMP_CONTROLLED_MODES:
            return None
        return finite_num(command.level_pct)

    def _read_range_setpoint_ha(self, state: State) -> float | None:
        """Fall back to ``target_temp_low``/``target_temp_high`` when ``temperature`` is absent."""
        if state.state == HVACMode.HEAT or (
            not self._dual_mode and self._role is ActuatorRole.HEATER
        ):
            return attr_float(state, ClimateEntityStateAttribute.TARGET_TEMP_LOW)
        if state.state == HVACMode.COOL or (
            not self._dual_mode and self._role is ActuatorRole.COOLER
        ):
            return attr_float(state, ClimateEntityStateAttribute.TARGET_TEMP_HIGH)
        return None

    def _read_preset_mode(self) -> str | None:
        state = self._live_state()
        if state is not None and (
            state.state in (HVACMode.HEAT, HVACMode.COOL)
            or (self._supports_dry and state.state == HVACMode.DRY)
        ):
            return str(state.state)
        return None

    def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
        state = self._live_state()
        if state is None:
            return False, None, None
        if self._dual_mode:
            is_on = state.state in _TEMP_CONTROLLED_MODES or (
                self._supports_dry and state.state == HVACMode.DRY
            )
        else:
            target_mode = self._target_hvac_mode().value
            is_on = (
                state.state == target_mode
                or (self._supports_dry and state.state == HVACMode.DRY)
                or (
                    self._role in _THERMAL_ROLES
                    and state.state in (HVACMode.HEAT_COOL, HVACMode.AUTO)
                )
            )
        raw_temp = attr_float(state, ATTR_TEMPERATURE)
        # Without HVACMode.OFF, units stay in heat/cool while idling at setback temperature;
        # report is_on=False once within deadband of the setback (never while actively in DRY).
        if (
            is_on
            and state.state != HVACMode.DRY
            and raw_temp is not None
            and not self._supports_hvac_mode(state, HVACMode.OFF)
            and (setback_info := self._idle_setback(state)) is not None
        ):
            setback_mode, setback_ha = setback_info
            if self._is_at_idle_setback(
                raw_temp, setback_mode, setback_ha, self._temp_deadband(state)
            ):
                is_on = False
        setpoint_ha = raw_temp if raw_temp is not None else self._read_range_setpoint_ha(state)
        temp = self._from_ha_temp(setpoint_ha) if setpoint_ha is not None else None
        return is_on, temp, state.last_changed

    def _is_already_converged(self, command: ActuatorCommand) -> bool:
        state = self._live_state()
        if state is None:
            return False
        deadband = self._temp_deadband(state)
        if not command.turn_on:
            if state.state == HVACMode.OFF:
                return True
            if self._supports_hvac_mode(state, HVACMode.OFF) or state.state == HVACMode.DRY:
                return False
            if (setback_info := self._idle_setback(state, command=command)) is not None:
                setback_mode, setback_ha = setback_info
                raw_temp = attr_float(state, ATTR_TEMPERATURE)
                return raw_temp is not None and self._is_at_idle_setback(
                    raw_temp, setback_mode, setback_ha, deadband
                )
            return False
        expected_mode = self._resolve_hvac_mode(command)
        if not self._supports_hvac_mode(state, expected_mode) or state.state != expected_mode:
            return False
        command_temp_c = self._command_temp_c(command, expected_mode)
        if command_temp_c is not None and self._can_set_target_temp(state):
            raw_temp = attr_float(state, ATTR_TEMPERATURE)
            if raw_temp is None:
                return False
            target_ha = self._clamped_ha_temp(state, command_temp_c)
            return abs(raw_temp - target_ha) <= deadband + _FLOAT_EPSILON
        return True

    async def _async_dispatch_off(
        self,
        state: State | None,
        command: ActuatorCommand,
    ) -> AdapterWriteResult:
        if self._supports_hvac_mode(state, HVACMode.OFF):
            await self._hass.services.async_call(
                CLIMATE_DOMAIN,
                ClimateService.SET_HVAC_MODE,
                {ATTR_ENTITY_ID: self._entity_id, ClimateServiceArgument.HVAC_MODE: HVACMode.OFF},
                blocking=True,
                context=self._new_context(expected_state=HVACMode.OFF),
            )
            return AdapterWriteResult(dispatched=True)
        if (
            state is not None
            and (setback_info := self._idle_setback(state, command=command)) is not None
        ):
            setback_mode, setback_ha = setback_info
            # When idling from DRY without HVACMode.OFF, exit DRY first so dehumidification stops.
            needs_mode_exit = state.state == HVACMode.DRY and self._supports_hvac_mode(
                state, setback_mode
            )
            expected_state = setback_mode.value if needs_mode_exit else state.state
            ctx = self._new_context(expected_state=expected_state)
            if needs_mode_exit:
                await self._hass.services.async_call(
                    CLIMATE_DOMAIN,
                    ClimateService.SET_HVAC_MODE,
                    {
                        ATTR_ENTITY_ID: self._entity_id,
                        ClimateServiceArgument.HVAC_MODE: setback_mode,
                    },
                    blocking=True,
                    context=ctx,
                )
                post_state = self._hass.states.get(self._entity_id)
                setback_ha = self._setback_ha_temp(post_state, setback_mode, command=command)
            await self._hass.services.async_call(
                CLIMATE_DOMAIN,
                ClimateService.SET_TEMPERATURE,
                {ATTR_ENTITY_ID: self._entity_id, ATTR_TEMPERATURE: setback_ha},
                blocking=True,
                context=ctx,
            )
            return AdapterWriteResult(dispatched=True)
        return AdapterWriteResult(dispatched=False, reason="unsupported_hvac_mode")

    async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
        state = self._hass.states.get(self._entity_id)
        if not command.turn_on:
            return await self._async_dispatch_off(state, command)

        hvac_mode = self._resolve_hvac_mode(command)
        if not self._supports_hvac_mode(state, hvac_mode):
            return AdapterWriteResult(dispatched=False, reason="unsupported_hvac_mode")

        # Order matters: switch HVAC mode before set_temperature, sharing one echo-window ctx.
        # Skip redundant set_hvac_mode writes when the unit is already in the target mode.
        already_in_mode = state is not None and state.state == hvac_mode
        command_temp_c = self._command_temp_c(command, hvac_mode)
        if already_in_mode and (command_temp_c is None or not self._can_set_target_temp(state)):
            return AdapterWriteResult(dispatched=False, coalesced=True, reason="already_converged")

        ctx = self._new_context(expected_state=hvac_mode)
        if not already_in_mode:
            await self._hass.services.async_call(
                CLIMATE_DOMAIN,
                ClimateService.SET_HVAC_MODE,
                {ATTR_ENTITY_ID: self._entity_id, ClimateServiceArgument.HVAC_MODE: hvac_mode},
                blocking=True,
                context=ctx,
            )
            # Re-read state so mode-dependent bounds and features apply to set_temperature.
            state = self._hass.states.get(self._entity_id)
        if command_temp_c is not None and self._can_set_target_temp(state):
            await self._hass.services.async_call(
                CLIMATE_DOMAIN,
                ClimateService.SET_TEMPERATURE,
                {
                    ATTR_ENTITY_ID: self._entity_id,
                    ATTR_TEMPERATURE: self._clamped_ha_temp(state, command_temp_c),
                },
                blocking=True,
                context=ctx,
            )
        return AdapterWriteResult(dispatched=True)
