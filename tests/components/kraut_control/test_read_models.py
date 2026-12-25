"""Unit tests for the shared coordinator read models."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from custom_components.kraut_control.coordinator.read_models import (
    classify_stability_level,
    resolve_stability_summary,
)
from custom_components.kraut_control.engine import EnergyCounters, PersistentCounters


def _result(*, limiting: str = "optimal", metrics: object | None = object()) -> SimpleNamespace:
    return SimpleNamespace(
        stability_breakdown=SimpleNamespace(limiting_factor=limiting, instant_score=91.0),
        growbox_metrics=metrics,
    )


def test_classify_stability_level_thresholds() -> None:
    assert classify_stability_level(85.0) == "good"
    assert classify_stability_level(70.0) == "warn"
    assert classify_stability_level(69.9) == "poor"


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
    summary = resolve_stability_summary(_result(limiting="sensor_unavailable"), counters)  # type: ignore[arg-type]
    assert summary.current_pct is None
    assert summary.level == "poor"
    assert summary.run_avg_pct == (90.0 if hours else None)


def test_stability_ok_and_climate_sensor_override() -> None:
    counters = PersistentCounters(stability_score_ema=88.04)
    ok = resolve_stability_summary(_result(), counters)  # type: ignore[arg-type]
    assert (ok.current_pct, ok.level, ok.unavailable) == (88.0, "good", False)
    hidden = resolve_stability_summary(
        _result(),  # type: ignore[arg-type]
        counters,
        climate_sensors_unavailable=True,
    )
    assert hidden.current_pct is None
    assert hidden.level == "poor"
    assert hidden.unavailable is True
    assert hidden.limiting_factor == "sensor_unavailable"


def test_stability_sensor_uses_read_model_and_hides_stale_ema() -> None:
    """sensor.*_stability_score matches cards and returns None when sensors fail."""
    from custom_components.kraut_control.sensor import GROWBOX_SENSOR_DESCRIPTIONS

    desc = next(d for d in GROWBOX_SENSOR_DESCRIPTIONS if d.key == "stability_score")
    assert desc.value_fn is not None

    offline_data = SimpleNamespace(
        result=SimpleNamespace(
            counters=PersistentCounters(stability_score_ema=99.0),
            stability_breakdown=SimpleNamespace(
                limiting_factor="sensor_unavailable", instant_score=0.0
            ),
            growbox_metrics=None,
        )
    )
    assert desc.value_fn(offline_data) is None  # type: ignore[arg-type]

    online_data = SimpleNamespace(
        result=SimpleNamespace(
            counters=PersistentCounters(stability_score_ema=93.14),
            stability_breakdown=SimpleNamespace(limiting_factor="optimal", instant_score=95.0),
            growbox_metrics=object(),
        )
    )
    assert desc.value_fn(online_data) == 93.1  # type: ignore[arg-type]


def test_projected_run_cost_sensor_cache_keys_on_values_not_object_id() -> None:
    """Mutating inputs on the same coordinator.data object invalidates forecast cache."""
    from dataclasses import replace
    from datetime import UTC, datetime, timedelta

    from custom_components.kraut_control.const import CONF_GENETICS_TYPE
    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.sensor import KrautControlProjectedRunCostSensor

    start = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    now = start + timedelta(hours=48)
    counters = PersistentCounters(
        run_started_at=start, energy=EnergyCounters(energy_kwh_current_run=10.0)
    )
    data = SimpleNamespace(
        snapshot=SimpleNamespace(now_utc=now),
        result=SimpleNamespace(counters=counters),
    )
    coord = SimpleNamespace(
        entry=SimpleNamespace(
            entry_id="e1",
            title="Tent",
            data={CONF_GENETICS_TYPE: "photoperiod"},
            options={"electricity_price_per_kwh": 0.30},
        ),
        stored_state=SimpleNamespace(active_phase=GrowthPhase.EARLY_VEG),
        data=data,
    )
    sensor = KrautControlProjectedRunCostSensor(coord)  # type: ignore[arg-type]
    first = sensor._compute_projection()
    assert first.projection is not None
    # Same object id(data) with updated energy MUST recompute instead of hitting stale id(data) cache
    data.result.counters = replace(counters, energy=EnergyCounters(energy_kwh_current_run=20.0))
    second = sensor._compute_projection()
    assert second.projection is not None
    assert second.projection.projected_total_kwh > first.projection.projected_total_kwh


def test_entry_display_name_handles_empty_whitespace_and_none() -> None:
    """Empty, whitespace, or None CONF_NAME falls back to title then DEFAULT_NAME."""
    from homeassistant.const import CONF_NAME

    from custom_components.kraut_control.const import DEFAULT_NAME
    from custom_components.kraut_control.identifiers import entry_display_name

    assert entry_display_name(SimpleNamespace(data={CONF_NAME: ""}, title="Tent A")) == "Tent A"  # type: ignore[arg-type]
    assert entry_display_name(SimpleNamespace(data={CONF_NAME: "   "}, title="Tent B")) == "Tent B"  # type: ignore[arg-type]
    assert entry_display_name(SimpleNamespace(data={CONF_NAME: None}, title="")) == DEFAULT_NAME  # type: ignore[arg-type]
    assert entry_display_name(SimpleNamespace(data={CONF_NAME: " My Box "}, title="X")) == "My Box"  # type: ignore[arg-type]


def test_compute_clamped_lung_room_update_respects_tuning_bounds() -> None:
    """Lung room clamping matches TUNING_BOUNDS instead of wider hardcoded limits."""
    from custom_components.kraut_control.const import CONF_MAX_ROOM_TEMP_C, CONF_MIN_ROOM_TEMP_C
    from custom_components.kraut_control.coordinator.config import compute_clamped_lung_room_update
    from custom_components.kraut_control.settings_catalog import TUNING_BOUNDS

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


async def test_write_shared_room_settings_suppression_safety(hass: Any) -> None:
    """No-op, exception rollback, and non-LOADED sibling never leak suppression tokens."""
    from unittest.mock import MagicMock

    from homeassistant.config_entries import ConfigEntryState

    from custom_components.kraut_control.const import (
        CONF_MAX_ROOM_RH_PCT,
        CONF_ROOM_NAME,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator

    from ._helpers import make_growbox_entry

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

    origin_coord = SimpleNamespace(
        entry=origin_entry,
        room_key="basement",
        suppress_next_reload=_sup,
        consume_reload_suppression=_consume,
    )
    origin_sub = next(iter(origin_entry.subentries.values()))
    arbiter = LungRoomDomainCoordinator.async_get(hass)

    # 1) Empty changed_keys returns early without arming suppression or touching siblings
    assert arbiter.write_shared_room_settings(origin_coord, origin_sub, origin_sub.data, {}) == []  # type: ignore[arg-type]
    assert origin_suppress == 0

    # 2) Exception during async_update_subentry rolls back suppression cleanly
    orig_update = hass.config_entries.async_update_subentry
    hass.config_entries.async_update_subentry = MagicMock(side_effect=RuntimeError("boom"))
    try:
        with pytest.raises(RuntimeError, match="boom"):
            arbiter.write_shared_room_settings(
                origin_coord,  # type: ignore[arg-type]
                origin_sub,
                {**origin_sub.data, CONF_MAX_ROOM_RH_PCT: 60.0},
                {CONF_MAX_ROOM_RH_PCT: 60.0},
            )
        assert origin_suppress == 0
    finally:
        hass.config_entries.async_update_subentry = orig_update

    # 3) Mid-setup sibling does NOT get suppress_next_reload() armed
    siblings = arbiter.write_shared_room_settings(
        origin_coord,  # type: ignore[arg-type]
        origin_sub,
        {**origin_sub.data, CONF_MAX_ROOM_RH_PCT: 60.0},
        {CONF_MAX_ROOM_RH_PCT: 60.0},
    )
    assert siblings == []
    sibling_coord.suppress_next_reload.assert_not_called()


async def test_entry_runs_unloaded_fixes(hass: Any) -> None:
    """Ignore stale runtime_data unless LOADED, sanitize genetics, keep entry defaults."""
    from unittest.mock import AsyncMock

    from homeassistant.config_entries import ConfigEntryState

    from custom_components.kraut_control.engine import GrowthPhase, OperatingMode
    from custom_components.kraut_control.persistence import KrautControlStore
    from custom_components.kraut_control.runs.entry_runs import (
        async_clear_irrigation_lockout,
    )

    from ._helpers import make_growbox_entry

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


def test_coercion_and_entity_state_helpers(hass: Any) -> None:
    """Direct unit coverage for coercion.py and entity_state.py edge cases."""
    import math
    from datetime import UTC, datetime, timedelta

    from custom_components.kraut_control.coercion import (
        days_since,
        opt_str,
        safe_enum,
        safe_float,
        safe_int,
    )
    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.entity_state import (
        is_missing_or_unavailable,
        is_present_but_unavailable,
        is_state_unavailable,
        power_watts_from_state,
    )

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


def test_capabilities_preset_mode_and_cold_boot_registry_parity(hass: Any) -> None:
    """PRESET_MODE fans and cold-boot registry features agree across capabilities & adapters."""
    from homeassistant.components.fan import FanEntityFeature
    from homeassistant.helpers import entity_registry as er

    from custom_components.kraut_control.adapters.entities import FanActuatorAdapter
    from custom_components.kraut_control.advisors.capabilities import (
        TIER_STEPPED,
        fan_variable_speed_status,
        inspect_entity_control_tier,
    )
    from custom_components.kraut_control.engine import ActuatorRole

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


def test_adopt_transient_snapshot_guards_primary_entity_id(hass: Any) -> None:
    """adopt_transient_snapshot only transfers snapshots for the same primary entity."""
    from custom_components.kraut_control.adapters.room_ventilation import (
        RoomVentilationAdapter,
        RoomVentilationSnapshot,
    )
    from custom_components.kraut_control.engine import ActuatorRole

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
    from datetime import UTC, datetime

    from custom_components.kraut_control.persistence import LastRunSummary, StoredGrowboxState
    from custom_components.kraut_control.runs.repository import ACTIVE_RUN_SELECTOR, runs_of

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
    from custom_components.kraut_control.const import (
        CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
        CONF_CARBON_FILTER_INSTALLED,
        CONF_DEVICE_BINDINGS,
    )
    from custom_components.kraut_control.coordinator.read_models import (
        compute_carbon_filter_wear,
        evaluate_growbox_alerts,
    )
    from custom_components.kraut_control.number import NUMBER_DESCRIPTIONS
    from custom_components.kraut_control.settings_catalog import TUNING_BOUNDS

    coord_stub = SimpleNamespace(
        entry=SimpleNamespace(
            data={
                CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.ex"}],
                CONF_CARBON_FILTER_INSTALLED: True,
            }
        ),
        lung_room_subentry=None,
        irrigation_zone_subentries=[],
        curing_container_subentries=[],
    )
    # None data yields empty alert snapshot safely when no wear reached replacement
    empty_snap = evaluate_growbox_alerts(coord_stub, None)  # type: ignore[arg-type]
    assert empty_snap.light_leak_codes == frozenset()
    assert empty_snap.lamp_on_in_guarded_dark is False
    assert empty_snap.carbon_filter_replace is None

    # Cold-start parity (data=None): overdue AKF wear in stored_state still produces replace alert
    coord_cold_akf = SimpleNamespace(
        entry=coord_stub.entry,
        stored_state=SimpleNamespace(
            counters=PersistentCounters(
                carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.98
            )
        ),
        lung_room_subentry=None,
        irrigation_zone_subentries=[],
        curing_container_subentries=[],
    )
    cold_snap = evaluate_growbox_alerts(coord_cold_akf, None)  # type: ignore[arg-type]
    assert cold_snap.carbon_filter_replace is not None
    assert cold_snap.carbon_filter_replace.status == "replace"
    assert cold_snap.carbon_filter_replace.alert_severity == "warning"

    # Unrounded boundary precision: 6399.96 h / 7599.96 h / 7999.96 h never cross thresholds early
    w_near_80 = compute_carbon_filter_wear(
        coord_stub.entry, PersistentCounters(carbon_filter_wear_hours=6399.96)
    )
    assert w_near_80 is not None
    assert w_near_80.wear_pct == 79.9
    assert w_near_80.status == "ok"

    w_near_95 = compute_carbon_filter_wear(
        coord_stub.entry, PersistentCounters(carbon_filter_wear_hours=7599.96)
    )
    assert w_near_95 is not None
    assert w_near_95.wear_pct == 94.9
    assert w_near_95.display_pct == 94
    assert w_near_95.status == "warning"

    w_near_100_frac = compute_carbon_filter_wear(
        coord_stub.entry, PersistentCounters(carbon_filter_wear_hours=7999.96)
    )
    assert w_near_100_frac is not None
    assert w_near_100_frac.wear_pct == 99.9
    assert w_near_100_frac.status == "replace"
    assert w_near_100_frac.alert_severity == "warning"

    # Non-finite NaN/Inf wear inputs are sanitized safely instead of crashing display_pct
    from custom_components.kraut_control.coordinator.read_models.alerts import CarbonFilterWear

    for bad_hours in (float("nan"), float("inf"), float("-inf"), -10.0):
        w_bad = compute_carbon_filter_wear(
            coord_stub.entry, PersistentCounters(carbon_filter_wear_hours=bad_hours)
        )
        assert w_bad is not None
        assert w_bad.wear_hours == 0.0
        assert w_bad.wear_pct == 0.0
        assert w_bad.display_pct == 0
        assert w_bad.status == "ok"
    assert CarbonFilterWear(0.0, 8000.0, float("nan"), "ok").display_pct == 0
    assert CarbonFilterWear(0.0, 8000.0, float("inf"), "ok").display_pct == 0

    # Carbon filter wear classification (ok / warning / replace / disabled)
    assert (
        compute_carbon_filter_wear(
            SimpleNamespace(data={}),  # type: ignore[arg-type]
            PersistentCounters(carbon_filter_wear_hours=1000.0),
        )
        is None
    )
    w_ok = compute_carbon_filter_wear(
        coord_stub.entry, PersistentCounters(carbon_filter_wear_hours=100.0)
    )
    assert w_ok is not None and w_ok.status == "ok" and w_ok.severity == "ok"
    assert w_ok.display_pct == 1
    w_warn = compute_carbon_filter_wear(
        coord_stub.entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.85),
    )
    assert w_warn is not None and w_warn.status == "warning" and w_warn.severity == "warning"
    # Boundary clamping prevents 7999h (99.9875%) from rounding prematurely into 100% / error
    w_near_100 = compute_carbon_filter_wear(
        coord_stub.entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS - 1.0),
    )
    assert w_near_100 is not None
    assert w_near_100.wear_pct == 99.9
    assert w_near_100.display_pct == 99
    assert w_near_100.status == "replace"
    assert w_near_100.severity == "warning"
    assert w_near_100.alert_severity == "warning"
    w_rep = compute_carbon_filter_wear(
        coord_stub.entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.98),
    )
    assert w_rep is not None and w_rep.status == "replace" and w_rep.alert_severity == "warning"
    w_over = compute_carbon_filter_wear(
        coord_stub.entry,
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


def test_lung_room_key_emoji_and_punctuation_fallback_avoids_collisions() -> None:
    """Emoji and punctuation-only Lung Room names fall back to immutable subentry IDs."""
    from types import MappingProxyType

    from homeassistant.config_entries import ConfigSubentry

    from custom_components.kraut_control.const import CONF_ROOM_NAME, SUBENTRY_TYPE_LUNG_ROOM
    from custom_components.kraut_control.lung_room_siblings import lung_room_key

    def _sub(sub_id: str, room_name: str, title: str = "") -> ConfigSubentry:
        return ConfigSubentry(
            data=MappingProxyType({CONF_ROOM_NAME: room_name}),
            subentry_id=sub_id,
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title=title,
            unique_id=f"lung_room:{sub_id}",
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


async def test_update_entry_in_place_non_loaded_suppression_safety(hass: Any) -> None:
    """In-place entry/subentry updates only suppress reloads on LOADED entries with listeners."""
    from unittest.mock import MagicMock

    from homeassistant.config_entries import ConfigEntryState

    from custom_components.kraut_control.const import CONF_GENETICS_TYPE
    from custom_components.kraut_control.coordinator.config import update_entry_in_place

    from ._helpers import make_growbox_entry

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
    orig_update = hass.config_entries.async_update_entry
    hass.config_entries.async_update_entry = MagicMock(side_effect=RuntimeError("write failed"))
    try:
        with pytest.raises(RuntimeError, match="write failed"):
            update_entry_in_place(
                hass,
                entry,
                options={"electricity_price_per_kwh": 0.4},
                coordinator=stub_coord,
            )
        assert tokens == 0
    finally:
        hass.config_entries.async_update_entry = orig_update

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


async def test_read_models_per_tick_memoization_and_invalidation(hass: Any) -> None:
    """Shared read models hit per-tick cache and invalidate on state, journal, or history edits."""
    from dataclasses import replace
    from datetime import UTC, datetime, timedelta
    from unittest.mock import patch

    from custom_components.kraut_control.coordinator.read_models import (
        compute_run_energy_projection,
        evaluate_coordinator_harvest_readiness,
        evaluate_growbox_alerts,
    )
    from custom_components.kraut_control.coordinator.read_models import energy as read_models_energy
    from custom_components.kraut_control.engine import (
        GeneticsType,
        GrowthPhase,
        evaluate_harvest_readiness,
        project_run_electricity_cost,
    )
    from custom_components.kraut_control.persistence import (
        LastRunSummary,
        PhaseRecord,
        RunJournalEntry,
        RunMetadata,
        TrichomeReading,
    )

    from ._helpers import make_growbox_entry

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
                text="Trichome check",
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
        from dataclasses import replace as dc_replace
        from datetime import time as dt_time

        base_cfg = coord.build_controller_config()
        alt_lights_on = (
            dt_time(9, 0) if base_cfg.lights_on_time != dt_time(9, 0) else dt_time(10, 0)
        )
        h6 = evaluate_coordinator_harvest_readiness(
            coord,
            now_utc=t_later,
            local_dt=local_later,
            cfg=dc_replace(base_cfg, lights_on_time=alt_lights_on),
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
        patch.object(
            read_models_energy,
            "collect_prior_phase_rates",
            wraps=read_models_energy.collect_prior_phase_rates,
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


def test_evaluate_phase_plan_status_shared_read_model() -> None:
    """evaluate_phase_plan_status computes due state, overdue days, and resolved plan once."""
    from datetime import UTC, datetime, timedelta

    from custom_components.kraut_control.const import CONF_GENETICS_TYPE
    from custom_components.kraut_control.coordinator.read_models import evaluate_phase_plan_status
    from custom_components.kraut_control.engine import GeneticsType, GrowthPhase

    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    phase_start = now - timedelta(days=20)
    coord_stub = SimpleNamespace(
        entry=SimpleNamespace(data={CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value}),
        stored_state=SimpleNamespace(
            active_phase=GrowthPhase.EARLY_VEG,
            current_run_metadata=SimpleNamespace(genetics_type=None),
            current_run_phase_plan={"early_veg": 14},
        ),
        data=SimpleNamespace(
            snapshot=SimpleNamespace(now_utc=now),
            result=SimpleNamespace(
                counters=PersistentCounters(phase_started_at=phase_start),
            ),
        ),
    )

    status = evaluate_phase_plan_status(coord_stub)  # type: ignore[arg-type]
    assert status.due is True
    assert status.phase_day == 21
    assert status.planned_days == 14
    assert status.overdue_days == 7
    assert status.phase_plan_days["early_veg"] == 14
