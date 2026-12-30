"""Diagnostic and safety binary sensors for KrautControl."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Final

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
    BinarySensorEntityDescription,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import MATCH_ALL, EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .bindings import has_role_binding
from .coercion import dt_to_iso, ensure_utc, opt_str, strict_finite_float
from .const import (
    CONF_EC_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_PH_SENSOR,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from .coordinator import (
    GrowboxCoordinatorData,
    KrautControlCoordinator,
    inspect_fire_shutdown_state,
)
from .coordinator.formatting import format_action_hint, format_mold_alert_detail
from .coordinator.read_models import (
    MoldAssessment,
    assess_growbox_mold,
    assess_lung_room_mold,
    device_fault_active,
    evaluate_phase_plan_status,
    is_harvest_slot_open_one_shot,
    light_leak_codes,
    reservoir_drift_state,
    sensor_degraded_active,
)
from .engine import ActuatorRole, HarvestReadinessEvaluation, LungRoomStatus
from .entity import KrautControlEntity
from .i18n import normalize_language, t_or
from .models import KrautControlConfigEntry
from .telemetry import _iter_entity_ids

__all__ = (
    "CURING_BURP_DESCRIPTION",
    "GROWBOX_BINARY_SENSOR_DESCRIPTIONS",
    "IRRIGATION_LOCKOUT_DESCRIPTION",
    "IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION",
    "LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION",
    "LUNG_ROOM_MOLD_RISK_DESCRIPTION",
    "PARALLEL_UPDATES",
    "KrautControlBinarySensor",
    "KrautControlBinarySensorDescription",
    "KrautControlSubentryBinarySensor",
    "KrautControlSubentryBinarySensorDescription",
    "async_setup_entry",
)

PARALLEL_UPDATES: Final = 0

_AT_CAPACITY_STATE: Final = "at_capacity"
_LUNG_ROOM_MODEL: Final = "Coupled Lung Room"
_CURING_CONTAINER_MODEL: Final = "Curing Container Monitor"
_IRRIGATION_ZONE_MODEL: Final = "Modular Irrigation Zone"
_UNSET_SIGNATURE: Final = object()
_RESERVOIR_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)


def _always_supported(_coord: KrautControlCoordinator) -> bool:
    """Default capability gate for unconditionally created growbox binary sensors."""
    return True


def _coordinator_language(coord: KrautControlCoordinator) -> str:
    """Resolve the normalized Home Assistant UI language for ``coord``."""
    return normalize_language(opt_str(getattr(coord.hass.config, "language", None)))


def _round_finite(value: object, *, decimals: int = 1) -> float | None:
    """Round a finite numeric value and canonicalize ``-0.0``, or return ``None``."""
    parsed = strict_finite_float(value)
    if parsed is None:
        return None
    return round(parsed, decimals) + 0.0


def _has_dark_period_light_leak_capability(coord: KrautControlCoordinator) -> bool:
    """Return True when a door sensor or grow-light binding can report dark-period leaks."""
    return opt_str(coord.entry.options.get(CONF_TENT_DOOR_SENSOR)) is not None or has_role_binding(
        coord.entry.data, ActuatorRole.GROW_LIGHT
    )


def _has_fire_detector_capability(coord: KrautControlCoordinator) -> bool:
    """Return True when growbox or coupled Lung Room binds at least one fire detector."""
    if _iter_entity_ids(coord.entry.options.get(CONF_FIRE_DETECTORS)):
        return True
    lung_sub = coord.lung_room_subentry
    return lung_sub is not None and bool(
        _iter_entity_ids(lung_sub.data.get(CONF_ROOM_FIRE_DETECTORS))
    )


def _fire_shutdown_is_on(coord: KrautControlCoordinator) -> bool | None:
    """Return True while P0 fire shutdown is latched or a bound fire detector is active."""
    if coord.data is None:
        return None
    return inspect_fire_shutdown_state(coord).active


def _fire_shutdown_attributes(coord: KrautControlCoordinator) -> dict[str, object] | None:
    """Build P0 fire shutdown diagnostic attributes for the growbox safety sensor."""
    if coord.data is None:
        return None
    inspection = inspect_fire_shutdown_state(coord)
    return {
        "triggered_at_utc": dt_to_iso(inspection.triggered_at_utc),
        "triggered_by_entities": list(inspection.triggered_by_entities),
        "active_alarm_entities": list(inspection.active_alarm_entities),
        "unavailable_detector_entities": list(inspection.unavailable_detector_entities),
        "origin_zone": inspection.origin_zone,
        "can_acknowledge": inspection.can_acknowledge,
    }


def _lung_room_fire_shutdown_is_on(data: GrowboxCoordinatorData, _subentry_id: str) -> bool:
    """Return True when the coupled Lung Room is in P0 fire shutdown."""
    if (
        data.room_arbitration is not None
        and data.room_arbitration.status is LungRoomStatus.EMERGENCY_FIRE_SHUTDOWN
    ):
        return True
    latch = data.result.fire_shutdown_latch
    return bool(latch is not None and latch.active)


def _lung_room_fire_shutdown_attributes(
    coord: KrautControlCoordinator,
    _subentry_id: str,
) -> dict[str, object] | None:
    """Build P0 fire shutdown diagnostic attributes for the Lung Room safety sensor."""
    if coord.data is None:
        return None
    inspection = inspect_fire_shutdown_state(coord)
    return {
        "triggered_at_utc": dt_to_iso(inspection.triggered_at_utc),
        "triggered_by_entities": list(inspection.triggered_by_entities),
        "active_alarm_entities": list(inspection.active_alarm_entities),
        "can_acknowledge": inspection.can_acknowledge,
    }


def _has_reservoir_sensor(subentry_data: Mapping[str, object]) -> bool:
    """Return True when an irrigation zone configures at least one reservoir sensor."""
    return any(opt_str(subentry_data.get(key)) is not None for key in _RESERVOIR_SENSOR_KEYS)


def _mold_risk_attributes(
    mold: MoldAssessment | None,
    *,
    lang: str,
    include_dew_point_spread: bool,
) -> dict[str, object]:
    """Build localized mold/condensation diagnostic attributes with finite rounding."""
    if mold is None:
        return {}
    attrs: dict[str, object] = {
        "detail": format_mold_alert_detail(
            lang=lang,
            rh_pct=mold.rh_pct,
            max_rh_pct=mold.max_rh_pct,
            condensation_risk=mold.condensation_risk,
            dew_point_spread_c=mold.dew_point_spread_c,
            min_dew_point_spread_c=mold.min_dew_point_spread_c,
        ),
        "relative_humidity_pct": _round_finite(mold.rh_pct),
        "max_rh_pct": _round_finite(mold.max_rh_pct),
    }
    if include_dew_point_spread:
        attrs["dew_point_spread_c"] = _round_finite(mold.dew_point_spread_c)
    return attrs


def _condensation_risk_is_on(data: GrowboxCoordinatorData) -> bool | None:
    """Return True when tent mold/condensation risk is active, or None without metrics."""
    mold = assess_growbox_mold(data)
    return mold.at_risk if mold is not None else None


def _condensation_risk_attributes(coord: KrautControlCoordinator) -> dict[str, object]:
    """Build localized tent mold/condensation diagnostic attributes."""
    if (data := coord.data) is None:
        return {}
    return _mold_risk_attributes(
        assess_growbox_mold(data),
        lang=_coordinator_language(coord),
        include_dew_point_spread=True,
    )


def _dark_period_light_leak_is_on(data: GrowboxCoordinatorData) -> bool:
    """Return True when dark-period light-leak safety events are active."""
    return bool(light_leak_codes(data))


def _device_fault_attributes(coord: KrautControlCoordinator) -> dict[str, object] | None:
    """Build localized device/sensor fault diagnostic attributes."""
    if (data := coord.data) is None:
        return None
    lang = _coordinator_language(coord)
    reasons = list(data.device_fault_reasons)
    summary = ", ".join(t_or(lang, f"logbook.reasons.{reason}", reason) for reason in reasons)
    return {
        "fault_reasons": reasons,
        "fault_summary": summary,
        "affected_entities": list(data.device_fault_entities),
    }


def _drying_equilibrium_ready_is_on(data: GrowboxCoordinatorData) -> bool:
    """Return True when the drying equilibrium readiness gate has been reached."""
    return bool(data.result.drying_equilibrium_reached)


def _actuator_at_capacity_is_on(data: GrowboxCoordinatorData) -> bool:
    """Return True when any tracked actuator role is currently saturated at capacity."""
    return any(state == _AT_CAPACITY_STATE for _, state in data.result.capacity_states)


def _actuator_at_capacity_attributes(
    coord: KrautControlCoordinator,
) -> dict[str, object] | None:
    """Build capacity-state breakdown attributes across tracked actuator roles."""
    if (data := coord.data) is None:
        return None
    states = dict(data.result.capacity_states)
    return {
        "at_capacity_roles": [
            role for role, state in states.items() if state == _AT_CAPACITY_STATE
        ],
        "capacity_states": states,
    }


def _action_hint_active_is_on(data: GrowboxCoordinatorData) -> bool:
    """Return True when at least one engine action hint is currently active."""
    return bool(data.result.action_hints)


def _action_hint_active_attributes(
    coord: KrautControlCoordinator,
) -> dict[str, object] | None:
    """Build localized active action-hint list and code summary attributes."""
    if (data := coord.data) is None:
        return None
    lang = _coordinator_language(coord)
    heat_wave = getattr(data.result, "heat_wave_advisory", None)
    hints = [
        format_action_hint(hint, lang=lang, heat_wave=heat_wave)
        for hint in data.result.action_hints
    ]
    return {
        "hint_codes": [hint["code"] for hint in hints],
        "active_hints": hints,
    }


def _phase_plan_due_is_on(coord: KrautControlCoordinator) -> bool | None:
    """Return True when the active phase has exceeded its planned duration."""
    if coord.data is None:
        return None
    return evaluate_phase_plan_status(coord).due


def _phase_plan_due_attributes(coord: KrautControlCoordinator) -> dict[str, object] | None:
    """Build phase-plan progress and overdue-day diagnostic attributes."""
    if coord.data is None:
        return None
    plan_status = evaluate_phase_plan_status(coord)
    return {
        "active_phase": coord.stored_state.active_phase.value,
        "phase_day": plan_status.phase_day,
        "planned_days": plan_status.planned_days,
        "overdue_days": plan_status.overdue_days,
        "phase_plan": plan_status.phase_plan_days,
    }


def _evaluate_harvest_slot(
    coord: KrautControlCoordinator,
) -> tuple[bool, HarvestReadinessEvaluation] | None:
    """Evaluate the one-shot harvest slot window using the latest snapshot timestamps."""
    if (data := coord.data) is None:
        return None
    now_utc = ensure_utc(data.snapshot.now_utc)
    local_dt = data.snapshot.local_dt or dt_util.as_local(now_utc)
    return is_harvest_slot_open_one_shot(coord, now_utc=now_utc, local_dt=local_dt)


def _harvest_slot_open_state(coord: KrautControlCoordinator) -> bool | None:
    """Return True while the latched one-shot advisory harvest slot window is open."""
    evaluated = _evaluate_harvest_slot(coord)
    return evaluated[0] if evaluated is not None else None


def _harvest_slot_open_attributes(
    coord: KrautControlCoordinator,
) -> dict[str, object] | None:
    """Build advisory harvest-slot window and target-day diagnostic attributes."""
    evaluated = _evaluate_harvest_slot(coord)
    if evaluated is None:
        return None
    _, ev = evaluated
    return {
        "harvest_ready_marked": ev.harvest_ready_marked,
        "harvest_slot_preference": ev.slot_window.preference,
        "slot_start_utc": dt_to_iso(ev.slot_window.window_start_utc),
        "slot_end_utc": dt_to_iso(ev.slot_window.window_end_utc),
        "reference_basis": ev.reference_basis,
        "current_day": ev.current_day,
        "window_start_day": ev.window_start_day,
        "window_end_day": ev.window_end_day,
        "expected_harvest_day": ev.expected_harvest_day,
    }


def _lung_room_mold_risk_attributes(
    coord: KrautControlCoordinator,
    _subentry_id: str,
) -> dict[str, object]:
    """Build localized Lung-Room mold/condensation diagnostic attributes."""
    if (data := coord.data) is None:
        return {}
    return _mold_risk_attributes(
        assess_lung_room_mold(data),
        lang=_coordinator_language(coord),
        include_dew_point_spread=False,
    )


def _curing_burp_is_on(data: GrowboxCoordinatorData, subentry_id: str) -> bool | None:
    """Return True when the curing jar exceeds its burp threshold, or None without valid RH."""
    for jar in data.snapshot.curing_containers:
        if jar.container_id == subentry_id:
            if strict_finite_float(jar.humidity_pct) is None:
                return None
            return subentry_id in data.result.curing_burp_container_ids
    return None


def _irrigation_lockout_is_on(data: GrowboxCoordinatorData, subentry_id: str) -> bool | None:
    """Return True when the irrigation zone has a latched safety lockout."""
    rt = data.irrigation_zones.get(subentry_id)
    if rt is None:
        return None
    return rt.result.state.locked_status is not None


def _irrigation_drift_is_on(data: GrowboxCoordinatorData, subentry_id: str) -> bool | None:
    """Return True when reservoir EC/pH/water-temp drift is active, or None if offline."""
    rt = data.irrigation_zones.get(subentry_id)
    if rt is None:
        return None
    return reservoir_drift_state(rt)


def _lung_room_mold_is_on(data: GrowboxCoordinatorData, _subentry_id: str) -> bool | None:
    """Return True when Lung-Room mold/condensation risk is active, or None without metrics."""
    mold = assess_lung_room_mold(data)
    return mold.at_risk if mold is not None else None


def _gated_binary_write_signature(
    *,
    available: bool,
    is_on: bool | None,
    attrs_fn: Callable[[], Mapping[str, object] | None],
) -> tuple[object, ...]:
    """Return a low-churn signature so healthy attribute drift skips redundant ``off`` writes."""
    if not available:
        return (False,)
    if is_on is True:
        attrs = attrs_fn()
        return (True, True, attrs.get("detail") if attrs is not None else None)
    return (True, is_on)


@dataclass(frozen=True, kw_only=True)
class KrautControlBinarySensorDescription(BinarySensorEntityDescription):
    """Declarative growbox binary sensor description."""

    is_on_fn: Callable[[GrowboxCoordinatorData], bool | None] | None = None
    coord_is_on_fn: Callable[[KrautControlCoordinator], bool | None] | None = None
    capability_fn: Callable[[KrautControlCoordinator], bool] = _always_supported
    extra_attrs_fn: Callable[[KrautControlCoordinator], Mapping[str, object] | None] | None = None
    suppress_off_attr_writes: bool = False

    def __post_init__(self) -> None:
        """Require exactly one of ``is_on_fn`` or ``coord_is_on_fn``."""
        if (self.is_on_fn is None) == (self.coord_is_on_fn is None):
            msg = (
                f"Binary sensor description {self.key!r} must set exactly one of "
                "is_on_fn or coord_is_on_fn"
            )
            raise ValueError(msg)


@dataclass(frozen=True, kw_only=True)
class KrautControlSubentryBinarySensorDescription(BinarySensorEntityDescription):
    """Declarative subentry-scoped binary sensor description."""

    subentry_model: str
    is_on_fn: Callable[[GrowboxCoordinatorData, str], bool | None]
    subentry_type: str | None = None
    extra_attrs_fn: Callable[[KrautControlCoordinator, str], Mapping[str, object] | None] | None = (
        None
    )
    suppress_off_attr_writes: bool = False


# Entity keys are matched by unique_id suffix in automation.py, and capability gates
# drive entity_cleanup.cleanup_orphaned_capability_entities (derived from these descriptions).
GROWBOX_BINARY_SENSOR_DESCRIPTIONS: Final[tuple[KrautControlBinarySensorDescription, ...]] = (
    KrautControlBinarySensorDescription(
        key="condensation_risk",
        translation_key="condensation_risk",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=_condensation_risk_is_on,
        extra_attrs_fn=_condensation_risk_attributes,
        suppress_off_attr_writes=True,
    ),
    KrautControlBinarySensorDescription(
        key="dark_period_light_leak",
        translation_key="dark_period_light_leak",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        capability_fn=_has_dark_period_light_leak_capability,
        is_on_fn=_dark_period_light_leak_is_on,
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
        is_on_fn=_drying_equilibrium_ready_is_on,
    ),
    KrautControlBinarySensorDescription(
        key="actuator_at_capacity",
        translation_key="actuator_at_capacity",
        device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=_actuator_at_capacity_is_on,
        extra_attrs_fn=_actuator_at_capacity_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="action_hint_active",
        translation_key="action_hint_active",
        entity_category=EntityCategory.DIAGNOSTIC,
        is_on_fn=_action_hint_active_is_on,
        extra_attrs_fn=_action_hint_active_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="phase_plan_due",
        translation_key="phase_plan_due",
        entity_category=EntityCategory.DIAGNOSTIC,
        coord_is_on_fn=_phase_plan_due_is_on,
        extra_attrs_fn=_phase_plan_due_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="harvest_slot_open",
        translation_key="harvest_slot_open",
        entity_category=EntityCategory.DIAGNOSTIC,
        coord_is_on_fn=_harvest_slot_open_state,
        extra_attrs_fn=_harvest_slot_open_attributes,
    ),
    KrautControlBinarySensorDescription(
        key="fire_shutdown",
        translation_key="fire_shutdown",
        device_class=BinarySensorDeviceClass.SAFETY,
        capability_fn=_has_fire_detector_capability,
        coord_is_on_fn=_fire_shutdown_is_on,
        extra_attrs_fn=_fire_shutdown_attributes,
    ),
)

LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION: Final = KrautControlSubentryBinarySensorDescription(
    key="lung_room_fire_shutdown",
    translation_key="lung_room_fire_shutdown",
    device_class=BinarySensorDeviceClass.SAFETY,
    subentry_model=_LUNG_ROOM_MODEL,
    subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
    is_on_fn=_lung_room_fire_shutdown_is_on,
    extra_attrs_fn=_lung_room_fire_shutdown_attributes,
)

LUNG_ROOM_MOLD_RISK_DESCRIPTION: Final = KrautControlSubentryBinarySensorDescription(
    key="lung_room_mold_risk",
    translation_key="lung_room_mold_risk",
    device_class=BinarySensorDeviceClass.PROBLEM,
    subentry_model=_LUNG_ROOM_MODEL,
    subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
    is_on_fn=_lung_room_mold_is_on,
    extra_attrs_fn=_lung_room_mold_risk_attributes,
    suppress_off_attr_writes=True,
)

CURING_BURP_DESCRIPTION: Final = KrautControlSubentryBinarySensorDescription(
    key="curing_burp_needed",
    translation_key="curing_burp_needed",
    device_class=BinarySensorDeviceClass.PROBLEM,
    subentry_model=_CURING_CONTAINER_MODEL,
    subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
    is_on_fn=_curing_burp_is_on,
)

IRRIGATION_LOCKOUT_DESCRIPTION: Final = KrautControlSubentryBinarySensorDescription(
    key="irrigation_lockout",
    translation_key="irrigation_lockout",
    device_class=BinarySensorDeviceClass.PROBLEM,
    subentry_model=_IRRIGATION_ZONE_MODEL,
    subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    is_on_fn=_irrigation_lockout_is_on,
)

IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION: Final = KrautControlSubentryBinarySensorDescription(
    key="reservoir_nutrient_drift",
    translation_key="reservoir_nutrient_drift",
    device_class=BinarySensorDeviceClass.PROBLEM,
    entity_category=EntityCategory.DIAGNOSTIC,
    subentry_model=_IRRIGATION_ZONE_MODEL,
    subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
    is_on_fn=_irrigation_drift_is_on,
)


def _build_irrigation_zone_binary_sensors(
    coordinator: KrautControlCoordinator,
    subentry: ConfigSubentry,
) -> list[KrautControlSubentryBinarySensor]:
    """Build safety and capability-gated diagnostic binary sensors for one irrigation zone."""
    sensors = [
        KrautControlSubentryBinarySensor(coordinator, IRRIGATION_LOCKOUT_DESCRIPTION, subentry)
    ]
    if _has_reservoir_sensor(subentry.data):
        sensors.append(
            KrautControlSubentryBinarySensor(
                coordinator, IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION, subentry
            )
        )
    return sensors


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
        lung_sensors = [
            KrautControlSubentryBinarySensor(coordinator, LUNG_ROOM_MOLD_RISK_DESCRIPTION, lung_sub)
        ]
        if _has_fire_detector_capability(coordinator):
            lung_sensors.append(
                KrautControlSubentryBinarySensor(
                    coordinator, LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION, lung_sub
                )
            )
        async_add_entities(lung_sensors, config_subentry_id=lung_sub.subentry_id)

    for jar_sub in coordinator.curing_container_subentries:
        async_add_entities(
            [KrautControlSubentryBinarySensor(coordinator, CURING_BURP_DESCRIPTION, jar_sub)],
            config_subentry_id=jar_sub.subentry_id,
        )

    for irr_sub in coordinator.irrigation_zone_subentries:
        async_add_entities(
            _build_irrigation_zone_binary_sensors(coordinator, irr_sub),
            config_subentry_id=irr_sub.subentry_id,
        )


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
        """Bind a growbox binary sensor to its coordinator."""
        super().__init__(coordinator, description.key)
        self.entity_description = description
        self._last_write_signature: object = _UNSET_SIGNATURE

    def _write_signature(self) -> tuple[object, ...] | None:
        """Return a low-churn write signature when configured, or ``None`` for default writes."""
        if not self.entity_description.suppress_off_attr_writes:
            return None
        return _gated_binary_write_signature(
            available=self.available,
            is_on=self.is_on,
            attrs_fn=lambda: self.extra_state_attributes,
        )

    @callback
    def _async_write_ha_state(self) -> None:
        """Record the latest write signature whenever Home Assistant writes entity state."""
        super()._async_write_ha_state()
        if (sig := self._write_signature()) is not None:
            self._last_write_signature = sig

    @callback
    def _handle_coordinator_update(self) -> None:
        """Skip redundant state writes when only healthy unrecorded attributes drifted."""
        # HA Recorder inserts a states row for every EVENT_STATE_CHANGED even when only
        # _unrecorded_attributes changed; gating avoids redundant off rows on RH/spread drift.
        if (sig := self._write_signature()) is not None and sig == self._last_write_signature:
            return
        super()._handle_coordinator_update()

    @property
    def available(self) -> bool:
        """Return True when the coordinator is healthy and not unloading."""
        return not self.coordinator.is_unloading and super().available

    @property
    def is_on(self) -> bool | None:
        """Return True when the diagnostic condition is active, or None if unknown."""
        if (data := self.coordinator.data) is None:
            return None
        if (coord_fn := self.entity_description.coord_is_on_fn) is not None:
            return coord_fn(self.coordinator)
        assert self.entity_description.is_on_fn is not None
        return self.entity_description.is_on_fn(data)

    @property
    def extra_state_attributes(self) -> Mapping[str, object] | None:
        """Return optional diagnostic attributes, or None before initial tick data."""
        if self.entity_description.extra_attrs_fn is None or self.coordinator.data is None:
            return None
        return self.entity_description.extra_attrs_fn(self.coordinator)


class KrautControlSubentryBinarySensor(KrautControlEntity, BinarySensorEntity):
    """Subentry-scoped safety or diagnostic binary sensor driven by a description."""

    entity_description: KrautControlSubentryBinarySensorDescription
    # Keep localized diagnostic attributes (e.g. lung-room mold detail) out of HA Recorder DB.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSubentryBinarySensorDescription,
        subentry: ConfigSubentry,
    ) -> None:
        """Bind a subentry-scoped binary sensor to its immutable subentry device."""
        if (
            description.subentry_type is not None
            and subentry.subentry_type != description.subentry_type
        ):
            msg = (
                f"Binary sensor {description.key!r} requires a {description.subentry_type!r} "
                f"subentry, got {subentry.subentry_type!r}"
            )
            raise ValueError(msg)
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=description.subentry_model,
        )
        self.entity_description = description
        self._subentry_id = subentry.subentry_id
        self._subentry_type = subentry.subentry_type
        self._last_write_signature: object = _UNSET_SIGNATURE

    def _write_signature(self) -> tuple[object, ...] | None:
        """Return a low-churn write signature when configured, or ``None`` for default writes."""
        if not self.entity_description.suppress_off_attr_writes:
            return None
        return _gated_binary_write_signature(
            available=self.available,
            is_on=self.is_on,
            attrs_fn=lambda: self.extra_state_attributes,
        )

    @callback
    def _async_write_ha_state(self) -> None:
        """Record the latest write signature whenever Home Assistant writes entity state."""
        super()._async_write_ha_state()
        if (sig := self._write_signature()) is not None:
            self._last_write_signature = sig

    @callback
    def _handle_coordinator_update(self) -> None:
        """Skip redundant state writes when only healthy unrecorded attributes drifted."""
        if (sig := self._write_signature()) is not None and sig == self._last_write_signature:
            return
        super()._handle_coordinator_update()

    def _active_subentry(self) -> ConfigSubentry | None:
        """Return the backing subentry if it is still attached with the same type."""
        sub = self.coordinator.entry.subentries.get(self._subentry_id)
        if sub is None or sub.subentry_type != self._subentry_type:
            return None
        return sub

    @property
    def available(self) -> bool:
        """Return True when loaded, healthy, and the backing subentry is still attached."""
        return (
            not self.coordinator.is_unloading
            and super().available
            and self._active_subentry() is not None
        )

    @property
    def is_on(self) -> bool | None:
        """Return True when the subentry condition is active, or None if unknown/detached."""
        if (data := self.coordinator.data) is None or self._active_subentry() is None:
            return None
        return self.entity_description.is_on_fn(data, self._subentry_id)

    @property
    def extra_state_attributes(self) -> Mapping[str, object] | None:
        """Return optional subentry diagnostic attributes, or None if unavailable/detached."""
        if (
            self.entity_description.extra_attrs_fn is None
            or self.coordinator.data is None
            or self._active_subentry() is None
        ):
            return None
        return self.entity_description.extra_attrs_fn(self.coordinator, self._subentry_id)
