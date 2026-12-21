"""Unit tests for the shared coordinator read models (TD-08)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from custom_components.kraut_control.coordinator.read_models import (
    classify_stability_level,
    resolve_stability_summary,
)
from custom_components.kraut_control.engine import PersistentCounters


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


def test_stability_sensor_uses_read_model_and_hides_stale_ema() -> None:
    """TD-08: sensor.*_stability_score matches cards and returns None when sensors fail."""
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
    """TD-35: Mutating inputs on the same coordinator.data object invalidates forecast cache."""
    from dataclasses import replace
    from datetime import UTC, datetime, timedelta

    from custom_components.kraut_control.const import CONF_GENETICS_TYPE
    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.sensor import KrautControlProjectedRunCostSensor

    start = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    now = start + timedelta(hours=48)
    counters = PersistentCounters(run_started_at=start, energy_kwh_current_run=10.0)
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
    data.result.counters = replace(counters, energy_kwh_current_run=20.0)
    second = sensor._compute_projection()
    assert second.projection is not None
    assert second.projection.projected_total_kwh > first.projection.projected_total_kwh


def test_entry_display_name_handles_empty_whitespace_and_none() -> None:
    """TD-09: Empty, whitespace, or None CONF_NAME falls back to title then DEFAULT_NAME."""
    from homeassistant.const import CONF_NAME

    from custom_components.kraut_control.const import DEFAULT_NAME
    from custom_components.kraut_control.identifiers import entry_display_name

    assert entry_display_name(SimpleNamespace(data={CONF_NAME: ""}, title="Tent A")) == "Tent A"  # type: ignore[arg-type]
    assert entry_display_name(SimpleNamespace(data={CONF_NAME: "   "}, title="Tent B")) == "Tent B"  # type: ignore[arg-type]
    assert entry_display_name(SimpleNamespace(data={CONF_NAME: None}, title="")) == DEFAULT_NAME  # type: ignore[arg-type]
    assert entry_display_name(SimpleNamespace(data={CONF_NAME: " My Box "}, title="X")) == "My Box"  # type: ignore[arg-type]


def test_compute_clamped_lung_room_update_respects_tuning_bounds() -> None:
    """TD-11: Lung room clamping matches TUNING_BOUNDS instead of wider hardcoded limits."""
    from custom_components.kraut_control.bindings import TUNING_BOUNDS
    from custom_components.kraut_control.const import CONF_MAX_ROOM_TEMP_C, CONF_MIN_ROOM_TEMP_C
    from custom_components.kraut_control.coordinator.config import compute_clamped_lung_room_update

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
    """TD-13: No-op, exception rollback, and non-LOADED sibling never leak suppression tokens."""
    from unittest.mock import MagicMock

    from homeassistant.config_entries import ConfigEntryState
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_MAX_ROOM_RH_PCT,
        CONF_ROOM_NAME,
        DOMAIN,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator

    origin_entry = MockConfigEntry(
        domain=DOMAIN,
        data={"name": "Origin"},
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

    sibling_entry = MockConfigEntry(
        domain=DOMAIN,
        data={"name": "Sibling"},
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
    """TD-15: Ignore stale runtime_data unless LOADED, sanitize genetics, keep entry defaults."""
    from unittest.mock import AsyncMock

    from homeassistant.config_entries import ConfigEntryState
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_GENETICS_TYPE,
        CONF_INITIAL_PHASE,
        CONF_OPERATING_MODE,
        DOMAIN,
    )
    from custom_components.kraut_control.engine import GrowthPhase, OperatingMode
    from custom_components.kraut_control.persistence import KrautControlStore
    from custom_components.kraut_control.runs.entry_runs import (
        async_clear_irrigation_lockout,
        async_start_new_run_for_entry,
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            "name": "Unloaded Box",
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: GrowthPhase.LATE_FLOWER.value,
            CONF_OPERATING_MODE: OperatingMode.ADVISOR.value,
        },
    )
    entry.add_to_hass(hass)
    # Stale runtime_data while NOT LOADED must NOT be invoked
    dead_coord = SimpleNamespace(
        async_start_new_run=AsyncMock(),
        async_clear_zone_lockout=AsyncMock(),
    )
    entry.runtime_data = SimpleNamespace(coordinator=dead_coord)
    assert entry.state is not ConfigEntryState.LOADED

    # 1) Unloaded clear_lockout with no store yet preserves configured phase & mode defaults
    assert await async_clear_irrigation_lockout(hass, entry, "zone_1") is True
    dead_coord.async_clear_zone_lockout.assert_not_awaited()
    loaded_state = await KrautControlStore(hass, entry.entry_id).async_load()
    assert loaded_state.active_phase is GrowthPhase.LATE_FLOWER
    assert loaded_state.operating_mode is OperatingMode.ADVISOR

    # 2) Unloaded start_new_run writes sanitized genetics_type, not invalid raw strings
    await async_start_new_run_for_entry(
        hass,
        entry,
        initial_phase=GrowthPhase.EARLY_VEG,
        run_name="Run 2",
        phase_day=1,
        operating_mode=OperatingMode.AUTOPILOT,
        genetics_type="  AUTOFLOWER  ",
    )
    dead_coord.async_start_new_run.assert_not_awaited()
    assert entry.data[CONF_GENETICS_TYPE] == "autoflower"

    await async_start_new_run_for_entry(
        hass,
        entry,
        initial_phase=GrowthPhase.EARLY_VEG,
        run_name="Run 3",
        phase_day=1,
        operating_mode=OperatingMode.AUTOPILOT,
        genetics_type="not_a_real_genetics",
    )
    # Invalid genetics must NOT overwrite entry.data with an unvalidated string
    assert entry.data[CONF_GENETICS_TYPE] == "autoflower"


def test_coercion_and_entity_state_helpers(hass: Any) -> None:
    """TD-09 & TD-14: Direct unit coverage for coercion.py and entity_state.py edge cases."""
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
    """TD-10: PRESET_MODE fans and cold-boot registry features agree across capabilities & adapters."""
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
    """TD-18: adopt_transient_snapshot only transfers snapshots for the same primary entity."""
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


def test_run_repository_selectors_and_search_order() -> None:
    """TD-06: RunRepository is the single resolver for active/post-harvest/archived selectors."""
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
    """TD-08 & TD-11: evaluate_growbox_alerts, carbon filter wear, and TUNING_BOUNDS parity."""
    from custom_components.kraut_control.bindings import TUNING_BOUNDS
    from custom_components.kraut_control.const import (
        CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
        CONF_CARBON_FILTER_INSTALLED,
        CONF_EXHAUST_FAN,
    )
    from custom_components.kraut_control.coordinator.read_models import (
        compute_carbon_filter_wear,
        evaluate_growbox_alerts,
    )
    from custom_components.kraut_control.number import NUMBER_DESCRIPTIONS

    coord_stub = SimpleNamespace(
        entry=SimpleNamespace(
            data={CONF_EXHAUST_FAN: "fan.ex", CONF_CARBON_FILTER_INSTALLED: True}
        ),
        lung_room_subentry=None,
        irrigation_zone_subentries=[],
        curing_container_subentries=[],
    )
    # None data yields empty alert snapshot safely
    empty_snap = evaluate_growbox_alerts(coord_stub, None)
    assert empty_snap.light_leak_codes == frozenset()
    assert empty_snap.lamp_on_in_guarded_dark is False
    assert empty_snap.carbon_filter_replace is None

    # Carbon filter wear classification (ok / warning / replace / disabled)
    assert (
        compute_carbon_filter_wear(
            SimpleNamespace(data={}), PersistentCounters(carbon_filter_wear_hours=1000.0)
        )
        is None
    )
    w_ok = compute_carbon_filter_wear(
        coord_stub.entry, PersistentCounters(carbon_filter_wear_hours=100.0)
    )
    assert w_ok is not None and w_ok.status == "ok"
    w_warn = compute_carbon_filter_wear(
        coord_stub.entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.85),
    )
    assert w_warn is not None and w_warn.status == "warning"
    w_rep = compute_carbon_filter_wear(
        coord_stub.entry,
        PersistentCounters(carbon_filter_wear_hours=CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.98),
    )
    assert w_rep is not None and w_rep.status == "replace"

    # TD-11 parity: every NUMBER_DESCRIPTIONS entry present in TUNING_BOUNDS uses identical bounds
    for desc in NUMBER_DESCRIPTIONS:
        if desc.option_key in TUNING_BOUNDS:
            bound = TUNING_BOUNDS[desc.option_key]
            assert desc.native_min_value == bound.minimum
            assert desc.native_max_value == bound.maximum
