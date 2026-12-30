"""Growbox ClimateEntity exposing active phase corridor and temporary offsets (ADR-4)."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, Final

from homeassistant.components.climate import (
    ClimateEntity,
    ClimateEntityFeature,
    ClimateServiceArgument,
    HVACAction,
    HVACMode,
)
from homeassistant.const import ATTR_TEMPERATURE, UnitOfTemperature
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coercion import safe_float as _safe_float
from .coercion import strict_finite_float
from .const import (
    DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
    DOMAIN,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MANUAL_NIGHT_TEMP_DROP_C,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_NIGHT_TEMP_OFFSET_C,
)
from .coordinator import GrowboxCoordinatorData, KrautControlCoordinator
from .engine import ActuatorRole, ControllerStatus, EffectivePhaseTargets, OperatingMode
from .engine.cycle_guards import REASON_MIN_OFF_CYCLE_GUARD
from .engine.models import RangeBand
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry
from .settings_catalog import TUNING_BOUNDS
from .settings_catalog.specs import TuningBound

__all__ = [
    "PARALLEL_UPDATES",
    "KrautControlClimateEntity",
    "async_setup_entry",
]

PARALLEL_UPDATES: Final = 0

_ENTITY_KEY: Final = "growbox_climate"
_MIN_TEMP_C: Final = TUNING_BOUNDS[OPT_MANUAL_TARGET_TEMP_C].minimum
# Upper bound accommodates custom recipes and +5 °C phase offsets above daytime targets.
_MAX_TEMP_C: Final = 35.0
_TARGET_TEMP_STEP_C: Final = 0.5
_TEMP_KWARG_KEYS: Final[tuple[str, ...]] = (
    ClimateServiceArgument.TARGET_TEMP_LOW,
    ClimateServiceArgument.TARGET_TEMP_HIGH,
    ATTR_TEMPERATURE,
)

_STATUS_TO_HVAC_ACTION: Final[Mapping[ControllerStatus, HVACAction]] = MappingProxyType(
    {
        ControllerStatus.STANDBY: HVACAction.OFF,
        ControllerStatus.ADVISOR_OBSERVING: HVACAction.OFF,
        ControllerStatus.EMERGENCY_FIRE_SHUTDOWN: HVACAction.OFF,
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT: HVACAction.OFF,
        ControllerStatus.COOLING_ACTIVE: HVACAction.COOLING,
        ControllerStatus.COOLING_PASSIVE: HVACAction.COOLING,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF: HVACAction.COOLING,
        ControllerStatus.HEATING: HVACAction.HEATING,
        ControllerStatus.DEHUMIDIFYING: HVACAction.DRYING,
        ControllerStatus.PRE_DARK_PURGE: HVACAction.FAN,
    }
)

_INSPECTION_HVAC_ACTIONS: Final[tuple[tuple[ActuatorRole, HVACAction], ...]] = (
    (ActuatorRole.DEHUMIDIFIER, HVACAction.DRYING),
    (ActuatorRole.COOLER, HVACAction.COOLING),
    (ActuatorRole.HEATER, HVACAction.HEATING),
)

_INSPECTION_EXHAUST_ACTIONS: Final[Mapping[str, HVACAction]] = MappingProxyType(
    {
        "pre_dark_purge": HVACAction.FAN,
        "passive_exhaust_heating": HVACAction.HEATING,
        "passive_exhaust_dehumidifying": HVACAction.DRYING,
        "balanced_exhaust_drying_vs_heat": HVACAction.DRYING,
        "balanced_exhaust_drying_vs_cold": HVACAction.DRYING,
        "mold_guard_purge": HVACAction.DRYING,
    }
)

_EXHAUST_IDLE_REASONS: Final[frozenset[str]] = frozenset(
    {
        "odor_baseline",
        "retain_heat_or_moisture",
        "paused_tending",
        "standby",
        "idle",
    }
)


def _finite_float_or_none(raw: object) -> float | None:
    """Return a finite ``float`` without ``-0.0``, or ``None`` for invalid/non-finite telemetry."""
    val = strict_finite_float(raw)
    return None if val is None else val + 0.0


def _clamped_option_float(raw: object, default: float, bound: TuningBound) -> float:
    """Parse an option float with ``default`` fallback and clamp to ``bound``."""
    parsed = _safe_float(raw, default)
    return min(bound.maximum, max(bound.minimum, parsed)) + 0.0


def _snap_to_half_step(value: float, bound: TuningBound) -> float:
    """Clamp ``value`` into ``bound`` and snap to ``0.5 °C`` increments without ``-0.0``."""
    clamped = min(bound.maximum, max(bound.minimum, value))
    snapped = round(round(clamped * 2.0) / 2.0, 1)
    return min(bound.maximum, max(bound.minimum, snapped)) + 0.0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up the growbox ClimateEntity."""
    del hass
    async_add_entities([KrautControlClimateEntity(entry.runtime_data.coordinator)])


class KrautControlClimateEntity(KrautControlEntity, ClimateEntity):
    """Growbox climate overview mapping setpoint edits to phase offsets or manual targets (ADR-16).

    Maps thermostat setpoint edits to temporary phase offsets in phase modes and directly
    to ``manual_target_temp_c`` in ``OperatingMode.MANUAL``.
    """

    _attr_translation_key = _ENTITY_KEY
    _attr_native_temperature_unit = UnitOfTemperature.CELSIUS
    _attr_hvac_modes = [HVACMode.AUTO, HVACMode.OFF]
    _attr_supported_features = (
        ClimateEntityFeature.TARGET_TEMPERATURE_RANGE
        | ClimateEntityFeature.TURN_ON
        | ClimateEntityFeature.TURN_OFF
    )
    _attr_min_temp = _MIN_TEMP_C
    _attr_max_temp = _MAX_TEMP_C
    _attr_target_temperature_step = _TARGET_TEMP_STEP_C

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, _ENTITY_KEY)

    def _is_scheduled_day_period(self, data: GrowboxCoordinatorData) -> bool:
        """Return True when the planned photoperiod window (ignoring inspection light) is day."""
        return self.coordinator.resolve_effective_photoperiod(
            data.snapshot.now_utc,
            data.snapshot.local_dt,
            cfg=data.snapshot.config,
            targets=data.snapshot.targets,
            counters=data.result.counters,
        ).window.is_lights_on

    def _resolve_targets_and_day(self) -> tuple[EffectivePhaseTargets, bool]:
        """Return active phase targets and planned day/night flag, supporting cold-boot fallback."""
        if (data := self.coordinator.data) is not None:
            return data.snapshot.targets, self._is_scheduled_day_period(data)
        targets = self.coordinator.effective_targets()
        is_day = self.coordinator.resolve_effective_photoperiod(targets=targets).window.is_lights_on
        return targets, is_day

    def _active_temp_band(self, data: GrowboxCoordinatorData | None = None) -> RangeBand | None:
        """Return the active day/night temperature corridor, or ``None`` when unavailable/off."""
        resolved = self.coordinator.data if data is None else data
        if resolved is None:
            return None
        targets = resolved.snapshot.targets
        if not targets.control_temperature:
            return None
        return (
            targets.day_temp_c if self._is_scheduled_day_period(resolved) else targets.night_temp_c
        )

    def _infer_inspection_exhaust_action(self, data: GrowboxCoordinatorData) -> HVACAction:
        """Infer passive exhaust HVAC demand while ``INSPECTION_LIGHT`` masks headline status."""
        exhaust_reasons = [
            c.reason_key
            for c in data.result.commands
            if c.role is ActuatorRole.EXHAUST_FAN and c.turn_on
        ]
        if not exhaust_reasons:
            return HVACAction.IDLE
        for reason in exhaust_reasons:
            if (mapped := _INSPECTION_EXHAUST_ACTIONS.get(reason)) is not None:
                return mapped
        band = self._active_temp_band(data)
        temp_c = _finite_float_or_none(data.snapshot.growbox.temperature_c)
        if (
            band is not None
            and temp_c is not None
            and temp_c > band.high
            and any(reason not in _EXHAUST_IDLE_REASONS for reason in exhaust_reasons)
        ):
            return HVACAction.COOLING
        return HVACAction.IDLE

    def _infer_inspection_hvac_action(self, data: GrowboxCoordinatorData) -> HVACAction:
        """Infer active HVAC demand in priority order during ``INSPECTION_LIGHT``."""
        # Inspection light overrides the headline status while climate control keeps running;
        # include short-cycle-guarded compressors so the action stays truthful during cooldowns.
        commands = data.result.commands
        for role, action in _INSPECTION_HVAC_ACTIONS:
            if any(
                c.role is role and (c.turn_on or c.reason_key == REASON_MIN_OFF_CYCLE_GUARD)
                for c in commands
            ):
                return action
        return self._infer_inspection_exhaust_action(data)

    @property
    def hvac_mode(self) -> HVACMode:
        """Return ``AUTO`` for active control (Autopilot/Manual), and ``OFF`` in Standby/Advisor."""
        if self.coordinator.stored_state.operating_mode.is_active_control:
            return HVACMode.AUTO
        return HVACMode.OFF

    @property
    def hvac_action(self) -> HVACAction | None:
        """Map ``ControllerStatus`` and active commands to Home Assistant ``HVACAction``."""
        if not self.coordinator.stored_state.operating_mode.is_active_control:
            return HVACAction.OFF
        if (data := self.coordinator.data) is None:
            return None
        status = data.result.status
        if (mapped := _STATUS_TO_HVAC_ACTION.get(status)) is not None:
            return mapped
        if status is ControllerStatus.INSPECTION_LIGHT:
            return self._infer_inspection_hvac_action(data)
        return HVACAction.IDLE

    @property
    def native_current_temperature(self) -> float | None:
        """Return fused canopy temperature, or ``None`` before the first tick or on bad data."""
        if (data := self.coordinator.data) is None:
            return None
        return _finite_float_or_none(data.snapshot.growbox.temperature_c)

    @property
    def current_humidity(self) -> float | None:
        """Return fused canopy relative humidity, or ``None`` before the first tick or on bad data."""
        if (data := self.coordinator.data) is None:
            return None
        return _finite_float_or_none(data.snapshot.growbox.relative_humidity_pct)

    @property
    def native_target_temperature_low(self) -> float | None:
        """Return lower bound of the active temperature corridor, or ``None`` when unavailable/off."""
        band = self._active_temp_band()
        return band.low if band is not None else None

    @property
    def native_target_temperature_high(self) -> float | None:
        """Return upper bound of the active temperature corridor, or ``None`` when unavailable/off."""
        band = self._active_temp_band()
        return band.high if band is not None else None

    def _parse_hvac_mode(self, raw: object) -> HVACMode:
        """Validate a requested HVAC mode against the supported ``AUTO`` / ``OFF`` set."""
        if isinstance(raw, str):
            if raw == HVACMode.OFF:
                return HVACMode.OFF
            if raw == HVACMode.AUTO:
                return HVACMode.AUTO
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_hvac_mode",
            translation_placeholders={
                "growbox": self.coordinator.growbox_display_name(),
                "hvac_mode": str(raw),
            },
        )

    async def async_set_hvac_mode(self, hvac_mode: HVACMode) -> None:
        """Switch between Standby (``OFF``) and Autopilot (``AUTO``)."""
        resolved = self._parse_hvac_mode(hvac_mode)
        target_mode = OperatingMode.STANDBY if resolved is HVACMode.OFF else OperatingMode.AUTOPILOT
        await self.coordinator.async_set_operating_mode(target_mode)

    async def async_turn_on(self) -> None:
        """Engage Autopilot mode."""
        await self.async_set_hvac_mode(HVACMode.AUTO)

    async def async_turn_off(self) -> None:
        """Enter Standby mode."""
        await self.async_set_hvac_mode(HVACMode.OFF)

    def _parse_finite_temp(self, raw: object) -> float:
        val = strict_finite_float(raw)
        if val is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_temperature_range",
                translation_placeholders={"growbox": self.coordinator.growbox_display_name()},
            )
        return val

    def _extract_desired_midpoint(
        self,
        kwargs: Mapping[str, object],
        band: RangeBand,
    ) -> float:
        """Compute desired corridor midpoint from validated temperature kwargs."""
        has_low = ClimateServiceArgument.TARGET_TEMP_LOW in kwargs
        has_high = ClimateServiceArgument.TARGET_TEMP_HIGH in kwargs
        if has_low and has_high:
            low = self._parse_finite_temp(kwargs[ClimateServiceArgument.TARGET_TEMP_LOW])
            high = self._parse_finite_temp(kwargs[ClimateServiceArgument.TARGET_TEMP_HIGH])
            if low > high:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="invalid_temperature_range",
                    translation_placeholders={"growbox": self.coordinator.growbox_display_name()},
                )
            # Average via halves so extreme finite inputs cannot overflow to inf.
            return low / 2.0 + high / 2.0
        if has_low:
            low = self._parse_finite_temp(kwargs[ClimateServiceArgument.TARGET_TEMP_LOW])
            return band.midpoint + (low - band.low)
        if has_high:
            high = self._parse_finite_temp(kwargs[ClimateServiceArgument.TARGET_TEMP_HIGH])
            return band.midpoint + (high - band.high)
        return self._parse_finite_temp(kwargs[ATTR_TEMPERATURE])

    async def _async_apply_desired_midpoint(
        self,
        desired_mid: float,
        *,
        band: RangeBand,
        is_day: bool,
        is_manual: bool,
    ) -> None:
        """Persist a requested temperature midpoint as manual target or phase offset."""
        options = self.coordinator.entry.options
        if is_manual:
            night_drop = _clamped_option_float(
                options.get(OPT_MANUAL_NIGHT_TEMP_DROP_C),
                DEFAULT_MANUAL_NIGHT_TEMP_DROP_C,
                TUNING_BOUNDS[OPT_MANUAL_NIGHT_TEMP_DROP_C],
            )
            desired_day = desired_mid if is_day else desired_mid + night_drop
            snapped = _snap_to_half_step(desired_day, TUNING_BOUNDS[OPT_MANUAL_TARGET_TEMP_C])
            await self.coordinator.async_update_option_value(OPT_MANUAL_TARGET_TEMP_C, snapped)
            return

        opt_key = OPT_DAY_TEMP_OFFSET_C if is_day else OPT_NIGHT_TEMP_OFFSET_C
        offset_bound = TUNING_BOUNDS[opt_key]
        current_offset = _clamped_option_float(options.get(opt_key), 0.0, offset_bound)
        # Recover unshifted phase midpoint; single-bound edits shift the fixed-width corridor.
        base_mid = band.midpoint - current_offset
        snapped_offset = _snap_to_half_step(desired_mid - base_mid, offset_bound)
        await self.coordinator.async_update_option_value(opt_key, snapped_offset)

    async def _async_apply_requested_hvac_mode(self, hvac_mode: HVACMode) -> None:
        """Apply optional ``hvac_mode`` bundled with ``set_temperature`` without leaving Manual."""
        current_mode = self.coordinator.stored_state.operating_mode
        if hvac_mode is HVACMode.OFF:
            if current_mode is not OperatingMode.STANDBY:
                await self.coordinator.async_set_operating_mode(OperatingMode.STANDBY)
            return
        if not current_mode.is_active_control:
            await self.coordinator.async_set_operating_mode(OperatingMode.AUTOPILOT)

    async def async_set_temperature(self, **kwargs: Any) -> None:
        """Synchronize thermostat adjustments with manual target temp or phase offsets."""
        raw_hvac_mode: object = kwargs.get(ClimateServiceArgument.HVAC_MODE)
        requested_hvac_mode = (
            self._parse_hvac_mode(raw_hvac_mode) if raw_hvac_mode is not None else None
        )

        if any(key in kwargs for key in _TEMP_KWARG_KEYS):
            targets, is_day = self._resolve_targets_and_day()
            is_manual = self.coordinator.stored_state.operating_mode is OperatingMode.MANUAL
            if is_manual and not targets.control_temperature:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="manual_temperature_control_disabled",
                    translation_placeholders={"growbox": self.coordinator.growbox_display_name()},
                )
            band = targets.day_temp_c if is_day else targets.night_temp_c
            desired_mid = self._extract_desired_midpoint(kwargs, band)
            await self._async_apply_desired_midpoint(
                desired_mid,
                band=band,
                is_day=is_day,
                is_manual=is_manual,
            )

        if requested_hvac_mode is not None:
            await self._async_apply_requested_hvac_mode(requested_hvac_mode)
