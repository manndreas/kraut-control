"""Capability-driven sensor entities (including ENUM status & TIMESTAMP timers)."""

# pyright: reportIncompatibleVariableOverride=false
from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfEnergy,
    UnitOfPressure,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_EXHAUST_FAN,
    CONF_GROW_LIGHT,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    DEFAULT_CARBON_FILTER_INSTALLED,
)
from .coordinator import GrowboxCoordinatorData, KrautControlCoordinator
from .engine import ControllerStatus
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class KrautControlSensorDescription(SensorEntityDescription):
    """Declarative capability-gated sensor description."""

    value_fn: Callable[[GrowboxCoordinatorData], float | int | str | datetime | None]
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True
    extra_attrs_fn: Callable[[GrowboxCoordinatorData], Mapping[str, Any]] | None = None


def _manual_hold_max_until(data: GrowboxCoordinatorData) -> datetime | None:
    holds = [
        a.manual_hold_until
        for a in data.snapshot.actuators
        if a.manual_hold_until is not None and a.manual_hold_until > data.snapshot.now_utc
    ]
    return max(holds) if holds else None


def _days_since(start: datetime | None, now: datetime) -> int:
    if start is None:
        return 1
    return max(1, int((now - start).total_seconds() // 86400) + 1)


def _has_light_or_ppfd(coord: KrautControlCoordinator) -> bool:
    return bool(coord.entry.data.get(CONF_GROW_LIGHT) or coord.entry.options.get(CONF_PPFD_SENSOR))


def _has_akf(coord: KrautControlCoordinator) -> bool:
    return bool(coord.entry.data.get(CONF_EXHAUST_FAN)) and bool(
        coord.entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )


def _has_power_telemetry(coord: KrautControlCoordinator) -> bool:
    return bool(
        coord.entry.options.get(CONF_POWER_SENSOR) or coord.entry.data.get("exhaust_power_sensor")
    )


GROWBOX_SENSOR_DESCRIPTIONS: tuple[KrautControlSensorDescription, ...] = (
    # Primary headline ENUM status (zero decimal churn in Recorder!)
    KrautControlSensorDescription(
        key="status",
        translation_key="status",
        device_class=SensorDeviceClass.ENUM,
        options=[s.value for s in ControllerStatus],
        value_fn=lambda d: d.result.status.value,
        extra_attrs_fn=lambda d: {
            "reason_key": d.result.reason_key,
            "active_priority": d.result.active_priority.name,
            "advisor_recommendation": d.result.advisor_recommendation,
        },
    ),
    # Primary live Leaf VPD
    KrautControlSensorDescription(
        key="leaf_vpd",
        translation_key="leaf_vpd",
        device_class=SensorDeviceClass.PRESSURE,
        native_unit_of_measurement=UnitOfPressure.KPA,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=lambda d: (
            d.result.growbox_metrics.leaf_vpd_kpa if d.result.growbox_metrics is not None else None
        ),
    ),
    # Fused canopy temperature & humidity
    KrautControlSensorDescription(
        key="canopy_temperature",
        translation_key="canopy_temperature",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: d.snapshot.growbox.temperature_c,
    ),
    KrautControlSensorDescription(
        key="canopy_humidity",
        translation_key="canopy_humidity",
        device_class=SensorDeviceClass.HUMIDITY,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: d.snapshot.growbox.relative_humidity_pct,
    ),
    # Recorder-clean TIMESTAMP countdowns (zero per-minute DB writes)
    KrautControlSensorDescription(
        key="maintenance_pause_ends_at",
        translation_key="maintenance_pause_ends_at",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: d.snapshot.maintenance_pause_until,
    ),
    KrautControlSensorDescription(
        key="manual_hold_ends_at",
        translation_key="manual_hold_ends_at",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=_manual_hold_max_until,
    ),
    # Run & phase day counters + diagnostics
    KrautControlSensorDescription(
        key="phase_day",
        translation_key="phase_day",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: _days_since(d.result.counters.phase_started_at, d.snapshot.now_utc),
    ),
    KrautControlSensorDescription(
        key="run_day",
        translation_key="run_day",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: _days_since(d.result.counters.run_started_at, d.snapshot.now_utc),
    ),
    KrautControlSensorDescription(
        key="dew_point",
        translation_key="dew_point",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=lambda d: (
            d.result.growbox_metrics.dew_point_c if d.result.growbox_metrics is not None else None
        ),
    ),
    KrautControlSensorDescription(
        key="absolute_humidity",
        translation_key="absolute_humidity",
        native_unit_of_measurement="g/m³",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        suggested_display_precision=2,
        value_fn=lambda d: (
            d.result.growbox_metrics.absolute_humidity_g_m3
            if d.result.growbox_metrics is not None
            else None
        ),
    ),
    KrautControlSensorDescription(
        key="dew_point_spread",
        translation_key="dew_point_spread",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        suggested_display_precision=1,
        value_fn=lambda d: (
            d.result.growbox_metrics.leaf_dew_point_spread_c
            if d.result.growbox_metrics is not None
            else None
        ),
    ),
    KrautControlSensorDescription(
        key="stability_score",
        translation_key="stability_score",
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=lambda d: d.result.counters.stability_score_ema,
    ),
    # Capability-gated DLI, AKF wear, and run energy
    KrautControlSensorDescription(
        key="daily_light_integral",
        translation_key="daily_light_integral",
        native_unit_of_measurement="mol/m²/d",
        state_class=SensorStateClass.TOTAL,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        capability_fn=_has_light_or_ppfd,
        value_fn=lambda d: d.result.counters.accumulated_dli_mol_m2_d,
    ),
    KrautControlSensorDescription(
        key="carbon_filter_wear_hours",
        translation_key="carbon_filter_wear_hours",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.HOURS,
        state_class=SensorStateClass.TOTAL_INCREASING,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        suggested_display_precision=1,
        capability_fn=_has_akf,
        value_fn=lambda d: d.result.counters.carbon_filter_wear_hours,
    ),
    KrautControlSensorDescription(
        key="run_energy",
        translation_key="run_energy",
        device_class=SensorDeviceClass.ENERGY,
        native_unit_of_measurement=UnitOfEnergy.KILO_WATT_HOUR,
        state_class=SensorStateClass.TOTAL_INCREASING,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        capability_fn=_has_power_telemetry,
        value_fn=lambda d: d.result.counters.energy_kwh_current_run,
    ),
)

LUNG_ROOM_ABSOLUTE_HUMIDITY_DESCRIPTION = KrautControlSensorDescription(
    key="lung_room_absolute_humidity",
    translation_key="lung_room_absolute_humidity",
    native_unit_of_measurement="g/m³",
    state_class=SensorStateClass.MEASUREMENT,
    entity_category=EntityCategory.DIAGNOSTIC,
    suggested_display_precision=2,
    value_fn=lambda d: (
        d.result.lung_room_metrics.absolute_humidity_g_m3
        if d.result.lung_room_metrics is not None
        else None
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up capability-gated KrautControl sensors for growbox and subentries."""
    del hass
    coordinator = entry.runtime_data.coordinator

    tent_entities = [
        KrautControlSensor(coordinator, desc)
        for desc in GROWBOX_SENSOR_DESCRIPTIONS
        if desc.capability_fn(coordinator)
    ]
    async_add_entities(tent_entities)

    if (lung_sub := coordinator.lung_room_subentry) is not None:
        async_add_entities(
            [
                KrautControlSensor(
                    coordinator,
                    LUNG_ROOM_ABSOLUTE_HUMIDITY_DESCRIPTION,
                    subentry=lung_sub,
                    subentry_model="Coupled Lung Room",
                )
            ],
            config_subentry_id=lung_sub.subentry_id,
        )

    for jar_sub in coordinator.curing_container_subentries:
        async_add_entities(
            [KrautControlCuringJarHumiditySensor(coordinator, jar_sub)],
            config_subentry_id=jar_sub.subentry_id,
        )


class KrautControlSensor(KrautControlEntity, SensorEntity):
    """Standard declarative sensor backed by ``KrautControlCoordinator``."""

    entity_description: KrautControlSensorDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSensorDescription,
        *,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = "KrautControl Module",
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=subentry_model,
        )
        self.entity_description = description

    @property
    def native_value(self) -> float | int | str | datetime | None:
        """Return the current sensor measurement."""
        return self.entity_description.value_fn(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> Mapping[str, Any] | None:
        """Return optional structured status attributes."""
        if self.entity_description.extra_attrs_fn is None:
            return None
        return self.entity_description.extra_attrs_fn(self.coordinator.data)


class KrautControlCuringJarHumiditySensor(KrautControlEntity, SensorEntity):
    """Live relative-humidity telemetry for a BLE curing jar / Grove Bag subentry."""

    _attr_translation_key = "curing_jar_humidity"
    _attr_device_class = SensorDeviceClass.HUMIDITY
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_suggested_display_precision = 1

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "curing_jar_humidity",
            subentry=subentry,
            subentry_model="Curing Container Monitor",
        )
        self._subentry_id = subentry.subentry_id

    @property
    def native_value(self) -> float | None:
        """Return the observed curing container humidity."""
        for jar in self.coordinator.data.snapshot.curing_containers:
            if jar.container_id == self._subentry_id:
                return jar.humidity_pct
        return None
