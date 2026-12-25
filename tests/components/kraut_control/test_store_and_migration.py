"""Tests for immutable identifiers, v1.2 Store persistence, and config-entry migration guard."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.cameras import (
    camera_display_label,
    normalize_tent_cameras,
    primary_camera_entity_id,
    resolve_configured_cameras,
)
from custom_components.kraut_control.const import (
    CONF_CO2_SENSOR,
    CONF_TENT_CAMERAS,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    EXPORT_DIR_NAME,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_RUN_HISTORY,
    MAX_SNAPSHOTS_PER_RUN,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
)
from custom_components.kraut_control.engine import RoleLoadCounters
from custom_components.kraut_control.engine.irrigation import (
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
)
from custom_components.kraut_control.engine.models import (
    ClimateLoopState,
    EnergyCounters,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    UnmetDemandCounters,
)
from custom_components.kraut_control.identifiers import (
    config_entry_unique_id,
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)
from custom_components.kraut_control.persistence import (
    MAX_PHASE_CHANGE_ENTRIES_PER_RUN,
    JournalMedia,
    KrautControlStore,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    async_migrate_entry,
    bound_run_journal,
    partition_bounded_journal,
    seed_initial_run_state,
)
from custom_components.kraut_control.runs.lifecycle import apply_phase_change

from ._helpers import make_growbox_entry


def test_immutable_identifiers_never_depend_on_mutable_names() -> None:
    """Verify unique_id normalization and entry/subentry-anchored entity IDs."""
    assert config_entry_unique_id("  Blütezelt #1  ") == "blutezelt_1"
    assert config_entry_unique_id("   ") == "growbox"
    assert config_entry_unique_id("!!!") == "growbox"

    assert growbox_device_identifier("entry_abc") == (DOMAIN, "entry_abc")
    assert subentry_device_identifier("entry_abc", "sub_xyz") == (DOMAIN, "entry_abc_sub_xyz")
    assert entity_unique_id("entry_abc", "leaf_vpd") == "entry_abc_leaf_vpd"
    assert (
        entity_unique_id("entry_abc", "soil_moisture", subentry_id="sub_xyz")
        == "entry_abc_sub_xyz_soil_moisture"
    )


async def test_store_roundtrip_and_corrupted_payload_resilience(hass: HomeAssistant) -> None:
    """Verify atomic v1.2 Store save/load/remove and graceful fallback on malformed values."""
    assert (CONFIG_ENTRY_VERSION, CONFIG_ENTRY_MINOR_VERSION) == (1, 1)
    assert (STORAGE_VERSION, STORAGE_MINOR_VERSION) == (1, 2)

    store = KrautControlStore(hass, "entry_123")
    assert store.key == f"{DOMAIN}.entry_123"

    initial = await store.async_load(
        default_phase=GrowthPhase.LATE_FLOWER,
        default_mode=OperatingMode.ADVISOR,
    )
    assert initial.active_phase is GrowthPhase.LATE_FLOWER
    assert initial.operating_mode is OperatingMode.ADVISOR

    t0 = datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    t_pause = datetime(2026, 12, 9, 22, 0, tzinfo=UTC)
    populated = StoredGrowboxState(
        active_phase=GrowthPhase.DRYING,
        operating_mode=OperatingMode.AUTOPILOT,
        counters=PersistentCounters(
            run_started_at=t0,
            phase_started_at=t0,
            accumulated_dli_mol_m2_d=41.25,
            daily_irrigation_seconds=(("zone_a", 45.5), ("zone_b", 20.0)),
            carbon_filter_wear_hours=312.75,
            energy=EnergyCounters(energy_kwh_current_run=184.6),
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=120.5),
        ),
        daily_budget_date="2026-12-09",
        maintenance_pause_until=t_pause,
        manual_holds={"fan.exhaust": t_pause},
        curing_last_burped={"jar_sub_1": t_pause},
        current_run_metadata=RunMetadata(run_name="Autumn Run", cultivar="Northern Lights"),
        current_run_journal=[
            RunJournalEntry(
                entry_id="b1",
                timestamp_utc=t_pause,
                run_day=5,
                phase="curing",
                phase_day=2,
                tags=("note",),
                text="Burped Jar 1 (65.0% RH)",
                burped_container_ids=("jar_sub_1",),
            )
        ],
        run_history=[
            LastRunSummary(
                finished_at=t0,
                total_days=88,
                flower_days=63,
                total_energy_kwh=210.4,
                average_stability_score=94.2,
                metadata=RunMetadata(
                    run_name="Summer Run",
                    cultivar="Skunk #1",
                    dry_yield_grams=180.0,
                ),
            )
        ],
    )
    raw_dumped = populated.to_dict()
    assert "counters" in raw_dumped
    assert isinstance(raw_dumped["counters"], dict)
    assert "last_run_summary" not in raw_dumped
    assert "current_run_name" not in raw_dumped
    assert raw_dumped["run_history"][0]["metadata"]["run_name"] == "Summer Run"
    assert raw_dumped["run_history"][0]["metadata"]["dry_yield_grams"] == 180.0

    await store.async_save(populated)
    reloaded = await store.async_load()
    assert reloaded.active_phase is GrowthPhase.DRYING
    assert reloaded.operating_mode is OperatingMode.AUTOPILOT
    assert reloaded.counters.accumulated_dli_mol_m2_d == pytest.approx(41.25)
    assert reloaded.counters.daily_irrigation_seconds == (("zone_a", 45.5), ("zone_b", 20.0))
    assert reloaded.counters.carbon_filter_wear_hours == pytest.approx(312.75)
    assert reloaded.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(120.5)
    assert reloaded.daily_budget_date == "2026-12-09"
    assert reloaded.maintenance_pause_until == t_pause
    assert reloaded.manual_holds == {"fan.exhaust": t_pause}
    assert reloaded.curing_last_burped == {"jar_sub_1": t_pause}
    assert reloaded.current_run_metadata.run_name == "Autumn Run"
    assert reloaded.current_run_journal[0].burped_container_ids == ("jar_sub_1",)
    assert reloaded.last_run_summary is not None
    assert reloaded.last_run_summary.flower_days == 63
    assert reloaded.last_run_summary.average_stability_score == pytest.approx(94.2)
    assert reloaded.last_run_summary.metadata.cultivar == "Skunk #1"
    assert reloaded.last_run_summary.yield_grams_per_kwh == pytest.approx(round(180.0 / 210.4, 3))

    # Malformed fields (bools, NaN/Inf, strings, naive/non-UTC datetimes, non-dict counters)
    corrupted = StoredGrowboxState.from_dict(
        {
            "active_phase": "bogus",
            "operating_mode": 999,
            "counters": {
                "run_started_at": "2026-10-01T10:00:00+02:00",
                "phase_started_at": "not-a-timestamp",
                "accumulated_dli_mol_m2_d": True,
                "climate_loop": {
                    "pi_integral_error": float("nan"),
                    "exhaust_saturated_seconds": -50.0,
                },
                "energy": "corrupt-not-a-dict",
                "action_hints": "corrupt-not-a-dict",
                "stability_score_ema": False,
                "daily_irrigation_seconds": {
                    "": 12.0,
                    "ok": 12,
                    "bad": "str",
                    "flag": True,
                    "inf": float("inf"),
                },
            },
            "completed_flower_days": True,
            "daily_budget_date": "",
            "run_history": [
                {
                    "finished_at": "2026-10-15T12:00:00",
                    "total_days": "bad",
                    "flower_days": True,
                    "total_energy_kwh": float("nan"),
                    "average_stability_score": True,
                    "metadata": "not-a-dict",
                }
            ],
            "irrigation_zones": {
                "": {"daily_runtime_seconds": 10.0},
                "z1": {
                    "pulse_target_seconds": 10.5,
                    "cycle_baseline_vwc_pct": True,
                    "pulses_in_current_cycle": "bad",
                    "locked_status": "idle",
                },
                "z_real": {"locked_status": "locked_leak"},
            },
        }
    )
    assert corrupted.active_phase is GrowthPhase.EARLY_VEG
    assert corrupted.operating_mode is OperatingMode.AUTOPILOT
    assert corrupted.counters.run_started_at == datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    assert corrupted.counters.run_started_at.tzinfo == UTC
    assert corrupted.counters.phase_started_at is None
    assert corrupted.counters.accumulated_dli_mol_m2_d == 0.0
    assert corrupted.counters.climate_loop.pi_integral_error == 0.0
    assert corrupted.counters.climate_loop.exhaust_saturated_seconds == 0.0
    assert corrupted.counters.energy == EnergyCounters()
    assert corrupted.counters.stability_score_ema == 100.0
    assert corrupted.completed_flower_days == 0
    assert corrupted.counters.daily_irrigation_seconds == (("ok", 12.0),)
    assert corrupted.last_run_summary is not None
    assert corrupted.last_run_summary.finished_at == datetime(2026, 10, 15, 12, 0, tzinfo=UTC)
    assert corrupted.last_run_summary.total_days == 0
    assert corrupted.last_run_summary.flower_days == 0
    assert corrupted.last_run_summary.average_stability_score is None
    assert corrupted.last_run_summary.metadata == RunMetadata()
    assert "" not in corrupted.irrigation_zones
    assert corrupted.irrigation_zones["z1"].pulse_target_seconds == pytest.approx(10.5)
    assert corrupted.irrigation_zones["z1"].cycle_baseline_vwc_pct is None
    assert corrupted.irrigation_zones["z1"].pulses_in_current_cycle == 0
    assert corrupted.irrigation_zones["z1"].locked_status is None
    assert corrupted.irrigation_zones["z_real"].locked_status is IrrigationZoneStatus.LOCKED_LEAK

    # Missing or non-dict counters defaults cleanly to PersistentCounters()
    non_dict_counters = StoredGrowboxState.from_dict(
        {"active_phase": "early_flower", "counters": "corrupt"}
    )
    assert non_dict_counters.active_phase is GrowthPhase.EARLY_FLOWER
    assert non_dict_counters.counters == PersistentCounters()

    # to_dict sanitizes NaN/Inf floats into strict JSON
    tz_plus2 = timezone(timedelta(hours=2))
    t_now = datetime(2026, 10, 2, 12, 0, tzinfo=tz_plus2)
    dirty_state = StoredGrowboxState(
        current_run_metadata=RunMetadata(
            run_name="Preserved Meta Name", dry_yield_grams=float("nan")
        ),
        counters=PersistentCounters(
            accumulated_dli_mol_m2_d=float("nan"),
            climate_loop=ClimateLoopState(pi_integral_error=float("inf")),
            stability_score_ema=float("nan"),
            ppfd_target_dim_pct=float("inf"),
        ),
        irrigation_zones={
            "z1": IrrigationZonePersistentState(
                daily_runtime_seconds=float("nan"),
                pulse_target_seconds=float("inf"),
                cycle_baseline_vwc_pct=float("nan"),
            )
        },
        current_run_journal=[
            RunJournalEntry(
                entry_id="snap1",
                timestamp_utc=t_now,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("snapshot",),
                canopy_temp_c=float("nan"),
                media=(JournalMedia(file_path="snap.jpg", captured_at=t_now),),
            ),
            RunJournalEntry(
                entry_id="j1",
                timestamp_utc=t_now,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("note",),
                text="Test",
                leaf_vpd_kpa=float("inf"),
            ),
        ],
        run_history=[
            LastRunSummary(
                finished_at=t_now,
                total_days=10,
                flower_days=0,
                total_energy_kwh=float("nan"),
                average_stability_score=float("inf"),
            )
        ],
    )
    serialized = dirty_state.to_dict()
    json.dumps(serialized, allow_nan=False)
    assert serialized["current_run_metadata"]["run_name"] == "Preserved Meta Name"
    assert serialized["counters"]["stability_score_ema"] == 100.0
    assert serialized["counters"]["ppfd_target_dim_pct"] is None
    assert serialized["irrigation_zones"]["z1"]["pulse_target_seconds"] is None

    # Sub-6W 5-decimal energy precision survives Store save/reload without truncation
    sub6w = StoredGrowboxState(
        counters=PersistentCounters(energy=EnergyCounters(energy_kwh_current_run=0.00004)),
    )
    await store.async_save(sub6w)
    reloaded_sub6w = await store.async_load()
    assert reloaded_sub6w.counters.energy.energy_kwh_current_run == pytest.approx(0.00004)

    await store.async_remove()
    after_remove = await store.async_load()
    assert after_remove.counters.run_started_at is None


async def test_config_entry_migration_current_noop_and_downgrade_guard(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify current (1, 1) migration is a no-op while future major/minor versions refuse downgrade."""
    current = make_growbox_entry(name="Current Tent")
    current.add_to_hass(hass)
    assert await async_migrate_entry(hass, current) is True
    assert current.version == CONFIG_ENTRY_VERSION
    assert current.minor_version == CONFIG_ENTRY_MINOR_VERSION

    future_major = make_growbox_entry(
        name="Future Major",
        version=CONFIG_ENTRY_VERSION + 1,
        minor_version=1,
    )
    future_major.add_to_hass(hass)
    caplog.clear()
    assert await async_migrate_entry(hass, future_major) is False
    assert "Cannot downgrade" in caplog.text

    future_minor = make_growbox_entry(
        name="Future Minor",
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION + 1,
    )
    future_minor.add_to_hass(hass)
    caplog.clear()
    assert await async_migrate_entry(hass, future_minor) is False
    assert "Cannot downgrade" in caplog.text

    # Capability-gated canopy_co2 sensor appears only when CONF_CO2_SENSOR is linked
    hass.states.async_set("sensor.t1", "24.0", {"device_class": "temperature"})
    hass.states.async_set("sensor.h1", "52.0", {"device_class": "humidity"})
    hass.states.async_set("sensor.tent_co2", "680", {"device_class": "carbon_dioxide"})

    co2_entry = make_growbox_entry(
        name="CO2 Tent",
        options={CONF_CO2_SENSOR: "sensor.tent_co2"},
    )
    co2_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(co2_entry.entry_id)
    await hass.async_block_till_done()
    co2_state = hass.states.get("sensor.co2_tent_canopy_co2")
    assert co2_state is not None
    assert float(co2_state.state) == pytest.approx(680.0)


async def test_store_multi_run_history_phase_records_and_cache_safety(
    hass: HomeAssistant,
) -> None:
    """Verify bounded multi-run history, phase timelines, frozen summary cache, and seeding."""
    store = KrautControlStore(hass, "entry_history")
    t_start = datetime(2026, 8, 1, 6, 0, tzinfo=UTC)
    t_mid = datetime(2026, 9, 1, 6, 0, tzinfo=UTC)
    t_end = datetime(2026, 11, 1, 6, 0, tzinfo=UTC)

    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        run_counter=3,
        current_run_metadata=RunMetadata(run_name="Northern Lights #3"),
        current_run_phase_history=[
            PhaseRecord(phase="seedling", started_at=t_start, ended_at=t_mid, duration_days=31),
            PhaseRecord(phase="early_veg", started_at=t_mid, custom_recipe_name="Custom Veg"),
        ],
    )
    for idx in range(1, MAX_RUN_HISTORY + 5):
        state.append_archived_run(
            LastRunSummary(
                finished_at=t_end,
                total_days=80 + idx,
                flower_days=60,
                total_energy_kwh=180.0 + idx,
                average_stability_score=95.5,
                run_id=f"run-{idx:03d}",
                run_number=idx,
                metadata=RunMetadata(run_name=f"Batch {idx}", genetics_type="photoperiod"),
                started_at=t_start,
                electricity_price_per_kwh=0.32,
                estimated_cost=58.0,
                currency="EUR",
                phase_history=(
                    PhaseRecord(
                        phase="early_flower",
                        started_at=t_start,
                        ended_at=t_end,
                        duration_days=60,
                    ),
                ),
                drying_days=10,
                drying_energy_kwh=7.5,
                drying_finished_at=t_end,
                notes="Sticky resin",
                export_path="/config/kraut_control_exports/tent_run-001.md",
            )
        )

    assert len(state.run_history) == MAX_RUN_HISTORY
    assert state.run_history[0].run_number == 5
    assert state.last_run_summary is not None
    assert state.last_run_summary.run_number == MAX_RUN_HISTORY + 4

    await store.async_save(state)
    reloaded = await store.async_load()
    assert reloaded.run_counter == 3
    assert reloaded.current_run_metadata.run_name == "Northern Lights #3"
    assert len(reloaded.current_run_phase_history) == 2
    assert reloaded.current_run_phase_history[1].custom_recipe_name == "Custom Veg"
    assert len(reloaded.run_history) == MAX_RUN_HISTORY
    latest = reloaded.run_history[-1]
    assert latest.metadata.run_name == f"Batch {MAX_RUN_HISTORY + 4}"
    assert latest.drying_days == 10
    assert latest.drying_energy_kwh == pytest.approx(7.5)
    assert latest.notes == "Sticky resin"
    assert latest.export_path == "/config/kraut_control_exports/tent_run-001.md"

    # Deserializing > MAX_RUN_HISTORY trims oldest and ignores malformed entries
    over_raw = {
        "run_history": [
            "bad-entry",
            {"finished_at": "invalid"},
            *(
                {
                    "finished_at": "2026-11-01T06:00:00+00:00",
                    "total_days": 50 + i,
                    "flower_days": 30,
                    "total_energy_kwh": 90.0,
                    "run_number": i,
                    "phase_history": [
                        "bad",
                        {"phase": "", "started_at": "2026-10-01T06:00:00+00:00"},
                        {"phase": "early_flower", "started_at": "2026-10-01T06:00:00+00:00"},
                    ],
                }
                for i in range(1, MAX_RUN_HISTORY + 3)
            ),
        ],
        "current_run_phase_history": [
            "bad",
            {"phase": "early_veg", "started_at": "2026-11-02T06:00:00+00:00"},
        ],
    }
    trimmed = StoredGrowboxState.from_dict(over_raw)
    assert len(trimmed.run_history) == MAX_RUN_HISTORY
    assert trimmed.last_run_summary is not None
    assert trimmed.last_run_summary.run_number == MAX_RUN_HISTORY + 2
    assert len(trimmed.current_run_phase_history) == 1

    # update_latest_archived_run on empty history appends cleanly
    empty_state = StoredGrowboxState()
    empty_state.update_latest_archived_run(trimmed.last_run_summary)
    assert len(empty_state.run_history) == 1

    # async_delay_save schedules debounced persistence without blocking
    store.async_delay_save(state, delay=60.0)
    await store.async_save(state)
    await store.async_remove()

    # Frozen run summaries hit the codec LRU cache without sharing mutable nested dicts
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    archived = LastRunSummary(
        finished_at=now,
        total_days=70,
        flower_days=45,
        total_energy_kwh=123.4,
        run_id="run-001",
        run_number=1,
        metadata=RunMetadata(run_name="Cached Batch"),
        notes="Initial notes",
    )
    cache_state = StoredGrowboxState(active_phase=GrowthPhase.EARLY_FLOWER, run_history=[archived])

    # Seeding fills start timestamps, flower_started_at, and phase history once; second call no-ops
    assert seed_initial_run_state(cache_state, phase_day=5, now_utc=now) is True
    assert cache_state.flower_started_at == now - timedelta(days=4)
    assert len(cache_state.current_run_phase_history) == 1
    assert seed_initial_run_state(cache_state, phase_day=5, now_utc=now) is False

    # Missing phase history still gets seeded when counters already exist
    cache_state.current_run_phase_history = []
    assert seed_initial_run_state(cache_state, phase_day=5, now_utc=now) is True
    assert len(cache_state.current_run_phase_history) == 1

    d1 = cache_state.to_dict()
    d2 = cache_state.to_dict()
    assert d2["run_history"][0] == d1["run_history"][0]
    assert d2["run_history"][0] is not d1["run_history"][0]
    assert d2["run_history"][0]["metadata"] is not d1["run_history"][0]["metadata"]
    assert "last_run_summary" not in d2

    # Mutating a returned dict (including nested metadata/journal) must NOT alias subsequent calls
    d1["run_history"][0]["notes"] = "MUTATED"
    d1["run_history"][0]["metadata"]["run_name"] = "POISONED"
    d1["run_history"][0]["journal"].append({"entry_id": "poison"})
    d2_after = cache_state.to_dict()
    assert d2_after["run_history"][0]["notes"] != "MUTATED"
    assert d2_after["run_history"][0]["metadata"]["run_name"] == "Cached Batch"
    assert d2_after["run_history"][0]["journal"] == []

    edited = replace(archived, notes="Updated notes")
    cache_state.update_archived_run(edited)
    d3 = cache_state.to_dict()
    assert d3["run_history"][0]["notes"] == "Updated notes"


def test_store_counters_roundtrip_clamping_and_phase_resets() -> None:
    """Verify nested counters roundtrip, clamping of corrupt values, and phase-change resets."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        counters=PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
            climate_loop=ClimateLoopState(
                exhaust_saturated_seconds=145.5,
                cooler_latched=True,
                heater_latched=False,
                dehumidifier_latched=True,
                humidifier_latched=False,
                lung_cool_assist_latched=True,
                lung_dehum_assist_latched=True,
                lung_cool_setpoint_offset_c=2.25,
                heat_limited_light_cut_pct=12.5,
            ),
            drying_intervention_seconds=420.5,
            lamp_warmup_rise_c=3.25,
            lights_on_start_temp_c=20.4,
            limit_binding_seconds=(
                ("exhaust_fan", 420.5),
                ("room_ventilation", 600.0),
            ),
            saturation_active_seconds=(("dehumidifier", 1200.5), ("room_assist:cooler", 900.0)),
            role_load=(
                (
                    "dehumidifier",
                    RoleLoadCounters(
                        demand_hours=24.5,
                        saturated_hours=11.25,
                        idle_overshoot_hours=1.5,
                        cycles=42,
                        cycle_guard_hits=12,
                    ),
                ),
                (
                    "exhaust_fan",
                    RoleLoadCounters(
                        demand_hours=40.0,
                        saturated_hours=5.0,
                        user_capped_hours=3.0,
                        lights_on_min_hours=85.0,
                        lights_on_hours=90.0,
                    ),
                ),
                (
                    "grow_light",
                    RoleLoadCounters(
                        demand_hours=90.0,
                        saturated_hours=12.0,
                        thermal_dimming_hours=14.5,
                    ),
                ),
            ),
            unmet_demand=UnmetDemandCounters(
                observed_hours=96.0,
                unmet_humidify_hours=4.5,
                heat_humidity_conflict_hours=18.75,
                user_capped_exhaust_hours=12.5,
                user_capped_circulation_hours=6.25,
                user_capped_light_hours=4.0,
                user_capped_lung_ventilation_hours=8.75,
            ),
        ),
    )
    dumped = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(dumped)
    assert reloaded.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(145.5)
    assert reloaded.counters.climate_loop.cooler_latched is True
    assert reloaded.counters.climate_loop.dehumidifier_latched is True
    assert reloaded.counters.climate_loop.lung_cool_assist_latched is True
    assert reloaded.counters.climate_loop.lung_dehum_assist_latched is True
    assert reloaded.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(2.25)
    assert reloaded.counters.drying_intervention_seconds == pytest.approx(420.5)
    assert reloaded.counters.lamp_warmup_rise_c == pytest.approx(3.25)
    assert reloaded.counters.lights_on_start_temp_c == pytest.approx(20.4)
    assert reloaded.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(12.5)
    assert reloaded.counters.limit_binding_seconds == (
        ("exhaust_fan", 420.5),
        ("room_ventilation", 600.0),
    )
    assert reloaded.counters.saturation_active_seconds == (
        ("dehumidifier", 1200.5),
        ("room_assist:cooler", 900.0),
    )
    reloaded_roles = dict(reloaded.counters.role_load)
    assert reloaded_roles["dehumidifier"].saturated_hours == pytest.approx(11.25)
    assert reloaded_roles["dehumidifier"].cycles == 42
    assert reloaded_roles["exhaust_fan"].lights_on_min_hours == pytest.approx(85.0)
    assert reloaded_roles["grow_light"].thermal_dimming_hours == pytest.approx(14.5)
    assert reloaded.counters.unmet_demand.heat_humidity_conflict_hours == pytest.approx(18.75)
    assert reloaded.counters.unmet_demand.user_capped_exhaust_hours == pytest.approx(12.5)
    assert reloaded.counters.unmet_demand.user_capped_lung_ventilation_hours == pytest.approx(8.75)

    # Corrupt out-of-range counter values are clamped or dropped safely
    corrupt = {
        **dumped,
        "counters": {
            **dumped["counters"],
            "climate_loop": {
                **dumped["counters"]["climate_loop"],
                "lung_cool_setpoint_offset_c": 99.0,
                "heat_limited_light_cut_pct": 99.0,
            },
            "lamp_warmup_rise_c": 50.0,
            "lights_on_start_temp_c": 120.0,
            "drying_intervention_seconds": -10.0,
            "limit_binding_seconds": {
                "exhaust_fan": 9999.0,
                "bad_zero": 0.0,
                "bad_bool": True,
            },
            "saturation_active_seconds": {"dehumidifier": 9999.0, "bad": -5.0, "bool": True},
            "role_load": {"bad_entry": "not_a_dict", "": {"cycles": 5}},
        },
    }
    cleaned = StoredGrowboxState.from_dict(corrupt)
    assert cleaned.counters.climate_loop.lung_cool_setpoint_offset_c == 4.0
    assert cleaned.counters.lamp_warmup_rise_c == 10.0
    assert cleaned.counters.lights_on_start_temp_c == 70.0
    assert cleaned.counters.drying_intervention_seconds == 0.0
    assert cleaned.counters.climate_loop.heat_limited_light_cut_pct == 20.0
    assert cleaned.counters.limit_binding_seconds == (("exhaust_fan", 600.0),)
    assert cleaned.counters.saturation_active_seconds == (("dehumidifier", 1800.0),)
    assert cleaned.counters.role_load == ()

    corrupt_neg = {
        **dumped,
        "counters": {
            **dumped["counters"],
            "climate_loop": {
                **dumped["counters"]["climate_loop"],
                "lung_cool_setpoint_offset_c": -5.0,
            },
        },
    }
    assert (
        StoredGrowboxState.from_dict(corrupt_neg).counters.climate_loop.lung_cool_setpoint_offset_c
        == 0.0
    )
    corrupt_loop_type = {**dumped, "counters": {**dumped["counters"], "climate_loop": "bad"}}
    assert (
        StoredGrowboxState.from_dict(corrupt_loop_type).counters.climate_loop == ClimateLoopState()
    )

    # Phase change resets latches, offsets, and transient timers while keeping per-run role_load
    apply_phase_change(reloaded, now=now, next_phase=GrowthPhase.LATE_FLOWER)
    assert reloaded.counters.climate_loop.cooler_latched is False
    assert reloaded.counters.climate_loop.dehumidifier_latched is False
    assert reloaded.counters.climate_loop.lung_cool_assist_latched is False
    assert reloaded.counters.climate_loop.lung_dehum_assist_latched is False
    assert reloaded.counters.climate_loop.lung_cool_setpoint_offset_c == 0.0
    assert reloaded.counters.drying_intervention_seconds == 0.0
    assert reloaded.counters.lamp_warmup_rise_c is None
    assert reloaded.counters.lights_on_start_temp_c is None
    assert reloaded.counters.climate_loop.heat_limited_light_cut_pct == 0.0
    assert not reloaded.counters.limit_binding_seconds
    assert not reloaded.counters.saturation_active_seconds
    assert dict(reloaded.counters.role_load)["dehumidifier"].saturated_hours == pytest.approx(11.25)


def test_camera_normalization_and_snapshot_journal_roundtrip() -> None:
    """Verify multi-camera normalization, photo/journal persistence, and per-camera cap."""
    normalized = normalize_tent_cameras(
        [
            {"entity_id": "camera.one", "label": "  Top   View  "},
            {"entity_id": "camera.one", "label": "Dup"},
            {"entity_id": "image.two", "label": "x" * (MAX_CAMERA_LABEL_LENGTH + 15)},
            "camera.three",
            {"entity_id": "sensor.invalid"},
            {"entity_id": "camera."},
            {"entity_id": "camera.four"},
            {"entity_id": "camera.five_overflow"},
        ]
    )
    assert [c["entity_id"] for c in normalized] == [
        "camera.one",
        "image.two",
        "camera.three",
        "camera.four",
    ]
    assert normalized[0]["label"] == "Top View"
    assert len(normalized[1]["label"]) == MAX_CAMERA_LABEL_LENGTH

    resolved_cams = resolve_configured_cameras({CONF_TENT_CAMERAS: normalized})
    assert primary_camera_entity_id({CONF_TENT_CAMERAS: normalized}) == "camera.one"
    assert resolved_cams[0].is_primary is True
    assert resolved_cams[1].is_primary is False
    assert camera_display_label(None, resolved_cams[0]) == "Top View"
    assert camera_display_label(None, resolved_cams[2]) == "camera.three"

    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    media1 = JournalMedia(
        file_path="snapshots/t/run_001/d1.jpg",
        captured_at=now,
        camera_id="camera.one",
        camera_label="Top View",
        exclude_from_timelapse=True,
    )
    media2 = JournalMedia(
        file_path="snapshots/t/run_001/d1_cam2.jpg",
        captured_at=now + timedelta(hours=2),
        camera_id="image.two",
        camera_label="Side",
    )
    snap_entry = RunJournalEntry(
        entry_id="snap-1",
        timestamp_utc=now,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot", "pheno-a"),
        text="Looks healthy",
        starred=True,
        media=(media1,),
    )
    journal_multi = RunJournalEntry(
        entry_id="jm1",
        timestamp_utc=now + timedelta(hours=2),
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("note",),
        text="Multi-photo check",
        media=(media1, media2),
    )
    assert journal_multi.snapshot_paths == (media1.file_path, media2.file_path)

    archived = LastRunSummary(
        finished_at=now,
        total_days=10,
        flower_days=0,
        total_energy_kwh=12.0,
        run_id="run-001",
        run_number=1,
        timelapse_paths=(
            ("camera.one", "snapshots/t/run_001/timelapse.gif"),
            ("image.two", "snapshots/t/run_001/timelapse_image_two.gif"),
        ),
        journal=(snap_entry, journal_multi),
    )
    state = StoredGrowboxState(
        current_run_journal=[snap_entry, journal_multi],
        run_history=[archived],
    )
    raw = state.to_dict()
    assert "current_run_snapshots" not in raw
    assert "snapshots" not in raw["run_history"][0]
    reloaded = StoredGrowboxState.from_dict(raw)
    assert reloaded.current_run_journal[0].text == "Looks healthy"
    assert reloaded.current_run_journal[0].starred is True
    assert reloaded.current_run_journal[0].tags == ("snapshot", "pheno-a")
    assert reloaded.current_run_journal[0].media[0].exclude_from_timelapse is True
    assert reloaded.current_run_journal[0].media[0].camera_id == "camera.one"
    assert reloaded.current_run_journal[0].media[0].camera_label == "Top View"
    assert reloaded.current_run_journal[1].snapshot_paths == (media1.file_path, media2.file_path)
    assert dict(reloaded.run_history[0].timelapse_paths) == {
        "camera.one": "snapshots/t/run_001/timelapse.gif",
        "image.two": "snapshots/t/run_001/timelapse_image_two.gif",
    }

    # Partitioned retention keeps untouched scheduled snapshots per camera without evicting
    # user-authored, edited, starred, or structured entries.
    cam_a = [
        RunJournalEntry(
            entry_id=f"a-{i}",
            timestamp_utc=now + timedelta(minutes=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"snapshots/t/run_001/a_{i}.jpg",
                    captured_at=now + timedelta(minutes=i),
                    slot_key=f"2026-08-01:slot_{i}",
                    camera_id="camera.a",
                    exclude_from_timelapse=(i == 2),
                ),
            ),
        )
        for i in range(4)
    ]
    cam_b = [
        RunJournalEntry(
            entry_id=f"b-{i}",
            timestamp_utc=now + timedelta(minutes=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"snapshots/t/run_001/b_{i}.jpg",
                    captured_at=now + timedelta(minutes=i),
                    slot_key=f"2026-08-01:slot_{i}",
                    camera_id="camera.b",
                ),
            ),
        )
        for i in range(3)
    ]
    user_note = RunJournalEntry(
        entry_id="user-old-note",
        timestamp_utc=now - timedelta(days=30),
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("note",),
        text="Old important note that must survive auto-snapshots",
    )
    starred_snap = RunJournalEntry(
        entry_id="starred-snap",
        timestamp_utc=now - timedelta(days=20),
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot",),
        starred=True,
        media=(
            JournalMedia(
                file_path="snapshots/t/run_001/starred.jpg",
                captured_at=now - timedelta(days=20),
                slot_key="2026-07-12:solar_noon",
                camera_id="camera.a",
            ),
        ),
    )
    kept, evicted = partition_bounded_journal(
        [user_note, starred_snap, *cam_a, *cam_b],
        max_user_entries=MAX_JOURNAL_ENTRIES_PER_RUN,
        max_auto_per_camera=2,
    )
    assert [e.entry_id for e in kept] == [
        "user-old-note",
        "starred-snap",
        "b-1",
        "a-2",
        "b-2",
        "a-3",
    ]
    assert {e.entry_id for e in evicted} == {"a-0", "a-1", "b-0"}
    assert bound_run_journal(cam_a, max_user_entries=0, max_auto_per_camera=0) == []


async def test_v1_1_to_v1_2_lossless_journal_migration_and_idempotence(
    hass: HomeAssistant,
) -> None:
    """Verify v1.1 store payloads migrate losslessly once, auto-save v1.2, and never resurrect."""
    t_start = datetime(2026, 6, 1, 8, 0, tzinfo=UTC)
    t_flower = datetime(2026, 6, 20, 8, 0, tzinfo=UTC)
    t_linked = datetime(2026, 6, 22, 12, 0, tzinfo=UTC)
    t_standalone = datetime(2026, 6, 23, 12, 0, tzinfo=UTC)

    v1_1_raw: dict[str, object] = {
        "active_phase": "early_flower",
        "operating_mode": "autopilot",
        "current_run_phase_history": [
            {
                "phase": "early_veg",
                "started_at": t_start.isoformat(),
                "ended_at": t_flower.isoformat(),
                "duration_days": 19,
            },
            {
                "phase": "early_flower",
                "started_at": t_flower.isoformat(),
                "custom_recipe_name": "Bloom Boost",
            },
        ],
        "current_run_snapshots": [
            {
                "captured_at": t_linked.isoformat(),
                "file_path": "snapshots/t/run_001/linked.jpg",
                "run_day": 22,
                "phase": "early_flower",
                "phase_day": 3,
                "slot_key": "journal",
                "camera_id": "camera.top",
                "camera_label": "Top Cam",
                "note": "Distinct photo caption",
                "starred": True,
                "exclude_from_timelapse": False,
            },
            {
                "captured_at": t_standalone.isoformat(),
                "file_path": "snapshots/t/run_001/auto.jpg",
                "run_day": 23,
                "phase": "early_flower",
                "phase_day": 4,
                "slot_key": "2026-06-23:solar_noon",
                "camera_id": "camera.top",
                "camera_label": "Top Cam",
                "canopy_temp_c": 24.4,
                "canopy_rh_pct": 52.0,
                "leaf_vpd_kpa": 1.24,
                "note": "Standalone photo note",
                "starred": False,
                "exclude_from_timelapse": True,
            },
        ],
        "current_run_journal": [
            {
                "entry_id": "j-linked",
                "timestamp_utc": t_linked.isoformat(),
                "run_day": 22,
                "phase": "early_flower",
                "phase_day": 3,
                "category": "training",
                "text": "Defoliated lower canopy",
                "snapshot_paths": ["snapshots/t/run_001/linked.jpg"],
            },
            {
                "entry_id": "j-unknown",
                "timestamp_utc": (t_linked + timedelta(minutes=5)).isoformat(),
                "run_day": 22,
                "phase": "early_flower",
                "phase_day": 3,
                "category": "custom_legacy_tag",
                "text": "Legacy unknown category kept or normalized",
            },
        ],
        "run_history": [
            {
                "finished_at": t_start.isoformat(),
                "total_days": 70,
                "flower_days": 50,
                "total_energy_kwh": 110.0,
                "run_id": "run-000",
                "run_number": 0,
                "phase_history": [
                    {
                        "phase": "seedling",
                        "started_at": (t_start - timedelta(days=70)).isoformat(),
                    }
                ],
                "snapshots": [
                    {
                        "captured_at": (t_start - timedelta(days=10)).isoformat(),
                        "file_path": "snapshots/t/run_000/arch.jpg",
                        "run_day": 60,
                        "phase": "late_flower",
                        "phase_day": 10,
                    }
                ],
                "journal": [],
            }
        ],
    }

    store = KrautControlStore(hass, "entry_v1_1_mig")
    # Seed raw v1.1 JSON directly into underlying HA Store
    await store._store.async_save(v1_1_raw)

    # Loading auto-migrates and persists v1.2 format back to disk once
    migrated = await store.async_load()
    assert len(migrated.current_run_phase_history) == 2

    by_id = {e.entry_id: e for e in migrated.current_run_journal}
    assert "j-linked" in by_id
    linked = by_id["j-linked"]
    assert linked.tags == ("training",)
    assert linked.starred is True  # inherited from linked snapshot
    assert linked.body == "Distinct photo caption"  # preserved non-duplicate snapshot.note
    assert len(linked.media) == 1
    assert linked.media[0].file_path == "snapshots/t/run_001/linked.jpg"
    assert linked.media[0].camera_id == "camera.top"

    standalone = [e for e in migrated.current_run_journal if e.entry_id.startswith("snap-")]
    assert len(standalone) == 1
    assert standalone[0].tags == ("snapshot",)
    assert standalone[0].text == "Standalone photo note"
    assert standalone[0].media[0].exclude_from_timelapse is True
    assert standalone[0].canopy_temp_c == pytest.approx(24.4)

    phase_entries = [e for e in migrated.current_run_journal if e.entry_id.startswith("ph-")]
    assert len(phase_entries) == 2
    assert all(e.tags == ("phase_change",) for e in phase_entries)
    assert any(e.text == "Bloom Boost" for e in phase_entries)

    # Archived run also migrated both snapshots and phase_history into journal
    assert len(migrated.run_history) == 1
    arch_entries = migrated.run_history[0].journal
    assert any(e.entry_id.startswith("snap-") for e in arch_entries)
    assert any(e.entry_id.startswith("ph-") for e in arch_entries)

    # Verify disk payload is now v1.2 (no current_run_snapshots or archived snapshots keys)
    raw_after = await store._store.async_load()
    assert isinstance(raw_after, dict)
    assert "current_run_snapshots" not in raw_after
    assert "snapshots" not in raw_after["run_history"][0]

    # Deleting a migrated phase_change or snapshot entry and reloading must NEVER resurrect it
    migrated.current_run_journal = [
        e for e in migrated.current_run_journal if not e.entry_id.startswith(("ph-", "snap-"))
    ]
    await store.async_save(migrated)
    reloaded = await store.async_load()
    assert not any(e.entry_id.startswith(("ph-", "snap-")) for e in reloaded.current_run_journal)
    assert len(reloaded.current_run_phase_history) == 2

    # Ensure MAX_SNAPSHOTS_PER_RUN remains 500
    assert MAX_SNAPSHOTS_PER_RUN == 500


def test_v1_1_migration_preserves_linked_scheduled_manual_and_cleared_tag_snaps() -> None:
    """Verify linked scheduled/manual v1.1 snapshots and cleared-tag graduation survive migration."""
    t0 = datetime(2026, 5, 1, 8, 0, tzinfo=UTC)
    t_sched = t0 + timedelta(days=9, hours=4)
    t_manual = t0 + timedelta(days=14, hours=4)
    t_journal_owned = t0 + timedelta(days=19, hours=4)
    t_note = t0 + timedelta(days=44, hours=6)

    sched_path = "snapshots/t/run_001/d10_sched.jpg"
    manual_path = "snapshots/t/run_001/d15_manual.jpg"
    owned_path = "snapshots/t/run_001/d20_journal.jpg"

    v1_1_linked: dict[str, object] = {
        "active_phase": "late_flower",
        "operating_mode": "autopilot",
        "current_run_snapshots": [
            {
                "captured_at": t_sched.isoformat(),
                "file_path": sched_path,
                "run_day": 10,
                "phase": "early_veg",
                "phase_day": 10,
                "slot_key": "2026-05-10:solar_noon",
                "camera_id": "camera.top",
                "canopy_temp_c": 23.5,
                "canopy_rh_pct": 62.0,
                "leaf_vpd_kpa": 0.98,
                "note": "Day 10 scheduled caption",
                "starred": True,
            },
            {
                "captured_at": t_manual.isoformat(),
                "file_path": manual_path,
                "run_day": 15,
                "phase": "late_veg",
                "phase_day": 5,
                "slot_key": "manual",
                "camera_id": "camera.top",
                "note": "Manual canopy check",
                "starred": False,
            },
            {
                "captured_at": t_journal_owned.isoformat(),
                "file_path": owned_path,
                "run_day": 20,
                "phase": "stretch",
                "phase_day": 2,
                "slot_key": "journal",
                "camera_id": "camera.top",
                "note": "Attached photo caption",
                "starred": True,
            },
        ],
        "current_run_journal": [
            {
                "entry_id": "j-owner-1",
                "timestamp_utc": t_journal_owned.isoformat(),
                "run_day": 20,
                "phase": "stretch",
                "phase_day": 2,
                "category": "note",
                "text": "First note referencing journal capture",
                "snapshot_paths": [owned_path],
            },
            {
                "entry_id": "j-owner-2",
                "timestamp_utc": (t_journal_owned + timedelta(minutes=5)).isoformat(),
                "run_day": 20,
                "phase": "stretch",
                "phase_day": 2,
                "category": "note",
                "text": "Second note referencing same journal capture",
                "snapshot_paths": [owned_path],
            },
            {
                "entry_id": "j-linker",
                "timestamp_utc": t_note.isoformat(),
                "run_day": 45,
                "phase": "late_flower",
                "phase_day": 25,
                "category": "training",
                "text": "Comparing against Day 10 and Day 15",
                "snapshot_paths": [sched_path, manual_path],
            },
        ],
    }

    migrated = StoredGrowboxState.from_dict(v1_1_linked)
    by_id = {e.entry_id: e for e in migrated.current_run_journal}
    standalone = [e for e in migrated.current_run_journal if e.entry_id.startswith("snap-")]
    standalone_by_path = {e.media[0].file_path: e for e in standalone}

    # Independent scheduled & manual snapshots keep their own Day 10 / Day 15 entries;
    # journal-owned capture is folded into j-owner-1 without duplicating starred/body on j-owner-2.
    assert set(standalone_by_path) == {sched_path, manual_path}
    assert standalone_by_path[sched_path].run_day == 10
    assert standalone_by_path[sched_path].phase == "early_veg"
    assert standalone_by_path[sched_path].canopy_temp_c == pytest.approx(23.5)
    assert standalone_by_path[sched_path].starred is True
    assert standalone_by_path[sched_path].text == "Day 10 scheduled caption"
    assert standalone_by_path[manual_path].run_day == 15
    assert standalone_by_path[manual_path].text == "Manual canopy check"

    linker = by_id["j-linker"]
    assert linker.snapshot_paths == (sched_path, manual_path)
    assert linker.starred is False
    assert linker.body is None

    assert by_id["j-owner-1"].snapshot_paths == (owned_path,)
    assert by_id["j-owner-1"].starred is True
    assert by_id["j-owner-1"].body == "Attached photo caption"
    assert by_id["j-owner-2"].snapshot_paths == (owned_path,)
    assert by_id["j-owner-2"].starred is False
    assert by_id["j-owner-2"].body is None

    # Explicitly clearing all tags (tags=()) graduates a scheduled snapshot out of bare auto
    cleared_tags_snap = RunJournalEntry(
        entry_id="cleared-tags-snap",
        timestamp_utc=t0,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=(),
        media=(
            JournalMedia(
                file_path="snapshots/t/run_001/cleared.jpg",
                captured_at=t0,
                slot_key="2026-05-01:solar_noon",
                camera_id="camera.top",
            ),
        ),
    )
    assert cleared_tags_snap.is_bare_scheduled_snapshot() is False
    newer_auto = [
        RunJournalEntry(
            entry_id=f"auto-{i}",
            timestamp_utc=t0 + timedelta(hours=i + 1),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"snapshots/t/run_001/auto_{i}.jpg",
                    captured_at=t0 + timedelta(hours=i + 1),
                    slot_key=f"2026-05-01:slot_{i}",
                    camera_id="camera.top",
                ),
            ),
        )
        for i in range(3)
    ]
    kept_cleared, evicted_cleared = partition_bounded_journal(
        [cleared_tags_snap, *newer_auto],
        max_user_entries=MAX_JOURNAL_ENTRIES_PER_RUN,
        max_auto_per_camera=1,
    )
    assert [e.entry_id for e in kept_cleared] == ["cleared-tags-snap", "auto-2"]
    assert {e.entry_id for e in evicted_cleared} == {"auto-0", "auto-1"}


async def test_v1_1_high_volume_migration_and_phase_milestone_retention(
    hass: HomeAssistant,
) -> None:
    """Verify phase_change milestones and >500-entry v1.1 runs survive migration without truncation."""
    t0 = datetime(2026, 5, 1, 8, 0, tzinfo=UTC)

    # phase_change milestones survive > MAX_JOURNAL_ENTRIES_PER_RUN user note churn
    phase_milestone = RunJournalEntry(
        entry_id="ph-day1",
        timestamp_utc=t0,
        run_day=1,
        phase="seedling",
        phase_day=1,
        tags=("phase_change",),
    )
    flood_notes = [
        RunJournalEntry(
            entry_id=f"note-{i:04d}",
            timestamp_utc=t0 + timedelta(minutes=i + 1),
            run_day=2,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            text=f"Note {i}",
        )
        for i in range(MAX_JOURNAL_ENTRIES_PER_RUN + 15)
    ]
    kept_ph, evicted_ph = partition_bounded_journal([phase_milestone, *flood_notes])
    assert any(e.entry_id == "ph-day1" for e in kept_ph)
    assert len(kept_ph) == MAX_JOURNAL_ENTRIES_PER_RUN + 1
    assert len(evicted_ph) == 15

    # High-volume v1.1 migration (>500 non-bare entries) survives auto-save & Boot 2 reload
    legacy_notes = [
        {
            "entry_id": f"n-{i:03d}",
            "timestamp_utc": (t0 + timedelta(minutes=i)).isoformat(),
            "run_day": 1,
            "phase": "early_veg",
            "phase_day": 1,
            "category": "note",
            "text": f"Legacy note {i}",
        }
        for i in range(180)
    ]
    legacy_manual_snaps = [
        {
            "captured_at": (t0 + timedelta(hours=10, minutes=i)).isoformat(),
            "file_path": f"snapshots/t/run_001/man_{i:03d}.jpg",
            "run_day": 2,
            "phase": "early_veg",
            "phase_day": 2,
            "slot_key": "manual",
            "camera_id": "camera.top",
        }
        for i in range(400)
    ]
    legacy_phases = [
        {"phase": phase_name, "started_at": (t0 + timedelta(days=idx * 10)).isoformat()}
        for idx, phase_name in enumerate(
            ("seedling", "early_veg", "late_veg", "stretch", "early_flower")
        )
    ]
    high_vol_v1_1: dict[str, object] = {
        "active_phase": "early_flower",
        "operating_mode": "autopilot",
        "current_run_phase_history": legacy_phases,
        "current_run_snapshots": legacy_manual_snaps,
        "current_run_journal": legacy_notes,
        "run_history": [
            {
                "finished_at": (t0 + timedelta(days=60)).isoformat(),
                "total_days": 60,
                "flower_days": 40,
                "total_energy_kwh": 90.0,
                "run_id": "run-000",
                "run_number": 0,
                "phase_history": legacy_phases,
                "snapshots": legacy_manual_snaps,
                "journal": legacy_notes,
            }
        ],
    }
    store = KrautControlStore(hass, "entry_v1_1_high_vol")
    await store._store.async_save(high_vol_v1_1)

    boot1 = await store.async_load()
    assert len(boot1.current_run_journal) == 585
    assert len(boot1.run_history[0].journal) == 585

    # Boot 2 from persisted v1.2 payload keeps every single entry without silent truncation
    boot2 = await KrautControlStore(hass, "entry_v1_1_high_vol").async_load()
    assert len(boot2.current_run_journal) == 585
    assert len(boot2.run_history[0].journal) == 585

    # Appending a new v1.2 note does not evict any migrated entries
    evicted_after_new = boot2.append_journal_entry(
        RunJournalEntry(
            entry_id="v12-new-note",
            timestamp_utc=t0 + timedelta(days=50),
            run_day=50,
            phase="early_flower",
            phase_day=10,
            tags=("note",),
            text="Fresh v1.2 note",
        )
    )
    assert evicted_after_new == []
    assert len(boot2.current_run_journal) == 586


async def test_store_migration_save_resilience_readonly_and_multicam_retention(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify async_load OSError guard, read-only load, single-write lockout clear, & multi-cam retention."""
    from custom_components.kraut_control.runs.entry_runs import (
        async_clear_irrigation_lockout,
        async_load_live_entry_state,
    )

    t0 = datetime(2026, 7, 1, 8, 0, tzinfo=UTC)
    v1_1_raw: dict[str, object] = {
        "active_phase": "early_veg",
        "operating_mode": "autopilot",
        "current_run_snapshots": [
            {
                "captured_at": t0.isoformat(),
                "file_path": "snapshots/t/run_001/s1.jpg",
                "run_day": 1,
                "phase": "early_veg",
                "phase_day": 1,
                "slot_key": "manual",
            }
        ],
        "current_run_journal": [],
    }

    # OSError during migration auto-save logs a warning without crashing async_load
    err_store = KrautControlStore(hass, "entry_mig_oserr")
    await err_store._store.async_save(v1_1_raw)
    caplog.clear()
    with patch.object(err_store, "async_save", new=AsyncMock(side_effect=OSError("read-only fs"))):
        loaded = await err_store.async_load()
    assert len(loaded.current_run_journal) == 1
    assert "Failed to persist migrated v1.2 store" in caplog.text

    # async_load_live_entry_state on unloaded entry uses persist_migration=False
    unloaded_entry = make_growbox_entry(
        entry_id="01KRAUTUNLOADEDMIG000001",
        unique_id="unloaded_mig_tent",
        name="Unloaded Mig Tent",
    )
    unloaded_entry.add_to_hass(hass)
    ro_store = KrautControlStore(hass, unloaded_entry.entry_id)
    await ro_store._store.async_save(v1_1_raw)
    live_state = await async_load_live_entry_state(hass, unloaded_entry)
    assert len(live_state.current_run_journal) == 1
    raw_still_v1_1 = await ro_store._store.async_load()
    assert isinstance(raw_still_v1_1, dict) and "current_run_snapshots" in raw_still_v1_1

    # async_clear_irrigation_lockout reuses a single store instance (single write)
    with patch.object(
        KrautControlStore, "async_save", autospec=True, wraps=KrautControlStore.async_save
    ) as save_spy:
        assert await async_clear_irrigation_lockout(hass, unloaded_entry, "zone_a") is True
        assert save_spy.call_count == 1

    # Multi-camera to_dict() & from_dict() never drop frames when secondary captured first
    sec_entries = [
        RunJournalEntry(
            entry_id=f"sec-{i:03d}",
            timestamp_utc=t0 + timedelta(minutes=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"snapshots/t/run_001/sec_{i:03d}.jpg",
                    captured_at=t0 + timedelta(minutes=i),
                    slot_key=f"2026-07-01:s_{i}",
                    camera_id="camera.secondary",
                ),
            ),
        )
        for i in range(MAX_SNAPSHOTS_PER_RUN)
    ]
    legacy_none_entries = [
        RunJournalEntry(
            entry_id=f"leg-{i:03d}",
            timestamp_utc=t0 + timedelta(minutes=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"snapshots/t/run_001/leg_{i:03d}.jpg",
                    captured_at=t0 + timedelta(minutes=i),
                    slot_key=f"2026-07-01:l_{i}",
                    camera_id=None,
                ),
            ),
        )
        for i in range(10)
    ]
    pri_entries = [
        RunJournalEntry(
            entry_id=f"pri-{i:03d}",
            timestamp_utc=t0 + timedelta(hours=20, minutes=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"snapshots/t/run_001/pri_{i:03d}.jpg",
                    captured_at=t0 + timedelta(hours=20, minutes=i),
                    slot_key=f"2026-07-01:p_{i}",
                    camera_id="camera.primary",
                ),
            ),
        )
        for i in range(20)
    ]
    multicam_state = StoredGrowboxState(
        current_run_journal=[*sec_entries, *legacy_none_entries, *pri_entries]
    )
    dumped_multi = multicam_state.to_dict()
    assert len(dumped_multi["current_run_journal"]) == MAX_SNAPSHOTS_PER_RUN + 30
    reloaded_multi = StoredGrowboxState.from_dict(dumped_multi)
    assert len(reloaded_multi.current_run_journal) == MAX_SNAPSHOTS_PER_RUN + 30


async def test_store_lifecycle_evictions_unlink_orphan_jpegs(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify lifecycle evictions in finish_run and phase transitions unlink unreferenced JPEGs."""
    t0 = datetime(2026, 7, 1, 8, 0, tzinfo=UTC)
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    snaps_dir = export_dir / "snapshots" / "cleanup_tent" / "run_001"
    snaps_dir.mkdir(parents=True, exist_ok=True)
    evicted_dry_rel = "snapshots/cleanup_tent/run_001/evicted_dry.jpg"
    shared_dry_rel = "snapshots/cleanup_tent/run_001/shared_dry.jpg"
    evicted_phase_rel = "snapshots/cleanup_tent/run_001/evicted_phase.jpg"
    for rel in (evicted_dry_rel, shared_dry_rel, evicted_phase_rel):
        (export_dir / rel).write_bytes(b"\xff\xd8\xff\xd9")

    hass.states.async_set("sensor.cl_t", "24.0")
    hass.states.async_set("sensor.cl_h", "55.0")
    cleanup_entry = make_growbox_entry(
        entry_id="01KRAUTCLEANUP0000000001",
        unique_id="cleanup_tent",
        name="Cleanup Tent",
        temp_sensors=("sensor.cl_t",),
        humidity_sensors=("sensor.cl_h",),
        initial_phase="drying",
    )
    cleanup_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(cleanup_entry.entry_id)
    await hass.async_block_till_done()
    coord = cleanup_entry.runtime_data.coordinator

    archived_journal = [
        RunJournalEntry(
            entry_id="arch-000",
            timestamp_utc=t0,
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("note",),
            text="Oldest archived entry with unique photo",
            media=(JournalMedia(file_path=evicted_dry_rel, captured_at=t0),),
        ),
        RunJournalEntry(
            entry_id="arch-001",
            timestamp_utc=t0 + timedelta(minutes=1),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("note",),
            text="Second oldest with shared photo",
            media=(JournalMedia(file_path=shared_dry_rel, captured_at=t0 + timedelta(minutes=1)),),
        ),
        *(
            RunJournalEntry(
                entry_id=f"arch-{i:03d}",
                timestamp_utc=t0 + timedelta(minutes=i),
                run_day=2,
                phase="early_flower",
                phase_day=2,
                tags=("note",),
                text=f"Archived note {i}",
                media=(
                    (JournalMedia(file_path=shared_dry_rel, captured_at=t0 + timedelta(minutes=1)),)
                    if i == MAX_JOURNAL_ENTRIES_PER_RUN - 1
                    else ()
                ),
            )
            for i in range(2, MAX_JOURNAL_ENTRIES_PER_RUN)
        ),
    ]
    coord.stored_state.active_phase = GrowthPhase.DRYING
    coord.stored_state.run_counter = 1
    coord.stored_state.run_history = [
        LastRunSummary(
            finished_at=t0 + timedelta(days=50),
            total_days=50,
            flower_days=30,
            total_energy_kwh=80.0,
            run_id="run-001",
            run_number=1,
            journal=tuple(archived_journal),
        )
    ]
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="dry-note-1",
            timestamp_utc=t0 + timedelta(days=52),
            run_day=2,
            phase="drying",
            phase_day=2,
            tags=("note",),
            text="Drying check 1",
        ),
        RunJournalEntry(
            entry_id="dry-note-2",
            timestamp_utc=t0 + timedelta(days=53),
            run_day=3,
            phase="drying",
            phase_day=3,
            tags=("note",),
            text="Drying check 2",
        ),
    ]

    await coord.async_finish_run(next_phase=GrowthPhase.CURING, save_export=False)
    assert not (export_dir / evicted_dry_rel).exists()
    assert (export_dir / shared_dry_rel).exists()

    # Phase-change bucket overflow unlinks unreferenced JPEG from evicted milestone after save
    coord.stored_state.active_phase = GrowthPhase.EARLY_VEG
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="ph-oldest",
            timestamp_utc=t0,
            run_day=1,
            phase="seedling",
            phase_day=1,
            tags=("phase_change",),
            media=(JournalMedia(file_path=evicted_phase_rel, captured_at=t0),),
        ),
        *(
            RunJournalEntry(
                entry_id=f"ph-{i:03d}",
                timestamp_utc=t0 + timedelta(hours=i + 1),
                run_day=2,
                phase="early_veg",
                phase_day=1,
                tags=("phase_change",),
            )
            for i in range(MAX_PHASE_CHANGE_ENTRIES_PER_RUN - 1)
        ),
    ]
    await coord.async_select_phase_option(GrowthPhase.LATE_VEG.value)
    assert not (export_dir / evicted_phase_rel).exists()
