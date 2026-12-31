"""Unit tests for the shared coordinator read models."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType, SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters.entities import FanActuatorAdapter
from custom_components.kraut_control.adapters.room_ventilation import (
    RoomVentilationAdapter,
    RoomVentilationSnapshot,
)
from custom_components.kraut_control.advisors.capabilities import (
    TIER_STEPPED,
    fan_variable_speed_status,
    inspect_entity_control_tier,
)
from custom_components.kraut_control.coercion import (
    days_since,
    opt_str,
    safe_enum,
    safe_float,
    safe_int,
)
from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_GENETICS_TYPE,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MIN_ROOM_TEMP_C,
    CONF_ROOM_NAME,
    CONF_ZONE_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_CURING_JAR_MIN_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_NAME,
    DOMAIN,
    HARVEST_SLOT_END_OF_DARK,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
)
from custom_components.kraut_control.coordinator.config import (
    compute_clamped_lung_room_update,
    update_entry_in_place,
)
from custom_components.kraut_control.coordinator.read_models import (
    CarbonFilterWear,
    MoldAssessment,
    ReadModelCache,
    RunEnergyProjection,
    _classify_akf_status,
    assess_growbox_mold,
    assess_lung_room_mold,
    classify_stability_level,
    collect_completed_phase_rates,
    collect_curing_container_states,
    collect_override_summary,
    collect_prior_phase_rates,
    compute_carbon_filter_wear,
    compute_run_energy_projection,
    device_fault_active,
    entry_genetics,
    evaluate_coordinator_harvest_readiness,
    evaluate_growbox_alerts,
    evaluate_phase_plan_status,
    is_harvest_slot_open_one_shot,
    light_leak_codes,
    reservoir_drift_state,
    resolve_drying_equilibrium_display,
    resolve_stability_summary,
    sensor_degraded_active,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EnergyCounters,
    EnergyForecastInputs,
    GeneticsType,
    GrowthPhase,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    LightsOnShiftState,
    LungRoomArbitrationResult,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    compute_psychrometrics,
    evaluate_harvest_readiness,
    project_run_electricity_cost,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import (
    PsychrometricMetrics,
    SafetyEvent,
    StabilityBreakdown,
)
from custom_components.kraut_control.entity_state import (
    is_missing_or_unavailable,
    is_present_but_unavailable,
    is_state_unavailable,
    power_watts_from_state,
)
from custom_components.kraut_control.identifiers import entry_display_name
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
from custom_components.kraut_control.lung_room_siblings import lung_room_key
from custom_components.kraut_control.number import NUMBER_DESCRIPTIONS
from custom_components.kraut_control.persistence import (
    KrautControlStore,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
)
from custom_components.kraut_control.runs.entry_runs import async_clear_irrigation_lockout
from custom_components.kraut_control.runs.repository import ACTIVE_RUN_SELECTOR, runs_of
from custom_components.kraut_control.sensor import (
    GROWBOX_SENSOR_DESCRIPTIONS,
    KrautControlProjectedRunCostSensor,
)
from custom_components.kraut_control.settings_catalog import TUNING_BOUNDS

from ._helpers import make_growbox_entry

_DEFAULT_NOW = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
_NOMINAL_METRICS = compute_psychrometrics(24.0, 52.0, leaf_temp_c=23.0)


def _as_coordinator(stub: object) -> KrautControlCoordinator:
    """Narrow a lightweight coordinator test double without scattering ``# type: ignore``."""
    return cast(KrautControlCoordinator, stub)


def _make_tick_result(
    *,
    limiting: str = "optimal",
    instant_score: float | None = 91.0,
    include_breakdown: bool = True,
    growbox_metrics: PsychrometricMetrics | None = _NOMINAL_METRICS,
    lung_room_metrics: PsychrometricMetrics | None = None,
    counters: PersistentCounters | None = None,
    safety_events: tuple[SafetyEvent, ...] = (),
    curing_burp_container_ids: tuple[str, ...] = (),
) -> TickResult:
    breakdown = (
        StabilityBreakdown(
            instant_score=instant_score,
            temp_penalty=0.0,
            vpd_penalty=0.0,
            mold_penalty=0.0,
            limiting_factor=limiting,
        )
        if include_breakdown
        else None
    )
    return TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        commands=(),
        safety_events=safety_events,
        next_wakeup_utc=_DEFAULT_NOW + timedelta(seconds=30),
        counters=counters if counters is not None else PersistentCounters(),
        growbox_metrics=growbox_metrics,
        lung_room_metrics=lung_room_metrics,
        stability_breakdown=breakdown,
        curing_burp_container_ids=curing_burp_container_ids,
    )


def _make_coordinator_data(
    *,
    now_utc: datetime = _DEFAULT_NOW,
    phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    growbox: ZoneEnvironment | None = None,
    lung_room: ZoneEnvironment | None = None,
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
    curing_containers: tuple[CuringContainerSnapshot, ...] = (),
    config: ControllerConfig | None = None,
    result: TickResult | None = None,
    room_arbitration: LungRoomArbitrationResult | None = None,
    irrigation_zones: dict[str, IrrigationZoneRuntime] | None = None,
    sensor_degraded: bool = False,
    in_startup_grace: bool = False,
    room_manual_holds: Mapping[str, datetime] | None = None,
    room_exclusions: Mapping[str, datetime | None] | None = None,
    device_fault_reasons: tuple[str, ...] = (),
) -> GrowboxCoordinatorData:
    targets = resolve_effective_targets(phase, genetics=GeneticsType.PHOTOPERIOD)
    snapshot = TickSnapshot(
        now_utc=now_utc,
        local_time=now_utc.time(),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=(
            growbox
            if growbox is not None
            else ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 52.0, leaf_temperature_c=23.0)
        ),
        lung_room=lung_room,
        actuators=actuators,
        config=config if config is not None else ControllerConfig(),
        curing_containers=curing_containers,
    )
    return GrowboxCoordinatorData(
        snapshot=snapshot,
        result=result if result is not None else _make_tick_result(),
        room_arbitration=room_arbitration,
        irrigation_zones=irrigation_zones if irrigation_zones is not None else {},
        sensor_degraded=sensor_degraded,
        in_startup_grace=in_startup_grace,
        room_manual_holds=room_manual_holds if room_manual_holds is not None else {},
        room_exclusions=room_exclusions if room_exclusions is not None else {},
        device_fault_reasons=device_fault_reasons,
    )


def _make_subentry(
    sub_id: str,
    sub_type: str,
    data: Mapping[str, object],
    *,
    title: str = "",
) -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(dict(data)),
        subentry_id=sub_id,
        subentry_type=sub_type,
        title=title,
        unique_id=f"{sub_type}:{sub_id}",
    )


def _make_irrigation_runtime(
    zone_id: str = "z1",
    *,
    locked_status: IrrigationZoneStatus | None = None,
    leak_sensor_unavailable: bool = False,
    ec_ms_cm: float | None = None,
    ph: float | None = None,
    water_temp_c: float | None = None,
    nutrient_drift_detected: bool = False,
) -> IrrigationZoneRuntime:
    cfg = IrrigationZoneConfig(zone_id=zone_id, name=f"Zone {zone_id}", actuator_id="switch.pump")
    tel = IrrigationZoneTelemetry(
        leak_sensor_unavailable=leak_sensor_unavailable,
        ec_ms_cm=ec_ms_cm,
        ph=ph,
        water_temp_c=water_temp_c,
    )
    res = IrrigationZoneResult(
        zone_id=zone_id,
        status=locked_status or IrrigationZoneStatus.IDLE,
        command=ActuatorCommand("switch.pump", ActuatorRole.IRRIGATION_VALVE, turn_on=False),
        state=IrrigationZonePersistentState(locked_status=locked_status),
        target_vwc_band=RangeBand(35.0, 55.0),
        nutrient_drift_detected=nutrient_drift_detected,
    )
    return IrrigationZoneRuntime(config=cfg, telemetry=tel, result=res)


def test_classify_stability_level_thresholds() -> None:
    assert classify_stability_level(85.0) == "good"
    assert classify_stability_level(70.0) == "warn"
    assert classify_stability_level(69.9) == "poor"
    assert classify_stability_level(float("nan")) == "poor"
    assert classify_stability_level(float("inf")) == "poor"


def test_stability_unknown_without_tick() -> None:
    summary = resolve_stability_summary(None, PersistentCounters())
    assert summary.current_pct is None
    assert summary.level == "unknown"
    assert summary.unavailable is True


@pytest.mark.parametrize("hours", [0.0, 12.0])
def test_stability_hidden_when_sensors_unavailable_even_with_history(hours: float) -> None:
    """One rule for every card: ``sensor_unavailable`` never shows a stale EMA."""
    counters = PersistentCounters(
        stability_score_ema=88.0, run_stability_hours=hours, run_stability_sum_hours=hours * 90.0
    )
    summary = resolve_stability_summary(_make_tick_result(limiting="sensor_unavailable"), counters)
    assert summary.current_pct is None
    assert summary.level == "poor"
    assert summary.run_avg_pct == (90.0 if hours else None)


def test_stability_ok_and_climate_sensor_override() -> None:
    counters = PersistentCounters(stability_score_ema=88.04)
    ok = resolve_stability_summary(_make_tick_result(), counters)
    assert (ok.current_pct, ok.level, ok.unavailable) == (88.0, "good", False)
    hidden = resolve_stability_summary(
        _make_tick_result(),
        counters,
        climate_sensors_unavailable=True,
    )
    assert hidden.current_pct is None
    assert hidden.level == "poor"
    assert hidden.unavailable is True
    assert hidden.limiting_factor == "sensor_unavailable"


def test_stability_summary_edge_cases_and_non_finite_sanitization() -> None:
    """Non-finite EMAs, missing breakdowns, and overflowing run averages degrade safely."""
    no_breakdown = resolve_stability_summary(
        _make_tick_result(include_breakdown=False),
        PersistentCounters(stability_score_ema=float("nan")),
    )
    assert no_breakdown.level == "unknown"
    assert no_breakdown.unavailable is True
    assert no_breakdown.run_avg_pct is None
    assert no_breakdown.run_avg_score == 100.0

    corrupt_ema = resolve_stability_summary(
        _make_tick_result(instant_score=float("nan")),
        PersistentCounters(
            stability_score_ema=float("inf"),
            run_stability_hours=1e-308,
            run_stability_sum_hours=1e308,
        ),
    )
    assert corrupt_ema.current_pct is None
    assert corrupt_ema.level == "unknown"
    assert corrupt_ema.unavailable is True
    assert corrupt_ema.instant_score is None
    assert corrupt_ema.run_avg_pct is None
    assert corrupt_ema.run_avg_score == 100.0

    no_metrics = resolve_stability_summary(
        _make_tick_result(growbox_metrics=None),
        PersistentCounters(
            stability_score_ema=82.0,
            run_stability_hours=2.0,
            run_stability_sum_hours=250.0,
        ),
    )
    assert no_metrics.level == "poor"
    assert no_metrics.unavailable is True
    assert no_metrics.run_avg_pct == 100.0
    assert no_metrics.run_avg_score == 100.0


def test_stability_sensor_uses_read_model_and_hides_stale_ema() -> None:
    """sensor.*_stability_score matches cards and returns None when sensors fail."""
    desc = next(d for d in GROWBOX_SENSOR_DESCRIPTIONS if d.key == "stability_score")
    assert desc.value_fn is not None

    offline_data = _make_coordinator_data(
        result=_make_tick_result(
            limiting="sensor_unavailable",
            instant_score=0.0,
            growbox_metrics=None,
            counters=PersistentCounters(stability_score_ema=99.0),
        )
    )
    assert desc.value_fn(offline_data) is None

    online_data = _make_coordinator_data(
        result=_make_tick_result(
            limiting="optimal",
            instant_score=95.0,
            growbox_metrics=_NOMINAL_METRICS,
            counters=PersistentCounters(stability_score_ema=93.14),
        )
    )
    assert desc.value_fn(online_data) == 93.1


def test_projected_run_cost_sensor_cache_keys_on_values_not_object_id() -> None:
    """Mutating inputs on the same coordinator.data object invalidates forecast cache."""
    start = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    now = start + timedelta(hours=48)
    counters = PersistentCounters(
        run_started_at=start, energy=EnergyCounters(energy_kwh_current_run=10.0)
    )
    # Keep a mutable wrapper so id(data) stays identical across the in-place counters mutation.
    data = SimpleNamespace(
        snapshot=SimpleNamespace(now_utc=now),
        result=SimpleNamespace(counters=counters),
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="e1",
        title="Tent",
        data={CONF_GENETICS_TYPE: "photoperiod"},
        options={"electricity_price_per_kwh": 0.30},
    )
    coord = SimpleNamespace(
        entry=entry,
        stored_state=SimpleNamespace(active_phase=GrowthPhase.EARLY_VEG),
        data=data,
    )
    sensor = KrautControlProjectedRunCostSensor(_as_coordinator(coord))
    first = sensor._compute_projection()
    assert first.projection is not None
    # Same object id(data) with updated energy MUST recompute instead of hitting stale id(data) cache
    data.result.counters = replace(counters, energy=EnergyCounters(energy_kwh_current_run=20.0))
    second = sensor._compute_projection()
    assert second.projection is not None
    assert second.projection.projected_total_kwh > first.projection.projected_total_kwh


def test_entry_display_name_handles_empty_whitespace_and_none() -> None:
    """Empty, whitespace, or None CONF_NAME falls back to title then DEFAULT_NAME."""
    assert (
        entry_display_name(MockConfigEntry(domain=DOMAIN, data={CONF_NAME: ""}, title="Tent A"))
        == "Tent A"
    )
    assert (
        entry_display_name(MockConfigEntry(domain=DOMAIN, data={CONF_NAME: "   "}, title="Tent B"))
        == "Tent B"
    )
    assert (
        entry_display_name(MockConfigEntry(domain=DOMAIN, data={CONF_NAME: None}, title=""))
        == DEFAULT_NAME
    )
    assert (
        entry_display_name(MockConfigEntry(domain=DOMAIN, data={CONF_NAME: " My Box "}, title="X"))
        == "My Box"
    )


def test_compute_clamped_lung_room_update_respects_tuning_bounds() -> None:
    """Lung room clamping matches TUNING_BOUNDS instead of wider hardcoded limits."""
    new_min, changed_min = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 24.0},
        CONF_MIN_ROOM_TEMP_C,
        30.0,
    )
    assert new_min[CONF_MIN_ROOM_TEMP_C] == TUNING_BOUNDS[CONF_MIN_ROOM_TEMP_C].maximum == 26.0
    assert new_min[CONF_MAX_ROOM_TEMP_C] == 26.5
    assert changed_min == {CONF_MIN_ROOM_TEMP_C: 26.0, CONF_MAX_ROOM_TEMP_C: 26.5}

    new_max, changed_max = compute_clamped_lung_room_update(
        {CONF_MIN_ROOM_TEMP_C: 18.0, CONF_MAX_ROOM_TEMP_C: 24.0},
        CONF_MAX_ROOM_TEMP_C,
        13.0,
    )
    assert new_max[CONF_MAX_ROOM_TEMP_C] == TUNING_BOUNDS[CONF_MAX_ROOM_TEMP_C].minimum == 16.0
    assert new_max[CONF_MIN_ROOM_TEMP_C] == 15.5
    assert changed_max == {CONF_MAX_ROOM_TEMP_C: 16.0, CONF_MIN_ROOM_TEMP_C: 15.5}


async def test_write_shared_room_settings_suppression_safety(hass: HomeAssistant) -> None:
    """No-op, exception rollback, and non-LOADED sibling never leak suppression tokens."""
    origin_entry = make_growbox_entry(
        name="Origin",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "lung_room_basement",
                "data": {CONF_ROOM_NAME: "Basement", CONF_MAX_ROOM_RH_PCT: 55.0},
            }
        ],
    )
    origin_entry.add_to_hass(hass)
    origin_entry.mock_state(hass, ConfigEntryState.LOADED)
    origin_entry.add_update_listener(MagicMock())

    sibling_entry = make_growbox_entry(
        name="Sibling",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "lung_room_basement",
                "data": {CONF_ROOM_NAME: "Basement", CONF_MAX_ROOM_RH_PCT: 55.0},
            }
        ],
    )
    sibling_entry.add_to_hass(hass)
    # Mid-setup sibling: runtime_data present, NOT LOADED yet and no update_listeners
    sibling_coord = SimpleNamespace(
        entry=sibling_entry,
        _count=0,
        suppress_next_reload=MagicMock(),
        consume_reload_suppression=MagicMock(),
    )
    sibling_entry.runtime_data = SimpleNamespace(coordinator=sibling_coord)

    origin_suppress = 0

    def _sup() -> None:
        nonlocal origin_suppress
        origin_suppress += 1

    def _consume() -> bool:
        nonlocal origin_suppress
        if origin_suppress > 0:
            origin_suppress -= 1
            return True
        return False

    origin_coord = _as_coordinator(
        SimpleNamespace(
            entry=origin_entry,
            room_key="basement",
            suppress_next_reload=_sup,
            consume_reload_suppression=_consume,
        )
    )
    origin_sub = next(iter(origin_entry.subentries.values()))
    arbiter = LungRoomDomainCoordinator.async_get(hass)

    # 1) Empty changed_keys returns early without arming suppression or touching siblings
    assert arbiter.write_shared_room_settings(origin_coord, origin_sub, origin_sub.data, {}) == []
    assert origin_suppress == 0

    # 2) Exception during async_update_subentry rolls back suppression cleanly
    with (
        patch.object(
            hass.config_entries,
            "async_update_subentry",
            side_effect=RuntimeError("boom"),
        ),
        pytest.raises(RuntimeError, match="boom"),
    ):
        arbiter.write_shared_room_settings(
            origin_coord,
            origin_sub,
            {**origin_sub.data, CONF_MAX_ROOM_RH_PCT: 60.0},
            {CONF_MAX_ROOM_RH_PCT: 60.0},
        )
    assert origin_suppress == 0

    # 3) Mid-setup sibling does NOT get suppress_next_reload() armed
    siblings = arbiter.write_shared_room_settings(
        origin_coord,
        origin_sub,
        {**origin_sub.data, CONF_MAX_ROOM_RH_PCT: 60.0},
        {CONF_MAX_ROOM_RH_PCT: 60.0},
    )
    assert siblings == []
    sibling_coord.suppress_next_reload.assert_not_called()


async def test_entry_runs_unloaded_fixes(hass: HomeAssistant) -> None:
    """Ignore stale runtime_data unless LOADED, sanitize genetics, keep entry defaults."""
    entry = make_growbox_entry(
        name="Unloaded Box",
        genetics_type="photoperiod",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        operating_mode=OperatingMode.ADVISOR.value,
    )
    entry.add_to_hass(hass)
    # Stale runtime_data while NOT LOADED must NOT be invoked
    dead_coord = SimpleNamespace(
        async_clear_zone_lockout=AsyncMock(),
    )
    entry.runtime_data = SimpleNamespace(coordinator=dead_coord)
    assert entry.state is not ConfigEntryState.LOADED

    # Unloaded clear_lockout with no store yet preserves configured phase & mode defaults
    assert await async_clear_irrigation_lockout(hass, entry, "zone_1") is True
    dead_coord.async_clear_zone_lockout.assert_not_awaited()
    loaded_state = await KrautControlStore(hass, entry.entry_id).async_load()
    assert loaded_state.active_phase is GrowthPhase.LATE_FLOWER
    assert loaded_state.operating_mode is OperatingMode.ADVISOR


def test_coercion_and_entity_state_helpers(hass: HomeAssistant) -> None:
    """Direct unit coverage for coercion.py and entity_state.py edge cases."""
    assert opt_str("  hello  ") == "hello"
    assert opt_str("   ") is None
    assert opt_str(123) is None
    assert safe_float(True, 1.5) == 1.5
    assert safe_float(math.nan, 1.5) == 1.5
    assert safe_float(math.inf, 1.5) == 1.5
    assert safe_float("2.25", 1.5) == 2.25
    assert safe_int(True, 7) == 7
    assert safe_int("bad", 7) == 7
    assert safe_int("24.0", 7) == 24
    assert safe_enum(GrowthPhase, "late_flower", GrowthPhase.EARLY_VEG) is GrowthPhase.LATE_FLOWER
    assert safe_enum(GrowthPhase, "bogus", GrowthPhase.EARLY_VEG) is GrowthPhase.EARLY_VEG
    t0 = datetime(2026, 5, 1, 12, 0, tzinfo=UTC)
    assert days_since(t0, t0 - timedelta(hours=5)) == 1
    assert days_since(t0, t0 + timedelta(days=3, hours=2)) == 4

    # Missing entity has opposite semantics for is_missing_or_unavailable vs is_present_but_unavailable
    assert is_state_unavailable(None) is True
    assert is_missing_or_unavailable(hass, "sensor.does_not_exist") is True
    assert is_present_but_unavailable(hass, "sensor.does_not_exist") is False

    hass.states.async_set("sensor.offline", "unavailable")
    assert is_missing_or_unavailable(hass, "sensor.offline") is True
    assert is_present_but_unavailable(hass, "sensor.offline") is True

    hass.states.async_set("sensor.power_kw", "1.2", {"unit_of_measurement": "kW"})
    assert power_watts_from_state(hass.states.get("sensor.power_kw")) == pytest.approx(1200.0)
    hass.states.async_set("sensor.power_mw", "500", {"unit_of_measurement": "mW"})
    assert power_watts_from_state(hass.states.get("sensor.power_mw")) == pytest.approx(0.5)
    hass.states.async_set("sensor.power_neg", "-10", {"unit_of_measurement": "W"})
    assert power_watts_from_state(hass.states.get("sensor.power_neg")) is None


def test_capabilities_preset_mode_and_cold_boot_registry_parity(hass: HomeAssistant) -> None:
    """PRESET_MODE fans and cold-boot registry features agree across capabilities & adapters."""
    # Online fan supporting only PRESET_MODE (no SET_SPEED) is stepped/variable everywhere
    hass.states.async_set(
        "fan.preset_only",
        "on",
        {"supported_features": int(FanEntityFeature.PRESET_MODE)},
    )
    assert inspect_entity_control_tier(hass, "fan.preset_only") == TIER_STEPPED
    assert fan_variable_speed_status(hass, "fan.preset_only") is True
    adapter = FanActuatorAdapter(
        hass,
        actuator_id="fan.preset_only",
        entity_id="fan.preset_only",
        role=ActuatorRole.EXHAUST_FAN,
    )
    assert adapter.ui_capability_kind() == "variable"

    # Cold-boot fan (state=None) falls back to entity-registry supported_features in adapter too
    reg = er.async_get(hass)
    reg.async_get_or_create(
        "fan",
        "test",
        "cold_boot_var_fan",
        suggested_object_id="cold_boot_var",
        supported_features=int(FanEntityFeature.SET_SPEED),
    )
    cold_adapter = FanActuatorAdapter(
        hass,
        actuator_id="fan.cold_boot_var",
        entity_id="fan.cold_boot_var",
        role=ActuatorRole.EXHAUST_FAN,
    )
    assert hass.states.get("fan.cold_boot_var") is None
    assert cold_adapter.ui_capability_kind() == "variable"


def test_adopt_transient_snapshot_guards_primary_entity_id(hass: HomeAssistant) -> None:
    """adopt_transient_snapshot only transfers snapshots for the same primary entity."""
    old_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="fan.vent_a",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.vent_a",
    )
    old_adapter._transient_snapshot = RoomVentilationSnapshot(
        primary_entity_id="fan.vent_a",
        primary_state="on",
        primary_percentage=50.0,
    )

    same_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="fan.vent_a",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.vent_a",
    )
    same_adapter.adopt_transient_snapshot(old_adapter)
    assert same_adapter.has_transient_snapshot is True

    different_adapter = RoomVentilationAdapter(
        hass,
        actuator_id="fan.vent_b",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.vent_b",
    )
    different_adapter.adopt_transient_snapshot(old_adapter)
    assert different_adapter.has_transient_snapshot is False

    # Swapping extract_fan_entity_id while keeping primary_entity_id must also reject adoption
    old_with_extract = RoomVentilationAdapter(
        hass,
        actuator_id="fan.vent_a",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.vent_a",
        extract_fan_entity_id="fan.extract_a",
    )
    old_with_extract._transient_snapshot = RoomVentilationSnapshot(
        primary_entity_id="fan.vent_a",
        primary_state="on",
        primary_percentage=50.0,
        extract_entity_id="fan.extract_a",
        extract_state="on",
        extract_percentage=40.0,
    )
    swapped_extract = RoomVentilationAdapter(
        hass,
        actuator_id="fan.vent_a",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.vent_a",
        extract_fan_entity_id="fan.extract_b",
    )
    swapped_extract.adopt_transient_snapshot(old_with_extract)
    assert swapped_extract.has_transient_snapshot is False


def test_run_repository_selectors_and_search_order() -> None:
    """RunRepository is the single resolver for active/post-harvest/archived selectors."""
    now = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    arch1 = LastRunSummary(
        run_id="Run-001",
        run_number=1,
        started_at=now,
        finished_at=now,
        total_days=60,
        flower_days=40,
        total_energy_kwh=100.0,
        average_stability_score=90.0,
    )
    arch2 = LastRunSummary(
        run_id="Run-002",
        run_number=2,
        started_at=now,
        finished_at=now,
        total_days=65,
        flower_days=45,
        total_energy_kwh=110.0,
        average_stability_score=92.0,
    )
    # Post-harvest state: active current_run_id ("run-002") matches latest archived run (different case)
    state = StoredGrowboxState(run_counter=2, run_history=[arch1, arch2])
    repo = runs_of(state)

    assert repo.current_already_archived is True
    assert repo.require_latest_archived() is arch2

    # UI/export selector: "current" -> active; plain run_id -> archived even post-harvest
    t_cur = repo.resolve_selector(ACTIVE_RUN_SELECTOR, prefer_archived_on_id=True)
    assert t_cur is not None and t_cur.is_active is True
    t_arch = repo.resolve_selector("run-002", prefer_archived_on_id=True)
    assert t_arch is not None and t_arch.is_active is False and t_arch.archived is arch2

    # Metadata edit selector: current_run_id matches active first
    t_meta = repo.resolve_selector("RUN-002", prefer_archived_on_id=False)
    assert t_meta is not None and t_meta.is_active is True
    t_old = repo.resolve_selector("run-001", prefer_archived_on_id=False)
    assert t_old is not None and t_old.is_active is False and t_old.archived is arch1
    assert repo.resolve_selector("missing") is None

    # Search order: None searches active + all archived newest-first; "current" searches active only;
    # post-harvest current_run_id falls through to its archive; unknown raises KeyError.
    assert repo.resolve_search_order(None) == (True, (arch2, arch1))
    assert repo.resolve_search_order("current") == (True, ())
    assert repo.resolve_search_order("run-002") == (True, (arch2,))
    assert repo.resolve_search_order("run-001") == (False, (arch1,))
    with pytest.raises(KeyError):
        repo.resolve_search_order("does-not-exist")

    empty_repo = runs_of(StoredGrowboxState(run_counter=3))
    with pytest.raises(LookupError):
        empty_repo.require_latest_archived()
    t_live = empty_repo.resolve_selector("run-003", prefer_archived_on_id=True)
    assert t_live is not None and t_live.is_active is True


def test_evaluate_growbox_alerts_carbon_filter_and_tuning_bounds() -> None:
    """evaluate_growbox_alerts, carbon filter wear, and TUNING_BOUNDS parity."""
    akf_entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}],
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    coord_stub = _as_coordinator(
        SimpleNamespace(
            entry=akf_entry,
            lung_room_subentry=None,
            irrigation_zone_subentries=[],
            curing_container_subentries=[],
        )
    )
    # None data yields empty alert snapshot safely when no wear reached replacement
    empty_snap = evaluate_growbox_alerts(coord_stub, None)
    assert empty_snap.light_leak_codes == frozenset()
    assert empty_snap.lamp_on_in_guarded_dark is False
    assert empty_snap.carbon_filter_replace is None

    # Cold-start parity (data=None): overdue AKF wear in stored_state still produces replace alert
    coord_cold_akf = _as_coordinator(
        SimpleNamespace(
            entry=akf_entry,
            stored_state=SimpleNamespace(
                counters=PersistentCounters(
                    carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.98
                )
            ),
            lung_room_subentry=None,
            irrigation_zone_subentries=[],
            curing_container_subentries=[],
        )
    )
    cold_snap = evaluate_growbox_alerts(coord_cold_akf, None)
    assert cold_snap.carbon_filter_replace is not None
    assert cold_snap.carbon_filter_replace.status == "replace"
    assert cold_snap.carbon_filter_replace.alert_severity == "warning"

    # Unrounded boundary precision: 6399.96 h / 7599.96 h / 7999.96 h never cross thresholds early
    w_near_80 = compute_carbon_filter_wear(
        akf_entry, PersistentCounters(carbon_filter_wear_hours=6399.96)
    )
    assert w_near_80 is not None
    assert w_near_80.wear_pct == 79.9
    assert w_near_80.status == "ok"

    w_near_95 = compute_carbon_filter_wear(
        akf_entry, PersistentCounters(carbon_filter_wear_hours=7599.96)
    )
    assert w_near_95 is not None
    assert w_near_95.wear_pct == 94.9
    assert w_near_95.display_pct == 94
    assert w_near_95.status == "warning"

    w_near_100_frac = compute_carbon_filter_wear(
        akf_entry, PersistentCounters(carbon_filter_wear_hours=7999.96)
    )
    assert w_near_100_frac is not None
    assert w_near_100_frac.wear_pct == 99.9
    assert w_near_100_frac.status == "replace"
    assert w_near_100_frac.alert_severity == "warning"

    # Non-finite NaN/Inf wear inputs are sanitized safely instead of crashing display_pct/severity
    for bad_hours in (float("nan"), float("inf"), float("-inf"), -10.0):
        w_bad = compute_carbon_filter_wear(
            akf_entry, PersistentCounters(carbon_filter_wear_hours=bad_hours)
        )
        assert w_bad is not None
        assert w_bad.wear_hours == 0.0
        assert w_bad.wear_pct == 0.0
        assert w_bad.display_pct == 0
        assert w_bad.status == "ok"
    nan_wear = CarbonFilterWear(0.0, 8000.0, float("nan"), "ok")
    inf_wear = CarbonFilterWear(0.0, 8000.0, float("inf"), "ok")
    assert nan_wear.display_pct == 0
    assert nan_wear.severity == "ok"
    assert nan_wear.alert_severity == "warning"
    assert inf_wear.display_pct == 0
    assert inf_wear.severity == "ok"
    assert _classify_akf_status(float("nan")) == "ok"

    # Carbon filter wear classification (ok / warning / replace / disabled)
    assert (
        compute_carbon_filter_wear(
            MockConfigEntry(domain=DOMAIN, data={}),
            PersistentCounters(carbon_filter_wear_hours=1000.0),
        )
        is None
    )
    w_ok = compute_carbon_filter_wear(akf_entry, PersistentCounters(carbon_filter_wear_hours=100.0))
    assert w_ok is not None and w_ok.status == "ok" and w_ok.severity == "ok"
    assert w_ok.display_pct == 1
    w_warn = compute_carbon_filter_wear(
        akf_entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.85),
    )
    assert w_warn is not None and w_warn.status == "warning" and w_warn.severity == "warning"
    # Boundary clamping prevents 7999h (99.9875%) from rounding prematurely into 100% / error
    w_near_100 = compute_carbon_filter_wear(
        akf_entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS - 1.0),
    )
    assert w_near_100 is not None
    assert w_near_100.wear_pct == 99.9
    assert w_near_100.display_pct == 99
    assert w_near_100.status == "replace"
    assert w_near_100.severity == "warning"
    assert w_near_100.alert_severity == "warning"
    w_rep = compute_carbon_filter_wear(
        akf_entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.98),
    )
    assert w_rep is not None and w_rep.status == "replace" and w_rep.alert_severity == "warning"
    w_over = compute_carbon_filter_wear(
        akf_entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS),
    )
    assert w_over is not None and w_over.status == "replace"
    assert w_over.severity == "error" and w_over.alert_severity == "error"

    # Parity: every NUMBER_DESCRIPTIONS entry present in TUNING_BOUNDS uses identical bounds
    for desc in NUMBER_DESCRIPTIONS:
        if desc.option_key in TUNING_BOUNDS:
            bound = TUNING_BOUNDS[desc.option_key]
            assert desc.native_min_value == bound.minimum
            assert desc.native_max_value == bound.maximum


def test_assess_growbox_mold_canopy_probes_and_sanitization() -> None:
    """Tent mold assessment mirrors conservative lower-probe psychrometrics and drops NaNs."""
    assert (
        assess_growbox_mold(_make_coordinator_data(result=_make_tick_result(growbox_metrics=None)))
        is None
    )

    nan_metrics = replace(_NOMINAL_METRICS, relative_humidity_pct=float("nan"))
    assert (
        assess_growbox_mold(
            _make_coordinator_data(result=_make_tick_result(growbox_metrics=nan_metrics))
        )
        is None
    )

    # Safe baseline tent metrics
    safe = assess_growbox_mold(_make_coordinator_data())
    assert safe is not None
    assert safe.at_risk is False
    assert safe.rh_pct == 52.0

    # Cooler, damper lower mold probe projects canopy leaf-air delta and triggers condensation risk
    cool_probe_data = _make_coordinator_data(
        growbox=ZoneEnvironment(
            ZoneKind.GROWBOX,
            24.0,
            52.0,
            leaf_temperature_c=23.0,
            mold_relative_humidity_pct=92.0,
            mold_temperature_c=19.0,
        ),
    )
    cool_mold = assess_growbox_mold(cool_probe_data)
    assert cool_mold is not None
    assert cool_mold.rh_pct == 92.0
    assert cool_mold.condensation_risk is True
    assert cool_mold.at_risk is True
    assert cool_mold.dew_point_spread_c < _NOMINAL_METRICS.leaf_dew_point_spread_c

    # Non-finite probe values and warmer canopy leaf-temp deltas never falsify or overflow spread
    nan_probe_data = _make_coordinator_data(
        growbox=ZoneEnvironment(
            ZoneKind.GROWBOX,
            24.0,
            52.0,
            mold_relative_humidity_pct=float("nan"),
            mold_temperature_c=float("inf"),
        )
    )
    nan_probe_mold = assess_growbox_mold(nan_probe_data)
    assert nan_probe_mold is not None
    assert nan_probe_mold.rh_pct == 52.0
    assert nan_probe_mold.at_risk is False

    # Missing leaf_temp_c (non-finite) falls back directly to mold_temp
    no_leaf_metrics = replace(_NOMINAL_METRICS, leaf_temp_c=float("nan"))
    no_leaf_mold = assess_growbox_mold(
        _make_coordinator_data(
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                24.0,
                52.0,
                mold_temperature_c=20.0,
                mold_relative_humidity_pct=65.0,
            ),
            result=_make_tick_result(growbox_metrics=no_leaf_metrics),
        )
    )
    assert no_leaf_mold is not None
    assert no_leaf_mold.rh_pct == 65.0

    # Extreme finite air/leaf temperatures causing non-finite leaf_delta fall back to mold_temp
    extreme_delta_metrics = replace(_NOMINAL_METRICS, air_temp_c=1e308, leaf_temp_c=-1e308)
    extreme_delta_mold = assess_growbox_mold(
        _make_coordinator_data(
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                24.0,
                52.0,
                mold_temperature_c=20.0,
                mold_relative_humidity_pct=60.0,
            ),
            result=_make_tick_result(growbox_metrics=extreme_delta_metrics),
        )
    )
    assert extreme_delta_mold is not None
    assert extreme_delta_mold.rh_pct == 60.0

    # Extreme mold_temp causing non-finite projected leaf temp & NaN psychrometric spread keeps base spread
    extreme_proj_metrics = replace(_NOMINAL_METRICS, air_temp_c=1e307, leaf_temp_c=-1e308)
    extreme_proj_mold = assess_growbox_mold(
        _make_coordinator_data(
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                24.0,
                52.0,
                mold_temperature_c=-1e308,
                mold_relative_humidity_pct=60.0,
            ),
            result=_make_tick_result(growbox_metrics=extreme_proj_metrics),
        )
    )
    assert extreme_proj_mold is not None
    assert extreme_proj_mold.dew_point_spread_c == _NOMINAL_METRICS.leaf_dew_point_spread_c

    # MoldAssessment.at_risk handles non-finite RH/ceiling safely
    assert MoldAssessment(float("nan"), 60.0, False, 3.0, 2.0).at_risk is False
    assert MoldAssessment(float("nan"), 60.0, True, 3.0, 2.0).at_risk is True


def test_assess_lung_room_mold_arbitration_and_fallback() -> None:
    """Lung Room mold uses arbiter max RH when finite and falls back to controller config."""
    assert assess_lung_room_mold(_make_coordinator_data()) is None

    room_metrics = compute_psychrometrics(22.0, 62.0, leaf_temp_c=21.0)
    # Falls back to snapshot.config.lung_room_max_rh_pct when room_arbitration is None
    cfg_data = _make_coordinator_data(
        config=ControllerConfig(lung_room_max_rh_pct=65.0),
        result=_make_tick_result(lung_room_metrics=room_metrics),
    )
    cfg_mold = assess_lung_room_mold(cfg_data)
    assert cfg_mold is not None
    assert cfg_mold.max_rh_pct == 65.0
    assert cfg_mold.at_risk is False

    # Arbitration effective_max_room_rh_pct overrides config when finite
    arb = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="box1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=58.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
    )
    arb_mold = assess_lung_room_mold(
        _make_coordinator_data(
            config=ControllerConfig(lung_room_max_rh_pct=65.0),
            result=_make_tick_result(lung_room_metrics=room_metrics),
            room_arbitration=arb,
        )
    )
    assert arb_mold is not None
    assert arb_mold.max_rh_pct == 58.0
    assert arb_mold.at_risk is True

    # Non-finite room metrics return None
    bad_room = replace(room_metrics, relative_humidity_pct=float("nan"))
    assert (
        assess_lung_room_mold(
            _make_coordinator_data(result=_make_tick_result(lung_room_metrics=bad_room))
        )
        is None
    )


def test_collect_override_summary_holds_exclusions_and_deduplication() -> None:
    """collect_override_summary normalizes prefixes, TZ-naive timestamps, and deduplicates IDs."""
    now = _DEFAULT_NOW
    future_aware = now + timedelta(minutes=20)
    later_aware = now + timedelta(minutes=45)
    past_aware = now - timedelta(minutes=5)
    future_naive = (now + timedelta(minutes=30)).replace(tzinfo=None)
    past_naive = (now - timedelta(minutes=10)).replace(tzinfo=None)

    actuators = (
        ActuatorStateSnapshot(
            "   ", ActuatorRole.EXHAUST_FAN, True, manual_hold_until=future_aware
        ),
        ActuatorStateSnapshot(
            "exhaust_fan:fan.ex",
            ActuatorRole.EXHAUST_FAN,
            True,
            manual_hold_until=future_aware,
            excluded=True,
            excluded_until=None,
        ),
        ActuatorStateSnapshot(
            "fan.ex",
            ActuatorRole.EXHAUST_FAN,
            True,
            manual_hold_until=past_aware,
            excluded=True,
            excluded_until=past_aware,
        ),
        ActuatorStateSnapshot(
            "light.grow",
            ActuatorRole.GROW_LIGHT,
            True,
            manual_hold_until=future_naive,
            excluded=True,
            excluded_until=future_naive,
        ),
        ActuatorStateSnapshot(
            "heater.tent",
            ActuatorRole.HEATER,
            False,
            manual_hold_until=past_naive,
            excluded=True,
            excluded_until=past_naive,
        ),
    )
    data = _make_coordinator_data(
        actuators=actuators,
        room_manual_holds={
            "  ": later_aware,
            "room_dehumidifier:humidifier.room_dehum": later_aware,
            "fan.expired_room": past_aware,
            "fan.ex": future_aware,
        },
        room_exclusions={
            " ": None,
            "room_ventilation:fan.room_vent": None,
            "heater.room": future_aware,
            "cooler.room_expired": past_aware,
            "fan.ex": None,
        },
    )
    summary = collect_override_summary(data, now)
    assert summary.latest_hold_until == later_aware
    assert summary.held_entity_ids == ("fan.ex", "light.grow", "humidifier.room_dehum")
    assert summary.excluded_entity_ids == ("fan.ex", "light.grow", "heater.room", "fan.room_vent")

    # Back-compat iterable (bare set) room_exclusions path
    legacy_data = replace(
        _make_coordinator_data(),
        room_exclusions=cast(Mapping[str, datetime | None], {"fan.legacy_b", "fan.legacy_a", " "}),
    )
    legacy_summary = collect_override_summary(legacy_data, now)
    assert legacy_summary.latest_hold_until is None
    assert legacy_summary.held_entity_ids == ()
    assert legacy_summary.excluded_entity_ids == ("fan.legacy_a", "fan.legacy_b")


def test_reservoir_drift_light_leaks_and_alert_matrix() -> None:
    """evaluate_growbox_alerts aggregates mold, leaks, faults, irrigation, curing, and AKF."""
    assert light_leak_codes(None) == frozenset()
    assert reservoir_drift_state(_make_irrigation_runtime()) is None
    assert (
        reservoir_drift_state(
            _make_irrigation_runtime(ec_ms_cm=float("nan"), ph=float("inf"), water_temp_c=None)
        )
        is None
    )
    assert (
        reservoir_drift_state(_make_irrigation_runtime(ph=6.1, nutrient_drift_detected=False))
        is False
    )
    assert (
        reservoir_drift_state(_make_irrigation_runtime(ec_ms_cm=2.4, nutrient_drift_detected=True))
        is True
    )

    lung_sub = _make_subentry("sub_lung", SUBENTRY_TYPE_LUNG_ROOM, {CONF_ROOM_NAME: "Basement"})
    irr_locked = _make_subentry(
        "z_locked", SUBENTRY_TYPE_IRRIGATION_ZONE, {CONF_ZONE_NAME: "Bed A"}
    )
    irr_unavail = _make_subentry("z_unavail", SUBENTRY_TYPE_IRRIGATION_ZONE, {}, title="Bed B")
    irr_healthy = _make_subentry(
        "z_healthy", SUBENTRY_TYPE_IRRIGATION_ZONE, {CONF_ZONE_NAME: "Bed Healthy"}
    )
    irr_missing = _make_subentry(
        "z_missing", SUBENTRY_TYPE_IRRIGATION_ZONE, {CONF_ZONE_NAME: "Bed C"}
    )
    jar_ok = _make_subentry(
        "jar_ok", SUBENTRY_TYPE_CURING_CONTAINER, {CONF_CONTAINER_NAME: "Jar 1"}
    )
    jar_burp = _make_subentry(
        "jar_burp",
        SUBENTRY_TYPE_CURING_CONTAINER,
        {CONF_CONTAINER_NAME: "Jar 2", CONF_BURP_ALERT_RH_PCT: 64.0},
    )
    jar_missing_snap = _make_subentry(
        "jar_nosnap", SUBENTRY_TYPE_CURING_CONTAINER, {}, title="Jar 3"
    )

    high_room_metrics = compute_psychrometrics(21.0, 72.0, leaf_temp_c=20.0)
    high_tent_metrics = compute_psychrometrics(24.0, 78.0, leaf_temp_c=23.0)
    tick_res = _make_tick_result(
        growbox_metrics=high_tent_metrics,
        lung_room_metrics=high_room_metrics,
        safety_events=(
            SafetyEvent(
                "flowering_dark_period_light_on", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "leak"
            ),
            SafetyEvent("unrelated_event", PriorityTier.P3_AGRONOMIC_TARGET, "other"),
        ),
        curing_burp_container_ids=("jar_burp", "jar_nosnap"),
    )
    data = _make_coordinator_data(
        result=tick_res,
        curing_containers=(
            CuringContainerSnapshot("jar_burp", "Jar 2", humidity_pct=66.5, temperature_c=19.0),
        ),
        irrigation_zones={
            "z_locked": _make_irrigation_runtime(
                "z_locked",
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
                leak_sensor_unavailable=True,
                ec_ms_cm=2.2,
                nutrient_drift_detected=True,
            ),
            "z_unavail": _make_irrigation_runtime(
                "z_unavail",
                leak_sensor_unavailable=True,
                ph=6.0,
                nutrient_drift_detected=False,
            ),
            "z_healthy": _make_irrigation_runtime(
                "z_healthy",
                leak_sensor_unavailable=False,
                ph=6.1,
                nutrient_drift_detected=False,
            ),
        },
        sensor_degraded=True,
        in_startup_grace=False,
        device_fault_reasons=("exhaust_no_power",),
    )
    coord = _as_coordinator(
        SimpleNamespace(
            entry=MockConfigEntry(domain=DOMAIN, data={}),
            lung_room_subentry=lung_sub,
            irrigation_zone_subentries=[irr_locked, irr_unavail, irr_healthy, irr_missing],
            curing_container_subentries=[jar_ok, jar_burp, jar_missing_snap],
        )
    )

    assert device_fault_active(data) is True
    assert sensor_degraded_active(data) is True
    grace_data = replace(data, in_startup_grace=True)
    assert device_fault_active(grace_data) is False
    assert sensor_degraded_active(grace_data) is False

    snap = evaluate_growbox_alerts(coord, data)
    assert snap.light_leak_codes == frozenset({"flowering_dark_period_light_on"})
    assert snap.lamp_on_in_guarded_dark is True
    assert snap.device_fault_reasons == ("exhaust_no_power",)
    assert snap.growbox_mold is not None and snap.growbox_mold.at_risk is True
    assert snap.lung_room_mold is not None and snap.lung_room_mold.at_risk is True
    assert snap.lung_room_subentry_id == "sub_lung"
    assert snap.sensor_degraded is True
    assert [(a.subentry_id, a.zone_name, a.lockout_key) for a in snap.irrigation_lockouts] == [
        ("z_locked", "Bed A", "locked_leak")
    ]
    assert [(z.subentry_id, z.zone_name) for z in snap.leak_sensor_unavailable_zones] == [
        ("z_unavail", "Bed B")
    ]
    assert [(z.subentry_id, z.zone_name) for z in snap.reservoir_drift_zones] == [
        ("z_locked", "Bed A")
    ]
    assert [
        (j.subentry_id, j.jar_name, j.rh_pct, j.threshold_rh_pct) for j in snap.curing_burp_jars
    ] == [
        ("jar_burp", "Jar 2", 66.5, 64.0),
        ("jar_nosnap", "Jar 3", None, DEFAULT_CURING_JAR_BURP_RH_PCT),
    ]

    # When lung room is within safe RH ceiling, lung_room_mold and lung_room_subentry_id stay None
    safe_room_data = replace(
        data,
        result=replace(
            tick_res, lung_room_metrics=compute_psychrometrics(21.0, 50.0, leaf_temp_c=20.0)
        ),
    )
    safe_snap = evaluate_growbox_alerts(coord, safe_room_data)
    assert safe_snap.lung_room_mold is None
    assert safe_snap.lung_room_subentry_id is None


def test_lung_room_key_emoji_and_punctuation_fallback_avoids_collisions() -> None:
    """Emoji and punctuation-only Lung Room names fall back to immutable subentry IDs."""

    def _sub(sub_id: str, room_name: str, title: str = "") -> ConfigSubentry:
        return _make_subentry(
            sub_id, SUBENTRY_TYPE_LUNG_ROOM, {CONF_ROOM_NAME: room_name}, title=title
        )

    emoji_key = lung_room_key(_sub("sub_emoji", "🌿🌿"))
    punct_key = lung_room_key(_sub("sub_punct", "!!!"))
    blank_key = lung_room_key(_sub("sub_blank", "   "))
    assert emoji_key == "sub_emoji"
    assert punct_key == "sub_punct"
    assert blank_key == "sub_blank"
    assert len({emoji_key, punct_key, blank_key}) == 3
    assert lung_room_key(_sub("sub_norm", "  Basement #1  ")) == "basement_1"
    assert lung_room_key(_sub("sub_unknown", "Unknown")) == "unknown"


async def test_update_entry_in_place_non_loaded_suppression_safety(hass: HomeAssistant) -> None:
    """In-place entry/subentry updates only suppress reloads on LOADED entries with listeners."""
    entry = make_growbox_entry(name="Suppression Box", genetics_type="photoperiod")
    entry.add_to_hass(hass)
    entry.add_update_listener(MagicMock())

    tokens = 0

    def _sup() -> None:
        nonlocal tokens
        tokens += 1

    def _consume() -> bool:
        nonlocal tokens
        if tokens > 0:
            tokens -= 1
            return True
        return False

    stub_coord = SimpleNamespace(suppress_next_reload=_sup, consume_reload_suppression=_consume)

    # 1) Non-LOADED entry with update_listeners must NOT arm reload suppression
    assert entry.state is not ConfigEntryState.LOADED
    changed = update_entry_in_place(
        hass,
        entry,
        data={**entry.data, CONF_GENETICS_TYPE: "autoflower"},
        coordinator=stub_coord,
    )
    assert changed is True
    assert tokens == 0

    # 2) LOADED entry: no-op rolls back suppression token cleanly
    entry.mock_state(hass, ConfigEntryState.LOADED)
    unchanged = update_entry_in_place(
        hass,
        entry,
        data=dict(entry.data),
        coordinator=stub_coord,
    )
    assert unchanged is False
    assert tokens == 0

    # 3) LOADED entry: exception rolls back suppression token cleanly
    with (
        patch.object(
            hass.config_entries,
            "async_update_entry",
            side_effect=RuntimeError("write failed"),
        ),
        pytest.raises(RuntimeError, match="write failed"),
    ):
        update_entry_in_place(
            hass,
            entry,
            options={"electricity_price_per_kwh": 0.4},
            coordinator=stub_coord,
        )
    assert tokens == 0

    # 4) LOADED entry: real mutation arms suppression (consumed by mock update listener flow)
    assert (
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, "electricity_price_per_kwh": 0.42},
            coordinator=stub_coord,
        )
        is True
    )
    assert tokens == 1


def test_run_energy_projection_warmup_and_entry_genetics() -> None:
    """Warmup remaining hours clamp safely and entry_genetics normalizes enum/string inputs."""
    complete = RunEnergyProjection(
        projection=project_run_electricity_cost(
            EnergyForecastInputs(
                current_energy_kwh=20.0,
                elapsed_hours=48.0,
                price_per_kwh=0.30,
                phase=GrowthPhase.EARLY_VEG,
                genetics=GeneticsType.PHOTOPERIOD,
                phase_day=2,
            )
        ),
        elapsed_hours=48.0,
        phase_day=2,
        assumed_remaining_days=60,
    )
    assert complete.warmup_complete is True
    assert complete.warmup_remaining_hours == 0.0

    mid_warmup = RunEnergyProjection(
        None, elapsed_hours=10.0, phase_day=1, assumed_remaining_days=60
    )
    assert mid_warmup.warmup_complete is False
    assert mid_warmup.warmup_remaining_hours == 14.0

    almost_done = RunEnergyProjection(
        None, elapsed_hours=23.98, phase_day=1, assumed_remaining_days=60
    )
    assert almost_done.warmup_remaining_hours == 0.1

    past_warmup = RunEnergyProjection(
        None, elapsed_hours=25.0, phase_day=2, assumed_remaining_days=59
    )
    assert past_warmup.warmup_remaining_hours == 0.0

    nan_elapsed = RunEnergyProjection(
        None, elapsed_hours=float("nan"), phase_day=1, assumed_remaining_days=60
    )
    assert nan_elapsed.warmup_remaining_hours == 24.0

    assert entry_genetics(GeneticsType.AUTOFLOWER) is GeneticsType.AUTOFLOWER
    assert entry_genetics("  AutoFlower ") is GeneticsType.AUTOFLOWER
    assert entry_genetics("unknown") is GeneticsType.PHOTOPERIOD
    assert entry_genetics(None) is GeneticsType.PHOTOPERIOD


def test_collect_completed_and_prior_phase_rates() -> None:
    """Completed and prior phase rates filter corrupt records, deduplicate drying, and stay overflow-safe."""
    t0 = datetime(2026, 1, 1, tzinfo=UTC)
    t1 = datetime(2026, 1, 11, tzinfo=UTC)
    assert collect_completed_phase_rates(None) == {}
    assert collect_completed_phase_rates([]) == {}

    completed = collect_completed_phase_rates(
        [
            # Open phase ignored
            PhaseRecord("early_veg", t0, ended_at=None, duration_days=10, energy_kwh=30.0),
            # Blank phase and invalid energy/duration ignored
            PhaseRecord("   ", t0, ended_at=t1, duration_days=10, energy_kwh=30.0),
            PhaseRecord("early_veg", t0, ended_at=t1, duration_days=0, energy_kwh=30.0),
            PhaseRecord("early_veg", t0, ended_at=t1, duration_days=10, energy_kwh=float("nan")),
            # Two closed records for early_veg combine weighted total_kwh / total_days
            PhaseRecord("Early_Veg", t0, ended_at=t1, duration_days=10, energy_kwh=30.0),
            PhaseRecord("early_veg", t0, ended_at=t1, duration_days=5, energy_kwh=30.0),
            # Tiny energy rounds to 0.0000 and is dropped; summing two extreme records overflows to inf and is dropped
            PhaseRecord("seedling", t0, ended_at=t1, duration_days=10, energy_kwh=1e-7),
            PhaseRecord("stretch", t0, ended_at=t1, duration_days=5, energy_kwh=1e308),
            PhaseRecord("stretch", t0, ended_at=t1, duration_days=5, energy_kwh=1e308),
        ]
    )
    assert completed == {"early_veg": 4.0}

    assert collect_prior_phase_rates(None, genetics=GeneticsType.PHOTOPERIOD) == {}
    assert collect_prior_phase_rates([], genetics=GeneticsType.PHOTOPERIOD) == {}

    # Archived runs with mixed genetics, explicit vs summary drying energy, even/odd medians, and tiny rate
    run_photo_1 = LastRunSummary(
        finished_at=datetime(2026, 2, 1, tzinfo=UTC),
        total_days=80,
        flower_days=45,
        total_energy_kwh=200.0,
        run_id="run-1",
        run_number=1,
        metadata=RunMetadata(genetics_type="photoperiod"),
        drying_days=7,
        drying_energy_kwh=99.0,  # ignored because explicit drying PhaseRecord exists
        phase_history=(
            PhaseRecord("late_flower", t0, ended_at=t1, duration_days=10, energy_kwh=40.0),
            PhaseRecord("drying", t0, ended_at=t1, duration_days=10, energy_kwh=10.0),
            PhaseRecord("   ", t0, ended_at=t1, duration_days=5, energy_kwh=10.0),
            PhaseRecord("seedling", t0, ended_at=t1, duration_days=10, energy_kwh=1e-7),
        ),
    )
    run_photo_2 = LastRunSummary(
        finished_at=datetime(2026, 3, 1, tzinfo=UTC),
        total_days=82,
        flower_days=46,
        total_energy_kwh=220.0,
        run_id="run-2",
        run_number=2,
        metadata=RunMetadata(genetics_type="photoperiod"),
        drying_days=5,
        drying_energy_kwh=15.0,  # used because no explicit drying PhaseRecord
        phase_history=(
            PhaseRecord("late_flower", t0, ended_at=t1, duration_days=10, energy_kwh=60.0),
        ),
    )
    run_auto = LastRunSummary(
        finished_at=datetime(2026, 4, 1, tzinfo=UTC),
        total_days=70,
        flower_days=40,
        total_energy_kwh=150.0,
        run_id="run-3",
        run_number=3,
        metadata=RunMetadata(genetics_type="autoflower"),
        phase_history=(
            PhaseRecord("late_flower", t0, ended_at=t1, duration_days=10, energy_kwh=100.0),
            PhaseRecord("early_veg", t0, ended_at=t1, duration_days=10, energy_kwh=25.0),
        ),
    )
    prior = collect_prior_phase_rates(
        [run_photo_1, run_photo_2, run_auto],
        genetics=GeneticsType.PHOTOPERIOD,
    )
    # late_flower uses same-genetics even median of [4.0, 6.0] = 5.0 (ignoring auto's 10.0)
    # drying uses even median of [1.0, 3.0] = 2.0 (without double-counting 99.0/7 from run-1)
    # early_veg falls back to cross-genetics sample [2.5] because no photo run has it
    assert prior == {"late_flower": 5.0, "drying": 2.0, "early_veg": 2.5}


def test_compute_run_energy_projection_sanitization_and_cache_modes() -> None:
    """Energy projection covers uncached mode, state_revision caching, full-key invalidation, and NaNs."""
    now = _DEFAULT_NOW
    start = now - timedelta(hours=72)
    counters = PersistentCounters(
        run_started_at=start,
        phase_started_at=start,
        energy=EnergyCounters(energy_kwh_current_run=18.0),
    )
    cache = ReadModelCache()

    # 1) Uncached call (cache=None) with bounded parameter clamping
    uncached = compute_run_energy_projection(
        counters=counters,
        now_utc=now,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.AUTOFLOWER,
        price_per_kwh=0.30,
        autoflower_hours_on=float("nan"),
        active_hours_on=30.0,
        active_light_intensity_pct=150.0,
        cache=None,
    )
    assert uncached.projection is not None
    assert uncached.elapsed_hours == pytest.approx(72.0)

    # 2) Non-finite price or energy yields projection=None with remaining-days fallback
    nan_price = compute_run_energy_projection(
        counters=counters,
        now_utc=now,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=float("nan"),
        active_hours_on=float("nan"),
        active_light_intensity_pct=float("nan"),
    )
    assert nan_price.projection is None
    assert nan_price.assumed_remaining_days > 0

    no_start = compute_run_energy_projection(
        counters=PersistentCounters(energy=EnergyCounters(energy_kwh_current_run=float("nan"))),
        now_utc=now,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=-1.0,
    )
    assert no_start.projection is None
    assert no_start.elapsed_hours == 0.0

    # 3) state_revision cache mode hits on same revision and invalidates on bump while reusing prior rates
    archived = [
        LastRunSummary(
            finished_at=datetime(2026, 2, 1, tzinfo=UTC),
            total_days=80,
            flower_days=45,
            total_energy_kwh=200.0,
            run_id="run-001",
            run_number=1,
            metadata=RunMetadata(genetics_type="photoperiod"),
            drying_days=7,
            drying_energy_kwh=14.0,
        )
    ]
    with patch(
        "custom_components.kraut_control.coordinator.read_models.energy.collect_prior_phase_rates",
        wraps=collect_prior_phase_rates,
    ) as spy_prior:
        rev1 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=cache,
            state_revision=1,
        )
        rev1_hit = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=cache,
            state_revision=1,
        )
        assert rev1_hit is rev1
        assert spy_prior.call_count == 1

        rev2 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=cache,
            state_revision=2,
        )
        assert rev2 is not rev1
        assert spy_prior.call_count == 1

    # 4) Full-key cache mode (state_revision=None) invalidates when phase_plan changes on same counters
    full_cache = ReadModelCache()
    f1 = compute_run_energy_projection(
        counters=counters,
        now_utc=now,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=0.30,
        phase_plan={"early_veg": 14},
        cache=full_cache,
    )
    f2 = compute_run_energy_projection(
        counters=counters,
        now_utc=now,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=0.30,
        phase_plan={"early_veg": 28},
        cache=full_cache,
    )
    assert f2 is not f1
    assert f2.assumed_remaining_days > f1.assumed_remaining_days


async def test_read_models_per_tick_memoization_and_invalidation(hass: HomeAssistant) -> None:
    """Shared read models hit per-tick cache and invalidate on state, journal, or history edits."""
    hass.states.async_set("sensor.rm_temp", "24.0")
    hass.states.async_set("sensor.rm_rh", "52.0")
    hass.states.async_set("light.rm_lamp", "on")

    entry = make_growbox_entry(
        name="Memo Tent",
        unique_id="memo_tent_1",
        temp_sensors=("sensor.rm_temp",),
        humidity_sensors=("sensor.rm_rh",),
        grow_light="light.rm_lamp",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        phase_day=45,
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = coord.data.snapshot.now_utc
    local_dt = coord.data.snapshot.local_dt or now

    # 1) Alerts read model: evaluates cleanly without stale single-caller memoization
    a1 = evaluate_growbox_alerts(coord, coord.data)
    a2 = evaluate_growbox_alerts(coord, coord.data)
    assert a1 == a2
    next_data = replace(coord.data, in_startup_grace=False, sensor_degraded=True)
    a3 = evaluate_growbox_alerts(coord, next_data)
    assert a3.sensor_degraded is True
    assert a3 != a1

    # 2) Harvest readiness memoization: setup tick already warmed the cache; same tick hits
    #    cache with 0 recomputations, while now_utc / persisted store saves / revision bumps invalidate.
    with patch(
        "custom_components.kraut_control.coordinator.read_models.harvest.evaluate_harvest_readiness",
        wraps=evaluate_harvest_readiness,
    ) as spy_harvest:
        h1 = evaluate_coordinator_harvest_readiness(coord, now_utc=now, local_dt=local_dt)
        h2 = evaluate_coordinator_harvest_readiness(coord, now_utc=now, local_dt=local_dt)
        assert h1 is h2
        assert spy_harvest.call_count == 0

        # Changing now_utc invalidates and caches the new timestamp
        t_later = now + timedelta(minutes=5)
        local_later = local_dt + timedelta(minutes=5)
        h3 = evaluate_coordinator_harvest_readiness(coord, now_utc=t_later, local_dt=local_later)
        h3_cached = evaluate_coordinator_harvest_readiness(
            coord, now_utc=t_later, local_dt=local_later
        )
        assert h3 is not h1
        assert h3_cached is h3
        assert spy_harvest.call_count == 1

        # Persisting a new trichome journal entry bumps state_revision and invalidates cache
        coord.stored_state.current_run_journal.append(
            RunJournalEntry(
                entry_id="j1",
                timestamp_utc=now,
                tags=("note",),
                content="Trichome check",
                phase=GrowthPhase.LATE_FLOWER.value,
                run_day=45,
                phase_day=45,
                trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15),
            )
        )
        await coord.store.async_save(coord.stored_state)
        h4 = evaluate_coordinator_harvest_readiness(coord, now_utc=t_later, local_dt=local_later)
        assert h4 is not h3
        assert spy_harvest.call_count == 2

        # Toggling harvest_ready_marked + bumping revision invalidates
        coord.stored_state.harvest_ready_marked = True
        coord.bump_state_revision()
        h5 = evaluate_coordinator_harvest_readiness(coord, now_utc=t_later, local_dt=local_later)
        assert h5 is not h4
        assert spy_harvest.call_count == 3

        # Explicit cfg override with a different lights_on_time must NOT collide with default cache
        base_cfg = coord.build_controller_config()
        alt_lights_on = time(9, 0) if base_cfg.lights_on_time != time(9, 0) else time(10, 0)
        h6 = evaluate_coordinator_harvest_readiness(
            coord,
            now_utc=t_later,
            local_dt=local_later,
            cfg=replace(base_cfg, lights_on_time=alt_lights_on),
        )
        assert h6 is not h5
        assert spy_harvest.call_count == 4
        h7 = evaluate_coordinator_harvest_readiness(coord, now_utc=t_later, local_dt=local_later)
        assert h7 is not h6
        assert spy_harvest.call_count == 5

    # 3) Energy projection & prior_phase_rates memoization
    start = now - timedelta(hours=72)
    counters = PersistentCounters(
        run_started_at=start,
        phase_started_at=start,
        energy=EnergyCounters(energy_kwh_current_run=18.0),
    )
    archived = [
        LastRunSummary(
            finished_at=datetime(2026, 2, 1, tzinfo=UTC),
            total_days=80,
            flower_days=45,
            total_energy_kwh=200.0,
            run_id="run-001",
            run_number=1,
            metadata=RunMetadata(genetics_type="photoperiod"),
            phase_history=(
                PhaseRecord(
                    phase="late_flower",
                    started_at=datetime(2026, 1, 1, tzinfo=UTC),
                    ended_at=datetime(2026, 1, 21, tzinfo=UTC),
                    duration_days=20,
                    energy_kwh=80.0,
                ),
            ),
        )
    ]
    with (
        patch(
            "custom_components.kraut_control.coordinator.read_models.energy.project_run_electricity_cost",
            wraps=project_run_electricity_cost,
        ) as spy_proj,
        patch(
            "custom_components.kraut_control.coordinator.read_models.energy.collect_prior_phase_rates",
            wraps=collect_prior_phase_rates,
        ) as spy_prior,
    ):
        e1 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=coord.read_model_cache,
        )
        e2 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=coord.read_model_cache,
        )
        assert e1 is e2
        assert spy_proj.call_count == 1
        assert spy_prior.call_count == 1

        # Next tick energy change recomputes forecast while reusing cached prior_phase_rates
        counters_next = replace(counters, energy=EnergyCounters(energy_kwh_current_run=20.0))
        e3 = compute_run_energy_projection(
            counters=counters_next,
            now_utc=now + timedelta(seconds=30),
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=coord.read_model_cache,
        )
        assert e3 is not e1
        assert spy_proj.call_count == 2
        assert spy_prior.call_count == 1

        # Appending an archived run invalidates prior_phase_rates cache too
        archived_updated = [
            *archived,
            replace(
                archived[0], run_id="run-002", run_number=2, drying_days=7, drying_energy_kwh=14.0
            ),
        ]
        e4 = compute_run_energy_projection(
            counters=counters_next,
            now_utc=now + timedelta(seconds=30),
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived_updated,
            cache=coord.read_model_cache,
        )
        assert e4 is not e3
        assert spy_proj.call_count == 3
        assert spy_prior.call_count == 2


async def test_harvest_readiness_lung_readings_shift_trichomes_and_one_shot(
    hass: HomeAssistant,
) -> None:
    """Harvest readiness covers lung-room fallback priority, active shift tokens, trichomes, and one-shot slot."""
    hass.states.async_set("sensor.hr_temp", "24.0")
    hass.states.async_set("sensor.hr_rh", "52.0")
    hass.states.async_set("light.hr_lamp", "off")

    entry = make_growbox_entry(
        name="Harvest Tent",
        unique_id="harvest_tent_1",
        temp_sensors=("sensor.hr_temp",),
        humidity_sensors=("sensor.hr_rh",),
        grow_light="light.hr_lamp",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        phase_day=55,
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Lung Room",
                "unique_id": "lung_room_hr",
                "data": {CONF_ROOM_NAME: "Lung Room"},
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 20, 5, 30, tzinfo=UTC)
    local_dt = now

    # Configure metadata, negative completed_flower_days, mixed journal entries, and active lights_on_shift
    coord.stored_state.completed_flower_days = -5
    coord.stored_state.harvest_ready_marked = True
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        genetics_type=cast(str, GeneticsType.PHOTOPERIOD),
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
    )
    coord.stored_state.current_run_journal.extend(
        [
            RunJournalEntry(
                entry_id="j_no_trich",
                timestamp_utc=now - timedelta(days=2),
                tags=("note",),
                content="General note",
                phase=GrowthPhase.LATE_FLOWER.value,
                run_day=50,
                phase_day=30,
                trichome_reading=None,
            ),
            RunJournalEntry(
                entry_id="j_bad_trich",
                timestamp_utc=now - timedelta(days=1),
                tags=("note",),
                content="Corrupt split",
                phase=GrowthPhase.LATE_FLOWER.value,
                run_day=51,
                phase_day=31,
                trichome_reading=TrichomeReading(clear_pct=50, cloudy_pct=60, amber_pct=10),
            ),
            RunJournalEntry(
                entry_id="j_valid_trich",
                timestamp_utc=now - timedelta(hours=6),
                tags=("note",),
                content="Valid split with zero run_day",
                phase=GrowthPhase.LATE_FLOWER.value,
                run_day=0,
                phase_day=32,
                trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15),
            ),
        ]
    )
    shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 15),
        target_time=time(7, 0),
        next_step_at_utc=now + timedelta(days=1),
        total_steps=4,
        completed_steps=1,
    )
    counters_with_shift = replace(coord.data.result.counters, lights_on_shift=shift)
    coord.bump_state_revision()

    # 1) Explicit lung_metrics takes highest priority
    explicit_metrics = compute_psychrometrics(19.0, 58.0, leaf_temp_c=18.5)
    ev_metrics = evaluate_coordinator_harvest_readiness(
        coord,
        now_utc=now,
        local_dt=local_dt,
        counters=counters_with_shift,
        lung_metrics=explicit_metrics,
    )
    assert ev_metrics.drying_readiness.temp_c == pytest.approx(19.0)
    assert ev_metrics.drying_readiness.rh_pct == pytest.approx(58.0)
    assert ev_metrics.trichome_trend.sample_count == 1

    # 2) Explicit lung_env used when lung_metrics is omitted
    ev_env = evaluate_coordinator_harvest_readiness(
        coord,
        now_utc=now,
        local_dt=local_dt,
        lung_env=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 61.0),
    )
    assert ev_env.drying_readiness.temp_c == pytest.approx(20.5)
    assert ev_env.drying_readiness.rh_pct == pytest.approx(61.0)

    # 3) Falls back to data.result.lung_room_metrics, then data.snapshot.lung_room, then data=None
    orig_data = coord.data
    try:
        coord.data = replace(
            orig_data,
            result=replace(orig_data.result, lung_room_metrics=compute_psychrometrics(18.0, 55.0)),
        )
        ev_data_metrics = evaluate_coordinator_harvest_readiness(
            coord, now_utc=now, local_dt=local_dt
        )
        assert ev_data_metrics.drying_readiness.temp_c == pytest.approx(18.0)

        coord.data = replace(
            orig_data,
            result=replace(orig_data.result, lung_room_metrics=None),
            snapshot=replace(
                orig_data.snapshot, lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 59.0)
            ),
        )
        ev_data_env = evaluate_coordinator_harvest_readiness(coord, now_utc=now, local_dt=local_dt)
        assert ev_data_env.drying_readiness.temp_c == pytest.approx(21.5)

        coord.data = None
        ev_none = evaluate_coordinator_harvest_readiness(coord, now_utc=now, local_dt=local_dt)
        assert ev_none.drying_readiness.temp_c is None
        assert ev_none.drying_readiness.rh_pct is None
    finally:
        coord.data = orig_data

    # 4) One-shot harvest slot window matching: unfired -> False; latched same window -> True; expired / different window -> False
    coord.stored_state.harvest_slot_fired_at = None
    coord.stored_state.harvest_slot_active_window_end = None
    is_open_unfired, ev_slot = is_harvest_slot_open_one_shot(coord, now_utc=now, local_dt=local_dt)
    assert is_open_unfired is False
    assert ev_slot.slot_trigger_eligible is True
    assert ev_slot.slot_window.window_end_utc is not None

    window_end = ev_slot.slot_window.window_end_utc
    coord.stored_state.harvest_slot_fired_at = now - timedelta(minutes=1)
    coord.stored_state.harvest_slot_active_window_end = window_end + timedelta(seconds=30)
    is_open_latched, _ = is_harvest_slot_open_one_shot(coord, now_utc=now, local_dt=local_dt)
    assert is_open_latched is True

    # Past active_end -> False
    is_open_past, _ = is_harvest_slot_open_one_shot(
        coord,
        now_utc=window_end + timedelta(seconds=31),
        local_dt=window_end + timedelta(seconds=31),
    )
    assert is_open_past is False

    # Different slot window (>60s drift) -> False
    coord.stored_state.harvest_slot_active_window_end = window_end + timedelta(minutes=5)
    is_open_diff, _ = is_harvest_slot_open_one_shot(coord, now_utc=now, local_dt=local_dt)
    assert is_open_diff is False


def test_evaluate_phase_plan_status_shared_read_model() -> None:
    """evaluate_phase_plan_status computes due state, cold-start fallback, and resolved plan."""
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    phase_start = now - timedelta(days=20)
    coord_stub = _as_coordinator(
        SimpleNamespace(
            entry=MockConfigEntry(
                domain=DOMAIN,
                data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
            ),
            stored_state=SimpleNamespace(
                active_phase=GrowthPhase.EARLY_VEG,
                current_run_metadata=SimpleNamespace(genetics_type=None),
                current_run_phase_plan={"early_veg": 14},
                counters=PersistentCounters(phase_started_at=phase_start),
            ),
            data=_make_coordinator_data(
                now_utc=now,
                result=_make_tick_result(counters=PersistentCounters(phase_started_at=phase_start)),
            ),
        )
    )

    status = evaluate_phase_plan_status(coord_stub)
    assert status.due is True
    assert status.phase_day == 21
    assert status.planned_days == 14
    assert status.overdue_days == 7
    assert status.phase_plan_days["early_veg"] == 14

    # Cold-start path (data=None) uses stored_state.counters.phase_started_at and reports not-due cleanly
    cold_stub = _as_coordinator(
        SimpleNamespace(
            entry=MockConfigEntry(
                domain=DOMAIN,
                data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
            ),
            stored_state=SimpleNamespace(
                active_phase=GrowthPhase.EARLY_VEG,
                current_run_metadata=SimpleNamespace(genetics_type=GeneticsType.AUTOFLOWER),
                current_run_phase_plan={"early_veg": 30},
                counters=PersistentCounters(phase_started_at=None),
            ),
            data=None,
        )
    )
    cold_status = evaluate_phase_plan_status(cold_stub)
    assert cold_status.due is False
    assert cold_status.overdue_days == 0
    assert cold_status.planned_days == 30


def test_resolve_drying_equilibrium_display_clamping_and_sanitization() -> None:
    """Drying equilibrium clamps pre-ready 24.0 h / 100% display and sanitizes invalid inputs."""
    pre_ready = resolve_drying_equilibrium_display(raw_hours=23.99, reached=False)
    assert pre_ready.hours == 23.9
    assert pre_ready.pct == 99.9
    assert pre_ready.ready is False
    assert pre_ready.target_hours == DEFAULT_DRYING_EQUILIBRIUM_HOURS

    ready = resolve_drying_equilibrium_display(raw_hours=24.0, reached=True)
    assert (ready.hours, ready.pct, ready.ready) == (24.0, 100.0, True)

    inferred_not_ready = resolve_drying_equilibrium_display(raw_hours=12.0, reached=None)
    assert (inferred_not_ready.hours, inferred_not_ready.pct, inferred_not_ready.ready) == (
        12.0,
        50.0,
        False,
    )
    inferred_ready = resolve_drying_equilibrium_display(raw_hours=24.0, reached=None)
    assert (inferred_ready.hours, inferred_ready.pct, inferred_ready.ready) == (24.0, 100.0, True)

    # Non-finite / negative hours and invalid target_hours fall back safely without overflow
    bad_inputs = resolve_drying_equilibrium_display(
        raw_hours=float("nan"), reached=False, target_hours=0.0
    )
    assert (bad_inputs.hours, bad_inputs.pct, bad_inputs.target_hours) == (
        0.0,
        0.0,
        DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    )

    huge_unreached = resolve_drying_equilibrium_display(raw_hours=1e308, reached=False)
    assert huge_unreached.pct == 99.9
    assert huge_unreached.hours == 23.9


def test_collect_curing_container_states_live_and_fallback_sanitization(
    hass: HomeAssistant,
) -> None:
    """Curing container states sanitize snapshot values and fall back to live HA states."""
    now = _DEFAULT_NOW
    sub_snap = _make_subentry(
        "jar_snap",
        SUBENTRY_TYPE_CURING_CONTAINER,
        {CONF_CONTAINER_NAME: "Snap Jar"},
    )
    sub_fallback = _make_subentry(
        "jar_live",
        SUBENTRY_TYPE_CURING_CONTAINER,
        {
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_live_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_live_temp",
            CONF_BURP_ALERT_RH_PCT: 63.0,
        },
        title="Live Jar",
    )
    sub_unnamed = _make_subentry(
        "jar_id_only",
        SUBENTRY_TYPE_CURING_CONTAINER,
        {},
    )
    hass.states.async_set("sensor.jar_live_rh", "65.0")
    hass.states.async_set("sensor.jar_live_temp", "19.5")

    coord = _as_coordinator(
        SimpleNamespace(
            curing_container_subentries=[sub_snap, sub_fallback, sub_unnamed],
        )
    )

    # Snapshot path: implausible RH/temp/thresholds are sanitized; blank names fall back cleanly
    data = _make_coordinator_data(
        now_utc=now,
        curing_containers=(
            CuringContainerSnapshot(
                container_id="jar_snap",
                name="   ",
                humidity_pct=64.0,
                temperature_c=20.0,
                burp_alert_rh_pct=150.0,
                dry_alert_rh_pct=float("nan"),
            ),
            CuringContainerSnapshot(
                container_id="jar_id_only",
                name="",
                humidity_pct=150.0,  # out of plausible RH range -> sanitized to None
                temperature_c=-999.0,  # out of plausible temp range -> sanitized to None
            ),
        ),
        result=_make_tick_result(curing_burp_container_ids=("jar_snap", "jar_id_only")),
    )
    rows = collect_curing_container_states(hass, coord, data, now)
    assert len(rows) == 3

    _, snap_0, burp_0 = rows[0]
    assert snap_0.name == "Snap Jar"
    assert snap_0.humidity_pct == 64.0
    assert snap_0.temperature_c == 20.0
    assert snap_0.burp_alert_rh_pct == DEFAULT_CURING_JAR_BURP_RH_PCT
    assert snap_0.dry_alert_rh_pct == DEFAULT_CURING_JAR_MIN_RH_PCT
    assert burp_0 is True

    # Missing from snapshot -> falls back to read_curing_containers on HA states
    _, snap_1, burp_1 = rows[1]
    assert snap_1.name == "Live Jar"
    assert snap_1.humidity_pct == 65.0
    assert snap_1.temperature_c == 19.5
    assert snap_1.burp_alert_rh_pct == 63.0
    assert burp_1 is True

    # Implausible humidity_pct sanitized to None suppresses burp_needed even if ID was listed
    _, snap_2, burp_2 = rows[2]
    assert snap_2.name == "jar_id_only"
    assert snap_2.humidity_pct is None
    assert snap_2.temperature_c is None
    assert burp_2 is False

    # Cold-start (data=None) reads all containers from HA states
    cold_rows = collect_curing_container_states(hass, coord, None, now)
    assert cold_rows[1][1].humidity_pct == 65.0
    assert cold_rows[1][2] is True
    assert cold_rows[2][1].humidity_pct is None
    assert cold_rows[2][2] is False
