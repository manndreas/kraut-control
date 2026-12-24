"""Growbox ClimateEntity exposing active phase corridor and temporary offsets (ADR-4)."""

from __future__ import annotations

import math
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
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coercion import safe_float as _safe_float
from .const import (
    DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
    DOMAIN,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MANUAL_NIGHT_TEMP_DROP_C,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_NIGHT_TEMP_OFFSET_C,
)
from .coordinator import KrautControlCoordinator
from .engine import ActuatorRole, ControllerStatus, OperatingMode
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry
from .settings_catalog import TUNING_BOUNDS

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

    def _is_scheduled_day_period(self) -> bool:
        """Return True when the planned photoperiod window (ignoring inspection light) is day."""
        d = self.coordinator.data
        return self.coordinator.resolve_effective_photoperiod(
            d.snapshot.now_utc,
            d.snapshot.local_dt,
            cfg=d.snapshot.config,
            targets=d.snapshot.targets,
            counters=d.result.counters,
        ).window.is_lights_on

    @property
    def hvac_mode(self) -> HVACMode:
        """Return ``AUTO`` for active control (Autopilot/Manual), and ``OFF`` in Standby/Advisor."""
        if self.coordinator.stored_state.operating_mode.is_active_control:
            return HVACMode.AUTO
        return HVACMode.OFF

    @property
    def hvac_action(self) -> HVACAction:
        """Map ``ControllerStatus`` and active commands to Home Assistant ``HVACAction``."""
        if not self.coordinator.stored_state.operating_mode.is_active_control:
            return HVACAction.OFF
        res = self.coordinator.data.result
        status = res.status
        if status in (ControllerStatus.STANDBY, ControllerStatus.EMERGENCY_LEAK_LOCKOUT):
            return HVACAction.OFF
        if status in (
            ControllerStatus.COOLING_ACTIVE,
            ControllerStatus.COOLING_PASSIVE,
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        ):
            return HVACAction.COOLING
        if status is ControllerStatus.HEATING:
            return HVACAction.HEATING
        if status is ControllerStatus.DEHUMIDIFYING:
            return HVACAction.DRYING
        if status is ControllerStatus.PRE_DARK_PURGE:
            return HVACAction.FAN
        # Inspection light overrides the headline status while climate control keeps running;
        # infer active HVAC demand in priority order, including short-cycle-guarded compressors.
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
            band = (
                snap.targets.day_temp_c
                if self._is_scheduled_day_period()
                else snap.targets.night_temp_c
            )
            if (
                snap.targets.control_temperature
                and snap.growbox.temperature_c is not None
                and snap.growbox.temperature_c > band.high
                and any(
                    c.role is ActuatorRole.EXHAUST_FAN
                    and c.turn_on
                    and c.reason_key not in ("odor_baseline", "retain_heat_or_moisture")
                    for c in res.commands
                )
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
    def native_target_temperature_low(self) -> float | None:
        """Return lower bound of the active temperature corridor, or None when temp axis is off."""
        d = self.coordinator.data
        if not d.snapshot.targets.control_temperature:
            return None
        band = (
            d.snapshot.targets.day_temp_c
            if self._is_scheduled_day_period()
            else d.snapshot.targets.night_temp_c
        )
        return band.low

    @property
    def native_target_temperature_high(self) -> float | None:
        """Return upper bound of the active temperature corridor, or None when temp axis is off."""
        d = self.coordinator.data
        if not d.snapshot.targets.control_temperature:
            return None
        band = (
            d.snapshot.targets.day_temp_c
            if self._is_scheduled_day_period()
            else d.snapshot.targets.night_temp_c
        )
        return band.high

    async def async_set_hvac_mode(self, hvac_mode: HVACMode) -> None:
        """Switch between Standby (``OFF``) and Autopilot (``AUTO``)."""
        if hvac_mode == HVACMode.OFF:
            await self.coordinator.async_set_operating_mode(OperatingMode.STANDBY)
        elif hvac_mode == HVACMode.AUTO:
            await self.coordinator.async_set_operating_mode(OperatingMode.AUTOPILOT)
        else:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_hvac_mode",
                translation_placeholders={
                    "growbox": self.coordinator.growbox_display_name(),
                    "hvac_mode": str(hvac_mode),
                },
            )

    async def async_turn_on(self) -> None:
        """Engage Autopilot mode."""
        await self.async_set_hvac_mode(HVACMode.AUTO)

    async def async_turn_off(self) -> None:
        """Enter Standby mode."""
        await self.async_set_hvac_mode(HVACMode.OFF)

    def _parse_finite_temp(self, raw: Any) -> float:
        if isinstance(raw, bool) or not isinstance(raw, (int, float)):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_temperature_range",
                translation_placeholders={"growbox": self.coordinator.growbox_display_name()},
            )
        val = float(raw)
        if not math.isfinite(val):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_temperature_range",
                translation_placeholders={"growbox": self.coordinator.growbox_display_name()},
            )
        return val

    async def async_set_temperature(self, **kwargs: Any) -> None:
        """Synchronize thermostat adjustments with manual target temp or phase offsets."""
        d = self.coordinator.data
        is_day = self._is_scheduled_day_period()
        is_manual = self.coordinator.stored_state.operating_mode is OperatingMode.MANUAL
        if is_manual and not d.snapshot.targets.control_temperature:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="manual_temperature_control_disabled",
                translation_placeholders={"growbox": self.coordinator.growbox_display_name()},
            )

        band = d.snapshot.targets.day_temp_c if is_day else d.snapshot.targets.night_temp_c
        if ATTR_TARGET_TEMP_LOW in kwargs and ATTR_TARGET_TEMP_HIGH in kwargs:
            low = self._parse_finite_temp(kwargs[ATTR_TARGET_TEMP_LOW])
            high = self._parse_finite_temp(kwargs[ATTR_TARGET_TEMP_HIGH])
            if low > high:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="invalid_temperature_range",
                    translation_placeholders={"growbox": self.coordinator.growbox_display_name()},
                )
            desired_mid = (low + high) / 2.0
        elif ATTR_TARGET_TEMP_LOW in kwargs:
            low = self._parse_finite_temp(kwargs[ATTR_TARGET_TEMP_LOW])
            desired_mid = band.midpoint + (low - band.low)
        elif ATTR_TARGET_TEMP_HIGH in kwargs:
            high = self._parse_finite_temp(kwargs[ATTR_TARGET_TEMP_HIGH])
            desired_mid = band.midpoint + (high - band.high)
        elif ATTR_TEMPERATURE in kwargs:
            desired_mid = self._parse_finite_temp(kwargs[ATTR_TEMPERATURE])
        else:
            return

        if is_manual:
            night_drop = _safe_float(
                self.coordinator.entry.options.get(
                    OPT_MANUAL_NIGHT_TEMP_DROP_C, DEFAULT_MANUAL_NIGHT_TEMP_DROP_C
                ),
                DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
            )
            desired_day = desired_mid if is_day else desired_mid + max(0.0, night_drop)
            temp_bound = TUNING_BOUNDS[OPT_MANUAL_TARGET_TEMP_C]
            clamped = min(temp_bound.maximum, max(temp_bound.minimum, desired_day))
            snapped = round(round(clamped * 2.0) / 2.0, 1)
            await self.coordinator.async_update_option_value(OPT_MANUAL_TARGET_TEMP_C, snapped)
            return

        opt_key = OPT_DAY_TEMP_OFFSET_C if is_day else OPT_NIGHT_TEMP_OFFSET_C
        current_offset = _safe_float(self.coordinator.entry.options.get(opt_key, 0.0), 0.0)
        # Recover unshifted phase midpoint; single-bound edits shift the fixed-width corridor.
        base_mid = band.midpoint - current_offset
        offset_bound = TUNING_BOUNDS[opt_key]
        clamped_delta = min(offset_bound.maximum, max(offset_bound.minimum, desired_mid - base_mid))
        snapped_offset = round(round(clamped_delta * 2.0) / 2.0, 2)
        await self.coordinator.async_update_option_value(opt_key, snapped_offset)
