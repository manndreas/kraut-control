"""Optional ClimateEntity exposing active phase corridor and temporary offsets (ADR-4)."""

# pyright: reportIncompatibleVariableOverride=false
from __future__ import annotations

from typing import Any

from homeassistant.components.climate import (
    ATTR_TARGET_TEMP_HIGH,
    ATTR_TARGET_TEMP_LOW,
    ClimateEntity,
    ClimateEntityFeature,
    HVACAction,
    HVACMode,
)
from homeassistant.const import ATTR_TEMPERATURE, UnitOfTemperature
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import OPT_DAY_TEMP_OFFSET_C, OPT_NIGHT_TEMP_OFFSET_C
from .coordinator import KrautControlCoordinator
from .engine import ActuatorRole, ControllerStatus, OperatingMode
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up the growbox ClimateEntity."""
    del hass
    async_add_entities([KrautControlClimateEntity(entry.runtime_data.coordinator)])


class KrautControlClimateEntity(KrautControlEntity, ClimateEntity):
    """Growbox climate overview treating manual setpoint edits as temporary phase offsets."""

    _attr_translation_key = "growbox_climate"
    _attr_native_temperature_unit = UnitOfTemperature.CELSIUS
    _attr_hvac_modes = [HVACMode.AUTO, HVACMode.OFF]
    _attr_supported_features = (
        ClimateEntityFeature.TARGET_TEMPERATURE_RANGE
        | ClimateEntityFeature.TURN_ON
        | ClimateEntityFeature.TURN_OFF
    )
    _attr_min_temp = 12.0
    _attr_max_temp = 35.0
    _attr_target_temperature_step = 0.5

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "growbox_climate")

    @property
    def hvac_mode(self) -> HVACMode:
        """Return ``AUTO`` only in Autopilot, and ``OFF`` in Standby or read-only Advisor."""
        if self.coordinator.stored_state.operating_mode is OperatingMode.AUTOPILOT:
            return HVACMode.AUTO
        return HVACMode.OFF

    @property
    def hvac_action(self) -> HVACAction:
        """Map ``ControllerStatus`` and active commands to Home Assistant ``HVACAction``."""
        if self.coordinator.stored_state.operating_mode is not OperatingMode.AUTOPILOT:
            return HVACAction.OFF
        res = self.coordinator.data.result
        status = res.status
        if status is ControllerStatus.STANDBY:
            return HVACAction.OFF
        if status in (ControllerStatus.COOLING_ACTIVE, ControllerStatus.COOLING_PASSIVE):
            return HVACAction.COOLING
        if status is ControllerStatus.HEATING:
            return HVACAction.HEATING
        if status is ControllerStatus.DEHUMIDIFYING:
            return HVACAction.DRYING
        if status is ControllerStatus.INSPECTION_LIGHT:
            if any(
                c.role is ActuatorRole.DEHUMIDIFIER
                and (c.turn_on or c.reason_key == "min_off_cycle_guard")
                for c in res.commands
            ):
                return HVACAction.DRYING
            if any(
                c.role is ActuatorRole.COOLER
                and (c.turn_on or c.reason_key == "min_off_cycle_guard")
                for c in res.commands
            ):
                return HVACAction.COOLING
            if any(
                c.role is ActuatorRole.HEATER
                and (c.turn_on or c.reason_key == "min_off_cycle_guard")
                for c in res.commands
            ):
                return HVACAction.HEATING
            snap = self.coordinator.data.snapshot
            band = snap.targets.day_temp_c if res.is_lights_on else snap.targets.night_temp_c
            if (
                snap.growbox.temperature_c is not None
                and snap.growbox.temperature_c > band.high
                and any(c.role is ActuatorRole.EXHAUST_FAN and c.turn_on for c in res.commands)
            ):
                return HVACAction.COOLING
        return HVACAction.IDLE

    @property
    def native_current_temperature(self) -> float | None:
        """Return fused canopy temperature."""
        return self.coordinator.data.snapshot.growbox.temperature_c

    @property
    def current_humidity(self) -> float | None:
        """Return fused canopy relative humidity."""
        return self.coordinator.data.snapshot.growbox.relative_humidity_pct

    @property
    def native_target_temperature_low(self) -> float:
        """Return lower bound of the active day/night phase temperature corridor."""
        d = self.coordinator.data
        band = (
            d.snapshot.targets.day_temp_c
            if d.result.is_lights_on
            else d.snapshot.targets.night_temp_c
        )
        return band.low

    @property
    def native_target_temperature_high(self) -> float:
        """Return upper bound of the active day/night phase temperature corridor."""
        d = self.coordinator.data
        band = (
            d.snapshot.targets.day_temp_c
            if d.result.is_lights_on
            else d.snapshot.targets.night_temp_c
        )
        return band.high

    async def async_set_hvac_mode(self, hvac_mode: HVACMode) -> None:
        """Switch between Standby (``OFF``) and Autopilot (``AUTO``)."""
        if hvac_mode is HVACMode.OFF:
            await self.coordinator.async_set_operating_mode(OperatingMode.STANDBY)
        else:
            await self.coordinator.async_set_operating_mode(OperatingMode.AUTOPILOT)

    async def async_turn_on(self) -> None:
        """Engage Autopilot mode."""
        await self.async_set_hvac_mode(HVACMode.AUTO)

    async def async_turn_off(self) -> None:
        """Enter Standby mode."""
        await self.async_set_hvac_mode(HVACMode.OFF)

    async def async_set_temperature(self, **kwargs: Any) -> None:
        """Synchronize thermostat adjustments directly with the active day/night offset."""
        d = self.coordinator.data
        is_day = d.result.is_lights_on
        opt_key = OPT_DAY_TEMP_OFFSET_C if is_day else OPT_NIGHT_TEMP_OFFSET_C
        current_offset = float(self.coordinator.entry.options.get(opt_key, 0.0))
        band = d.snapshot.targets.day_temp_c if is_day else d.snapshot.targets.night_temp_c
        base_mid = band.midpoint - current_offset

        if ATTR_TARGET_TEMP_LOW in kwargs and ATTR_TARGET_TEMP_HIGH in kwargs:
            desired_mid = (
                float(kwargs[ATTR_TARGET_TEMP_LOW]) + float(kwargs[ATTR_TARGET_TEMP_HIGH])
            ) / 2.0
        elif ATTR_TARGET_TEMP_LOW in kwargs:
            desired_mid = band.midpoint + (float(kwargs[ATTR_TARGET_TEMP_LOW]) - band.low)
        elif ATTR_TARGET_TEMP_HIGH in kwargs:
            desired_mid = band.midpoint + (float(kwargs[ATTR_TARGET_TEMP_HIGH]) - band.high)
        elif ATTR_TEMPERATURE in kwargs:
            desired_mid = float(kwargs[ATTR_TEMPERATURE])
        else:
            return

        clamped_delta = min(5.0, max(-5.0, desired_mid - base_mid))
        snapped_offset = round(round(clamped_delta * 2.0) / 2.0, 2)
        await self.coordinator.async_update_option_value(opt_key, snapped_offset)
