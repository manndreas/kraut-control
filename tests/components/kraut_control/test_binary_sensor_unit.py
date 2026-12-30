"""Dedicated unit tests for growbox and subentry binary sensors in ``binary_sensor.py``."""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from types import MappingProxyType, SimpleNamespace
from typing import cast
from unittest.mock import MagicMock, patch

import pytest
from homeassistant.components.binary_sensor import BinarySensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME, MATCH_ALL, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity import Entity
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import binary_sensor as binary_sensor_mod
from custom_components.kraut_control.binary_sensor import (
    CURING_BURP_DESCRIPTION,
    GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
    IRRIGATION_LOCKOUT_DESCRIPTION,
    IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    LUNG_ROOM_MOLD_RISK_DESCRIPTION,
    PARALLEL_UPDATES,
    KrautControlBinarySensor,
    KrautControlBinarySensorDescription,
    KrautControlSubentryBinarySensor,
    KrautControlSubentryBinarySensorDescription,
    async_setup_entry,
)
from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_PH_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
)
from custom_components.kraut_control.coordinator.read_models import (
    MoldAssessment,
    PhasePlanStatus,
    ReadModelCache,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EffectivePhaseTargets,
    GrowthPhase,
    HarvestReadinessEvaluation,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    OperatingMode,
    PersistentCounters,
    ZoneEnvironment,
    ZoneKind,
    compute_psychrometrics,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.harvest import (
    DryingReadinessAssessment,
    HarvestSlotWindow,
    TrichomeTrend,
)
from custom_components.kraut_control.engine.models import (
    ActionHint,
    ActuatorCommand,
    CapacityState,
    PriorityTier,
    PsychrometricMetrics,
    RangeBand,
    SafetyEvent,
    TickResult,
    TickSnapshot,
)
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence import StoredGrowboxState


@dataclass(frozen=True, slots=True)
class _FakeRuntimeData:
    """Minimal runtime_data wrapper supplying ``coordinator`` to ``async_setup_entry``."""

    coordinator: KrautControlCoordinator


class _FakeCoordinator:
    """Minimal typed stand-in for ``KrautControlCoordinator`` used by binary sensor unit tests."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: MockConfigEntry,
        *,
        data: GrowboxCoordinatorData | None = None,
        stored_state: StoredGrowboxState | None = None,
        last_update_success: bool = True,
        is_unloading: bool = False,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.data = data
        self.stored_state = stored_state if stored_state is not None else StoredGrowboxState()
        self.last_update_success = last_update_success
        self.is_unloading = is_unloading
        self.read_model_cache = ReadModelCache()
        self.state_revision = 1

    @property
    def lung_room_subentry(self) -> ConfigSubentry | None:
        """Mirror ``KrautControlCoordinator.lung_room_subentry``."""
        subentries: Mapping[str, ConfigSubentry] = self.entry.subentries
        for sub in subentries.values():
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                return sub
        return None

    @property
    def curing_container_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.curing_container_subentries``."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
        )

    @property
    def irrigation_zone_subentries(self) -> tuple[ConfigSubentry, ...]:
        """Mirror ``KrautControlCoordinator.irrigation_zone_subentries``."""
        return tuple(
            sub
            for sub in self.entry.subentries.values()
            if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
        )


def _as_coordinator(fake: _FakeCoordinator) -> KrautControlCoordinator:
    """Cast the lightweight test double to ``KrautControlCoordinator`` for strict typing."""
    return cast(KrautControlCoordinator, fake)


def _as_config_entry(entry: MockConfigEntry) -> KrautControlConfigEntry:
    """Cast ``MockConfigEntry`` to ``KrautControlConfigEntry`` for strict typing."""
    return cast(KrautControlConfigEntry, entry)


def _make_subentry(
    *,
    subentry_id: str,
    subentry_type: str,
    title: str,
    data: Mapping[str, object] | None = None,
) -> ConfigSubentry:
    """Build an immutable ``ConfigSubentry`` fixture."""
    return ConfigSubentry(
        data=MappingProxyType(dict(data) if data is not None else {}),
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=f"{subentry_type}:{subentry_id}",
    )


def _attach_subentries(entry: MockConfigEntry, *subentries: ConfigSubentry) -> None:
    """Attach ``subentries`` directly onto ``entry.subentries`` keyed by ``subentry_id``."""
    entry.subentries = {sub.subentry_id: sub for sub in subentries}


def _growbox_desc(key: str) -> KrautControlBinarySensorDescription:
    """Return one growbox binary sensor description by key."""
    return next(desc for desc in GROWBOX_BINARY_SENSOR_DESCRIPTIONS if desc.key == key)


def _make_tick_data(
    *,
    now_utc: datetime | None = None,
    local_dt: datetime | None = None,
    targets: EffectivePhaseTargets | None = None,
    growbox_metrics: PsychrometricMetrics | None = None,
    lung_room_metrics: PsychrometricMetrics | None = None,
    safety_events: tuple[SafetyEvent, ...] = (),
    drying_equilibrium_reached: bool = False,
    capacity_states: tuple[tuple[str, CapacityState], ...] = (),
    action_hints: tuple[ActionHint, ...] = (),
    curing_containers: tuple[CuringContainerSnapshot, ...] = (),
    curing_burp_container_ids: tuple[str, ...] = (),
    irrigation_zones: dict[str, IrrigationZoneRuntime] | None = None,
    sensor_degraded: bool = False,
    in_startup_grace: bool = False,
    device_fault_reasons: tuple[str, ...] = (),
    device_fault_entities: tuple[str, ...] = (),
) -> GrowboxCoordinatorData:
    """Build a realistic typed ``GrowboxCoordinatorData`` fixture."""
    ts_utc = now_utc if now_utc is not None else datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    cfg = ControllerConfig()
    resolved_targets = (
        targets if targets is not None else resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    )
    snapshot = TickSnapshot(
        now_utc=ts_utc,
        local_time=ts_utc.time(),
        local_dt=local_dt,
        operating_mode=OperatingMode.AUTOPILOT,
        targets=resolved_targets,
        config=cfg,
        growbox=ZoneEnvironment(
            zone=ZoneKind.GROWBOX, temperature_c=24.0, relative_humidity_pct=52.0
        ),
        curing_containers=curing_containers,
    )
    result = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=safety_events,
        next_wakeup_utc=ts_utc,
        growbox_metrics=growbox_metrics,
        lung_room_metrics=lung_room_metrics,
        drying_equilibrium_reached=drying_equilibrium_reached,
        capacity_states=capacity_states,
        action_hints=action_hints,
        curing_burp_container_ids=curing_burp_container_ids,
        counters=PersistentCounters(
            run_started_at=datetime(2026, 6, 1, 12, 0, tzinfo=UTC),
            phase_started_at=datetime(2026, 6, 20, 12, 0, tzinfo=UTC),
        ),
    )
    return GrowboxCoordinatorData(
        snapshot=snapshot,
        result=result,
        room_arbitration=None,
        irrigation_zones=irrigation_zones if irrigation_zones is not None else {},
        sensor_degraded=sensor_degraded,
        in_startup_grace=in_startup_grace,
        device_fault_reasons=device_fault_reasons,
        device_fault_entities=device_fault_entities,
    )


def _make_zone_runtime(
    *,
    zone_id: str = "sub_irr_1",
    locked_status: IrrigationZoneStatus | None = None,
    ec_ms_cm: float | None = None,
    ph: float | None = None,
    water_temp_c: float | None = None,
    nutrient_drift_detected: bool = False,
) -> IrrigationZoneRuntime:
    """Build a minimal ``IrrigationZoneRuntime`` fixture."""
    config = IrrigationZoneConfig(
        zone_id=zone_id,
        name="Bed 1",
        actuator_id="switch.irr_pump",
    )
    telemetry = IrrigationZoneTelemetry(
        ec_ms_cm=ec_ms_cm,
        ph=ph,
        water_temp_c=water_temp_c,
    )
    state = IrrigationZonePersistentState(locked_status=locked_status)
    result = IrrigationZoneResult(
        zone_id=zone_id,
        status=locked_status if locked_status is not None else IrrigationZoneStatus.IDLE,
        command=ActuatorCommand(
            actuator_id="switch.irr_pump",
            role=ActuatorRole.IRRIGATION_VALVE,
            turn_on=False,
        ),
        state=state,
        target_vwc_band=RangeBand(35.0, 55.0),
        nutrient_drift_detected=nutrient_drift_detected,
    )
    return IrrigationZoneRuntime(
        config=config,
        telemetry=telemetry,
        result=result,
    )


def _make_harvest_eval(
    *,
    window_start_utc: datetime | None = None,
    window_end_utc: datetime | None = None,
    harvest_ready_marked: bool = False,
    expected_harvest_day: int | None = None,
) -> HarvestReadinessEvaluation:
    """Build a compact ``HarvestReadinessEvaluation`` fixture."""
    return HarvestReadinessEvaluation(
        is_relevant=True,
        reference_basis="flower_day",
        current_day=58,
        window_start_day=56,
        window_end_day=70,
        expected_harvest_day=expected_harvest_day,
        window_status="in_window",
        progress_pct=85.0,
        trichome_trend=TrichomeTrend(
            sample_count=0,
            latest_clear_pct=None,
            latest_cloudy_pct=None,
            latest_amber_pct=None,
            latest_timestamp_utc=None,
            latest_run_day=None,
            stage="none",
            amber_rate_pct_per_day=None,
            estimated_days_to_target=None,
        ),
        slot_window=HarvestSlotWindow(
            preference="end_of_dark_period",
            is_available=window_start_utc is not None,
            is_open_now=window_start_utc is not None,
            window_start_utc=window_start_utc,
            window_end_utc=window_end_utc,
            minutes_until_open=0.0 if window_start_utc is not None else None,
            minutes_until_close=30.0 if window_end_utc is not None else None,
        ),
        drying_readiness=DryingReadinessAssessment(
            status="unavailable",
            temp_c=None,
            rh_pct=None,
        ),
        harvest_ready_marked=harvest_ready_marked,
        slot_trigger_eligible=window_start_utc is not None,
    )


def test_module_exports_descriptions_and_invariants(hass: HomeAssistant) -> None:
    """Verify RUF022-sorted exports, description metadata, recorder hygiene, and callbacks."""
    expected_exports = (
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
    assert binary_sensor_mod.__all__ == expected_exports
    assert PARALLEL_UPDATES == 0
    assert KrautControlBinarySensor._unrecorded_attributes == frozenset({MATCH_ALL})
    assert KrautControlSubentryBinarySensor._unrecorded_attributes == frozenset({MATCH_ALL})

    expected_growbox = [
        ("condensation_risk", BinarySensorDeviceClass.PROBLEM),
        ("dark_period_light_leak", BinarySensorDeviceClass.PROBLEM),
        ("sensor_degraded", BinarySensorDeviceClass.PROBLEM),
        ("device_fault", BinarySensorDeviceClass.PROBLEM),
        ("drying_equilibrium_ready", None),
        ("actuator_at_capacity", BinarySensorDeviceClass.PROBLEM),
        ("action_hint_active", None),
        ("phase_plan_due", None),
        ("harvest_slot_open", None),
        ("fire_shutdown", BinarySensorDeviceClass.SAFETY),
    ]
    assert [(d.key, d.device_class) for d in GROWBOX_BINARY_SENSOR_DESCRIPTIONS] == expected_growbox
    for desc in GROWBOX_BINARY_SENSOR_DESCRIPTIONS:
        assert desc.translation_key == desc.key
        expected_cat = None if desc.key == "fire_shutdown" else EntityCategory.DIAGNOSTIC
        assert desc.entity_category is expected_cat

    assert LUNG_ROOM_MOLD_RISK_DESCRIPTION.key == "lung_room_mold_risk"
    assert LUNG_ROOM_MOLD_RISK_DESCRIPTION.device_class is BinarySensorDeviceClass.PROBLEM
    assert LUNG_ROOM_MOLD_RISK_DESCRIPTION.entity_category is None
    assert LUNG_ROOM_MOLD_RISK_DESCRIPTION.subentry_model == "Coupled Lung Room"
    assert LUNG_ROOM_MOLD_RISK_DESCRIPTION.subentry_type == SUBENTRY_TYPE_LUNG_ROOM

    assert CURING_BURP_DESCRIPTION.key == "curing_burp_needed"
    assert CURING_BURP_DESCRIPTION.device_class is BinarySensorDeviceClass.PROBLEM
    assert CURING_BURP_DESCRIPTION.entity_category is None
    assert CURING_BURP_DESCRIPTION.subentry_model == "Curing Container Monitor"
    assert CURING_BURP_DESCRIPTION.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER

    assert IRRIGATION_LOCKOUT_DESCRIPTION.key == "irrigation_lockout"
    assert IRRIGATION_LOCKOUT_DESCRIPTION.device_class is BinarySensorDeviceClass.PROBLEM
    assert IRRIGATION_LOCKOUT_DESCRIPTION.entity_category is None
    assert IRRIGATION_LOCKOUT_DESCRIPTION.subentry_model == "Modular Irrigation Zone"
    assert IRRIGATION_LOCKOUT_DESCRIPTION.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE

    assert IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.key == "reservoir_nutrient_drift"
    assert IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.device_class is BinarySensorDeviceClass.PROBLEM
    assert IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.entity_category is EntityCategory.DIAGNOSTIC
    assert IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.subentry_model == "Modular Irrigation Zone"
    assert IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE

    # Reject descriptions setting neither or both state callbacks.
    with pytest.raises(ValueError, match="exactly one"):
        KrautControlBinarySensorDescription(key="neither_cb")
    with pytest.raises(ValueError, match="exactly one"):
        KrautControlBinarySensorDescription(
            key="both_cb",
            is_on_fn=lambda _d: True,
            coord_is_on_fn=lambda _c: True,
        )

    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_default_cap", data={})
    coord = _as_coordinator(_FakeCoordinator(hass, entry))
    assert _growbox_desc("condensation_risk").capability_fn(coord) is True


def test_capability_gates_for_light_leak_and_reservoir_sensors(hass: HomeAssistant) -> None:
    """Gate dark_period_light_leak and reservoir_nutrient_drift strictly via opt_str."""
    leak_desc = _growbox_desc("dark_period_light_leak")

    # Reject blank strings, non-strings, and unrelated actuator bindings.
    for bad_door in (None, "", "   ", 123, True, ["binary_sensor.door"]):
        entry = MockConfigEntry(
            domain=DOMAIN,
            entry_id="entry_bad_door",
            data={
                CONF_DEVICE_BINDINGS: [
                    {"role": ActuatorRole.EXHAUST_FAN.value, "control": "fan.exhaust"}
                ]
            },
            options={CONF_TENT_DOOR_SENSOR: bad_door},
        )
        assert leak_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, entry))) is False

    # Valid (including whitespace-padded) door sensor enables the guard sensor without a grow light.
    door_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_door_only",
        data={},
        options={CONF_TENT_DOOR_SENSOR: "  binary_sensor.tent_door  "},
    )
    assert leak_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, door_entry))) is True

    # Grow-light binding alone enables the guard sensor without a door sensor.
    light_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_light_only",
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": ActuatorRole.GROW_LIGHT.value, "control": "light.grow_led"}
            ]
        },
        options={},
    )
    assert leak_desc.capability_fn(_as_coordinator(_FakeCoordinator(hass, light_entry))) is True

    # Reservoir sensor helper rejects blank and non-string values across all three keys.
    for invalid_data in (
        {},
        {CONF_EC_SENSOR: None, CONF_PH_SENSOR: "", CONF_WATER_TEMP_SENSOR: "   "},
        {CONF_EC_SENSOR: True, CONF_PH_SENSOR: 42, CONF_WATER_TEMP_SENSOR: ["sensor.wt"]},
    ):
        assert binary_sensor_mod._has_reservoir_sensor(invalid_data) is False

    for valid_data in (
        {CONF_EC_SENSOR: "  sensor.res_ec  "},
        {CONF_PH_SENSOR: "sensor.res_ph"},
        {CONF_WATER_TEMP_SENSOR: "sensor.res_temp"},
    ):
        assert binary_sensor_mod._has_reservoir_sensor(valid_data) is True


async def test_async_setup_entry_growbox_and_subentry_registration(hass: HomeAssistant) -> None:
    """Register capability-gated growbox sensors and all subentry binary sensors."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_bs_full",
        title="Full Tent",
        data={
            CONF_NAME: "Full Tent",
            CONF_DEVICE_BINDINGS: [
                {"role": ActuatorRole.GROW_LIGHT.value, "control": "light.grow_led"}
            ],
        },
        options={CONF_FIRE_DETECTORS: ["binary_sensor.tent_smoke"]},
    )
    lung_sub = _make_subentry(
        subentry_id="sub_lung_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Basement Room",
    )
    jar_a = _make_subentry(
        subentry_id="sub_jar_a",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar A",
    )
    jar_b = _make_subentry(
        subentry_id="sub_jar_b",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar B",
    )
    zone_plain = _make_subentry(
        subentry_id="sub_irr_plain",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Plain Bed",
        data={CONF_EC_SENSOR: "   ", CONF_PH_SENSOR: True},
    )
    zone_res = _make_subentry(
        subentry_id="sub_irr_res",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Hydro Bed",
        data={CONF_EC_SENSOR: "  sensor.bed_ec  "},
    )
    _attach_subentries(entry, lung_sub, jar_a, jar_b, zone_plain, zone_res)
    entry.add_to_hass(hass)
    entry.runtime_data = _FakeRuntimeData(
        coordinator=_as_coordinator(_FakeCoordinator(hass, entry))
    )

    recorded: list[tuple[list[Entity], str | None]] = []

    def _add_entities(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        recorded.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, _as_config_entry(entry), _add_entities)

    assert len(recorded) == 6
    growbox_entities, growbox_sub_id = recorded[0]
    assert growbox_sub_id is None
    assert len(growbox_entities) == len(GROWBOX_BINARY_SENSOR_DESCRIPTIONS)
    assert all(isinstance(e, KrautControlBinarySensor) for e in growbox_entities)
    assert all(e.has_entity_name is True for e in growbox_entities)

    dev_reg = dr.async_get(hass)
    parent = dev_reg.async_get_device_by_identifier((DOMAIN, "entry_bs_full"), entry.entry_id)
    assert parent is not None

    # Lung Room subentry
    lung_entities, lung_sub_id = recorded[1]
    assert lung_sub_id == "sub_lung_1"
    assert [e.unique_id for e in lung_entities] == [
        "entry_bs_full_sub_lung_1_lung_room_mold_risk",
        "entry_bs_full_sub_lung_1_lung_room_fire_shutdown",
    ]
    assert isinstance(lung_entities[0].device_info, DeviceInfo)
    assert lung_entities[0].device_info.model == "Coupled Lung Room"
    assert lung_entities[0].device_info.entry_type is DeviceEntryType.SERVICE
    assert lung_entities[0].device_info.via_device_id == parent.id

    # Two Curing Container subentries
    assert recorded[2][1] == "sub_jar_a"
    assert [e.unique_id for e in recorded[2][0]] == ["entry_bs_full_sub_jar_a_curing_burp_needed"]
    assert recorded[3][1] == "sub_jar_b"
    assert [e.unique_id for e in recorded[3][0]] == ["entry_bs_full_sub_jar_b_curing_burp_needed"]

    # Plain irrigation zone gets only lockout (whitespace/bool reservoir values rejected)
    assert recorded[4][1] == "sub_irr_plain"
    assert [e.unique_id for e in recorded[4][0]] == [
        "entry_bs_full_sub_irr_plain_irrigation_lockout"
    ]

    # Reservoir-equipped irrigation zone gets both lockout and reservoir_nutrient_drift
    assert recorded[5][1] == "sub_irr_res"
    assert [e.unique_id for e in recorded[5][0]] == [
        "entry_bs_full_sub_irr_res_irrigation_lockout",
        "entry_bs_full_sub_irr_res_reservoir_nutrient_drift",
    ]

    # Minimal entry without grow light, door sensor, or subentries omits dark_period_light_leak.
    min_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_bs_min",
        title="Dry Tent",
        data={CONF_NAME: "Dry Tent"},
    )
    min_entry.add_to_hass(hass)
    min_entry.runtime_data = _FakeRuntimeData(
        coordinator=_as_coordinator(_FakeCoordinator(hass, min_entry))
    )
    recorded_min: list[tuple[list[Entity], str | None]] = []

    def _add_min(
        new_entities: Iterable[Entity],
        update_before_add: bool = False,
        *,
        config_subentry_id: str | None = None,
    ) -> None:
        del update_before_add
        recorded_min.append((list(new_entities), config_subentry_id))

    await async_setup_entry(hass, _as_config_entry(min_entry), _add_min)
    assert len(recorded_min) == 1
    assert recorded_min[0][1] is None
    assert "entry_bs_min_dark_period_light_leak" not in {e.unique_id for e in recorded_min[0][0]}
    assert "entry_bs_min_fire_shutdown" not in {e.unique_id for e in recorded_min[0][0]}
    assert len(recorded_min[0][0]) == len(GROWBOX_BINARY_SENSOR_DESCRIPTIONS) - 2


def test_cold_boot_none_data_safety_for_all_entities_and_helpers(hass: HomeAssistant) -> None:
    """Return None on cold boot (coordinator.data is None) across every entity and helper."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_cold", title="Cold Tent", data={})
    lung_sub = _make_subentry(
        subentry_id="sub_lung_cold",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Cold Room",
    )
    jar_sub = _make_subentry(
        subentry_id="sub_jar_cold",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Cold Jar",
    )
    irr_sub = _make_subentry(
        subentry_id="sub_irr_cold",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Cold Bed",
    )
    _attach_subentries(entry, lung_sub, jar_sub, irr_sub)
    entry.add_to_hass(hass)

    coord = _as_coordinator(_FakeCoordinator(hass, entry, data=None))

    for desc in GROWBOX_BINARY_SENSOR_DESCRIPTIONS:
        entity = KrautControlBinarySensor(coord, desc)
        assert entity.is_on is None
        assert entity.extra_state_attributes is None

    for sub_desc, sub in (
        (LUNG_ROOM_MOLD_RISK_DESCRIPTION, lung_sub),
        (CURING_BURP_DESCRIPTION, jar_sub),
        (IRRIGATION_LOCKOUT_DESCRIPTION, irr_sub),
        (IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION, irr_sub),
    ):
        sub_entity = KrautControlSubentryBinarySensor(coord, sub_desc, sub)
        assert sub_entity.is_on is None
        assert sub_entity.extra_state_attributes is None

    # Direct helper invocations also handle cold-boot data=None without AttributeError.
    assert binary_sensor_mod._condensation_risk_attributes(coord) == {}
    assert binary_sensor_mod._lung_room_mold_risk_attributes(coord, "sub_lung_cold") == {}
    assert binary_sensor_mod._device_fault_attributes(coord) is None
    assert binary_sensor_mod._actuator_at_capacity_attributes(coord) is None
    assert binary_sensor_mod._action_hint_active_attributes(coord) is None
    assert binary_sensor_mod._phase_plan_due_is_on(coord) is None
    assert binary_sensor_mod._phase_plan_due_attributes(coord) is None
    assert binary_sensor_mod._harvest_slot_open_state(coord) is None
    assert binary_sensor_mod._harvest_slot_open_attributes(coord) is None


def test_language_normalization_and_finite_rounding_helpers(hass: HomeAssistant) -> None:
    """Normalize hass.config.language safely and guard non-finite / negative-zero numbers."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_lang", data={})

    for raw_lang, expected in (
        ("de", "de"),
        ("  de-AT  ", "de"),
        ("DE_CH", "de"),
        ("en-US", "en"),
        ("ja", "en"),
        ("", "en"),
        ("   ", "en"),
        (None, "en"),
        (42, "en"),
        (MagicMock(), "en"),
    ):
        fake_hass = cast(HomeAssistant, SimpleNamespace(config=SimpleNamespace(language=raw_lang)))
        coord = _as_coordinator(_FakeCoordinator(fake_hass, entry))
        assert binary_sensor_mod._coordinator_language(coord) == expected

    # Missing language attribute on config falls back to English.
    bare_hass = cast(HomeAssistant, SimpleNamespace(config=SimpleNamespace()))
    assert (
        binary_sensor_mod._coordinator_language(_as_coordinator(_FakeCoordinator(bare_hass, entry)))
        == "en"
    )

    assert binary_sensor_mod._round_finite(58.46) == 58.5
    assert binary_sensor_mod._round_finite(12) == 12.0
    neg_zero = binary_sensor_mod._round_finite(-0.04)
    assert neg_zero == 0.0
    assert neg_zero is not None and math.copysign(1.0, neg_zero) == 1.0

    for invalid in (None, float("nan"), float("inf"), float("-inf"), True, False, "55.0"):
        assert binary_sensor_mod._round_finite(invalid) is None


def test_growbox_binary_sensors_states_and_attributes(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Exercise every growbox binary sensor across active, inactive, unknown, and edge states."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_gb_all", title="Tent", data={})
    entry.add_to_hass(hass)
    fake_coord = _FakeCoordinator(hass, entry)
    coord = _as_coordinator(fake_coord)

    # 1) condensation_risk: missing metrics -> None/{}; healthy -> False; high RH in DE -> True.
    cond_sensor = KrautControlBinarySensor(coord, _growbox_desc("condensation_risk"))
    fake_coord.data = _make_tick_data(growbox_metrics=None)
    assert cond_sensor.is_on is None
    assert cond_sensor.extra_state_attributes == {}

    healthy_metrics = compute_psychrometrics(
        24.0, 50.0, leaf_temp_c=23.0, min_dew_point_spread_c=2.5
    )
    fake_coord.data = _make_tick_data(growbox_metrics=healthy_metrics)
    assert cond_sensor.is_on is False
    healthy_attrs = cond_sensor.extra_state_attributes
    assert healthy_attrs is not None
    assert healthy_attrs["detail"] == ""
    assert healthy_attrs["relative_humidity_pct"] == 50.0
    assert healthy_attrs["max_rh_pct"] == 58.0
    assert isinstance(healthy_attrs["dew_point_spread_c"], float)

    hass.config.language = "de-AT"
    wet_metrics = compute_psychrometrics(24.0, 70.0, leaf_temp_c=22.0, min_dew_point_spread_c=2.5)
    fake_coord.data = _make_tick_data(growbox_metrics=wet_metrics)
    assert cond_sensor.is_on is True
    wet_attrs = cond_sensor.extra_state_attributes
    assert wet_attrs is not None
    assert "70,0" in str(wet_attrs["detail"])

    # Non-finite or -0.0 MoldAssessment fields never emit NaN/Inf or -0.0 in attributes.
    monkeypatch.setattr(
        binary_sensor_mod,
        "assess_growbox_mold",
        lambda _data: MoldAssessment(
            rh_pct=float("nan"),
            max_rh_pct=float("inf"),
            condensation_risk=True,
            dew_point_spread_c=-0.04,
            min_dew_point_spread_c=2.5,
        ),
    )
    nan_attrs = cond_sensor.extra_state_attributes
    assert nan_attrs is not None
    assert nan_attrs["relative_humidity_pct"] is None
    assert nan_attrs["max_rh_pct"] is None
    assert nan_attrs["dew_point_spread_c"] == 0.0
    assert math.copysign(1.0, cast(float, nan_attrs["dew_point_spread_c"])) == 1.0
    monkeypatch.undo()

    # 2) dark_period_light_leak
    leak_sensor = KrautControlBinarySensor(coord, _growbox_desc("dark_period_light_leak"))
    fake_coord.data = _make_tick_data(safety_events=())
    assert leak_sensor.is_on is False
    assert leak_sensor.extra_state_attributes is None
    fake_coord.data = _make_tick_data(
        safety_events=(
            SafetyEvent(
                code="flowering_dark_period_light_on",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="flowering_dark_period_light_on",
            ),
        )
    )
    assert leak_sensor.is_on is True

    # 3) sensor_degraded (suppressed during startup grace)
    degraded_sensor = KrautControlBinarySensor(coord, _growbox_desc("sensor_degraded"))
    fake_coord.data = _make_tick_data(sensor_degraded=True, in_startup_grace=True)
    assert degraded_sensor.is_on is False
    assert degraded_sensor.extra_state_attributes is None
    fake_coord.data = _make_tick_data(sensor_degraded=True, in_startup_grace=False)
    assert degraded_sensor.is_on is True

    # 4) device_fault (localized summary + fallback for unknown reason code)
    fault_sensor = KrautControlBinarySensor(coord, _growbox_desc("device_fault"))
    hass.config.language = "de"
    fake_coord.data = _make_tick_data(
        in_startup_grace=False,
        device_fault_reasons=("actuator_unavailable", "custom_untranslated_code"),
        device_fault_entities=("fan.exhaust",),
    )
    assert fault_sensor.is_on is True
    fault_attrs = fault_sensor.extra_state_attributes
    assert fault_attrs is not None
    assert fault_attrs["fault_reasons"] == ["actuator_unavailable", "custom_untranslated_code"]
    assert fault_attrs["affected_entities"] == ["fan.exhaust"]
    assert "custom_untranslated_code" in str(fault_attrs["fault_summary"])
    assert "actuator_unavailable" not in str(fault_attrs["fault_summary"])

    # 5) drying_equilibrium_ready
    dry_sensor = KrautControlBinarySensor(coord, _growbox_desc("drying_equilibrium_ready"))
    fake_coord.data = _make_tick_data(drying_equilibrium_reached=False)
    assert dry_sensor.is_on is False
    assert dry_sensor.extra_state_attributes is None
    fake_coord.data = _make_tick_data(drying_equilibrium_reached=True)
    assert dry_sensor.is_on is True

    # 6) actuator_at_capacity
    cap_sensor = KrautControlBinarySensor(coord, _growbox_desc("actuator_at_capacity"))
    fake_coord.data = _make_tick_data(capacity_states=(("exhaust_fan", "normal"),))
    assert cap_sensor.is_on is False
    assert cap_sensor.extra_state_attributes == {
        "at_capacity_roles": [],
        "capacity_states": {"exhaust_fan": "normal"},
    }
    fake_coord.data = _make_tick_data(
        capacity_states=(("exhaust_fan", "at_capacity"), ("heater", "normal"))
    )
    assert cap_sensor.is_on is True
    assert cap_sensor.extra_state_attributes == {
        "at_capacity_roles": ["exhaust_fan"],
        "capacity_states": {"exhaust_fan": "at_capacity", "heater": "normal"},
    }

    # 7) action_hint_active
    hint_sensor = KrautControlBinarySensor(coord, _growbox_desc("action_hint_active"))
    fake_coord.data = _make_tick_data(action_hints=())
    assert hint_sensor.is_on is False
    assert hint_sensor.extra_state_attributes == {"hint_codes": [], "active_hints": []}

    hass.config.language = "en"
    hint = ActionHint(
        code="open_window_dry",
        severity="warning",
        target_zone=ZoneKind.LUNG_ROOM,
        since_utc=datetime(2026, 7, 15, 11, 30, tzinfo=UTC),
    )
    fake_coord.data = _make_tick_data(action_hints=(hint,))
    assert hint_sensor.is_on is True
    hint_attrs = hint_sensor.extra_state_attributes
    assert hint_attrs is not None
    assert hint_attrs["hint_codes"] == ["open_window_dry"]
    active_hints = cast(list[dict[str, object]], hint_attrs["active_hints"])
    assert len(active_hints) == 1
    assert active_hints[0]["code"] == "open_window_dry"


def test_phase_plan_due_and_harvest_slot_open_binary_sensors(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify coord_is_on_fn sensors including local_dt fallback and slot ISO serialization."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_coord_cb", title="Tent", data={})
    entry.add_to_hass(hass)
    stored = StoredGrowboxState(active_phase=GrowthPhase.LATE_FLOWER)
    fake_coord = _FakeCoordinator(hass, entry, stored_state=stored)
    coord = _as_coordinator(fake_coord)

    # 1) phase_plan_due
    plan_sensor = KrautControlBinarySensor(coord, _growbox_desc("phase_plan_due"))
    fake_coord.data = _make_tick_data()
    monkeypatch.setattr(
        binary_sensor_mod,
        "evaluate_phase_plan_status",
        lambda _c: PhasePlanStatus(
            due=True,
            phase_day=10,
            planned_days=7,
            overdue_days=3,
            phase_plan_days={"late_flower": 7},
        ),
    )
    assert plan_sensor.is_on is True
    assert plan_sensor.extra_state_attributes == {
        "active_phase": "late_flower",
        "phase_day": 10,
        "planned_days": 7,
        "overdue_days": 3,
        "phase_plan": {"late_flower": 7},
    }

    # 2) harvest_slot_open: closed window with naive now_utc + local_dt=None fallback
    slot_sensor = KrautControlBinarySensor(coord, _growbox_desc("harvest_slot_open"))
    observed_calls: list[tuple[datetime, datetime]] = []

    def _fake_one_shot_closed(
        _c: KrautControlCoordinator,
        *,
        now_utc: datetime,
        local_dt: datetime,
    ) -> tuple[bool, HarvestReadinessEvaluation]:
        observed_calls.append((now_utc, local_dt))
        return False, _make_harvest_eval()

    monkeypatch.setattr(binary_sensor_mod, "is_harvest_slot_open_one_shot", _fake_one_shot_closed)
    fake_coord.data = _make_tick_data(now_utc=datetime(2026, 7, 15, 6, 0), local_dt=None)
    assert slot_sensor.is_on is False
    closed_attrs = slot_sensor.extra_state_attributes
    assert closed_attrs == {
        "harvest_ready_marked": False,
        "harvest_slot_preference": "end_of_dark_period",
        "slot_start_utc": None,
        "slot_end_utc": None,
        "reference_basis": "flower_day",
        "current_day": 58,
        "window_start_day": 56,
        "window_end_day": 70,
        "expected_harvest_day": None,
    }
    assert len(observed_calls) == 2
    assert observed_calls[0][0].tzinfo is UTC
    assert observed_calls[0][1].tzinfo is not None

    # 3) harvest_slot_open: open window with explicit local_dt and concrete slot bounds
    explicit_local = datetime(2026, 7, 15, 8, 0, tzinfo=UTC)
    slot_start = datetime(2026, 7, 15, 5, 30, tzinfo=UTC)
    slot_end = datetime(2026, 7, 15, 6, 0, tzinfo=UTC)

    def _fake_one_shot_open(
        _c: KrautControlCoordinator,
        *,
        now_utc: datetime,
        local_dt: datetime,
    ) -> tuple[bool, HarvestReadinessEvaluation]:
        assert local_dt is explicit_local
        return True, _make_harvest_eval(
            window_start_utc=slot_start,
            window_end_utc=slot_end,
            harvest_ready_marked=True,
            expected_harvest_day=63,
        )

    monkeypatch.setattr(binary_sensor_mod, "is_harvest_slot_open_one_shot", _fake_one_shot_open)
    fake_coord.data = _make_tick_data(
        now_utc=datetime(2026, 7, 15, 5, 45, tzinfo=UTC),
        local_dt=explicit_local,
    )
    assert slot_sensor.is_on is True
    assert slot_sensor.extra_state_attributes == {
        "harvest_ready_marked": True,
        "harvest_slot_preference": "end_of_dark_period",
        "slot_start_utc": slot_start.isoformat(),
        "slot_end_utc": slot_end.isoformat(),
        "reference_basis": "flower_day",
        "current_day": 58,
        "window_start_day": 56,
        "window_end_day": 70,
        "expected_harvest_day": 63,
    }


def test_subentry_binary_sensors_states_attributes_and_non_finite_guards(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Cover Lung Room, Curing Container, and Irrigation Zone binary sensors including NaN RH."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_sub_all", title="Tent", data={})
    lung_sub = _make_subentry(
        subentry_id="sub_lung_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Grow Room",
    )
    jar_sub = _make_subentry(
        subentry_id="sub_jar_2",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar 2",
    )
    irr_sub = _make_subentry(
        subentry_id="sub_irr_1",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Bed 1",
    )
    _attach_subentries(entry, lung_sub, jar_sub, irr_sub)
    entry.add_to_hass(hass)

    fake_coord = _FakeCoordinator(hass, entry)
    coord = _as_coordinator(fake_coord)

    lung_sensor = KrautControlSubentryBinarySensor(coord, LUNG_ROOM_MOLD_RISK_DESCRIPTION, lung_sub)
    jar_sensor = KrautControlSubentryBinarySensor(coord, CURING_BURP_DESCRIPTION, jar_sub)
    lock_sensor = KrautControlSubentryBinarySensor(coord, IRRIGATION_LOCKOUT_DESCRIPTION, irr_sub)
    drift_sensor = KrautControlSubentryBinarySensor(
        coord, IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION, irr_sub
    )

    # 1) Lung Room mold risk: missing metrics -> None/{}; healthy -> False; wet -> True (no spread).
    fake_coord.data = _make_tick_data(lung_room_metrics=None)
    assert lung_sensor.is_on is None
    assert lung_sensor.extra_state_attributes == {}

    room_ok = compute_psychrometrics(21.0, 48.0, leaf_temp_c=21.0, min_dew_point_spread_c=2.5)
    fake_coord.data = _make_tick_data(lung_room_metrics=room_ok)
    assert lung_sensor.is_on is False
    ok_attrs = lung_sensor.extra_state_attributes
    assert ok_attrs == {"detail": "", "relative_humidity_pct": 48.0, "max_rh_pct": 62.0}

    hass.config.language = "de"
    room_wet = compute_psychrometrics(21.0, 72.0, leaf_temp_c=21.0, min_dew_point_spread_c=2.5)
    fake_coord.data = _make_tick_data(lung_room_metrics=room_wet)
    assert lung_sensor.is_on is True
    wet_attrs = lung_sensor.extra_state_attributes
    assert wet_attrs is not None
    assert "72,0" in str(wet_attrs["detail"])
    assert "dew_point_spread_c" not in wet_attrs

    monkeypatch.setattr(
        binary_sensor_mod,
        "assess_lung_room_mold",
        lambda _data: MoldAssessment(
            rh_pct=float("inf"),
            max_rh_pct=float("nan"),
            condensation_risk=False,
            dew_point_spread_c=4.0,
            min_dew_point_spread_c=2.5,
        ),
    )
    assert lung_sensor.extra_state_attributes == {
        "detail": "",
        "relative_humidity_pct": None,
        "max_rh_pct": None,
    }
    monkeypatch.undo()

    # 2) Curing container burp needed: non-matching skipped, valid RH True/False, bad RH -> None.
    other_jar = CuringContainerSnapshot(
        container_id="sub_jar_other", name="Other", humidity_pct=60.0
    )
    fake_coord.data = _make_tick_data(curing_containers=(other_jar,))
    assert jar_sensor.is_on is None
    assert jar_sensor.extra_state_attributes is None

    for bad_rh in (None, float("nan"), float("inf"), float("-inf"), cast(float, True)):
        bad_jar = CuringContainerSnapshot(
            container_id="sub_jar_2", name="Jar 2", humidity_pct=bad_rh
        )
        fake_coord.data = _make_tick_data(
            curing_containers=(other_jar, bad_jar),
            curing_burp_container_ids=("sub_jar_2",),
        )
        assert jar_sensor.is_on is None

    good_jar = CuringContainerSnapshot(container_id="sub_jar_2", name="Jar 2", humidity_pct=66.0)
    fake_coord.data = _make_tick_data(
        curing_containers=(other_jar, good_jar),
        curing_burp_container_ids=(),
    )
    assert jar_sensor.is_on is False
    fake_coord.data = _make_tick_data(
        curing_containers=(other_jar, good_jar),
        curing_burp_container_ids=("sub_jar_2",),
    )
    assert jar_sensor.is_on is True

    # 3) Irrigation lockout & reservoir nutrient drift: missing zone -> None; active/offline states.
    fake_coord.data = _make_tick_data(irrigation_zones={})
    assert lock_sensor.is_on is None
    assert lock_sensor.extra_state_attributes is None
    assert drift_sensor.is_on is None
    assert drift_sensor.extra_state_attributes is None

    fake_coord.data = _make_tick_data(
        irrigation_zones={
            "sub_irr_1": _make_zone_runtime(
                locked_status=None,
                ec_ms_cm=None,
                ph=float("nan"),
                water_temp_c=float("inf"),
                nutrient_drift_detected=True,
            )
        }
    )
    assert lock_sensor.is_on is False
    assert drift_sensor.is_on is None

    fake_coord.data = _make_tick_data(
        irrigation_zones={
            "sub_irr_1": _make_zone_runtime(
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                ec_ms_cm=1.8,
                nutrient_drift_detected=False,
            )
        }
    )
    assert lock_sensor.is_on is True
    assert drift_sensor.is_on is False

    fake_coord.data = _make_tick_data(
        irrigation_zones={
            "sub_irr_1": _make_zone_runtime(
                locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
                ec_ms_cm=2.6,
                nutrient_drift_detected=True,
            )
        }
    )
    assert lock_sensor.is_on is True
    assert drift_sensor.is_on is True


def test_availability_unloading_detachment_and_subentry_type_validation(
    hass: HomeAssistant,
) -> None:
    """Enforce unload/refresh availability, detached subentry isolation, and type validation."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_avail", title="Avail Tent", data={})
    lung_sub = _make_subentry(
        subentry_id="sub_lr_avail",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room",
    )
    _attach_subentries(entry, lung_sub)
    entry.add_to_hass(hass)

    room_wet = compute_psychrometrics(21.0, 72.0, leaf_temp_c=21.0, min_dew_point_spread_c=2.5)
    fake_coord = _FakeCoordinator(
        hass,
        entry,
        data=_make_tick_data(lung_room_metrics=room_wet, drying_equilibrium_reached=True),
    )
    coord = _as_coordinator(fake_coord)

    gb_sensor = KrautControlBinarySensor(coord, _growbox_desc("drying_equilibrium_ready"))
    lr_sensor = KrautControlSubentryBinarySensor(coord, LUNG_ROOM_MOLD_RISK_DESCRIPTION, lung_sub)

    assert gb_sensor.available is True
    assert lr_sensor.available is True
    assert lr_sensor.is_on is True
    assert lr_sensor.extra_state_attributes is not None

    # Coordinator update failure marks both unavailable.
    fake_coord.last_update_success = False
    assert gb_sensor.available is False
    assert lr_sensor.available is False
    fake_coord.last_update_success = True

    # Coordinator unloading marks both unavailable.
    fake_coord.is_unloading = True
    assert gb_sensor.available is False
    assert lr_sensor.available is False
    fake_coord.is_unloading = False
    assert gb_sensor.available is True
    assert lr_sensor.available is True

    # Detaching the subentry marks the entity unavailable and suppresses stale state/attributes.
    entry.subentries = {}
    assert lr_sensor.available is False
    assert lr_sensor.is_on is None
    assert lr_sensor.extra_state_attributes is None

    # Reusing the same subentry_id with a different subentry_type stays isolated.
    entry.subentries = {
        "sub_lr_avail": _make_subentry(
            subentry_id="sub_lr_avail",
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="Wrong Type",
        )
    }
    assert lr_sensor.available is False
    assert lr_sensor.is_on is None
    assert lr_sensor.extra_state_attributes is None

    # Wrong subentry type at construction fails BEFORE registering any parent device.
    guard_entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="entry_type_guard",
        title="Guard Tent",
        data={CONF_NAME: "Guard Tent"},
    )
    guard_entry.add_to_hass(hass)
    guard_coord = _as_coordinator(_FakeCoordinator(hass, guard_entry))
    dev_reg = dr.async_get(hass)

    jar_sub = _make_subentry(
        subentry_id="sub_jar_guard",
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar Guard",
    )
    with pytest.raises(ValueError, match=SUBENTRY_TYPE_IRRIGATION_ZONE):
        KrautControlSubentryBinarySensor(guard_coord, IRRIGATION_LOCKOUT_DESCRIPTION, jar_sub)

    assert (
        dev_reg.async_get_device_by_identifier((DOMAIN, "entry_type_guard"), guard_entry.entry_id)
        is None
    )

    # Custom untyped subentry description accepts any subentry and still enforces attachment.
    custom_desc = KrautControlSubentryBinarySensorDescription(
        key="custom_sub_flag",
        translation_key="custom_sub_flag",
        subentry_model="Custom Module",
        is_on_fn=lambda _d, _sid: True,
    )
    _attach_subentries(guard_entry, jar_sub)
    custom_fake = _FakeCoordinator(hass, guard_entry, data=_make_tick_data())
    custom_sensor = KrautControlSubentryBinarySensor(
        _as_coordinator(custom_fake),
        custom_desc,
        jar_sub,
    )
    assert custom_sensor.available is True
    assert custom_sensor.is_on is True
    guard_entry.subentries = {}
    assert custom_sensor.available is False
    assert custom_sensor.is_on is None


def test_mold_risk_write_signature_gating(hass: HomeAssistant) -> None:
    """Suppress redundant off-state writes on healthy RH/spread drift while alerting immediately."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry_gate_bs", title="Gate Tent", data={})
    lung_sub = _make_subentry(
        subentry_id="sub_lr_gate",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room",
    )
    _attach_subentries(entry, lung_sub)
    entry.add_to_hass(hass)

    # Direct helper checks for unavailable, off, unknown, active with attrs, active without attrs.
    assert binary_sensor_mod._gated_binary_write_signature(
        available=False,
        is_on=True,
        attrs_fn=lambda: {"detail": "ignored"},
    ) == (False,)
    assert binary_sensor_mod._gated_binary_write_signature(
        available=True,
        is_on=False,
        attrs_fn=lambda: {"detail": ""},
    ) == (True, False)
    assert binary_sensor_mod._gated_binary_write_signature(
        available=True,
        is_on=None,
        attrs_fn=lambda: None,
    ) == (True, None)
    assert binary_sensor_mod._gated_binary_write_signature(
        available=True,
        is_on=True,
        attrs_fn=lambda: {"detail": "RH high"},
    ) == (True, True, "RH high")
    assert binary_sensor_mod._gated_binary_write_signature(
        available=True,
        is_on=True,
        attrs_fn=lambda: None,
    ) == (True, True, None)

    ok_1 = compute_psychrometrics(24.0, 48.0, leaf_temp_c=23.0, min_dew_point_spread_c=2.5)
    ok_2 = compute_psychrometrics(24.0, 52.0, leaf_temp_c=23.0, min_dew_point_spread_c=2.5)
    wet_1 = compute_psychrometrics(24.0, 68.0, leaf_temp_c=22.0, min_dew_point_spread_c=2.5)
    wet_2 = compute_psychrometrics(24.0, 72.0, leaf_temp_c=22.0, min_dew_point_spread_c=2.5)

    fake = _FakeCoordinator(
        hass,
        entry,
        data=_make_tick_data(growbox_metrics=ok_1, lung_room_metrics=ok_1),
    )
    coord = _as_coordinator(fake)
    tent_mold = KrautControlBinarySensor(coord, _growbox_desc("condensation_risk"))
    room_mold = KrautControlSubentryBinarySensor(coord, LUNG_ROOM_MOLD_RISK_DESCRIPTION, lung_sub)
    plain = KrautControlBinarySensor(coord, _growbox_desc("sensor_degraded"))
    plain_sub = KrautControlSubentryBinarySensor(
        coord,
        KrautControlSubentryBinarySensorDescription(
            key="plain_sub",
            translation_key="plain_sub",
            subentry_model="Coupled Lung Room",
            is_on_fn=lambda _d, _sid: False,
        ),
        lung_sub,
    )
    for idx, entity in enumerate((tent_mold, room_mold, plain, plain_sub)):
        entity.hass = hass
        entity.entity_id = f"binary_sensor.gate_test_{idx}"

    assert plain._write_signature() is None
    assert plain_sub._write_signature() is None

    with patch.object(Entity, "_async_write_ha_state", MagicMock()) as base_write:
        # Un-gated growbox & subentry binary sensors always write on coordinator updates.
        plain._async_write_ha_state()
        plain._handle_coordinator_update()
        plain_sub._async_write_ha_state()
        plain_sub._handle_coordinator_update()
        assert base_write.call_count == 4

        base_write.reset_mock()
        tent_mold._async_write_ha_state()
        room_mold._async_write_ha_state()
        assert base_write.call_count == 2

        # Healthy RH drift (48% -> 52%) suppresses redundant off-state writes on both sensors.
        fake.data = _make_tick_data(growbox_metrics=ok_2, lung_room_metrics=ok_2)
        tent_mold._handle_coordinator_update()
        room_mold._handle_coordinator_update()
        assert base_write.call_count == 2

        # Active mold risk writes immediately and updates when alert detail changes.
        fake.data = _make_tick_data(growbox_metrics=wet_1, lung_room_metrics=wet_1)
        tent_mold._handle_coordinator_update()
        room_mold._handle_coordinator_update()
        assert base_write.call_count == 4

        fake.data = _make_tick_data(growbox_metrics=wet_2, lung_room_metrics=wet_2)
        tent_mold._handle_coordinator_update()
        room_mold._handle_coordinator_update()
        assert base_write.call_count == 6

        # Unavailability writes immediately.
        fake.last_update_success = False
        tent_mold._handle_coordinator_update()
        room_mold._handle_coordinator_update()
        assert base_write.call_count == 8


async def test_binary_sensors_phase_plan_due_and_harvest_slot_open_false_in_mother_mode(
    hass: HomeAssistant,
) -> None:
    """In mother mode, phase_plan_due and harvest_slot_open always evaluate to False."""
    from datetime import timedelta

    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.persistence import RunMetadata

    hass.states.async_set("sensor.mbs_t", "24.5")
    hass.states.async_set("sensor.mbs_h", "60.0")
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Mother Binary Tent",
        data={
            CONF_NAME: "Mother Binary Tent",
            "temp_sensors": ["sensor.mbs_t"],
            "humidity_sensors": ["sensor.mbs_h"],
            "genetics_type": "photoperiod",
            "initial_phase": GrowthPhase.EARLY_VEG.value,
        },
        options={},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 20, 5, 30, tzinfo=UTC)
    coord.stored_state.current_run_metadata = RunMetadata(run_type="mother")
    coord.stored_state.current_run_phase_plan = {"early_veg": 10}
    coord.stored_state.harvest_ready_marked = True
    coord.stored_state.harvest_slot_fired_at = now
    coord.stored_state.harvest_slot_active_window_end = now + timedelta(hours=1)
    coord.stored_state.counters = coord.stored_state.counters.__class__(
        run_started_at=now - timedelta(days=120),
        phase_started_at=now - timedelta(days=120),
    )

    assert binary_sensor_mod._phase_plan_due_is_on(coord) is False
    plan_attrs = binary_sensor_mod._phase_plan_due_attributes(coord)
    assert plan_attrs is not None
    assert plan_attrs["planned_days"] is None
    assert plan_attrs["overdue_days"] == 0
    assert plan_attrs["phase_plan"] == {}
    assert binary_sensor_mod._harvest_slot_open_state(coord) is False
