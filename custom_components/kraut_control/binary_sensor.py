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
from homeassistant.util import dt as dt_util

from .bindings import has_role_binding
from .coercion import days_since as _days_since
from .const import (
    CONF_EC_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_PH_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)
from .coordinator import GrowboxCoordinatorData, KrautControlCoordinator
from .coordinator.read_models import (
    assess_growbox_mold,
    assess_lung_room_mold,
    device_fault_active,
    entry_genetics,
    is_harvest_slot_open_one_shot,
    light_leak_codes,
    reservoir_drift_state,
    sensor_degraded_active,
)
from .engine import PLAN_PHASES, ActuatorRole, is_phase_plan_due, resolve_phase_plan_days
from .entity import KrautControlEntity
from .i18n import format_action_hint, format_mold_alert_detail, normalize_language, t_or
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0
_format_mold_alert_detail = format_mold_alert_detail


def _condensation_risk_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    mold = assess_growbox_mold(coord.data)
    if mold is None:
        return {}
    lang = normalize_language(getattr(coord.hass.config, "language", "en"))
    return {
        "detail": _format_mold_alert_detail(
            lang=lang,
            rh_pct=mold.rh_pct,
            max_rh_pct=mold.max_rh_pct,
            condensation_risk=mold.condensation_risk,
            dew_point_spread_c=mold.dew_point_spread_c,
            min_dew_point_spread_c=mold.min_dew_point_spread_c,
        ),
        "relative_humidity_pct": round(mold.rh_pct, 1),
        "max_rh_pct": round(mold.max_rh_pct, 1),
        "dew_point_spread_c": round(mold.dew_point_spread_c, 1),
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


def _actuator_at_capacity_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    states = dict(coord.data.result.capacity_states)
    return {
        "at_capacity_roles": [role for role, state in states.items() if state == "at_capacity"],
        "capacity_states": states,
    }


def _action_hint_active_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    lang = normalize_language(getattr(coord.hass.config, "language", "en"))
    hints = [format_action_hint(hint, lang=lang) for hint in coord.data.result.action_hints]
    return {
        "hint_codes": [h["code"] for h in hints],
        "active_hints": hints,
    }


def _phase_plan_due_state(coord: KrautControlCoordinator) -> tuple[bool, int, int | None]:
    state = coord.stored_state
    now_utc = coord.data.snapshot.now_utc
    phase_day = _days_since(coord.data.result.counters.phase_started_at, now_utc)
    genetics = entry_genetics(
        state.current_run_metadata.genetics_type or coord.entry.data.get(CONF_GENETICS_TYPE)
    )
    due, planned = is_phase_plan_due(
        active_phase=state.active_phase,
        phase_day=phase_day,
        genetics=genetics,
        custom_plan=state.current_run_phase_plan,
    )
    return due, phase_day, planned


def _phase_plan_due_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    state = coord.stored_state
    due, phase_day, planned = _phase_plan_due_state(coord)
    genetics = entry_genetics(
        state.current_run_metadata.genetics_type or coord.entry.data.get(CONF_GENETICS_TYPE)
    )
    resolved = resolve_phase_plan_days(genetics, state.current_run_phase_plan)
    return {
        "active_phase": state.active_phase.value,
        "phase_day": phase_day,
        "planned_days": planned,
        "overdue_days": max(0, phase_day - planned) if (due and planned is not None) else 0,
        "phase_plan": {p.value: resolved[p] for p in PLAN_PHASES},
    }


def _harvest_slot_open_state(coord: KrautControlCoordinator) -> bool:
    now_utc = coord.data.snapshot.now_utc
    local_dt = coord.data.snapshot.local_dt or dt_util.as_local(now_utc)
    is_open, _ = is_harvest_slot_open_one_shot(coord, now_utc=now_utc, local_dt=local_dt)
    return is_open


def _harvest_slot_open_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    now_utc = coord.data.snapshot.now_utc
    local_dt = coord.data.snapshot.local_dt or dt_util.as_local(now_utc)
    _, ev = is_harvest_slot_open_one_shot(coord, now_utc=now_utc, local_dt=local_dt)
    return {
        "harvest_ready_marked": ev.harvest_ready_marked,
        "harvest_slot_preference": ev.slot_window.preference,
        "slot_start_utc": (
            ev.slot_window.window_start_utc.isoformat()
            if ev.slot_window.window_start_utc is not None
            else None
        ),
        "slot_end_utc": (
            ev.slot_window.window_end_utc.isoformat()
            if ev.slot_window.window_end_utc is not None
            else None
        ),
        "reference_basis": ev.reference_basis,
        "current_day": ev.current_day,
        "window_start_day": ev.window_start_day,
        "window_end_day": ev.window_end_day,
        "expected_harvest_day": ev.expected_harvest_day,
    }


def _lung_room_mold_risk_attributes(
    coord: KrautControlCoordinator, _subentry_id: str
) -> Mapping[str, Any]:
    mold = assess_lung_room_mold(coord.data)
    if mold is None:
        return {}
    lang = normalize_language(getattr(coord.hass.config, "language", "en"))
    return {
        "detail": _format_mold_alert_detail(
            lang=lang,
            rh_pct=mold.rh_pct,
            max_rh_pct=mold.max_rh_pct,
            condensation_risk=mold.condensation_risk,
            dew_point_spread_c=mold.dew_point_spread_c,
            min_dew_point_spread_c=mold.min_dew_point_spread_c,
        ),
        "relative_humidity_pct": round(mold.rh_pct, 1),
        "max_rh_pct": round(mold.max_rh_pct, 1),
    }


def _curing_burp_is_on(data: GrowboxCoordinatorData, subentry_id: str) -> bool | None:
    for jar in data.snapshot.curing_containers:
        if jar.container_id == subentry_id:
            if jar.humidity_pct is None:
                return None
            return subentry_id in data.result.curing_burp_container_ids
    return None


def _irrigation_lockout_is_on(data: GrowboxCoordinatorData, subentry_id: str) -> bool | None:
    rt = data.irrigation_zones.get(subentry_id)
    if rt is None:
        return None
    return rt.result.state.locked_status is not None


def _irrigation_drift_is_on(data: GrowboxCoordinatorData, subentry_id: str) -> bool | None:
    rt = data.irrigation_zones.get(subentry_id)
    if rt is None:
        return None
    return reservoir_drift_state(rt)


def _lung_room_mold_is_on(data: GrowboxCoordinatorData, _subentry_id: str) -> bool | None:
    mold = assess_lung_room_mold(data)
    return mold.at_risk if mold is not None else None


@dataclass(frozen=True, kw_only=True)
class KrautControlBinarySensorDescription(BinarySensorEntityDescription):
    """Declarative binary sensor description."""

    is_on_fn: Callable[[GrowboxCoordinatorData], bool | None]
    coord_is_on_fn: Callable[[KrautControlCoordinator], bool | None] | None = None
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True
    extra_attrs_fn: Callable[[KrautControlCoordinator], Mapping[str, Any]] | None = None


@dataclass(frozen=True, kw_only=True)
class KrautControlSubentryBinarySensorDescription(BinarySensorEntityDescription):
    """Declarative subentry-scoped binary sensor description."""

    subentry_model: str
    is_on_fn: Callable[[GrowboxCoordinatorData, str], bool | None]
    extra_attrs_fn: Callable[[KrautControlCoordinator, str], Mapping[str, Any]] | None = None


# Entity keys are matched by unique_id suffix in trigger.py/condition.py, and capability gates
# drive number.cleanup_orphaned_capability_entities (derived from these descriptions).
GROWBOX_BINARY_SENSOR_DESCRIPTIONS: tuple[KrautControlBinarySensorDescription, ...] = (
    KrautControlBinarySensorDescription(
        key="condensation_risk",
        translation_key="condensation_risk",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=lambda d: m.at_risk if (m := assess_growbox_mold(d)) is not None else None,
        extra_attrs_fn=_condensation_risk_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="dark_period_light_leak",
        translation_key="dark_period_light_leak",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        capability_fn=lambda c: bool(
            c.entry.options.get(CONF_TENT_DOOR_SENSOR)
            or has_role_binding(c.entry.data, ActuatorRole.GROW_LIGHT)
        ),
        is_on_fn=lambda d: bool(light_leak_codes(d)),
    ),
    KrautControlBinarySensorDescription(
        key="sensor_degraded",
        translation_key="sensor_degraded",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=sensor_degraded_active,
    ),
    KrautControlBinarySensorDescription(
        key="device_fault",
        translation_key="device_fault",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=device_fault_active,
        extra_attrs_fn=_device_fault_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="drying_equilibrium_ready",
        translation_key="drying_equilibrium_ready",
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=lambda d: d.result.drying_equilibrium_reached,
    ),
    KrautControlBinarySensorDescription(
        key="actuator_at_capacity",
        translation_key="actuator_at_capacity",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        is_on_fn=lambda d: any(state == "at_capacity" for _, state in d.result.capacity_states),
        extra_attrs_fn=_actuator_at_capacity_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="action_hint_active",
        translation_key="action_hint_active",
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        is_on_fn=lambda d: bool(d.result.action_hints),
        extra_attrs_fn=_action_hint_active_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="phase_plan_due",
        translation_key="phase_plan_due",
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        is_on_fn=lambda _d: False,
        coord_is_on_fn=lambda c: _phase_plan_due_state(c)[0],
        extra_attrs_fn=_phase_plan_due_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="harvest_slot_open",
        translation_key="harvest_slot_open",
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        is_on_fn=lambda _d: False,
        coord_is_on_fn=_harvest_slot_open_state,
        extra_attrs_fn=_harvest_slot_open_attributes,
    ),
)

LUNG_ROOM_MOLD_RISK_DESCRIPTION = KrautControlSubentryBinarySensorDescription(
    key="lung_room_mold_risk",
    translation_key="lung_room_mold_risk",
    device_class=BinarySensorDeviceClass.PROBLEM,
    subentry_model="Coupled Lung Room",
    is_on_fn=_lung_room_mold_is_on,
    extra_attrs_fn=_lung_room_mold_risk_attributes,
)

CURING_BURP_DESCRIPTION = KrautControlSubentryBinarySensorDescription(
    key="curing_burp_needed",
    translation_key="curing_burp_needed",
    device_class=BinarySensorDeviceClass.PROBLEM,
    subentry_model="Curing Container Monitor",
    is_on_fn=_curing_burp_is_on,
)

IRRIGATION_LOCKOUT_DESCRIPTION = KrautControlSubentryBinarySensorDescription(
    key="irrigation_lockout",
    translation_key="irrigation_lockout",
    device_class=BinarySensorDeviceClass.PROBLEM,
    subentry_model="Modular Irrigation Zone",
    is_on_fn=_irrigation_lockout_is_on,
)

IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION = KrautControlSubentryBinarySensorDescription(
    key="reservoir_nutrient_drift",
    translation_key="reservoir_nutrient_drift",
    device_class=BinarySensorDeviceClass.PROBLEM,
    entity_category=EntityCategory.DIAGNOSTIC,
    subentry_model="Modular Irrigation Zone",
    is_on_fn=_irrigation_drift_is_on,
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
            [KrautControlSubentryBinarySensor(coordinator, CURING_BURP_DESCRIPTION, jar_sub)],
            config_subentry_id=jar_sub.subentry_id,
        )

    for irr_sub in coordinator.irrigation_zone_subentries:
        zone_bins: list[BinarySensorEntity] = [
            KrautControlSubentryBinarySensor(coordinator, IRRIGATION_LOCKOUT_DESCRIPTION, irr_sub)
        ]
        if any(
            irr_sub.data.get(k) for k in (CONF_EC_SENSOR, CONF_PH_SENSOR, CONF_WATER_TEMP_SENSOR)
        ):
            zone_bins.append(
                KrautControlSubentryBinarySensor(
                    coordinator, IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION, irr_sub
                )
            )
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
        if self.entity_description.coord_is_on_fn is not None:
            return self.entity_description.coord_is_on_fn(self.coordinator)
        return self.entity_description.is_on_fn(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> Mapping[str, Any] | None:
        """Return optional diagnostic attributes."""
        if self.entity_description.extra_attrs_fn is None:
            return None
        return self.entity_description.extra_attrs_fn(self.coordinator)


class KrautControlSubentryBinarySensor(KrautControlEntity, BinarySensorEntity):
    """Subentry-scoped safety or diagnostic binary sensor driven by a description."""

    entity_description: KrautControlSubentryBinarySensorDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSubentryBinarySensorDescription,
        subentry: ConfigSubentry,
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=description.subentry_model,
        )
        self.entity_description = description
        self._subentry_id = subentry.subentry_id

    @property
    def is_on(self) -> bool | None:
        """Return True when the subentry condition is active, or None if unknown."""
        return self.entity_description.is_on_fn(self.coordinator.data, self._subentry_id)

    @property
    def extra_state_attributes(self) -> Mapping[str, Any] | None:
        """Return optional subentry diagnostic attributes."""
        if self.entity_description.extra_attrs_fn is None:
            return None
        return self.entity_description.extra_attrs_fn(self.coordinator, self._subentry_id)


class KrautControlLungRoomMoldRiskBinarySensor(KrautControlSubentryBinarySensor):
    """Alert indicating the Coupled Lung Room exceeded its mold ceiling or dew-point margin."""

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(coordinator, LUNG_ROOM_MOLD_RISK_DESCRIPTION, subentry)
