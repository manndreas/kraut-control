"""Tests for immutable identifiers, versioned Store persistence, and schema migration."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_GENETICS_TYPE,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    MAX_RUN_HISTORY,
)
from custom_components.kraut_control.engine.models import (
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
)
from custom_components.kraut_control.identifiers import (
    config_entry_unique_id,
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)
from custom_components.kraut_control.persistence import (
    KrautControlStore,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    async_migrate_entry,
)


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
    """Verify atomic Store save/load/remove and graceful fallback on malformed values."""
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
            energy_kwh_current_run=184.6,
            exhaust_saturated_seconds=120.5,
        ),
        daily_budget_date="2026-12-09",
        maintenance_pause_until=t_pause,
        manual_holds={"fan.exhaust": t_pause},
        curing_last_burped={"jar_sub_1": t_pause},
        current_run_journal=[
            RunJournalEntry(
                entry_id="b1",
                timestamp_utc=t_pause,
                run_day=5,
                phase="curing",
                phase_day=2,
                category="note",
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
            )
        ],
    )
    await store.async_save(populated)

    reloaded = await store.async_load()
    assert reloaded.active_phase is GrowthPhase.DRYING
    assert reloaded.operating_mode is OperatingMode.AUTOPILOT
    assert reloaded.counters.accumulated_dli_mol_m2_d == pytest.approx(41.25)
    assert reloaded.counters.daily_irrigation_seconds == (("zone_a", 45.5), ("zone_b", 20.0))
    assert reloaded.counters.carbon_filter_wear_hours == pytest.approx(312.75)
    assert reloaded.counters.exhaust_saturated_seconds == pytest.approx(120.5)
    assert reloaded.daily_budget_date == "2026-12-09"
    assert reloaded.maintenance_pause_until == t_pause
    assert reloaded.manual_holds == {"fan.exhaust": t_pause}
    assert reloaded.curing_last_burped == {"jar_sub_1": t_pause}
    assert reloaded.current_run_journal[0].burped_container_ids == ("jar_sub_1",)
    assert reloaded.last_run_summary is not None
    assert reloaded.last_run_summary.flower_days == 63
    assert reloaded.last_run_summary.average_stability_score == pytest.approx(94.2)

    # Malformed fields (including bools, NaN/Inf, strings, and naive datetimes) fall back safely
    corrupted = StoredGrowboxState.from_dict(
        {
            "active_phase": "bogus",
            "operating_mode": 999,
            "run_started_at": "2026-10-01T08:00:00",
            "phase_started_at": "not-a-timestamp",
            "accumulated_dli_mol_m2_d": True,
            "pi_integral_error": float("nan"),
            "exhaust_saturated_seconds": -50.0,
            "stability_score_ema": False,
            "completed_flower_days": True,
            "daily_irrigation_seconds": {"ok": 12, "bad": "str", "flag": True, "inf": float("inf")},
            "daily_budget_date": "",
            "last_run_summary": {
                "finished_at": "2026-10-15T12:00:00",
                "total_days": "bad",
                "flower_days": True,
                "total_energy_kwh": float("nan"),
                "average_stability_score": True,
            },
            "irrigation_zones": {
                "z1": {
                    "pulse_target_seconds": 10.5,
                    "cycle_baseline_vwc_pct": True,
                    "pulses_in_current_cycle": "bad",
                }
            },
        }
    )
    assert corrupted.active_phase is GrowthPhase.EARLY_VEG
    assert corrupted.operating_mode is OperatingMode.AUTOPILOT
    assert corrupted.counters.run_started_at == datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    assert corrupted.counters.phase_started_at is None
    assert corrupted.counters.accumulated_dli_mol_m2_d == 0.0
    assert corrupted.counters.pi_integral_error == 0.0
    assert corrupted.counters.exhaust_saturated_seconds == 0.0
    # Legacy v10 payloads without exhaust_saturated_seconds default cleanly to 0.0
    legacy_v10 = StoredGrowboxState.from_dict({"active_phase": "early_flower"})
    assert legacy_v10.counters.exhaust_saturated_seconds == 0.0
    assert corrupted.counters.stability_score_ema == 100.0
    assert corrupted.completed_flower_days == 0
    assert corrupted.counters.daily_irrigation_seconds == (("ok", 12.0),)
    assert corrupted.last_run_summary is not None
    assert corrupted.last_run_summary.finished_at == datetime(2026, 10, 15, 12, 0, tzinfo=UTC)
    assert corrupted.last_run_summary.total_days == 0
    assert corrupted.last_run_summary.flower_days == 0
    assert corrupted.last_run_summary.average_stability_score is None
    assert corrupted.irrigation_zones["z1"].pulse_target_seconds == pytest.approx(10.5)
    assert corrupted.irrigation_zones["z1"].cycle_baseline_vwc_pct is None
    assert corrupted.irrigation_zones["z1"].pulses_in_current_cycle == 0

    # Sub-6W 5-decimal energy precision survives Store save/reload without truncation
    sub6w = StoredGrowboxState(
        counters=PersistentCounters(energy_kwh_current_run=0.00004),
    )
    await store.async_save(sub6w)
    reloaded_sub6w = await store.async_load()
    assert reloaded_sub6w.counters.energy_kwh_current_run == pytest.approx(0.00004)

    await store.async_remove()
    after_remove = await store.async_load()
    assert after_remove.counters.run_started_at is None


async def test_config_entry_migration_v1_1_to_v1_2_and_future_guard(
    hass: HomeAssistant,
) -> None:
    """Verify legacy 1.1 skeleton entries migrate to current version while v2+ rejects downgrade."""
    legacy = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=1,
        title="Flower Tent",
        unique_id=None,
        data={CONF_NAME: "  "},
    )
    legacy.add_to_hass(hass)

    assert await async_migrate_entry(hass, legacy) is True
    assert legacy.version == CONFIG_ENTRY_VERSION
    assert legacy.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert legacy.unique_id == "flower_tent"
    assert legacy.data[CONF_NAME] == "Flower Tent"
    assert legacy.data[CONF_GENETICS_TYPE] == "photoperiod"
    assert legacy.data[CONF_INITIAL_PHASE] == "early_veg"
    assert legacy.data[CONF_LIGHTS_ON_TIME] == "06:00:00"
    assert legacy.data[CONF_OPERATING_MODE] == "autopilot"

    # Already-current entry is a no-op
    assert await async_migrate_entry(hass, legacy) is True

    # v1.5 -> v1.6 migration cleans whitespace/empty outdoor_humidity_sensor option
    from custom_components.kraut_control.const import CONF_OUTDOOR_HUMIDITY_SENSOR

    v15_clean = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=5,
        title="Outdoor Tent",
        data={CONF_NAME: "Outdoor Tent"},
        options={CONF_OUTDOOR_HUMIDITY_SENSOR: "  sensor.outdoor_rh  "},
    )
    v15_clean.add_to_hass(hass)
    assert await async_migrate_entry(hass, v15_clean) is True
    assert v15_clean.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert v15_clean.options[CONF_OUTDOOR_HUMIDITY_SENSOR] == "sensor.outdoor_rh"

    v15_empty = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=5,
        title="Outdoor Empty Tent",
        data={CONF_NAME: "Outdoor Empty Tent"},
        options={CONF_OUTDOOR_HUMIDITY_SENSOR: "   "},
    )
    v15_empty.add_to_hass(hass)
    assert await async_migrate_entry(hass, v15_empty) is True
    assert CONF_OUTDOOR_HUMIDITY_SENSOR not in v15_empty.options

    future_entry = MockConfigEntry(domain=DOMAIN, version=99, minor_version=1, data={})
    future_entry.add_to_hass(hass)
    assert await async_migrate_entry(hass, future_entry) is False


async def test_store_multi_run_history_phase_records_and_legacy_migration(
    hass: HomeAssistant,
) -> None:
    """Verify bounded multi-run history, phase timelines, drying fields, and v1.1 upgrade."""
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
                run_name=f"Batch {idx}",
                genetics_type="photoperiod",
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
    assert reloaded.current_run_name == "Northern Lights #3"
    assert len(reloaded.current_run_phase_history) == 2
    assert reloaded.current_run_phase_history[1].custom_recipe_name == "Custom Veg"
    assert len(reloaded.run_history) == MAX_RUN_HISTORY
    latest = reloaded.run_history[-1]
    assert latest.drying_days == 10
    assert latest.drying_energy_kwh == pytest.approx(7.5)
    assert latest.notes == "Sticky resin"
    assert latest.export_path == "/config/kraut_control_exports/tent_run-001.md"

    # Legacy v1.1 store with only last_run_summary seeds run_history and increments run_counter
    legacy = StoredGrowboxState.from_dict(
        {
            "active_phase": "drying",
            "operating_mode": "autopilot",
            "last_run_summary": {
                "finished_at": "2026-11-01T06:00:00+00:00",
                "total_days": 92,
                "flower_days": 63,
                "total_energy_kwh": 215.2,
                "average_stability_score": 93.4,
            },
        }
    )
    assert len(legacy.run_history) == 1
    assert legacy.run_history[0].run_id == "run-001"
    assert legacy.run_history[0].flower_days == 63
    assert legacy.run_counter == 2

    # Deserializing > MAX_RUN_HISTORY trims oldest, ignores malformed entries, and syncs last_run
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


async def test_store_hardening_and_migration_repair_legacy_corrupt_entries(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify R5-07 store serialization/deserialization hardening and R5-08 migration cleanup."""
    import json
    from datetime import timedelta, timezone

    from custom_components.kraut_control.const import (
        CONF_AUTO_EXPORT_FORMAT,
        CONF_CARBON_FILTER_INSTALLED,
        CONF_CIRCULATION_FANS,
        CONF_HUMIDITY_SENSORS,
        CONF_PHASE_DAY,
        CONF_TEMP_SENSORS,
    )
    from custom_components.kraut_control.engine.irrigation import (
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
    )
    from custom_components.kraut_control.persistence import (
        RunJournalEntry,
        RunMetadata,
        RunSnapshotRecord,
    )

    # 1) Non-lockout locked_status, empty keys, and non-UTC timezone normalization
    parsed = StoredGrowboxState.from_dict(
        {
            "run_started_at": "2026-10-01T10:00:00+02:00",
            "daily_irrigation_seconds": {"": 12.0, "zone_1": 15.0},
            "irrigation_zones": {
                "": {"daily_runtime_seconds": 10.0},
                "z_bad": {"locked_status": "idle"},
                "z_real": {"locked_status": "locked_leak"},
            },
        }
    )
    assert parsed.counters.run_started_at == datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    assert parsed.counters.run_started_at.tzinfo == UTC
    assert parsed.counters.daily_irrigation_seconds == (("zone_1", 15.0),)
    assert "" not in parsed.irrigation_zones
    assert parsed.irrigation_zones["z_bad"].locked_status is None
    assert parsed.irrigation_zones["z_real"].locked_status is IrrigationZoneStatus.LOCKED_LEAK

    # 2) to_dict sanitizes NaN/Inf floats into strict JSON and preserves metadata.run_name
    tz_plus2 = timezone(timedelta(hours=2))
    t_now = datetime(2026, 10, 2, 12, 0, tzinfo=tz_plus2)
    dirty_state = StoredGrowboxState(
        current_run_metadata=RunMetadata(
            run_name="Preserved Meta Name", dry_yield_grams=float("nan")
        ),
        counters=PersistentCounters(
            accumulated_dli_mol_m2_d=float("nan"),
            pi_integral_error=float("inf"),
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
        current_run_snapshots=[
            RunSnapshotRecord(
                captured_at=t_now,
                file_path="snap.jpg",
                run_day=1,
                phase="early_veg",
                phase_day=1,
                canopy_temp_c=float("nan"),
            )
        ],
        current_run_journal=[
            RunJournalEntry(
                entry_id="j1",
                timestamp_utc=t_now,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                category="note",
                text="Test",
                leaf_vpd_kpa=float("inf"),
            )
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
    assert serialized["current_run_name"] == "Preserved Meta Name"
    assert serialized["current_run_metadata"]["run_name"] == "Preserved Meta Name"
    assert serialized["stability_score_ema"] == 100.0
    assert serialized["ppfd_target_dim_pct"] is None
    assert serialized["irrigation_zones"]["z1"]["pulse_target_seconds"] is None

    # 3) Migration repairs None/invalid fields, strips legacy camera keys, and logs downgrade errors
    corrupt_legacy = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=2,
        title="Legacy Repair Tent",
        unique_id=None,
        data={
            CONF_NAME: None,
            CONF_TEMP_SENSORS: None,
            CONF_HUMIDITY_SENSORS: [" sensor.h1 ", ""],
            CONF_CIRCULATION_FANS: "bad",
            CONF_GENETICS_TYPE: "invalid_gen",
            CONF_INITIAL_PHASE: "invalid_phase",
            CONF_OPERATING_MODE: None,
            CONF_PHASE_DAY: True,
            CONF_LIGHTS_ON_TIME: "  ",
            CONF_CARBON_FILTER_INSTALLED: "yes",
        },
        options={
            "camera_card_type": "webrtc_camera",
            "camera_stream_url": "rtsp://old",
            CONF_AUTO_EXPORT_FORMAT: "pdf",
        },
    )
    corrupt_legacy.add_to_hass(hass)
    assert await async_migrate_entry(hass, corrupt_legacy) is True
    assert corrupt_legacy.data[CONF_NAME] == "Legacy Repair Tent"
    assert corrupt_legacy.data[CONF_TEMP_SENSORS] == []
    assert corrupt_legacy.data[CONF_HUMIDITY_SENSORS] == ["sensor.h1"]
    assert CONF_CIRCULATION_FANS not in corrupt_legacy.data
    assert corrupt_legacy.data["device_bindings"] == []
    assert corrupt_legacy.data[CONF_GENETICS_TYPE] == "photoperiod"
    assert corrupt_legacy.data[CONF_INITIAL_PHASE] == "early_veg"
    assert corrupt_legacy.data[CONF_OPERATING_MODE] == "autopilot"
    assert corrupt_legacy.data[CONF_PHASE_DAY] == 1
    assert corrupt_legacy.data[CONF_LIGHTS_ON_TIME] == "06:00:00"
    assert corrupt_legacy.data[CONF_CARBON_FILTER_INSTALLED] is True
    assert "camera_card_type" not in corrupt_legacy.options
    assert "camera_stream_url" not in corrupt_legacy.options
    assert corrupt_legacy.options[CONF_AUTO_EXPORT_FORMAT] == "markdown"

    future_entry = MockConfigEntry(domain=DOMAIN, version=99, minor_version=0, data={})
    future_entry.add_to_hass(hass)
    caplog.clear()
    assert await async_migrate_entry(hass, future_entry) is False
    assert "Cannot downgrade" in caplog.text


def test_store_codec_caches_frozen_run_summaries_and_seeds_initial_state() -> None:
    """TD-30: frozen run summaries hit the codec cache; seed_initial_run_state is idempotent."""
    from dataclasses import replace
    from datetime import timedelta

    from custom_components.kraut_control.persistence import (
        LastRunSummary,
        seed_initial_run_state,
    )
    from custom_components.kraut_control.persistence import codec as store_codec

    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    archived = LastRunSummary(
        finished_at=now,
        total_days=70,
        flower_days=45,
        total_energy_kwh=123.4,
        run_id="run-001",
        run_number=1,
        notes="Initial notes",
    )
    state = StoredGrowboxState(active_phase=GrowthPhase.EARLY_FLOWER, run_history=[archived])

    # Seeding fills start timestamps, flower_started_at, and phase history once; second call no-ops
    assert seed_initial_run_state(state, phase_day=5, now_utc=now) is True
    assert state.flower_started_at == now - timedelta(days=4)
    assert len(state.current_run_phase_history) == 1
    assert seed_initial_run_state(state, phase_day=5, now_utc=now) is False

    # Pre-history upgrade: existing counters without phase_history still gets seeded
    state.current_run_phase_history = []
    assert seed_initial_run_state(state, phase_day=5, now_utc=now) is True
    assert len(state.current_run_phase_history) == 1

    # Frozen archived run summary reuses cached serialization across saves without sharing
    # mutable dicts across callers, and refreshes cleanly on replace().
    store_codec._build_cached_run_summary_dict.cache_clear()
    d1 = state.to_dict()
    hits_after_first = store_codec._build_cached_run_summary_dict.cache_info().hits
    d2 = state.to_dict()
    assert d2["run_history"][0] == d1["run_history"][0]
    assert d2["run_history"][0] is not d1["run_history"][0]
    assert d2["last_run_summary"] is not d2["run_history"][0]
    assert store_codec._build_cached_run_summary_dict.cache_info().hits > hits_after_first

    # Mutating a returned dict must NOT poison subsequent saves from the LRU cache.
    d1["run_history"][0]["notes"] = "MUTATED"
    d1["run_history"][0]["journal"].append({"entry_id": "poison"})
    d2_after = state.to_dict()
    assert d2_after["run_history"][0]["notes"] != "MUTATED"
    assert d2_after["run_history"][0]["journal"] == []

    edited = replace(archived, notes="Updated notes")
    state.update_archived_run(edited)
    d3 = state.to_dict()
    assert d3["run_history"][0]["notes"] == "Updated notes"


def test_store_unmet_demand_saturation_counters_roundtrip_and_v9_upgrade() -> None:
    """Verify v10 saturation/conflict counters roundtrip and legacy v9 payloads default to 0.0."""
    from custom_components.kraut_control.engine import UnmetDemandCounters

    state = StoredGrowboxState(
        counters=PersistentCounters(
            unmet_demand=UnmetDemandCounters(
                observed_hours=96.0,
                unmet_humidify_hours=4.5,
                saturated_humidify_hours=14.25,
                saturated_cooling_hours=9.5,
                heat_humidity_conflict_hours=18.75,
            )
        )
    )
    dumped = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(dumped)
    assert reloaded.counters.unmet_demand.saturated_humidify_hours == pytest.approx(14.25)
    assert reloaded.counters.unmet_demand.saturated_cooling_hours == pytest.approx(9.5)
    assert reloaded.counters.unmet_demand.heat_humidity_conflict_hours == pytest.approx(18.75)

    # Simulate legacy v9 persisted payload missing the three new fields
    legacy = dict(dumped)
    legacy["unmet_demand"] = {"observed_hours": 80.0, "unmet_humidify_hours": 12.0}
    upgraded = StoredGrowboxState.from_dict(legacy)
    assert upgraded.counters.unmet_demand.observed_hours == pytest.approx(80.0)
    assert upgraded.counters.unmet_demand.saturated_humidify_hours == 0.0
    assert upgraded.counters.unmet_demand.saturated_cooling_hours == 0.0
    assert upgraded.counters.unmet_demand.heat_humidity_conflict_hours == 0.0


def test_store_v12_latches_and_dynamic_cooling_offset_roundtrip_and_phase_reset() -> None:
    """Verify v12 latch/offset persistence, v11 legacy upgrade, clamping, and phase-change reset."""
    from custom_components.kraut_control.runs.lifecycle import apply_phase_change

    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
            exhaust_saturated_seconds=145.5,
            cooler_latched=True,
            heater_latched=False,
            dehumidifier_latched=True,
            humidifier_latched=False,
            lung_cool_assist_latched=True,
            lung_dehum_assist_latched=True,
            lung_cool_setpoint_offset_c=2.25,
        ),
    )
    dumped = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(dumped)
    assert reloaded.counters.exhaust_saturated_seconds == pytest.approx(145.5)
    assert reloaded.counters.cooler_latched is True
    assert reloaded.counters.heater_latched is False
    assert reloaded.counters.dehumidifier_latched is True
    assert reloaded.counters.humidifier_latched is False
    assert reloaded.counters.lung_cool_assist_latched is True
    assert reloaded.counters.lung_dehum_assist_latched is True
    assert reloaded.counters.lung_cool_setpoint_offset_c == pytest.approx(2.25)

    # Legacy v11 payload missing the 7 new keys defaults cleanly
    legacy_v11 = {
        k: v
        for k, v in dumped.items()
        if k
        not in {
            "cooler_latched",
            "heater_latched",
            "dehumidifier_latched",
            "humidifier_latched",
            "lung_cool_assist_latched",
            "lung_dehum_assist_latched",
            "lung_cool_setpoint_offset_c",
        }
    }
    upgraded = StoredGrowboxState.from_dict(legacy_v11)
    assert upgraded.counters.cooler_latched is False
    assert upgraded.counters.lung_cool_assist_latched is False
    assert upgraded.counters.lung_cool_setpoint_offset_c == 0.0

    # Corrupt out-of-range offset is clamped into [0.0, 4.0]
    corrupt = dict(dumped)
    corrupt["lung_cool_setpoint_offset_c"] = 99.0
    assert StoredGrowboxState.from_dict(corrupt).counters.lung_cool_setpoint_offset_c == 4.0
    corrupt["lung_cool_setpoint_offset_c"] = -5.0
    assert StoredGrowboxState.from_dict(corrupt).counters.lung_cool_setpoint_offset_c == 0.0

    # Phase change resets all control latches and dynamic cooling offset
    apply_phase_change(reloaded, now=now, next_phase=GrowthPhase.EARLY_FLOWER)
    assert reloaded.counters.cooler_latched is False
    assert reloaded.counters.dehumidifier_latched is False
    assert reloaded.counters.lung_cool_assist_latched is False
    assert reloaded.counters.lung_dehum_assist_latched is False
    assert reloaded.counters.lung_cool_setpoint_offset_c == 0.0

    # Storage v13 fields: drying_intervention_seconds, lamp_warmup_rise_c, lights_on_start_temp_c
    v13_state = StoredGrowboxState(
        active_phase=GrowthPhase.DRYING,
        counters=PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
            drying_intervention_seconds=420.5,
            lamp_warmup_rise_c=3.25,
            lights_on_start_temp_c=20.4,
        ),
    )
    v13_dumped = v13_state.to_dict()
    v13_reloaded = StoredGrowboxState.from_dict(v13_dumped)
    assert v13_reloaded.counters.drying_intervention_seconds == pytest.approx(420.5)
    assert v13_reloaded.counters.lamp_warmup_rise_c == pytest.approx(3.25)
    assert v13_reloaded.counters.lights_on_start_temp_c == pytest.approx(20.4)

    legacy_v12 = {
        k: v
        for k, v in v13_dumped.items()
        if k not in {"drying_intervention_seconds", "lamp_warmup_rise_c", "lights_on_start_temp_c"}
    }
    upgraded_v13 = StoredGrowboxState.from_dict(legacy_v12)
    assert upgraded_v13.counters.drying_intervention_seconds == 0.0
    assert upgraded_v13.counters.lamp_warmup_rise_c is None
    assert upgraded_v13.counters.lights_on_start_temp_c is None

    corrupt_v13 = dict(v13_dumped)
    corrupt_v13["lamp_warmup_rise_c"] = 50.0
    corrupt_v13["lights_on_start_temp_c"] = 120.0
    corrupt_v13["drying_intervention_seconds"] = -10.0
    clamped_v13 = StoredGrowboxState.from_dict(corrupt_v13)
    assert clamped_v13.counters.lamp_warmup_rise_c == 10.0
    assert clamped_v13.counters.lights_on_start_temp_c == 70.0
    assert clamped_v13.counters.drying_intervention_seconds == 0.0

    apply_phase_change(v13_reloaded, now=now, next_phase=GrowthPhase.CURING)
    assert v13_reloaded.counters.drying_intervention_seconds == 0.0
    assert v13_reloaded.counters.lamp_warmup_rise_c is None
    assert v13_reloaded.counters.lights_on_start_temp_c is None

    # Storage v14 field: heat_limited_light_cut_pct roundtrip, v13 upgrade, clamping, & phase reset
    v14_state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        counters=PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
            heat_limited_light_cut_pct=12.5,
        ),
    )
    v14_dumped = v14_state.to_dict()
    v14_reloaded = StoredGrowboxState.from_dict(v14_dumped)
    assert v14_reloaded.counters.heat_limited_light_cut_pct == pytest.approx(12.5)

    legacy_v13 = {k: v for k, v in v14_dumped.items() if k != "heat_limited_light_cut_pct"}
    assert StoredGrowboxState.from_dict(legacy_v13).counters.heat_limited_light_cut_pct == 0.0

    corrupt_v14 = {**v14_dumped, "heat_limited_light_cut_pct": 99.0}
    assert StoredGrowboxState.from_dict(corrupt_v14).counters.heat_limited_light_cut_pct == 20.0

    apply_phase_change(v14_reloaded, now=now, next_phase=GrowthPhase.LATE_FLOWER)
    assert v14_reloaded.counters.heat_limited_light_cut_pct == 0.0


async def test_migration_v17_heat_limited_cut_and_co2_sensor_entity(hass: HomeAssistant) -> None:
    """Verify v1.6 -> v1.7 migration normalizes heat-limited cut and CO2 sensor is capability-gated."""
    from custom_components.kraut_control.const import (
        CONF_CO2_SENSOR,
        CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        CONF_HUMIDITY_SENSORS,
        CONF_TEMP_SENSORS,
    )

    v16_valid = MockConfigEntry(
        domain=DOMAIN,
        title="Mig Tent",
        version=1,
        minor_version=6,
        data={CONF_TEMP_SENSORS: ["sensor.t1"], CONF_HUMIDITY_SENSORS: ["sensor.h1"]},
        options={CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: 28.0},
    )
    v16_valid.add_to_hass(hass)
    assert await async_migrate_entry(hass, v16_valid) is True
    assert v16_valid.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert v16_valid.options[CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT] == 20.0

    v16_bad = MockConfigEntry(
        domain=DOMAIN,
        title="Bad Cut Tent",
        version=1,
        minor_version=6,
        data={CONF_TEMP_SENSORS: ["sensor.t1"], CONF_HUMIDITY_SENSORS: ["sensor.h1"]},
        options={CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: "invalid"},
    )
    v16_bad.add_to_hass(hass)
    assert await async_migrate_entry(hass, v16_bad) is True
    assert v16_bad.options[CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT] == 0.0

    # Capability-gated canopy_co2 sensor appears only when CONF_CO2_SENSOR is linked
    hass.states.async_set("sensor.t1", "24.0", {"device_class": "temperature"})
    hass.states.async_set("sensor.h1", "52.0", {"device_class": "humidity"})
    hass.states.async_set("sensor.tent_co2", "680", {"device_class": "carbon_dioxide"})

    co2_entry = MockConfigEntry(
        domain=DOMAIN,
        title="CO2 Tent",
        version=1,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        data={CONF_TEMP_SENSORS: ["sensor.t1"], CONF_HUMIDITY_SENSORS: ["sensor.h1"]},
        options={CONF_CO2_SENSOR: "sensor.tent_co2"},
    )
    co2_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(co2_entry.entry_id)
    await hass.async_block_till_done()
    co2_state = hass.states.get("sensor.co2_tent_canopy_co2")
    assert co2_state is not None
    assert float(co2_state.state) == pytest.approx(680.0)


def test_store_v15_limit_binding_and_user_capped_roundtrip_and_v14_upgrade() -> None:
    """Verify v15 user_capped_*_hours and limit_binding_seconds roundtrip, clamping, v14 upgrade & reset."""
    from custom_components.kraut_control.const import STORAGE_MINOR_VERSION
    from custom_components.kraut_control.engine import UnmetDemandCounters
    from custom_components.kraut_control.runs.lifecycle import apply_phase_change

    assert STORAGE_MINOR_VERSION >= 16
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        counters=PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
            limit_binding_seconds=(
                ("exhaust_fan", 420.5),
                ("room_ventilation", 600.0),
            ),
            unmet_demand=UnmetDemandCounters(
                observed_hours=90.0,
                user_capped_exhaust_hours=12.5,
                user_capped_circulation_hours=6.25,
                user_capped_light_hours=4.0,
                user_capped_lung_ventilation_hours=8.75,
            ),
        ),
    )
    dumped = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(dumped)
    assert reloaded.counters.limit_binding_seconds == (
        ("exhaust_fan", 420.5),
        ("room_ventilation", 600.0),
    )
    assert reloaded.counters.unmet_demand.user_capped_exhaust_hours == pytest.approx(12.5)
    assert reloaded.counters.unmet_demand.user_capped_circulation_hours == pytest.approx(6.25)
    assert reloaded.counters.unmet_demand.user_capped_light_hours == pytest.approx(4.0)
    assert reloaded.counters.unmet_demand.user_capped_lung_ventilation_hours == pytest.approx(8.75)

    # Legacy v14 payload missing limit_binding_seconds and user_capped_*_hours defaults cleanly
    legacy = dict(dumped)
    legacy.pop("limit_binding_seconds", None)
    legacy["unmet_demand"] = {"observed_hours": 80.0}
    upgraded = StoredGrowboxState.from_dict(legacy)
    assert upgraded.counters.limit_binding_seconds == ()
    assert upgraded.counters.unmet_demand.user_capped_exhaust_hours == 0.0
    assert upgraded.counters.unmet_demand.user_capped_lung_ventilation_hours == 0.0

    # Corrupt out-of-range binding seconds are clamped/dropped safely
    corrupt = dict(dumped)
    corrupt["limit_binding_seconds"] = {
        "exhaust_fan": 9999.0,
        "bad_zero": 0.0,
        "bad_bool": True,
    }
    cleaned = StoredGrowboxState.from_dict(corrupt)
    assert cleaned.counters.limit_binding_seconds == (("exhaust_fan", 600.0),)

    # Phase change clears limit_binding_seconds
    apply_phase_change(reloaded, now=now, next_phase=GrowthPhase.LATE_FLOWER)
    assert not reloaded.counters.limit_binding_seconds


def test_store_v16_role_load_and_saturation_roundtrip_and_v15_upgrade() -> None:
    """Verify v16 role_load & saturation_active_seconds roundtrip, v15 upgrade, and phase reset."""
    from custom_components.kraut_control.engine import RoleLoadCounters
    from custom_components.kraut_control.runs.lifecycle import apply_phase_change

    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        counters=PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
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
        ),
    )
    dumped = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(dumped)
    assert reloaded.counters.saturation_active_seconds == (
        ("dehumidifier", 1200.5),
        ("room_assist:cooler", 900.0),
    )
    reloaded_roles = dict(reloaded.counters.role_load)
    assert reloaded_roles["dehumidifier"].saturated_hours == pytest.approx(11.25)
    assert reloaded_roles["dehumidifier"].cycles == 42
    assert reloaded_roles["dehumidifier"].cycle_guard_hits == 12
    assert reloaded_roles["exhaust_fan"].lights_on_min_hours == pytest.approx(85.0)
    assert reloaded_roles["grow_light"].thermal_dimming_hours == pytest.approx(14.5)

    # Legacy v15 payload missing role_load & saturation_active_seconds upgrades cleanly
    legacy = dict(dumped)
    legacy.pop("role_load", None)
    legacy.pop("saturation_active_seconds", None)
    upgraded = StoredGrowboxState.from_dict(legacy)
    assert upgraded.counters.role_load == ()
    assert upgraded.counters.saturation_active_seconds == ()

    # Corrupt entries are clamped or dropped safely
    corrupt = dict(dumped)
    corrupt["saturation_active_seconds"] = {"dehumidifier": 9999.0, "bad": -5.0, "bool": True}
    corrupt["role_load"] = {"bad_entry": "not_a_dict", "": {"cycles": 5}}
    cleaned = StoredGrowboxState.from_dict(corrupt)
    assert cleaned.counters.saturation_active_seconds == (("dehumidifier", 1800.0),)
    assert cleaned.counters.role_load == ()

    # Phase change clears transient saturation_active_seconds while keeping per-run role_load
    apply_phase_change(reloaded, now=now, next_phase=GrowthPhase.LATE_FLOWER)
    assert not reloaded.counters.saturation_active_seconds
    assert dict(reloaded.counters.role_load)["dehumidifier"].saturated_hours == pytest.approx(11.25)


async def test_v7_to_v8_multi_camera_migration_and_v20_to_v21_store_roundtrip(
    hass: HomeAssistant,
) -> None:
    """Verify v7->v8 camera migration, v20->v21 photo/journal schema, and per-camera cap."""
    from datetime import timedelta

    from custom_components.kraut_control.cameras import (
        camera_display_label,
        normalize_tent_cameras,
        primary_camera_entity_id,
        resolve_configured_cameras,
    )
    from custom_components.kraut_control.const import (
        CONF_TENT_CAMERA,
        CONF_TENT_CAMERAS,
        CONFIG_ENTRY_MINOR_VERSION,
        MAX_CAMERA_LABEL_LENGTH,
        MAX_SNAPSHOT_NOTE_LENGTH,
    )
    from custom_components.kraut_control.persistence import (
        LastRunSummary,
        RunJournalEntry,
        RunSnapshotRecord,
        bound_run_snapshots,
    )

    # 1) ConfigEntry v7 -> v8 migrates single tent_camera -> tent_cameras while mirroring primary.
    legacy_v7 = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=7,
        title="Cam Mig Tent",
        data={CONF_NAME: "Cam Mig Tent"},
        options={CONF_TENT_CAMERA: "camera.tent_top"},
    )
    legacy_v7.add_to_hass(hass)
    assert await async_migrate_entry(hass, legacy_v7) is True
    assert legacy_v7.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert legacy_v7.options[CONF_TENT_CAMERA] == "camera.tent_top"
    assert legacy_v7.options[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent_top"}]

    # Invalid/empty tent_camera gets stripped cleanly during migration.
    bad_v7 = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=7,
        title="Bad Cam Tent",
        data={CONF_NAME: "Bad Cam Tent"},
        options={CONF_TENT_CAMERA: "sensor.not_a_camera"},
    )
    bad_v7.add_to_hass(hass)
    assert await async_migrate_entry(hass, bad_v7) is True
    assert CONF_TENT_CAMERA not in bad_v7.options
    assert CONF_TENT_CAMERAS not in bad_v7.options

    # normalize_tent_cameras deduplicates, enforces domain prefix & max 4, and truncates labels.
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

    # 2) Store v20 -> v21 roundtrip for snapshot metadata, journal snapshot_paths & timelapse_paths.
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    snap1 = RunSnapshotRecord(
        captured_at=now,
        file_path="snapshots/t/run_001/d1.jpg",
        run_day=1,
        phase="early_veg",
        phase_day=1,
        camera_id="camera.one",
        camera_label="Top View",
        note="Looks healthy",
        starred=True,
        exclude_from_timelapse=True,
    )
    snap2 = RunSnapshotRecord(
        captured_at=now + timedelta(hours=2),
        file_path="snapshots/t/run_001/d1_cam2.jpg",
        run_day=1,
        phase="early_veg",
        phase_day=1,
        camera_id="image.two",
        camera_label="Side",
    )
    journal_multi = RunJournalEntry(
        entry_id="jm1",
        timestamp_utc=now,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        category="note",
        text="Multi-photo check",
        snapshot_paths=(snap1.file_path, snap2.file_path),
    )
    assert journal_multi.snapshot_path == snap1.file_path
    assert journal_multi.snapshot_paths == (snap1.file_path, snap2.file_path)

    archived = LastRunSummary(
        finished_at=now,
        total_days=10,
        flower_days=0,
        total_energy_kwh=12.0,
        run_id="run-001",
        run_number=1,
        snapshots=(snap1, snap2),
        timelapse_path="snapshots/t/run_001/timelapse.gif",
        timelapse_paths=(
            ("camera.one", "snapshots/t/run_001/timelapse.gif"),
            ("image.two", "snapshots/t/run_001/timelapse_image_two.gif"),
        ),
        journal=(journal_multi,),
    )
    state = StoredGrowboxState(
        current_run_snapshots=[snap1, snap2],
        current_run_journal=[journal_multi],
        run_history=[archived],
    )
    raw = state.to_dict()
    reloaded = StoredGrowboxState.from_dict(raw)
    assert reloaded.current_run_snapshots[0].note == "Looks healthy"
    assert reloaded.current_run_snapshots[0].starred is True
    assert reloaded.current_run_snapshots[0].exclude_from_timelapse is True
    assert reloaded.current_run_snapshots[0].camera_id == "camera.one"
    assert reloaded.current_run_snapshots[0].camera_label == "Top View"
    assert reloaded.current_run_journal[0].snapshot_paths == (snap1.file_path, snap2.file_path)
    assert dict(reloaded.run_history[0].timelapse_paths) == {
        "camera.one": "snapshots/t/run_001/timelapse.gif",
        "image.two": "snapshots/t/run_001/timelapse_image_two.gif",
    }

    # Legacy v20 payload (only snapshot_path, no snapshot_paths or photo flags) upgrades cleanly.
    legacy_raw = dict(raw)
    legacy_raw["current_run_journal"] = [
        {
            "entry_id": "j_legacy",
            "timestamp_utc": now.isoformat(),
            "run_day": 1,
            "phase": "early_veg",
            "phase_day": 1,
            "category": "note",
            "text": "Old note",
            "snapshot_path": snap1.file_path,
        }
    ]
    legacy_raw["current_run_snapshots"] = [
        {
            "captured_at": now.isoformat(),
            "file_path": snap1.file_path,
            "run_day": 1,
            "phase": "early_veg",
            "phase_day": 1,
            "note": "n" * (MAX_SNAPSHOT_NOTE_LENGTH + 50),
        }
    ]
    upgraded = StoredGrowboxState.from_dict(legacy_raw)
    assert upgraded.current_run_journal[0].snapshot_paths == (snap1.file_path,)
    assert upgraded.current_run_snapshots[0].starred is False
    assert upgraded.current_run_snapshots[0].exclude_from_timelapse is False
    assert upgraded.current_run_snapshots[0].note is not None
    assert len(upgraded.current_run_snapshots[0].note) == MAX_SNAPSHOT_NOTE_LENGTH

    # 3) Per-camera cap keeps max_per_camera per camera (excluded frames still count).
    cam_a = [
        RunSnapshotRecord(
            captured_at=now + timedelta(minutes=i),
            file_path=f"snapshots/t/run_001/a_{i}.jpg",
            run_day=1,
            phase="early_veg",
            phase_day=1,
            camera_id="camera.a",
            exclude_from_timelapse=(i == 2),
        )
        for i in range(4)
    ]
    cam_b = [
        RunSnapshotRecord(
            captured_at=now + timedelta(minutes=i),
            file_path=f"snapshots/t/run_001/b_{i}.jpg",
            run_day=1,
            phase="early_veg",
            phase_day=1,
            camera_id="camera.b",
        )
        for i in range(3)
    ]
    bounded = bound_run_snapshots([*cam_a, *cam_b], max_per_camera=2)
    assert [r.file_path for r in bounded] == [
        "snapshots/t/run_001/a_2.jpg",
        "snapshots/t/run_001/a_3.jpg",
        "snapshots/t/run_001/b_1.jpg",
        "snapshots/t/run_001/b_2.jpg",
    ]
    assert bound_run_snapshots(cam_a, max_per_camera=0) == []


async def test_config_entry_migration_v8_to_v9_device_bindings(hass: HomeAssistant) -> None:
    """Verify v1.8 -> v1.9 migrates flat actuator keys into canonical device_bindings (#22 S3)."""
    from custom_components.kraut_control.const import (
        CONF_CIRCULATION_FANS,
        CONF_COOLER,
        CONF_DEHUMIDIFIER,
        CONF_DEVICE_BINDINGS,
        CONF_EXHAUST_FAN,
        CONF_EXHAUST_MODE_SELECT,
        CONF_EXHAUST_POWER_SENSOR,
        CONF_EXHAUST_POWER_SWITCH,
        CONF_GROW_LIGHT,
        CONF_GROW_LIGHT_MODE_SELECT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_HEATER,
        CONF_HUMIDIFIER,
        CONF_HUMIDITY_SENSORS,
        CONF_TEMP_SENSORS,
    )

    legacy_v8 = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=8,
        title="Full Tent",
        unique_id="full_tent",
        data={
            CONF_NAME: "Full Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GROW_LIGHT: "number.led_dim",
            CONF_GROW_LIGHT_MODE_SELECT: "select.led_mode",
            CONF_GROW_LIGHT_POWER_SWITCH: "switch.led_relay",
            CONF_EXHAUST_FAN: "number.exh_lvl",
            CONF_EXHAUST_MODE_SELECT: "select.exh_mode",
            CONF_EXHAUST_POWER_SWITCH: "switch.exh_relay",
            CONF_EXHAUST_POWER_SENSOR: "sensor.exh_w",
            CONF_CIRCULATION_FANS: ["fan.c1", "fan.c1", "fan.c2"],
            CONF_HUMIDIFIER: "humidifier.tent",
            CONF_DEHUMIDIFIER: "humidifier.dehum",
            CONF_HEATER: "switch.heater",
            CONF_COOLER: "climate.cooler",
        },
    )
    legacy_v8.add_to_hass(hass)
    assert await async_migrate_entry(hass, legacy_v8) is True
    assert legacy_v8.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert legacy_v8.data[CONF_DEVICE_BINDINGS] == [
        {
            "role": "grow_light",
            "control": "number.led_dim",
            "mode_select": "select.led_mode",
            "power_switch": "switch.led_relay",
        },
        {
            "role": "exhaust_fan",
            "control": "number.exh_lvl",
            "mode_select": "select.exh_mode",
            "power_switch": "switch.exh_relay",
            "power_sensor": "sensor.exh_w",
        },
        {"role": "circulation_fan", "control": "fan.c1"},
        {"role": "circulation_fan", "control": "fan.c2"},
        {"role": "humidifier", "control": "humidifier.tent"},
        {"role": "dehumidifier", "control": "humidifier.dehum"},
        {"role": "heater", "control": "switch.heater"},
        {"role": "cooler", "control": "climate.cooler"},
    ]
    for legacy_key in (
        CONF_GROW_LIGHT,
        CONF_GROW_LIGHT_MODE_SELECT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_EXHAUST_FAN,
        CONF_EXHAUST_MODE_SELECT,
        CONF_EXHAUST_POWER_SWITCH,
        CONF_EXHAUST_POWER_SENSOR,
        CONF_CIRCULATION_FANS,
        CONF_HUMIDIFIER,
        CONF_DEHUMIDIFIER,
        CONF_HEATER,
        CONF_COOLER,
    ):
        assert legacy_key not in legacy_v8.data

    # Sensor-only v1.8 entry gets an explicit empty device_bindings list
    sensor_only = MockConfigEntry(
        domain=DOMAIN,
        version=1,
        minor_version=8,
        title="Dry Monitor",
        unique_id="dry_monitor",
        data={
            CONF_NAME: "Dry Monitor",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
    )
    sensor_only.add_to_hass(hass)
    assert await async_migrate_entry(hass, sensor_only) is True
    assert sensor_only.data[CONF_DEVICE_BINDINGS] == []
