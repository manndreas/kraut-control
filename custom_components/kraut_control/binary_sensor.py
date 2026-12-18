"""Diagnostic and safety binary sensors for KrautControl."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
    BinarySensorEntityDescription,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import MATCH_ALL, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import (
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)
from .coordinator import GrowboxCoordinatorData, KrautControlCoordinator
from .entity import KrautControlEntity
from .i18n import normalize_language, t_or
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0


def _format_mold_alert_detail(
    *,
    lang: str,
    rh_pct: float,
    max_rh_pct: float,
    condensation_risk: bool,
    dew_point_spread_c: float,
    min_dew_point_spread_c: float,
) -> str:
    parts: list[str] = []
    if rh_pct > max_rh_pct:
        parts.append(
            t_or(
                lang,
                "status_card.alert_detail_rh_ceiling",
                "{rh}% RH > max {max}%",
            ).format(rh=f"{rh_pct:.1f}", max=f"{max_rh_pct:.0f}")
        )
    if condensation_risk:
        parts.append(
            t_or(
                lang,
                "status_card.alert_detail_dew_spread",
                "Dew-point spread {spread} °C < {min} °C",
            ).format(spread=f"{dew_point_spread_c:.1f}", min=f"{min_dew_point_spread_c:.1f}")
        )
    return " · ".join(parts)


def _condensation_risk_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    data = coord.data
    m = data.result.growbox_metrics
    if m is None:
        return {}
    lang = normalize_language(getattr(coord.hass.config, "language", "en"))
    max_rh = data.snapshot.targets.effective_max_rh_pct
    min_spread = data.snapshot.targets.min_dew_point_spread_c
    return {
        "detail": _format_mold_alert_detail(
            lang=lang,
            rh_pct=m.relative_humidity_pct,
            max_rh_pct=max_rh,
            condensation_risk=m.condensation_risk,
            dew_point_spread_c=m.leaf_dew_point_spread_c,
            min_dew_point_spread_c=min_spread,
        ),
        "relative_humidity_pct": round(m.relative_humidity_pct, 1),
        "max_rh_pct": round(max_rh, 1),
        "dew_point_spread_c": round(m.leaf_dew_point_spread_c, 1),
    }


def _device_fault_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    data = coord.data
    lang = normalize_language(getattr(coord.hass.config, "language", "en"))
    reasons = list(data.device_fault_reasons)
    summary = ", ".join(t_or(lang, f"logbook.reasons.{reason}", reason) for reason in reasons)
    return {
        "fault_reasons": reasons,
        "fault_summary": summary,
        "affected_entities": list(data.device_fault_entities),
    }


@dataclass(frozen=True, kw_only=True)
class KrautControlBinarySensorDescription(BinarySensorEntityDescription):
    """Declarative binary sensor description."""

    is_on_fn: Callable[[GrowboxCoordinatorData], bool | None]
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True
    extra_attrs_fn: Callable[[KrautControlCoordinator], Mapping[str, Any]] | None = None


# Entity keys are matched by unique_id suffix in trigger.py/condition.py, and capability gates
# are mirrored in number.cleanup_orphaned_capability_entities.
GROWBOX_BINARY_SENSOR_DESCRIPTIONS: tuple[KrautControlBinarySensorDescription, ...] = (
    KrautControlBinarySensorDescription(
        key="condensation_risk",
        translation_key="condensation_risk",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=lambda d: (
            None
            if d.result.growbox_metrics is None
            else (
                d.result.growbox_metrics.condensation_risk
                or d.result.growbox_metrics.relative_humidity_pct
                > d.snapshot.targets.effective_max_rh_pct
            )
        ),
        extra_attrs_fn=_condensation_risk_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="dark_period_light_leak",
        translation_key="dark_period_light_leak",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        capability_fn=lambda c: bool(c.entry.options.get(CONF_TENT_DOOR_SENSOR)),
        is_on_fn=lambda d: any(
            ev.code == "flowering_dark_period_door_open" for ev in d.result.safety_events
        ),
    ),
    KrautControlBinarySensorDescription(
        key="sensor_degraded",
        translation_key="sensor_degraded",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=lambda d: d.sensor_degraded and not d.in_startup_grace,
    ),
    KrautControlBinarySensorDescription(
        key="device_fault",
        translation_key="device_fault",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=lambda d: not d.in_startup_grace and bool(d.device_fault_reasons),
        extra_attrs_fn=_device_fault_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="drying_equilibrium_ready",
        translation_key="drying_equilibrium_ready",
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=lambda d: d.result.drying_equilibrium_reached,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up KrautControl binary sensors."""
    del hass
    coordinator = entry.runtime_data.coordinator
    async_add_entities(
        [
            KrautControlBinarySensor(coordinator, desc)
            for desc in GROWBOX_BINARY_SENSOR_DESCRIPTIONS
            if desc.capability_fn(coordinator)
        ]
    )

    if (lung_sub := coordinator.lung_room_subentry) is not None:
        async_add_entities(
            [KrautControlLungRoomMoldRiskBinarySensor(coordinator, lung_sub)],
            config_subentry_id=lung_sub.subentry_id,
        )

    for jar_sub in coordinator.curing_container_subentries:
        async_add_entities(
            [KrautControlCuringBurpBinarySensor(coordinator, jar_sub)],
            config_subentry_id=jar_sub.subentry_id,
        )

    for irr_sub in coordinator.irrigation_zone_subentries:
        zone_bins: list[BinarySensorEntity] = [
            KrautControlIrrigationLockoutBinarySensor(coordinator, irr_sub)
        ]
        if any(
            irr_sub.data.get(k) for k in (CONF_EC_SENSOR, CONF_PH_SENSOR, CONF_WATER_TEMP_SENSOR)
        ):
            zone_bins.append(KrautControlIrrigationNutrientDriftBinarySensor(coordinator, irr_sub))
        async_add_entities(zone_bins, config_subentry_id=irr_sub.subentry_id)


class KrautControlBinarySensor(KrautControlEntity, BinarySensorEntity):
    """Growbox diagnostic binary sensor."""

    entity_description: KrautControlBinarySensorDescription
    # Keep volatile diagnostic attributes (e.g. fault lists) out of HA Recorder DB writes.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlBinarySensorDescription,
    ) -> None:
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def is_on(self) -> bool | None:
        """Return True when the diagnostic condition is active, or None if unknown."""
        return self.entity_description.is_on_fn(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> Mapping[str, Any] | None:
        """Return optional diagnostic attributes."""
        if self.entity_description.extra_attrs_fn is None:
            return None
        return self.entity_description.extra_attrs_fn(self.coordinator)


class KrautControlCuringBurpBinarySensor(KrautControlEntity, BinarySensorEntity):
    """Alert binary sensor indicating a curing jar exceeds ``burp_alert_rh_pct``."""

    _attr_translation_key = "curing_burp_needed"
    _attr_device_class = BinarySensorDeviceClass.PROBLEM

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "curing_burp_needed",
            subentry=subentry,
            subentry_model="Curing Container Monitor",
        )
        self._subentry_id = subentry.subentry_id

    @property
    def is_on(self) -> bool | None:
        """Return True when this jar requires burping, or None when humidity is unavailable."""
        for jar in self.coordinator.data.snapshot.curing_containers:
            if jar.container_id == self._subentry_id:
                if jar.humidity_pct is None:
                    return None
                return self._subentry_id in self.coordinator.data.result.curing_burp_container_ids
        return None


class KrautControlIrrigationLockoutBinarySensor(KrautControlEntity, BinarySensorEntity):
    """Safety alert indicating an irrigation zone is locked out by a watchdog."""

    _attr_translation_key = "irrigation_lockout"
    _attr_device_class = BinarySensorDeviceClass.PROBLEM

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "irrigation_lockout",
            subentry=subentry,
            subentry_model="Modular Irrigation Zone",
        )
        self._subentry_id = subentry.subentry_id

    @property
    def is_on(self) -> bool | None:
        """Return True when any of the 5 flood/hardware safety interlocks latched."""
        rt = self.coordinator.data.irrigation_zones.get(self._subentry_id)
        if rt is None:
            return None
        return rt.result.state.locked_status is not None


class KrautControlIrrigationNutrientDriftBinarySensor(KrautControlEntity, BinarySensorEntity):
    """Alert indicating reservoir EC, pH, or water temperature is out of range."""

    _attr_translation_key = "reservoir_nutrient_drift"
    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "reservoir_nutrient_drift",
            subentry=subentry,
            subentry_model="Modular Irrigation Zone",
        )
        self._subentry_id = subentry.subentry_id

    @property
    def is_on(self) -> bool | None:
        """Return True when reservoir EC, pH, or water temperature drifted out of bounds."""
        rt = self.coordinator.data.irrigation_zones.get(self._subentry_id)
        if rt is None:
            return None
        tel = rt.telemetry
        # Report unknown rather than False when all configured reservoir sensors are offline.
        if tel.ec_ms_cm is None and tel.ph is None and tel.water_temp_c is None:
            return None
        return rt.result.nutrient_drift_detected


class KrautControlLungRoomMoldRiskBinarySensor(KrautControlEntity, BinarySensorEntity):
    """Alert indicating the Coupled Lung Room exceeded its mold ceiling or dew-point margin."""

    _attr_translation_key = "lung_room_mold_risk"
    _attr_device_class = BinarySensorDeviceClass.PROBLEM

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "lung_room_mold_risk",
            subentry=subentry,
            subentry_model="Coupled Lung Room",
        )

    @property
    def is_on(self) -> bool | None:
        """Return True when room RH breaches effective max_room_rh_pct or condensation risk."""
        d = self.coordinator.data
        m = d.result.lung_room_metrics
        if m is None:
            return None
        max_rh = (
            d.room_arbitration.effective_max_room_rh_pct
            if d.room_arbitration is not None
            else d.snapshot.config.lung_room_max_rh_pct
        )
        return m.condensation_risk or (m.relative_humidity_pct > max_rh)

    @property
    def extra_state_attributes(self) -> Mapping[str, Any]:
        """Expose concise RH / dew-point margin detail for status-card alerts."""
        d = self.coordinator.data
        m = d.result.lung_room_metrics
        if m is None:
            return {}
        lang = normalize_language(getattr(self.coordinator.hass.config, "language", "en"))
        max_rh = (
            d.room_arbitration.effective_max_room_rh_pct
            if d.room_arbitration is not None
            else d.snapshot.config.lung_room_max_rh_pct
        )
        return {
            "detail": _format_mold_alert_detail(
                lang=lang,
                rh_pct=m.relative_humidity_pct,
                max_rh_pct=max_rh,
                condensation_risk=m.condensation_risk,
                dew_point_spread_c=m.leaf_dew_point_spread_c,
                min_dew_point_spread_c=d.snapshot.targets.min_dew_point_spread_c,
            ),
            "relative_humidity_pct": round(m.relative_humidity_pct, 1),
            "max_rh_pct": round(max_rh, 1),
        }
