"""Tests for immutable identifiers, v1.2 Store persistence, and config-entry migration guard."""

from __future__ import annotations

import asyncio
import json
import math
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone
from pathlib import Path
from typing import cast
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import EVENT_HOMEASSISTANT_FINAL_WRITE
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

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
    DEFAULT_STORAGE_SAVE_DELAY_SECONDS,
    DOMAIN,
    EXPORT_DIR_NAME,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    JOURNAL_TAG_CUTTINGS,
    JOURNAL_TAG_SNAPSHOT,
    MAX_CAMERA_LABEL_LENGTH,
    MAX_CUTTINGS_COUNT,
    MAX_EXPECTED_HARVEST_DAY,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TAG_LENGTH,
    MAX_JOURNAL_TAGS_PER_ENTRY,
    MAX_RUN_HISTORY,
    MAX_SNAPSHOTS_PER_RUN,
    MIN_EXPECTED_HARVEST_DAY,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
)
from custom_components.kraut_control.engine import RoleLoadCounters
from custom_components.kraut_control.engine.irrigation import (
    _LOCKOUT_SPECS,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
)
from custom_components.kraut_control.engine.models import (
    ActionHintState,
    ClimateLoopState,
    EnergyCounters,
    GrowthPhase,
    LightsOnShiftState,
    OperatingMode,
    PersistentCounters,
    RunType,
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
    AiJournalMetadata,
    JournalMedia,
    KrautControlStore,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
    async_migrate_entry,
    bound_run_journal,
    compute_yield_grams_per_kwh,
    normalize_cuttings_count,
    normalize_journal_tags,
    partition_bounded_journal,
    seed_initial_run_state,
    sort_dedup_journal,
    sum_journal_cuttings,
)
from custom_components.kraut_control.persistence.codec import (
    _LOCKED_ZONE_STATUSES,
    deserialize_stored_state,
    serialize_stored_state,
)
from custom_components.kraut_control.persistence.codec.counters import (
    lights_on_shift_from_dict,
    lights_on_shift_to_dict,
    parse_action_hint_state,
    parse_climate_loop,
    parse_energy_counters,
    parse_light_dim_curve,
    parse_persistent_counters,
    parse_role_energy_pairs,
    persistent_counters_to_dict,
)
from custom_components.kraut_control.persistence.codec.primitives import (
    harvest_slot_pref,
    optional_float,
    optional_harvest_day,
    parse_hhmm,
    parse_str_dt_pairs,
    parse_str_float_pairs,
    parse_str_int_pairs,
)
from custom_components.kraut_control.persistence.codec.runs import (
    _deterministic_migrated_id,
    _legacy_snapshot_from_dict,
    ai_metadata_from_dict,
    ai_metadata_to_dict,
    journal_entry_from_dict,
    journal_entry_to_dict,
    journal_media_from_dict,
    journal_media_to_dict,
    migrate_legacy_journal_text_body,
    needs_v1_2_journal_migration,
    needs_v1_5_journal_migration,
    parse_phase_plan,
    parse_run_counter,
    parse_trichome_values,
    phase_record_to_dict,
    run_metadata_to_dict,
    run_summary_from_dict,
    run_summary_to_dict,
    trichome_reading_from_dict,
    trichome_reading_to_dict,
)
from custom_components.kraut_control.persistence.store import (
    _PRESET_TAG_MAP,
    is_migrated_legacy_snapshot,
    primary_journal_tag,
)
from custom_components.kraut_control.runs.entry_runs import (
    async_clear_irrigation_lockout,
    async_load_live_entry_state,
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
    assert (CONFIG_ENTRY_VERSION, CONFIG_ENTRY_MINOR_VERSION) == (1, 2)
    assert (STORAGE_VERSION, STORAGE_MINOR_VERSION) == (1, 6)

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
                content="Burped Jar 1 (65.0% RH)",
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
                content="Test",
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
    after_remove = await store.async_load(
        default_phase=GrowthPhase.LATE_FLOWER,
        default_mode=OperatingMode.ADVISOR,
    )
    assert after_remove.active_phase is GrowthPhase.LATE_FLOWER
    assert after_remove.operating_mode is OperatingMode.ADVISOR
    assert after_remove.counters.energy.energy_kwh_current_run == 0.0
    assert after_remove.counters.run_started_at is None


async def test_config_entry_migration_current_noop_and_downgrade_guard(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify current (1, 1) migration is a no-op while future major/minor versions refuse downgrade."""
    current = make_growbox_entry(name="Current Tent")
    current.add_to_hass(hass)
    with patch.object(
        hass.config_entries,
        "async_update_entry",
        wraps=hass.config_entries.async_update_entry,
    ) as update_spy:
        assert await async_migrate_entry(hass, current) is True
    update_spy.assert_not_called()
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


async def test_config_entry_migration_minor_upgrade_and_unsupported_versions(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify older minor entries stamp to current minor_version and unsupported versions fail closed."""
    hass.states.async_set("sensor.mig_t", "24.0", {"device_class": "temperature"})
    hass.states.async_set("sensor.mig_h", "55.0", {"device_class": "humidity"})

    # Same-major older minor (1.0 -> 1.1) stamps minor_version so later reloads skip migration.
    legacy_minor = make_growbox_entry(
        name="Legacy Minor Tent",
        unique_id="legacy_minor_tent",
        temp_sensors=("sensor.mig_t",),
        humidity_sensors=("sensor.mig_h",),
        version=CONFIG_ENTRY_VERSION,
        minor_version=0,
    )
    legacy_minor.add_to_hass(hass)
    with caplog.at_level("INFO"):
        caplog.clear()
        assert await hass.config_entries.async_setup(legacy_minor.entry_id) is True
        await hass.async_block_till_done()
    assert legacy_minor.state is ConfigEntryState.LOADED
    assert legacy_minor.version == CONFIG_ENTRY_VERSION
    assert legacy_minor.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert f"from version 1.0 to {CONFIG_ENTRY_VERSION}.{CONFIG_ENTRY_MINOR_VERSION}" in caplog.text

    with patch(
        "custom_components.kraut_control.async_migrate_entry",
        wraps=async_migrate_entry,
    ) as migrate_spy:
        assert await hass.config_entries.async_reload(legacy_minor.entry_id) is True
        await hass.async_block_till_done()
    migrate_spy.assert_not_called()

    # Older major version fails closed into MIGRATION_ERROR instead of silently passing through.
    unsupported_major = make_growbox_entry(
        name="Unsupported Major Tent",
        unique_id="unsupported_major_tent",
        version=0,
        minor_version=1,
    )
    unsupported_major.add_to_hass(hass)
    caplog.clear()
    assert await hass.config_entries.async_setup(unsupported_major.entry_id) is False
    assert unsupported_major.state is ConfigEntryState.MIGRATION_ERROR
    assert unsupported_major.version == 0
    assert "unsupported version 0.1" in caplog.text

    # Negative minor version is also rejected without mutating the entry.
    negative_minor = make_growbox_entry(
        name="Negative Minor Tent",
        unique_id="negative_minor_tent",
        version=CONFIG_ENTRY_VERSION,
        minor_version=-1,
    )
    negative_minor.add_to_hass(hass)
    caplog.clear()
    assert await async_migrate_entry(hass, negative_minor) is False
    assert negative_minor.minor_version == -1
    assert "unsupported version 1.-1" in caplog.text

    # Future minor version fails setup with MIGRATION_ERROR via HA's migration hook.
    future_minor = make_growbox_entry(
        name="Future Minor Setup Tent",
        unique_id="future_minor_setup_tent",
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION + 1,
    )
    future_minor.add_to_hass(hass)
    caplog.clear()
    assert await hass.config_entries.async_setup(future_minor.entry_id) is False
    assert future_minor.state is ConfigEntryState.MIGRATION_ERROR
    assert future_minor.minor_version == CONFIG_ENTRY_MINOR_VERSION + 1
    assert "Cannot downgrade" in caplog.text


async def test_store_multi_run_history_phase_records_and_cache_safety(
    hass: HomeAssistant,
) -> None:
    """Verify bounded multi-run history, phase timelines, unaliased serialization, and seeding."""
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
    assert state.current_run_id == "run-003"
    assert StoredGrowboxState(run_counter=0).current_run_id == "run-001"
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

    # Repeated to_dict() calls serialize fresh run-summary dicts without aliasing nested containers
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


def test_counters_codec_corrupt_shapes_bounds_and_sanitization() -> None:
    """Verify counter codec bounds, corrupt-shape safety, and strict JSON sanitization."""
    # Non-dict, bool, float/Inf, invalid string, and tiny-watt entries in dim curves
    assert parse_light_dim_curve(None) == ()
    assert parse_light_dim_curve(["50"]) == ()
    assert parse_light_dim_curve({True: 200.0, False: 100.0}) == ()
    assert parse_light_dim_curve(
        {
            40: 120.0,
            "50": 150.256,
            float("inf"): 200.0,
            float("nan"): 200.0,
            50.9: 200.0,
            "bad": 100.0,
            "50.5": 100.0,
            0: 50.0,
            "101": 400.0,
            "60": 0.001,
            "70": float("inf"),
            "80": True,
        }
    ) == ((40, 120.0), (50, 150.26))
    assert parse_role_energy_pairs({"grow_light": 1.25, "zero": 0.0, "bad": True}) == (
        ("grow_light", 1.25),
    )

    # ClimateLoopState clamps negative PI integral, exhaust saturation ceiling, and strict bools
    loop_corrupt = parse_climate_loop(
        {
            "pi_integral_error": -4.25,
            "exhaust_saturated_seconds": 999.0,
            "cooler_latched": "false",
            "heater_latched": 1,
            "dehumidifier_latched": ["bad"],
            "humidifier_latched": True,
            "lung_cool_assist_latched": "true",
            "lung_dehum_assist_latched": 0,
            "lung_cool_no_benefit": "false",
            "lung_cool_baseline_room_temp_c": -99.0,
            "lung_cool_baseline_tent_temp_c": 120.0,
        }
    )
    assert loop_corrupt.pi_integral_error == 0.0
    assert loop_corrupt.exhaust_saturated_seconds == 180.0
    assert loop_corrupt.cooler_latched is False
    assert loop_corrupt.heater_latched is False
    assert loop_corrupt.dehumidifier_latched is False
    assert loop_corrupt.humidifier_latched is True
    assert loop_corrupt.lung_cool_assist_latched is False
    assert loop_corrupt.lung_dehum_assist_latched is False
    assert loop_corrupt.lung_cool_no_benefit is False
    assert loop_corrupt.lung_cool_baseline_room_temp_c == -40.0
    assert loop_corrupt.lung_cool_baseline_tent_temp_c == 70.0
    assert parse_climate_loop({"pi_integral_error": 12.5}).pi_integral_error == pytest.approx(12.5)

    # LightsOnShiftState edge cases: None, negative direction, -Inf direction, huge step caps
    assert lights_on_shift_to_dict(None) is None
    assert lights_on_shift_from_dict("bad") is None
    assert (
        lights_on_shift_from_dict(
            {"start_time": "bad", "current_time": "06:30", "target_time": "08:00"}
        )
        is None
    )
    earlier = LightsOnShiftState(
        start_time=time(8, 0),
        current_time=time(7, 30),
        target_time=time(6, 0),
        max_minutes_per_day=999,
        step_direction=-1,
        next_step_at_utc=datetime(2026, 8, 2, 18, 0, tzinfo=UTC),
        total_steps=2,
        completed_steps=5,
    )
    earlier_dict = lights_on_shift_to_dict(earlier)
    assert earlier_dict is not None
    assert earlier_dict["max_minutes_per_day"] == 120
    assert earlier_dict["step_direction"] == -1
    assert earlier_dict["completed_steps"] == 2
    earlier_loaded = lights_on_shift_from_dict(earlier_dict)
    assert earlier_loaded is not None
    assert earlier_loaded.step_direction == -1
    assert earlier_loaded.completed_steps == 2

    sanitized_shift = lights_on_shift_from_dict(
        {
            "start_time": "06:00",
            "current_time": "06:30",
            "target_time": "08:00",
            "max_minutes_per_day": 1e300,
            "step_direction": float("-inf"),
            "total_steps": 0,
            "completed_steps": 9,
            "next_step_at_utc": "not-a-dt",
        }
    )
    assert sanitized_shift is not None
    assert sanitized_shift.max_minutes_per_day == 120
    assert sanitized_shift.step_direction == 1
    assert sanitized_shift.total_steps == 1
    assert sanitized_shift.completed_steps == 1
    assert sanitized_shift.next_step_at_utc is None

    # EnergyCounters stable bucket rejects fractional > 100, huge floats, and bools
    assert parse_energy_counters({"light_dim_stable_bucket": 100.5}).light_dim_stable_bucket is None
    assert parse_energy_counters({"light_dim_stable_bucket": 1e300}).light_dim_stable_bucket is None
    assert parse_energy_counters({"light_dim_stable_bucket": True}).light_dim_stable_bucket is None
    assert parse_energy_counters({"light_dim_stable_bucket": 80}).light_dim_stable_bucket == 80

    # ActionHintState dismissed_codes rejects non-lists and deduplicates/strips entries
    assert parse_action_hint_state({"dismissed_codes": "check_filter"}).dismissed_codes == ()
    assert parse_action_hint_state(
        {"dismissed_codes": [" check_filter ", "", "   ", 42, True, "check_filter", "raise_light"]}
    ).dismissed_codes == ("check_filter", "raise_light")

    # PersistentCounters clamps drying intervention ceiling, PPFD floor, strict bool, mixed keys
    parsed_counters = parse_persistent_counters(
        {
            "drying_intervention_seconds": 5000.0,
            "ppfd_target_dim_pct": 0.0,
            "thermal_shutoff_latched": "false",
            "role_load": {1: {"cycles": 5}, "exhaust_fan": {"cycles": 3, "demand_hours": -2.0}},
            "unmet_demand": "not-a-dict",
        }
    )
    assert parsed_counters.drying_intervention_seconds == 900.0
    assert parsed_counters.ppfd_target_dim_pct == 1.0
    assert parsed_counters.thermal_shutoff_latched is False
    assert parsed_counters.role_load == (("exhaust_fan", RoleLoadCounters(cycles=3)),)
    assert parsed_counters.unmet_demand == UnmetDemandCounters()
    assert parse_persistent_counters({"thermal_shutoff_latched": True}).thermal_shutoff_latched is (
        True
    )

    # Serialization drops Inf/tiny-rounding-to-0 map entries, invalid buckets, and clamps negatives
    dirty = PersistentCounters(
        accumulated_dli_mol_m2_d=-2.5,
        daily_irrigation_seconds=(("z1", -1.0), ("z2", 12.5), ("", 5.0)),
        limit_binding_seconds=(
            ("exhaust_fan", float("inf")),
            ("grow_light", 0.001),
            ("circulation_fan", 45.25),
            ("", 10.0),
        ),
        saturation_active_seconds=(("cooler", float("nan")), ("heater", 30.0)),
        stability_score_ema=150.0,
        role_load=(
            (
                "exhaust_fan",
                RoleLoadCounters(demand_hours=-5.0, saturated_hours=float("inf"), cycles=-3),
            ),
        ),
        climate_loop=ClimateLoopState(
            pi_integral_error=-7.0,
            exhaust_saturated_seconds=-10.0,
            room_to_tent_gain=9.0,
        ),
        energy=EnergyCounters(
            energy_kwh_current_run=-0.5,
            role_energy_kwh=(("grow_light", float("inf")), ("exhaust_fan", 0.5)),
            light_dim_curve=((0, 50.0), (50, float("inf")), (60, 0.001), (80, 240.0)),
            light_dim_stable_bucket=200,
        ),
        action_hints=ActionHintState(
            pending_seconds=(("open_window_cool", float("inf")), ("raise_light", 120.0)),
            baseline_error=(("open_window_cool", float("nan")), ("raise_light", 1.5)),
            counts=(("raise_light", 0), ("check_filter", 2)),
        ),
        unmet_demand=UnmetDemandCounters(observed_hours=-1.0, unmet_cooling_hours=2.5),
    )
    serialized = persistent_counters_to_dict(dirty)
    json.dumps(serialized, allow_nan=False)
    assert serialized["accumulated_dli_mol_m2_d"] == 0.0
    assert serialized["daily_irrigation_seconds"] == {"z1": 0.0, "z2": 12.5}
    assert serialized["limit_binding_seconds"] == {"circulation_fan": 45.25}
    assert serialized["saturation_active_seconds"] == {"heater": 30.0}
    assert serialized["stability_score_ema"] == 100.0
    default_loop = persistent_counters_to_dict(PersistentCounters())["climate_loop"]
    assert isinstance(default_loop, dict)
    assert serialized["climate_loop"] == {**default_loop, "room_to_tent_gain": 1.0}
    energy_dict = serialized["energy"]
    assert isinstance(energy_dict, dict)
    assert energy_dict["energy_kwh_current_run"] == 0.0
    assert energy_dict["role_energy_kwh"] == {"exhaust_fan": 0.5}
    assert energy_dict["light_dim_curve"] == {"80": 240.0}
    assert energy_dict["light_dim_stable_bucket"] is None
    hints_dict = serialized["action_hints"]
    assert isinstance(hints_dict, dict)
    assert hints_dict["pending_seconds"] == {"raise_light": 120.0}
    assert hints_dict["baseline_error"] == {"raise_light": 1.5}
    assert hints_dict["counts"] == {"check_filter": 2}
    role_load_dict = serialized["role_load"]
    assert isinstance(role_load_dict, dict)
    assert role_load_dict["exhaust_fan"]["demand_hours"] == 0.0
    assert role_load_dict["exhaust_fan"]["saturated_hours"] == 0.0
    assert role_load_dict["exhaust_fan"]["cycles"] == 0
    unmet_dict = serialized["unmet_demand"]
    assert isinstance(unmet_dict, dict)
    assert unmet_dict["observed_hours"] == 0.0
    assert unmet_dict["unmet_cooling_hours"] == 2.5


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
        content="Looks healthy",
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
        content="Multi-photo check",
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
    assert reloaded.current_run_journal[0].content == "Looks healthy"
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
        content="Old important note that must survive auto-snapshots",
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
    assert linked.content == "Defoliated lower canopy\n\nDistinct photo caption"
    assert len(linked.media) == 1
    assert linked.media[0].file_path == "snapshots/t/run_001/linked.jpg"
    assert linked.media[0].camera_id == "camera.top"
    assert "j-unknown" in by_id
    assert by_id["j-unknown"].tags == ("custom_legacy_tag",)
    assert by_id["j-unknown"].category == "note"

    standalone = [e for e in migrated.current_run_journal if e.entry_id.startswith("snap-")]
    assert len(standalone) == 1
    assert standalone[0].tags == ("snapshot",)
    assert standalone[0].content == "Standalone photo note"
    assert standalone[0].media[0].exclude_from_timelapse is True
    assert standalone[0].canopy_temp_c == pytest.approx(24.4)

    phase_entries = [e for e in migrated.current_run_journal if e.entry_id.startswith("ph-")]
    assert len(phase_entries) == 2
    assert all(e.tags == ("phase_change",) for e in phase_entries)
    assert any(e.content == "Bloom Boost" for e in phase_entries)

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
    assert standalone_by_path[sched_path].content == "Day 10 scheduled caption"
    assert standalone_by_path[manual_path].run_day == 15
    assert standalone_by_path[manual_path].content == "Manual canopy check"

    linker = by_id["j-linker"]
    assert linker.snapshot_paths == (sched_path, manual_path)
    assert linker.starred is False
    assert linker.content == "Comparing against Day 10 and Day 15"

    assert by_id["j-owner-1"].snapshot_paths == (owned_path,)
    assert by_id["j-owner-1"].starred is True
    assert (
        by_id["j-owner-1"].content
        == "First note referencing journal capture\n\nAttached photo caption"
    )
    assert by_id["j-owner-2"].snapshot_paths == (owned_path,)
    assert by_id["j-owner-2"].starred is False
    assert by_id["j-owner-2"].content == "Second note referencing same journal capture"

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
            content=f"Note {i}",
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
            content="Fresh v1.5 note",
        )
    )
    assert evicted_after_new == []
    assert len(boot2.current_run_journal) == 586


async def test_store_migration_save_resilience_readonly_and_multicam_retention(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify async_load save error guards, read-only load, single-write clear, & multi-cam cap."""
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

    # OSError and HomeAssistantError during migration auto-save log a warning without failing load
    err_store = KrautControlStore(hass, "entry_mig_oserr")
    await err_store._store.async_save(v1_1_raw)
    for err in (OSError("read-only fs"), HomeAssistantError("storage unavailable")):
        caplog.clear()
        with patch.object(err_store, "async_save", new=AsyncMock(side_effect=err)):
            loaded = await err_store.async_load()
        assert len(loaded.current_run_journal) == 1
        assert "Failed to persist migrated store" in caplog.text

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
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify lifecycle evictions in finish_run and phase transitions unlink unreferenced JPEGs."""
    t0 = datetime(2026, 7, 1, 8, 0, tzinfo=UTC)
    # Pin UTC after t0 + 53d so new finish/phase-change entries deterministically evict older ones.
    freezer.move_to(datetime(2026, 9, 1, 12, 0, tzinfo=UTC))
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
            content="Oldest archived entry with unique photo",
            media=(JournalMedia(file_path=evicted_dry_rel, captured_at=t0),),
        ),
        RunJournalEntry(
            entry_id="arch-001",
            timestamp_utc=t0 + timedelta(minutes=1),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("note",),
            content="Second oldest with shared photo",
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
                content=f"Archived note {i}",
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
            content="Drying check 1",
        ),
        RunJournalEntry(
            entry_id="dry-note-2",
            timestamp_utc=t0 + timedelta(days=53),
            run_day=3,
            phase="drying",
            phase_day=3,
            tags=("note",),
            content="Drying check 2",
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


def test_runs_codec_validation_bounds_and_sanitization() -> None:
    """Verify strict bool/float bounds, UTC fallback normalization, and JSON sanitization."""
    # needs_v1_2_journal_migration detects archived-only legacy snapshot lists
    assert needs_v1_2_journal_migration({"run_history": [{"snapshots": []}]}) is True
    assert needs_v1_2_journal_migration({"run_history": ["corrupt", {"journal": []}]}) is False
    assert needs_v1_2_journal_migration({"run_history": "not-a-list"}) is False

    # parse_phase_plan rejects bools, non-finite/huge/out-of-range floats, and unknown phases
    assert parse_phase_plan("not-a-dict") == {}
    assert parse_phase_plan(
        {
            123: 10,
            "curing": 14,
            "early_veg": True,
            "late_veg": float("nan"),
            "stretch": 1e308,
            "early_flower": 0.9,
            "late_flower": 365.9,
            "seedling": 1,
            "drying": 365,
        }
    ) == {"seedling": 1, "drying": 365}

    # journal_media_from_dict normalizes naive fallback_captured_at to UTC and uses strict booleans
    naive_ts = datetime(2026, 7, 1, 14, 30)
    assert journal_media_from_dict("not-a-dict") is None
    assert journal_media_from_dict({"file_path": "snapshots/a.jpg"}) is None
    assert journal_media_from_dict({"captured_at": "2026-07-01T14:30:00+00:00"}) is None
    parsed_media = journal_media_from_dict(
        {
            "file_path": "snapshots/a.jpg",
            "captured_at": "invalid",
            "camera_label": "a" * (MAX_CAMERA_LABEL_LENGTH - 1) + " trailing",
            "exclude_from_timelapse": "false",
        },
        fallback_captured_at=naive_ts,
    )
    assert parsed_media is not None
    assert parsed_media.captured_at == datetime(2026, 7, 1, 14, 30, tzinfo=UTC)
    assert parsed_media.exclude_from_timelapse is False
    assert parsed_media.camera_label == "a" * (MAX_CAMERA_LABEL_LENGTH - 1)

    # ai_metadata_from_dict enforces strict booleans and non-finite/bool count sanitization
    ai_meta = ai_metadata_from_dict(
        {
            "camera_attached": "false",
            "user_photos_attached": True,
            "turn_count": float("nan"),
            "ai_task_entity": "ai_task.local",
        }
    )
    assert ai_meta is not None
    assert ai_meta.camera_attached is False
    assert ai_meta.user_photos_attached == 0
    assert ai_meta.turn_count == 1

    # parse_trichome_values rejects negative/overflow/huge floats and fractional exact-int inputs
    assert parse_trichome_values(-0.4, 50.4, 50.0) is None
    assert parse_trichome_values(100.4, 0.0, 0.0) is None
    assert parse_trichome_values(1e308, 0, 0) is None
    assert parse_trichome_values(50.5, 49.5, 0, require_exact_int=True) is None
    assert parse_trichome_values(50.0, 50.0, 0.0, require_exact_int=True) is not None
    rounded_trichomes = parse_trichome_values(50.4, 49.6, 0.0)
    assert rounded_trichomes is not None
    assert (
        rounded_trichomes.clear_pct,
        rounded_trichomes.cloudy_pct,
        rounded_trichomes.amber_pct,
    ) == (
        50,
        50,
        0,
    )

    # phase_record_to_dict, run_metadata_to_dict, and run_summary_to_dict sanitize bad numbers
    t0 = datetime(2026, 7, 1, 8, 0, tzinfo=UTC)
    assert "energy_kwh" not in phase_record_to_dict(
        PhaseRecord(phase="early_veg", started_at=t0, energy_kwh=-1.0)
    )
    assert "energy_kwh" not in phase_record_to_dict(
        PhaseRecord(phase="early_veg", started_at=t0, energy_kwh=float("inf"))
    )
    assert run_metadata_to_dict(RunMetadata(dry_yield_grams=0.0))["dry_yield_grams"] is None
    assert run_metadata_to_dict(RunMetadata(dry_yield_grams=-5.0))["dry_yield_grams"] is None

    dirty_summary = LastRunSummary(
        finished_at=t0,
        total_days=10,
        flower_days=0,
        total_energy_kwh=-12.5,
        role_energy_kwh=(("grow_light", float("inf")), ("exhaust_fan", 0.0), ("", 5.0)),
        timelapse_paths=(("", "bad.gif"), ("camera.one", "")),
    )
    dumped_summary = run_summary_to_dict(dirty_summary)
    json.dumps(dumped_summary, allow_nan=False)
    assert dumped_summary["total_energy_kwh"] == 0.0
    assert "role_energy_kwh" not in dumped_summary
    assert "timelapse_paths" not in dumped_summary

    # run_summary_from_dict clamps stability score and safely deduplicates/sorts timelapse_paths
    restored_summary = run_summary_from_dict(
        {
            "finished_at": t0.isoformat(),
            "average_stability_score": 140.0,
            "timelapse_paths": {
                1: "non_string_key.gif",
                "": "empty_key.gif",
                "camera.b": 123,
                " camera.a ": "a1.gif",
                "camera.a": "a2.gif",
            },
        },
        fallback_number=2,
    )
    assert restored_summary is not None
    assert restored_summary.average_stability_score == 100.0
    assert restored_summary.timelapse_paths == (("camera.a", "a2.gif"),)

    low_stability = run_summary_from_dict(
        {"finished_at": t0.isoformat(), "average_stability_score": -15.0},
        fallback_number=1,
    )
    assert low_stability is not None
    assert low_stability.average_stability_score == 0.0

    # parse_run_counter uses explicit counter when valid, otherwise falls back above run_history
    assert parse_run_counter(5, [restored_summary]) == 5
    assert parse_run_counter(True, [restored_summary]) == 3
    assert parse_run_counter(None, []) == 1

    # journal_entry_from_dict tag variants, strict starred bool, and media count bounding
    str_tag_entry = journal_entry_from_dict(
        {
            "timestamp_utc": t0.isoformat(),
            "phase": "early_veg",
            "tags": "training",
            "text": "Single string tag",
            "starred": "false",
        },
        fallback_idx=1,
    )
    assert str_tag_entry is not None
    assert str_tag_entry.tags == ("training",)
    assert str_tag_entry.starred is False

    bad_tag_entry = journal_entry_from_dict(
        {
            "timestamp_utc": t0.isoformat(),
            "phase": "early_veg",
            "tags": 42,
            "text": "Invalid tag type",
        },
        fallback_idx=2,
    )
    assert bad_tag_entry is not None
    assert bad_tag_entry.tags == ()

    many_paths = [f"snapshots/t/run_001/p_{i}.jpg" for i in range(MAX_JOURNAL_SNAPSHOT_PATHS + 3)]
    bounded_entry = journal_entry_from_dict(
        {
            "timestamp_utc": t0.isoformat(),
            "phase": "early_veg",
            "media": [{"invalid": True}],
            "snapshot_paths": [many_paths[0], *many_paths],
        },
        fallback_idx=3,
    )
    assert bounded_entry is not None
    assert len(bounded_entry.media) == MAX_JOURNAL_SNAPSHOT_PATHS
    assert bounded_entry.snapshot_paths == tuple(many_paths[:MAX_JOURNAL_SNAPSHOT_PATHS])

    singular_snap = journal_entry_from_dict(
        {
            "timestamp_utc": t0.isoformat(),
            "phase": "early_veg",
            "snapshot_path": "snapshots/t/run_001/singular.jpg",
        },
        fallback_idx=4,
    )
    assert singular_snap is not None
    assert singular_snap.snapshot_paths == ("snapshots/t/run_001/singular.jpg",)


def test_runs_codec_legacy_and_hybrid_journal_migration_edge_cases() -> None:
    """Verify hybrid v1.1/v1.2 migration preserves edits, skips corrupt items, and folds metadata."""
    t0 = datetime(2026, 7, 1, 8, 0, tzinfo=UTC)
    assert _legacy_snapshot_from_dict("not-a-dict") is None
    assert _legacy_snapshot_from_dict({"file_path": "a.jpg", "phase": "early_veg"}) is None

    # Direct journal_entry_from_dict with legacy_snaps and consumed_paths=None
    owned_snap = _legacy_snapshot_from_dict(
        {
            "captured_at": t0.isoformat(),
            "file_path": "snapshots/t/run_001/owned.jpg",
            "phase": "early_veg",
            "slot_key": "journal",
            "note": "Same text",
            "starred": True,
        }
    )
    assert owned_snap is not None
    direct_entry = journal_entry_from_dict(
        {
            "timestamp_utc": t0.isoformat(),
            "phase": "early_veg",
            "text": "Same text",
            "snapshot_paths": ["snapshots/t/run_001/owned.jpg"],
        },
        fallback_idx=1,
        legacy_snaps={"snapshots/t/run_001/owned.jpg": owned_snap},
        consumed_paths=None,
    )
    assert direct_entry is not None
    assert direct_entry.starred is True
    # Duplicate caption matching entry content is not appended
    assert direct_entry.content == "Same text"

    # Hybrid payload: existing edited snap-<hash> and ph-<hash> entries are never clobbered,
    # hybrid v1.2 media referencing a journal-owned legacy snapshot preserves caption/starred,
    # and corrupt/duplicate legacy snapshots are safely ignored.
    manual_path = "snapshots/t/run_001/manual.jpg"
    hybrid_owned_path = "snapshots/t/run_001/hybrid_owned.jpg"
    orphan_path = "snapshots/t/run_001/unlisted.jpg"
    existing_snap_id = _deterministic_migrated_id("snap", manual_path)
    existing_ph_id = _deterministic_migrated_id("ph", f"early_veg:{t0.isoformat()}")

    hybrid_raw: dict[str, object] = {
        "active_phase": "early_veg",
        "operating_mode": "autopilot",
        "current_run_phase_history": [
            {"phase": "early_veg", "started_at": t0.isoformat()},
            {"phase": "early_veg", "started_at": t0.isoformat()},
        ],
        "current_run_snapshots": [
            "corrupt-snapshot",
            {"file_path": "missing_ts.jpg", "phase": "early_veg"},
            {
                "captured_at": t0.isoformat(),
                "file_path": manual_path,
                "phase": "early_veg",
                "slot_key": "manual",
                "note": "Stale legacy caption",
            },
            {
                "captured_at": t0.isoformat(),
                "file_path": manual_path,
                "phase": "early_veg",
                "slot_key": "manual",
                "note": "Duplicate path ignored",
            },
            {
                "captured_at": t0.isoformat(),
                "file_path": hybrid_owned_path,
                "phase": "early_veg",
                "slot_key": "journal",
                "note": "Preserved hybrid caption",
                "starred": True,
            },
        ],
        "current_run_journal": [
            {
                "entry_id": existing_snap_id,
                "timestamp_utc": t0.isoformat(),
                "phase": "early_veg",
                "tags": ["snapshot"],
                "text": "User edited caption",
                "media": [{"file_path": manual_path, "captured_at": t0.isoformat()}],
            },
            {
                "entry_id": existing_ph_id,
                "timestamp_utc": t0.isoformat(),
                "phase": "early_veg",
                "tags": ["phase_change"],
                "text": "Edited phase label",
            },
            {
                "entry_id": "hybrid-note",
                "timestamp_utc": (t0 + timedelta(minutes=5)).isoformat(),
                "phase": "early_veg",
                "tags": ["note"],
                "text": "Hybrid note",
                "media": [
                    {"file_path": hybrid_owned_path, "captured_at": t0.isoformat()},
                    {"file_path": orphan_path, "captured_at": t0.isoformat()},
                ],
            },
        ],
    }

    restored = StoredGrowboxState.from_dict(hybrid_raw)
    by_id = {e.entry_id: e for e in restored.current_run_journal}
    assert by_id[existing_snap_id].content == "User edited caption"
    assert by_id[existing_ph_id].content == "Edited phase label"
    assert by_id["hybrid-note"].starred is True
    assert by_id["hybrid-note"].content == "Hybrid note\n\nPreserved hybrid caption"
    assert len([e for e in restored.current_run_journal if e.entry_id == existing_ph_id]) == 1
    assert _deterministic_migrated_id("snap", hybrid_owned_path) not in by_id

    # Non-list current_run_snapshots degrades gracefully without crashing
    corrupt_snaps_raw: dict[str, object] = {
        "active_phase": "early_veg",
        "current_run_snapshots": "not-a-list",
        "current_run_journal": [],
    }
    assert StoredGrowboxState.from_dict(corrupt_snaps_raw).current_run_journal == []


def test_stored_state_codec_lockouts_and_corrupt_payloads() -> None:
    """Verify lockout registry parity, corrupt root/map handling, strict bools, and date guards."""
    assert _LOCKED_ZONE_STATUSES == frozenset(_LOCKOUT_SPECS)
    # LOCKED_FIRE is derived from the growbox-level fire latch, never persisted per zone.
    assert _LOCKED_ZONE_STATUSES == frozenset(
        status
        for status in IrrigationZoneStatus
        if status.value.startswith("locked_") and status is not IrrigationZoneStatus.LOCKED_FIRE
    )

    # Corrupt non-dict roots fall back cleanly to defaults
    bad_roots: tuple[object, ...] = (None, [], "corrupt", 42, True)
    for bad_root in bad_roots:
        fallback = deserialize_stored_state(
            StoredGrowboxState,
            bad_root,
            default_phase=GrowthPhase.LATE_FLOWER,
            default_mode=OperatingMode.ADVISOR,
        )
        assert fallback.active_phase is GrowthPhase.LATE_FLOWER
        assert fallback.operating_mode is OperatingMode.ADVISOR

    # Non-dict runtime maps and invalid date/bool/recipe payloads are rejected safely
    bad_maps = deserialize_stored_state(
        StoredGrowboxState,
        {
            "custom_recipe_subentry_id": "   ",
            "daily_budget_date": "2026-02-29",
            "harvest_ready_marked": "false",
            "irrigation_zones": ["not-a-dict"],
            "manual_holds": "not-a-dict",
            "excluded_actuators": 123,
            "curing_last_burped": ["bad"],
        },
    )
    assert bad_maps.custom_recipe_subentry_id is None
    assert bad_maps.daily_budget_date is None
    assert bad_maps.harvest_ready_marked is False
    assert bad_maps.irrigation_zones == {}
    assert bad_maps.manual_holds == {}
    assert bad_maps.excluded_actuators == {}
    assert bad_maps.curing_last_burped == {}

    # Lexicographically dangerous or ISO-week dates never poison monotonic budget rollover
    for bad_date in ("corrupt", "2026-W50-3", "20261209", 20261209):
        parsed = deserialize_stored_state(StoredGrowboxState, {"daily_budget_date": bad_date})
        assert parsed.daily_budget_date is None

    # Malformed map entries, invalid lock statuses, and naive/offset timestamps
    t_utc = datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    parsed_maps = deserialize_stored_state(
        StoredGrowboxState,
        {
            "custom_recipe_subentry_id": "recipe_sub_1",
            "daily_budget_date": "2026-12-09",
            "harvest_ready_marked": True,
            "manual_holds": {
                "": "2026-10-01T08:00:00+00:00",
                "   ": "2026-10-01T08:00:00+00:00",
                "fan.bad_dt": "not-a-timestamp",
                "fan.none": None,
                "fan.offset": "2026-10-01T10:00:00+02:00",
                "fan.naive": "2026-10-01T08:00:00",
            },
            "excluded_actuators": {
                "   ": None,
                "fan.bad_dt": "not-a-timestamp",
                "fan.indef": None,
                "fan.timed": "2026-10-01T10:00:00+02:00",
            },
            "curing_last_burped": {
                "": "2026-10-01T08:00:00+00:00",
                "jar.bad": "not-a-timestamp",
                "jar.ok": "2026-10-01T10:00:00+02:00",
            },
            "irrigation_zones": {
                "   ": {"daily_runtime_seconds": 5.0},
                "z_non_dict": "bad",
                "z_unknown_lock": {"locked_status": "bogus_lock"},
                "z_int_lock": {"locked_status": 123},
                "z_stray_manual": {
                    "pulse_is_manual": True,
                    "manual_pulse_requested": "false",
                    "cycle_baseline_vwc_pct": 105.0,
                },
                "z_neg_vwc": {
                    "pulse_started_at": "not-a-timestamp",
                    "pulse_is_manual": True,
                    "pulse_target_seconds": -5.0,
                    "cycle_baseline_vwc_pct": -0.5,
                },
                "z_active_manual": {
                    "pulse_started_at": "2026-10-01T10:00:00+02:00",
                    "pulse_is_manual": True,
                    "manual_pulse_requested": True,
                    "soak_until": "2026-10-01T08:00:00",
                    "cycle_baseline_vwc_pct": 42.5,
                },
            },
        },
    )
    assert parsed_maps.custom_recipe_subentry_id == "recipe_sub_1"
    assert parsed_maps.daily_budget_date == "2026-12-09"
    assert parsed_maps.harvest_ready_marked is True
    assert parsed_maps.manual_holds == {"fan.offset": t_utc, "fan.naive": t_utc}
    assert parsed_maps.excluded_actuators == {"fan.indef": None, "fan.timed": t_utc}
    assert parsed_maps.curing_last_burped == {"jar.ok": t_utc}
    assert set(parsed_maps.irrigation_zones) == {
        "z_unknown_lock",
        "z_int_lock",
        "z_stray_manual",
        "z_neg_vwc",
        "z_active_manual",
    }
    assert parsed_maps.irrigation_zones["z_unknown_lock"].locked_status is None
    assert parsed_maps.irrigation_zones["z_int_lock"].locked_status is None
    assert parsed_maps.irrigation_zones["z_stray_manual"].pulse_is_manual is False
    assert parsed_maps.irrigation_zones["z_stray_manual"].manual_pulse_requested is False
    assert parsed_maps.irrigation_zones["z_stray_manual"].cycle_baseline_vwc_pct is None
    assert parsed_maps.irrigation_zones["z_neg_vwc"].pulse_is_manual is False
    assert parsed_maps.irrigation_zones["z_neg_vwc"].pulse_target_seconds == 0.0
    assert parsed_maps.irrigation_zones["z_neg_vwc"].cycle_baseline_vwc_pct is None
    active_zone = parsed_maps.irrigation_zones["z_active_manual"]
    assert active_zone.pulse_started_at == t_utc
    assert active_zone.pulse_is_manual is True
    assert active_zone.manual_pulse_requested is True
    assert active_zone.soak_until == t_utc
    assert active_zone.cycle_baseline_vwc_pct == pytest.approx(42.5)

    # All 5 canonical LOCKED_* statuses round-trip cleanly
    all_locks_state = StoredGrowboxState(
        irrigation_zones={
            status.value: IrrigationZonePersistentState(locked_status=status)
            for status in _LOCKED_ZONE_STATUSES
        }
    )
    reloaded_locks = deserialize_stored_state(
        StoredGrowboxState,
        serialize_stored_state(all_locks_state),
    )
    for status in _LOCKED_ZONE_STATUSES:
        assert reloaded_locks.irrigation_zones[status.value].locked_status is status


def test_stored_state_codec_zone_sanitization_and_roundtrip_symmetry() -> None:
    """Verify serializer scrubs invalid zone/map fields symmetrically with deserializer."""
    t0 = datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    dirty = StoredGrowboxState(
        custom_recipe_subentry_id="   ",
        daily_budget_date="corrupt-date",
        completed_flower_days=-4,
        run_counter=0,
        manual_holds={"": t0, "   ": t0, "fan.a": t0},
        excluded_actuators={"": None, "fan.b": None},
        curing_last_burped={"   ": t0, "jar.1": t0},
        current_run_phase_plan={"early_veg": 21, "late_veg": 0, "stretch": 400},
        irrigation_zones={
            "   ": IrrigationZonePersistentState(daily_runtime_seconds=10.0),
            "z_dirty": IrrigationZonePersistentState(
                daily_runtime_seconds=-12.5,
                pulse_started_at=None,
                pulse_target_seconds=-3.0,
                pulse_is_manual=True,
                cycle_baseline_vwc_pct=150.0,
                pulses_in_current_cycle=-2,
                locked_status=IrrigationZoneStatus.IDLE,
            ),
            "z_neg_zero": IrrigationZonePersistentState(
                daily_runtime_seconds=-0.0,
                pulse_started_at=t0,
                pulse_target_seconds=15.1234,
                pulse_is_manual=True,
                cycle_baseline_vwc_pct=-0.0,
                pulses_in_current_cycle=2,
                locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
            ),
            "z_valid_vwc": IrrigationZonePersistentState(
                cycle_baseline_vwc_pct=54.326,
            ),
        },
    )

    encoded = serialize_stored_state(dirty)
    json.dumps(encoded, allow_nan=False)
    assert encoded["custom_recipe_subentry_id"] is None
    assert encoded["daily_budget_date"] is None
    assert encoded["completed_flower_days"] == 0
    assert encoded["run_counter"] == 1
    assert encoded["manual_holds"] == {"fan.a": t0.isoformat()}
    assert encoded["excluded_actuators"] == {"fan.b": None}
    assert encoded["curing_last_burped"] == {"jar.1": t0.isoformat()}
    assert encoded["current_run_phase_plan"] == {"early_veg": 21}
    assert set(encoded["irrigation_zones"]) == {"z_dirty", "z_neg_zero", "z_valid_vwc"}

    z_dirty = encoded["irrigation_zones"]["z_dirty"]
    assert z_dirty["daily_runtime_seconds"] == 0.0
    assert z_dirty["pulse_target_seconds"] == 0.0
    assert z_dirty["pulse_is_manual"] is False
    assert z_dirty["cycle_baseline_vwc_pct"] is None
    assert z_dirty["pulses_in_current_cycle"] == 0
    assert z_dirty["locked_status"] is None

    z_neg_zero = encoded["irrigation_zones"]["z_neg_zero"]
    assert math.copysign(1.0, z_neg_zero["daily_runtime_seconds"]) == 1.0
    assert math.copysign(1.0, z_neg_zero["cycle_baseline_vwc_pct"]) == 1.0
    assert z_neg_zero["pulse_target_seconds"] == 15.123
    assert z_neg_zero["pulse_is_manual"] is True
    assert z_neg_zero["locked_status"] == "locked_daily_cap"
    assert encoded["irrigation_zones"]["z_valid_vwc"]["cycle_baseline_vwc_pct"] == 54.33

    # Serializing a decoded state is an exact fixed point (round-trip symmetry)
    decoded = deserialize_stored_state(StoredGrowboxState, encoded)
    assert serialize_stored_state(decoded) == encoded


def test_store_tags_media_utc_retention_and_yield_invariants() -> None:
    """Verify tag/media normalization, UTC safety, legacy-upload retention, and yield guards."""
    # Preset tag lookup table is immutable at runtime
    with pytest.raises(TypeError):
        cast(dict[str, str], _PRESET_TAG_MAP)["custom"] = "custom"

    # normalize_journal_tags rejects non-sequences/bytes, skips non-str/blanks, dedups & bounds
    assert normalize_journal_tags(None) == ()
    assert normalize_journal_tags(cast(Sequence[str], b"note")) == ()
    assert normalize_journal_tags(cast(Sequence[str], bytearray(b"note"))) == ()
    assert normalize_journal_tags(cast(Sequence[str], {"note": 1})) == ()
    assert normalize_journal_tags(cast(Sequence[str], 123)) == ()
    assert normalize_journal_tags("  TRAINING  ") == ("training",)

    long_tag = "x" * (MAX_JOURNAL_TAG_LENGTH + 10)
    many_tags: list[object] = [
        123,
        "   ",
        "NOTE",
        "note",
        "  Pheno   A ",
        "pheno a",
        long_tag,
        *[f"tag-{i}" for i in range(MAX_JOURNAL_TAGS_PER_ENTRY + 4)],
    ]
    normalized = normalize_journal_tags(cast(Sequence[str], many_tags))
    assert normalized[:3] == ("note", "Pheno A", "x" * MAX_JOURNAL_TAG_LENGTH)
    assert len(normalized) == MAX_JOURNAL_TAGS_PER_ENTRY

    assert primary_journal_tag(["custom", "  IPM "]) == "ipm"
    assert primary_journal_tag(["custom-only"]) == "note"

    # Media strips file_path, normalizes naive/offset timestamps to UTC, dedups, and caps count
    tz_plus2 = timezone(timedelta(hours=2))
    naive_dt = datetime(2026, 6, 1, 10, 0)
    offset_dt = datetime(2026, 6, 1, 13, 0, tzinfo=tz_plus2)
    utc_dt = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)

    media_items = [
        JournalMedia(file_path="   ", captured_at=naive_dt),
        JournalMedia(file_path="  a.jpg  ", captured_at=naive_dt),
        JournalMedia(file_path="a.jpg", captured_at=offset_dt),
        *(
            JournalMedia(file_path=f"p{i}.jpg", captured_at=utc_dt)
            for i in range(MAX_JOURNAL_SNAPSHOT_PATHS + 3)
        ),
    ]
    entry_naive = RunJournalEntry(
        entry_id="e-naive",
        timestamp_utc=naive_dt,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        media=tuple(media_items),
    )
    assert entry_naive.timestamp_utc == datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    assert entry_naive.timestamp_utc.tzinfo is UTC
    assert entry_naive.category == "note"
    assert len(entry_naive.media) == MAX_JOURNAL_SNAPSHOT_PATHS
    assert entry_naive.media[0].file_path == "a.jpg"
    assert entry_naive.media[0].captured_at == datetime(2026, 6, 1, 10, 0, tzinfo=UTC)

    # sort_dedup_journal compares mixed naive/offset/UTC entries cleanly and keeps last write
    entry_offset = RunJournalEntry(
        entry_id="e-offset",
        timestamp_utc=offset_dt,  # 11:00 UTC
        run_day=1,
        phase="early_veg",
        phase_day=1,
        content="first",
    )
    entry_offset_v2 = RunJournalEntry(
        entry_id="e-offset",
        timestamp_utc=offset_dt,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        content="updated",
    )
    ordered = sort_dedup_journal([entry_offset, entry_naive, entry_offset_v2])
    assert [(e.entry_id, e.content) for e in ordered] == [("e-naive", ""), ("e-offset", "updated")]

    # Empty/whitespace slot_key or whitespace-padded non-scheduled slot_key is not bare scheduled
    for bad_slot in (None, "", "   ", " manual "):
        snap = RunJournalEntry(
            entry_id=f"slot-{bad_slot!r}",
            timestamp_utc=utc_dt,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(JournalMedia(file_path="s.jpg", captured_at=utc_dt, slot_key=bad_slot),),
        )
        assert snap.is_bare_scheduled_snapshot() is False

    # is_migrated_legacy_snapshot rejects trailing newlines and empty media
    newline_entry = RunJournalEntry(
        entry_id="snap-deadbeef\n",
        timestamp_utc=utc_dt,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        media=(JournalMedia(file_path="s.jpg", captured_at=utc_dt),),
    )
    assert is_migrated_legacy_snapshot(newline_entry) is False
    empty_media_entry = RunJournalEntry(
        entry_id="snap-deadbeef",
        timestamp_utc=utc_dt,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        content="No media attached",
    )
    assert is_migrated_legacy_snapshot(empty_media_entry) is False

    # Empty journal partition returns empty lists; legacy upload bucket is isolated from cameras
    assert partition_bounded_journal([]) == ([], [])
    legacy_uploads = [
        RunJournalEntry(
            entry_id=f"snap-0000000{i}",
            timestamp_utc=utc_dt + timedelta(minutes=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"up_{i}.jpg",
                    captured_at=utc_dt + timedelta(minutes=i),
                    source="upload",
                ),
            ),
        )
        for i in range(3)
    ]
    kept_up, evicted_up = partition_bounded_journal(
        legacy_uploads,
        max_user_entries=5,
        max_auto_per_camera=2,
        primary_camera_id="camera.top",
    )
    assert [e.entry_id for e in kept_up] == ["snap-00000001", "snap-00000002"]
    assert [e.entry_id for e in evicted_up] == ["snap-00000000"]

    # PhaseRecord and LastRunSummary normalize naive/offset datetimes to UTC
    pr = PhaseRecord(phase="early_veg", started_at=naive_dt, ended_at=offset_dt)
    assert pr.started_at == datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    assert pr.ended_at == datetime(2026, 6, 1, 11, 0, tzinfo=UTC)

    summary = LastRunSummary(
        finished_at=offset_dt,
        started_at=naive_dt,
        drying_finished_at=offset_dt,
        total_days=1,
        flower_days=0,
        total_energy_kwh=10.0,
        run_id=" RUN-001 ",
    )
    assert summary.finished_at.tzinfo is UTC
    assert summary.started_at == datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    assert summary.drying_finished_at == datetime(2026, 6, 1, 11, 0, tzinfo=UTC)

    other_summary = replace(summary, run_id="run-002", run_number=2)
    state = StoredGrowboxState(run_history=[summary, other_summary])
    updated_summary = replace(summary, run_id="run-001", notes="trimmed match")
    assert state.update_archived_run(updated_summary) is True
    assert state.run_history[0].notes == "trimmed match"
    assert state.update_archived_run(replace(summary, run_id="run-999")) is False

    # compute_yield_grams_per_kwh rejects bools, non-positive, non-finite, and division overflow
    assert compute_yield_grams_per_kwh(cast(float, True), 10.0) is None
    assert compute_yield_grams_per_kwh(100.0, cast(float, True)) is None
    assert compute_yield_grams_per_kwh(-5.0, 10.0) is None
    assert compute_yield_grams_per_kwh(10.0, -5.0) is None
    assert compute_yield_grams_per_kwh(float("inf"), 10.0) is None
    assert compute_yield_grams_per_kwh(10.0, float("nan")) is None
    assert compute_yield_grams_per_kwh(1e308, 1e-308) is None
    assert compute_yield_grams_per_kwh(150.0, 100.0) == 1.5


def test_seed_initial_run_state_utc_clamping_and_partial_counters() -> None:
    """Verify seed_initial_run_state handles naive datetimes, day clamping, and partial state."""
    naive_now = datetime(2026, 6, 15, 12, 0)
    expected_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # Huge phase_day clamps to 365; bool phase_day falls back to day 1
    huge_state = StoredGrowboxState(active_phase=GrowthPhase.EARLY_VEG)
    assert seed_initial_run_state(huge_state, phase_day=10**9, now_utc=naive_now) is True
    assert huge_state.counters.run_started_at == expected_now - timedelta(days=364)
    assert huge_state.counters.phase_started_at == expected_now - timedelta(days=364)

    bool_state = StoredGrowboxState(active_phase=GrowthPhase.EARLY_VEG)
    assert seed_initial_run_state(bool_state, phase_day=cast(int, True), now_utc=naive_now) is True
    assert bool_state.counters.phase_started_at == expected_now

    # Partial counters preserve run_started_at <= phase_started_at
    earlier_phase = expected_now - timedelta(days=20)
    partial_missing_run = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(phase_started_at=earlier_phase),
    )
    assert seed_initial_run_state(partial_missing_run, phase_day=2, now_utc=expected_now) is True
    assert partial_missing_run.counters.run_started_at == earlier_phase
    assert partial_missing_run.counters.phase_started_at == earlier_phase

    later_run = expected_now - timedelta(days=1)
    partial_missing_phase = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(run_started_at=later_run),
    )
    assert seed_initial_run_state(partial_missing_phase, phase_day=5, now_utc=expected_now) is True
    assert partial_missing_phase.counters.phase_started_at == expected_now - timedelta(days=4)
    assert partial_missing_phase.counters.run_started_at == expected_now - timedelta(days=4)

    # Missing flower_started_at on a flowering phase is repaired even with pre-seeded counters
    flower_state = StoredGrowboxState(
        active_phase=GrowthPhase.LATE_FLOWER,
        counters=PersistentCounters(run_started_at=earlier_phase, phase_started_at=earlier_phase),
        current_run_phase_history=[PhaseRecord(phase="late_flower", started_at=earlier_phase)],
    )
    assert seed_initial_run_state(flower_state, phase_day=1, now_utc=expected_now) is True
    assert flower_state.flower_started_at == earlier_phase
    assert seed_initial_run_state(flower_state, phase_day=1, now_utc=expected_now) is False


async def test_store_delay_sanitization_callbacks_and_concurrent_saves(
    hass: HomeAssistant,
) -> None:
    """Verify delay validation, save hook lifecycle, and concurrent async_save serialization."""
    store = KrautControlStore(hass, "entry_store_ops")
    state = StoredGrowboxState(run_counter=1)

    # set_on_save hook fires on async_save and stops after clearing
    save_events = 0

    def _on_save() -> None:
        nonlocal save_events
        save_events += 1

    store.set_on_save(_on_save)
    await store.async_save(state)
    assert save_events == 1
    store.set_on_save(None)
    await store.async_save(state)
    assert save_events == 1

    # async_delay_save clamps negative delays, rejects NaN/Inf/bool, and serializes at flush time
    with patch.object(store._store, "async_delay_save", new=MagicMock()) as delay_mock:
        store.async_delay_save(state, delay=-10.0)
        assert delay_mock.call_args.kwargs["delay"] == 0.0
        deferred_serializer = delay_mock.call_args.args[0]
        state.run_counter = 7
        assert deferred_serializer()["run_counter"] == 7

        store.async_delay_save(state, delay=float("nan"))
        assert delay_mock.call_args.kwargs["delay"] == DEFAULT_STORAGE_SAVE_DELAY_SECONDS
        store.async_delay_save(state, delay=float("inf"))
        assert delay_mock.call_args.kwargs["delay"] == DEFAULT_STORAGE_SAVE_DELAY_SECONDS
        store.async_delay_save(state, delay=cast(float, True))
        assert delay_mock.call_args.kwargs["delay"] == DEFAULT_STORAGE_SAVE_DELAY_SECONDS

    # Concurrent async_save calls serialize cleanly and leave the latest state durable
    s1 = StoredGrowboxState(run_counter=2, current_run_metadata=RunMetadata(run_name="First"))
    s2 = StoredGrowboxState(run_counter=3, current_run_metadata=RunMetadata(run_name="Latest"))
    await asyncio.gather(store.async_save(s1), store.async_save(s2))
    reloaded = await store.async_load()
    assert reloaded.run_counter == 3
    assert reloaded.current_run_metadata.run_name == "Latest"
    await store.async_remove()


async def test_store_close_disarms_pending_saves_and_blocks_subsequent_writes(
    hass: HomeAssistant,
) -> None:
    """``close()`` disarms queued delay/final-write saves and turns later writes into no-ops."""
    # 1) Queued short-delay timer fires after close() without writing or raising.
    timer_store = KrautControlStore(hass, "entry_close_timer")
    assert timer_store.is_closed is False
    initial = StoredGrowboxState(run_counter=1)
    await timer_store.async_save(initial)

    mutated = StoredGrowboxState(run_counter=99)
    timer_store.async_delay_save(mutated, delay=0.0)
    timer_store.close()
    timer_store.close()  # Idempotent.
    assert timer_store.is_closed is True
    await asyncio.sleep(0)
    await hass.async_block_till_done()

    reloaded_timer = await KrautControlStore(hass, "entry_close_timer").async_load()
    assert reloaded_timer.run_counter == 1

    # 2) Queued long-delay save disarms cleanly when EVENT_HOMEASSISTANT_FINAL_WRITE fires.
    final_store = KrautControlStore(hass, "entry_close_final_write")
    await final_store.async_save(StoredGrowboxState(run_counter=2))
    final_store.async_delay_save(StoredGrowboxState(run_counter=88), delay=300.0)
    final_store.close()
    hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
    await hass.async_block_till_done()

    reloaded_final = await KrautControlStore(hass, "entry_close_final_write").async_load()
    assert reloaded_final.run_counter == 2

    # 3) Subsequent async_save() and async_delay_save() calls after close() are clean no-ops.
    hook_calls = 0

    def _on_save() -> None:
        nonlocal hook_calls
        hook_calls += 1

    timer_store.set_on_save(_on_save)
    with (
        patch.object(timer_store._store, "async_save", new=AsyncMock()) as raw_save_mock,
        patch.object(timer_store._store, "async_delay_save", new=MagicMock()) as raw_delay_mock,
    ):
        await timer_store.async_save(StoredGrowboxState(run_counter=77))
        timer_store.async_delay_save(StoredGrowboxState(run_counter=66), delay=0.0)

    raw_save_mock.assert_not_awaited()
    raw_delay_mock.assert_not_called()
    assert hook_calls == 0

    await KrautControlStore(hass, "entry_close_timer").async_remove()
    await KrautControlStore(hass, "entry_close_final_write").async_remove()


def test_primitives_codec_parsing_bounds_and_normalization() -> None:
    """Verify primitive codec parsers for HH:MM times, signed floats, harvest fields, and maps."""
    # parse_hhmm rejects None/blank/non-str/invalid strings and truncates seconds to minutes
    assert parse_hhmm(None) is None
    assert parse_hhmm("   ") is None
    assert parse_hhmm(123) is None
    assert parse_hhmm("99:99") is None
    assert parse_hhmm("06:30") == time(6, 30)
    assert parse_hhmm("06:30:45") == time(6, 30)

    # optional_float preserves sign, normalizes -0.0 to +0.0, and returns None on invalid input
    assert optional_float(-3.5) == pytest.approx(-3.5)
    assert optional_float(4.25) == pytest.approx(4.25)
    neg_zero = optional_float(-0.0)
    assert neg_zero is not None and neg_zero == 0.0 and math.copysign(1.0, neg_zero) == 1.0
    assert optional_float(None) is None
    assert optional_float("bad") is None
    assert optional_float(True) is None
    assert optional_float(float("nan")) is None
    assert optional_float(float("inf")) is None

    # optional_harvest_day enforces [MIN_EXPECTED_HARVEST_DAY, MAX_EXPECTED_HARVEST_DAY]
    assert optional_harvest_day(MIN_EXPECTED_HARVEST_DAY) == MIN_EXPECTED_HARVEST_DAY
    assert optional_harvest_day(MAX_EXPECTED_HARVEST_DAY) == MAX_EXPECTED_HARVEST_DAY
    assert optional_harvest_day(MIN_EXPECTED_HARVEST_DAY - 1) is None
    assert optional_harvest_day(MAX_EXPECTED_HARVEST_DAY + 1) is None
    assert optional_harvest_day(True) is None
    assert optional_harvest_day("70") is None

    # harvest_slot_pref normalizes valid preferences and falls back to any_time
    assert harvest_slot_pref(f"  {HARVEST_SLOT_END_OF_DARK.upper()}  ") == HARVEST_SLOT_END_OF_DARK
    assert harvest_slot_pref(HARVEST_SLOT_ANY_TIME) == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref("unknown_slot") == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref(None) == HARVEST_SLOT_ANY_TIME
    assert harvest_slot_pref(42) == HARVEST_SLOT_ANY_TIME

    # Pair parsers reject non-mappings and drop tiny positives that round down to zero
    assert parse_str_float_pairs(None) == ()
    assert parse_str_float_pairs(["not", "a", "mapping"]) == ()
    assert parse_str_float_pairs(
        {"tiny": 0.001, "neg": -2.0, "ok": 1.236, "high": 50.0, "   ": 5.0},
        ndigits=2,
        max_val=10.0,
        positive_only=True,
    ) == (("high", 10.0), ("ok", 1.24))
    assert parse_str_dt_pairs(None) == ()
    assert parse_str_int_pairs(None) == ()


def test_runs_codec_media_ai_trichomes_and_corrupt_journal_entries() -> None:
    """Verify media upload inference, AI/trichome codecs, phase energy, and corrupt journal skips."""
    t0 = datetime(2026, 7, 1, 8, 0, tzinfo=UTC)

    # phase_record_to_dict serializes valid non-negative energy_kwh rounded to 4 decimals
    assert (
        phase_record_to_dict(PhaseRecord(phase="early_veg", started_at=t0, energy_kwh=12.34567))[
            "energy_kwh"
        ]
        == 12.3457
    )
    assert (
        phase_record_to_dict(PhaseRecord(phase="early_veg", started_at=t0, energy_kwh=0.0))[
            "energy_kwh"
        ]
        == 0.0
    )

    # Media source resolves explicit uploads, infers upload from legacy slots, and honors flags
    upload_explicit = journal_media_from_dict(
        {"file_path": "u1.jpg", "captured_at": t0.isoformat(), "source": "upload"}
    )
    assert upload_explicit is not None and upload_explicit.source == "upload"
    upload_dumped = journal_media_to_dict(upload_explicit)
    assert upload_dumped["source"] == "upload"

    upload_inferred = journal_media_from_dict(
        {"file_path": "u2.jpg", "captured_at": t0.isoformat(), "slot_key": "journal_upload"}
    )
    assert upload_inferred is not None and upload_inferred.source == "upload"

    ai_upload_inferred = journal_media_from_dict(
        {"file_path": "u3.jpg", "captured_at": t0.isoformat(), "slot_key": "ai_upload"}
    )
    assert ai_upload_inferred is not None and ai_upload_inferred.source == "upload"

    cam_media = JournalMedia(file_path="cam.jpg", captured_at=t0)
    assert "source" not in journal_media_to_dict(cam_media)
    assert journal_media_to_dict(cam_media, always_include_source=True)["source"] == "camera"

    # ai_metadata_to_dict / ai_metadata_from_dict roundtrip, optional omission, and strict bounds
    assert ai_metadata_from_dict("not-a-mapping") is None
    minimal_ai_dict = ai_metadata_to_dict(AiJournalMetadata(user_photos_attached=-2, turn_count=0))
    assert minimal_ai_dict == {
        "source": "ai",
        "camera_attached": False,
        "user_photos_attached": 0,
        "turn_count": 1,
    }

    full_ai = AiJournalMetadata(
        ai_task_entity="ai_task.local_llm",
        language="en",
        focus="canopy health",
        included_sections=("climate", "vpd"),
        camera_attached=True,
        user_photos_attached=2,
        turn_count=3,
    )
    full_ai_dict = ai_metadata_to_dict(full_ai)
    assert full_ai_dict == {
        "source": "ai",
        "ai_task_entity": "ai_task.local_llm",
        "language": "en",
        "focus": "canopy health",
        "included_sections": ["climate", "vpd"],
        "camera_attached": True,
        "user_photos_attached": 2,
        "turn_count": 3,
    }
    bounded_ai = ai_metadata_from_dict(
        {
            "ai_task_entity": "ai_task.very_long_entity",
            "language": "de-DE",
            "focus": "trichomes",
            "included_sections": ["climate", "disallowed", "climate", 123],
            "camera_attached": True,
            "user_photos_attached": 10,
            "turn_count": 20,
        },
        allowed_sections=frozenset({"climate", "vpd"}),
        max_task_entity_length=12,
        max_language_length=2,
        max_user_photos=3,
        max_turns=5,
    )
    assert bounded_ai == AiJournalMetadata(
        source="ai",
        ai_task_entity="ai_task.very",
        language="de",
        focus="trichomes",
        included_sections=("climate",),
        camera_attached=True,
        user_photos_attached=3,
        turn_count=5,
    )

    # Trichome serialization clamping, invalid sum rejection, and dict parsing
    assert trichome_reading_to_dict(
        TrichomeReading(clear_pct=-5, cloudy_pct=50, amber_pct=120)
    ) == {"clear_pct": 0, "cloudy_pct": 50, "amber_pct": 100}
    assert parse_trichome_values(30, 30, 30) is None
    assert trichome_reading_from_dict("not-a-dict") is None
    assert trichome_reading_from_dict(
        {"clear_pct": 10, "cloudy_pct": 70, "amber_pct": 20}
    ) == TrichomeReading(clear_pct=10, cloudy_pct=70, amber_pct=20)

    # Full journal entry roundtrip with AI metadata, trichome reading, title/content, and upload media
    rich_entry = RunJournalEntry(
        entry_id="rich-1",
        timestamp_utc=t0,
        run_day=60,
        phase="late_flower",
        phase_day=25,
        tags=("ai_review", "trichomes"),
        title="AI harvest check",
        content="Mostly cloudy trichomes with 20% amber.",
        media=(upload_explicit,),
        ai_metadata=full_ai,
        trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=70, amber_pct=20),
    )
    rich_dict = journal_entry_to_dict(rich_entry)
    assert rich_dict["ai_metadata"] == full_ai_dict
    assert rich_dict["trichome_reading"] == {"clear_pct": 10, "cloudy_pct": 70, "amber_pct": 20}
    reloaded_rich = journal_entry_from_dict(rich_dict, fallback_idx=1)
    assert reloaded_rich == rich_entry

    # journal_entry_from_dict rejects non-dict, missing ts/phase, and empty content;
    # StoredGrowboxState.from_dict drops those corrupt items cleanly while keeping valid entries.
    assert journal_entry_from_dict("not-a-dict", fallback_idx=1) is None
    assert (
        journal_entry_from_dict({"timestamp_utc": "bad", "phase": "early_veg"}, fallback_idx=1)
        is None
    )
    assert journal_entry_from_dict({"timestamp_utc": t0.isoformat()}, fallback_idx=1) is None
    assert (
        journal_entry_from_dict(
            {"timestamp_utc": t0.isoformat(), "phase": "early_veg", "tags": ["note"], "text": "  "},
            fallback_idx=1,
        )
        is None
    )

    state_with_corrupt_journal = StoredGrowboxState.from_dict(
        {
            "current_run_journal": [
                "not-a-dict",
                {"timestamp_utc": "bad", "phase": "early_veg", "text": "missing ts"},
                {"timestamp_utc": t0.isoformat(), "phase": "early_veg", "text": "   "},
                rich_dict,
            ]
        }
    )
    assert state_with_corrupt_journal.current_run_journal == [rich_entry]


async def test_v1_5_journal_title_content_lossless_migration_and_auto_persist(
    hass: HomeAssistant,
) -> None:
    """Verify all v1.4 -> v1.5 lossless migration rules, hybrid dicts, and Store auto-persist."""
    t0 = datetime(2026, 8, 10, 12, 0, tzinfo=UTC)

    # 1) Direct migrate_legacy_journal_text_body cases
    assert migrate_legacy_journal_text_body("Only text", None) == (None, "Only text")
    assert migrate_legacy_journal_text_body("", "## Only body\n- item") == (
        None,
        "## Only body\n- item",
    )
    assert migrate_legacy_journal_text_body("  Short  headline ", "Body details") == (
        "Short headline",
        "Body details",
    )
    assert migrate_legacy_journal_text_body("Line 1\nLine 2", "Body details") == (
        None,
        "Line 1\nLine 2\n\nBody details",
    )
    long_text = "x" * 121
    assert migrate_legacy_journal_text_body(long_text, "Body details") == (
        None,
        f"{long_text}\n\nBody details",
    )
    assert migrate_legacy_journal_text_body("   ", None) == (None, "")

    # 2) Hybrid dicts carrying "title" alongside legacy "text"/"body" without "content"
    base_raw: dict[str, object] = {
        "timestamp_utc": t0.isoformat(),
        "phase": "early_flower",
        "tags": ["note"],
    }
    hybrid_both = journal_entry_from_dict(
        {**base_raw, "title": "Explicit Title", "text": "Legacy head", "body": "Legacy body"},
        fallback_idx=1,
    )
    assert hybrid_both is not None
    assert hybrid_both.title == "Explicit Title"
    assert hybrid_both.content == "Legacy head\n\nLegacy body"

    hybrid_blank_title = journal_entry_from_dict(
        {**base_raw, "title": "   ", "text": "Promoted Title", "body": "Promoted body"},
        fallback_idx=2,
    )
    assert hybrid_blank_title is not None
    assert hybrid_blank_title.title == "Promoted Title"
    assert hybrid_blank_title.content == "Promoted body"

    hybrid_single_legacy = journal_entry_from_dict(
        {**base_raw, "title": "Explicit Title", "text": "Single legacy note"},
        fallback_idx=3,
    )
    assert hybrid_single_legacy is not None
    assert hybrid_single_legacy.title == "Explicit Title"
    assert hybrid_single_legacy.content == "Single legacy note"

    title_only_entry = journal_entry_from_dict(
        {**base_raw, "title": "Milestone Headline"},
        fallback_idx=4,
    )
    assert title_only_entry is not None
    assert title_only_entry.title == "Milestone Headline"
    assert title_only_entry.content == ""

    # 3) is_bare_scheduled_snapshot graduates on title alone
    titled_sched = RunJournalEntry(
        entry_id="sched-titled",
        timestamp_utc=t0,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot",),
        title="Morning check",
        media=(
            JournalMedia(
                file_path="snapshots/t/r/s.jpg",
                captured_at=t0,
                slot_key="2026-08-10:morning",
            ),
        ),
    )
    assert titled_sched.is_bare_scheduled_snapshot() is False

    # 4) needs_v1_5_journal_migration detection on active, archived, migrated, & malformed payloads
    assert needs_v1_5_journal_migration({"current_run_journal": [{"text": "legacy"}]}) is True
    assert (
        needs_v1_5_journal_migration({"run_history": [{"journal": [{"body": "legacy"}]}]}) is True
    )
    assert needs_v1_5_journal_migration({"current_run_journal": [{"content": "v1.5"}]}) is False
    assert (
        needs_v1_5_journal_migration({"run_history": ["corrupt", {"journal": [{"content": ""}]}]})
        is False
    )
    assert needs_v1_5_journal_migration({"run_history": "not-a-list"}) is False

    # 5) KrautControlStore.async_load() auto-persists v1.4 payload once to v1.5 format
    v1_4_raw: dict[str, object] = {
        "active_phase": "early_flower",
        "operating_mode": "autopilot",
        "current_run_journal": [
            {
                "entry_id": "e-text-only",
                "timestamp_utc": t0.isoformat(),
                "run_day": 10,
                "phase": "early_flower",
                "phase_day": 2,
                "tags": ["note"],
                "text": "Simple text note",
            },
            {
                "entry_id": "e-short-both",
                "timestamp_utc": (t0 + timedelta(minutes=1)).isoformat(),
                "run_day": 10,
                "phase": "early_flower",
                "phase_day": 2,
                "tags": ["ai_check"],
                "text": "AI Grow Check",
                "body": "## Assessment\nLooks healthy.",
            },
            {
                "entry_id": "e-multi-both",
                "timestamp_utc": (t0 + timedelta(minutes=2)).isoformat(),
                "run_day": 10,
                "phase": "early_flower",
                "phase_day": 2,
                "tags": ["note"],
                "text": "Line 1\nLine 2",
                "body": "Extra details",
            },
        ],
        "run_history": [
            {
                "finished_at": (t0 - timedelta(days=5)).isoformat(),
                "total_days": 60,
                "flower_days": 40,
                "total_energy_kwh": 90.0,
                "run_id": "run-000",
                "run_number": 1,
                "journal": [
                    {
                        "entry_id": "arch-body-only",
                        "timestamp_utc": (t0 - timedelta(days=10)).isoformat(),
                        "run_day": 50,
                        "phase": "late_flower",
                        "phase_day": 30,
                        "tags": ["note"],
                        "text": "",
                        "body": "Body-only archived entry",
                    }
                ],
            }
        ],
    }

    store = KrautControlStore(hass, "entry_v1_4_to_v1_5")
    await store._store.async_save(v1_4_raw)

    migrated = await store.async_load()
    by_id = {e.entry_id: e for e in migrated.current_run_journal}
    assert by_id["e-text-only"].title is None
    assert by_id["e-text-only"].content == "Simple text note"
    assert by_id["e-short-both"].title == "AI Grow Check"
    assert by_id["e-short-both"].content == "## Assessment\nLooks healthy."
    assert by_id["e-multi-both"].title is None
    assert by_id["e-multi-both"].content == "Line 1\nLine 2\n\nExtra details"
    assert migrated.run_history[0].journal[0].title is None
    assert migrated.run_history[0].journal[0].content == "Body-only archived entry"

    # Disk payload is now canonical v1.5 and no longer triggers migration on reload
    raw_after = await store._store.async_load()
    assert isinstance(raw_after, dict)
    assert needs_v1_5_journal_migration(raw_after) is False
    for raw_item in raw_after["current_run_journal"]:
        assert "content" in raw_item
        assert "text" not in raw_item
        assert "body" not in raw_item

    with patch.object(store, "async_save", new=AsyncMock()) as save_mock:
        reloaded = await store.async_load()
    save_mock.assert_not_awaited()
    assert len(reloaded.current_run_journal) == 3


async def test_mother_lineage_and_cuttings_codec_roundtrip_and_v1_5_compat(
    hass: HomeAssistant,
) -> None:
    """Verify cuttings_count bounds, bare-snapshot protection, mother metadata codec, and v1.5 load."""
    t0 = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)

    # Cuttings count normalization rejects bools, non-ints, <= 0, and > MAX_CUTTINGS_COUNT.
    assert normalize_cuttings_count(1) == 1
    assert normalize_cuttings_count(MAX_CUTTINGS_COUNT) == MAX_CUTTINGS_COUNT
    for invalid in (None, True, False, 0, -5, MAX_CUTTINGS_COUNT + 1, 12.0, "12"):
        assert normalize_cuttings_count(invalid) is None

    # Setting cuttings_count graduates a scheduled snapshot out of bare-eviction eligibility.
    bare_snap = RunJournalEntry(
        entry_id="snap-bare",
        timestamp_utc=t0,
        run_day=5,
        phase=GrowthPhase.EARLY_VEG.value,
        phase_day=5,
        tags=(JOURNAL_TAG_SNAPSHOT,),
        media=(JournalMedia(file_path="a.jpg", captured_at=t0, slot_key="2026-11-01_noon"),),
    )
    assert bare_snap.is_bare_scheduled_snapshot() is True
    cuttings_snap = replace(bare_snap, cuttings_count=8)
    assert cuttings_snap.is_bare_scheduled_snapshot() is False

    # Cuttings-only entry (empty content) survives codec round-trip and sums cleanly.
    cut_entry = RunJournalEntry(
        entry_id="cut-1",
        timestamp_utc=t0,
        run_day=20,
        phase=GrowthPhase.EARLY_VEG.value,
        phase_day=20,
        tags=(JOURNAL_TAG_CUTTINGS,),
        cuttings_count=12,
    )
    cut_dict = journal_entry_to_dict(cut_entry)
    assert cut_dict["cuttings_count"] == 12
    reloaded_cut = journal_entry_from_dict(cut_dict, fallback_idx=1)
    assert reloaded_cut == cut_entry

    plain_entry = RunJournalEntry(
        entry_id="note-1",
        timestamp_utc=t0 + timedelta(hours=1),
        run_day=20,
        phase=GrowthPhase.EARLY_VEG.value,
        phase_day=20,
        tags=("note",),
        content="Fed mother plant",
    )
    assert "cuttings_count" not in journal_entry_to_dict(plain_entry)
    assert (
        sum_journal_cuttings((cut_entry, plain_entry, replace(cut_entry, cuttings_count=6))) == 18
    )

    # Standard metadata omits run_type and unset lineage keys for compact snapshots.
    std_meta_dict = run_metadata_to_dict(RunMetadata(run_name="Standard Run"))
    assert "run_type" not in std_meta_dict
    assert "source_mother_entry_id" not in std_meta_dict
    assert "source_mother_run_id" not in std_meta_dict
    assert "source_mother_label" not in std_meta_dict

    # Mother metadata & lineage round-trip and bound lineage strings to 128 chars.
    long_label = "  " + ("M" * 200) + "  "
    mother_meta = RunMetadata(
        run_name="Mother Tent",
        run_type=RunType.MOTHER.value,
        source_mother_entry_id="  entry_mom_1  ",
        source_mother_run_id="  run-002  ",
        source_mother_label=long_label,
    )
    encoded_meta = run_metadata_to_dict(mother_meta)
    assert encoded_meta["run_type"] == "mother"
    assert encoded_meta["source_mother_entry_id"] == "entry_mom_1"
    assert encoded_meta["source_mother_run_id"] == "run-002"
    assert encoded_meta["source_mother_label"] == "M" * 128

    state = StoredGrowboxState(
        active_phase=GrowthPhase.PROPAGATION,
        current_run_metadata=mother_meta,
        current_run_journal=[cut_entry, plain_entry],
    )
    store = KrautControlStore(hass, "entry_mother_v1_6")
    await store.async_save(state)
    loaded = await store.async_load()
    assert loaded.active_phase is GrowthPhase.PROPAGATION
    assert loaded.current_run_metadata.run_type == "mother"
    assert loaded.current_run_metadata.source_mother_entry_id == "entry_mom_1"
    assert loaded.current_run_metadata.source_mother_run_id == "run-002"
    assert loaded.current_run_metadata.source_mother_label == "M" * 128
    assert loaded.current_run_journal[0].cuttings_count == 12
    assert loaded.current_run_journal[1].cuttings_count is None

    # Legacy v1.5 stored payloads without run_type / lineage / cuttings_count load with defaults.
    v1_5_payload = {
        "active_phase": "early_veg",
        "operating_mode": "autopilot",
        "current_run_metadata": {
            "run_name": "Legacy v1.5 Run",
            "cultivar": "Skunk",
        },
        "current_run_journal": [
            {
                "entry_id": "legacy-j1",
                "timestamp_utc": t0.isoformat(),
                "run_day": 3,
                "phase": "early_veg",
                "phase_day": 3,
                "tags": ["note"],
                "content": "Existing entry",
            }
        ],
    }
    legacy_state = StoredGrowboxState.from_dict(v1_5_payload)
    assert legacy_state.current_run_metadata.run_type == RunType.STANDARD.value
    assert legacy_state.current_run_metadata.source_mother_entry_id is None
    assert legacy_state.current_run_metadata.source_mother_run_id is None
    assert legacy_state.current_run_metadata.source_mother_label is None
    assert legacy_state.current_run_journal[0].cuttings_count is None


def test_climate_loop_smoothing_fields_persistence_and_phase_reset() -> None:
    """Verify v1.6 backwards-compatible ClimateLoopState fields, bounds, and phase resets."""
    t0 = datetime(2026, 10, 1, 8, 0, tzinfo=UTC)
    full_loop = ClimateLoopState(
        pi_integral_error=4.25,
        mold_guard_latched=True,
        high_temp_override_latched=True,
        circ_heat_boost_latched=True,
        circ_rh_boost_latched=True,
        circ_stratification_latched=True,
        circ_anti_stagnation_latched=True,
        room_mold_breach_latched=True,
        last_exhaust_pct=42.3456,
    )
    state = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        operating_mode=OperatingMode.AUTOPILOT,
        counters=PersistentCounters(climate_loop=full_loop),
    )
    raw = state.to_dict()
    loop_raw = raw["counters"]["climate_loop"]
    assert loop_raw["mold_guard_latched"] is True
    assert loop_raw["high_temp_override_latched"] is True
    assert loop_raw["circ_heat_boost_latched"] is True
    assert loop_raw["circ_rh_boost_latched"] is True
    assert loop_raw["circ_stratification_latched"] is True
    assert loop_raw["circ_anti_stagnation_latched"] is True
    assert loop_raw["room_mold_breach_latched"] is True
    assert loop_raw["last_exhaust_pct"] == pytest.approx(42.346)

    restored = StoredGrowboxState.from_dict(raw)
    assert restored.counters.climate_loop == replace(full_loop, last_exhaust_pct=42.346)

    # Legacy v1.6 climate_loop dict missing all 8 new fields loads safely with False / None.
    legacy_raw = {
        "active_phase": "early_veg",
        "operating_mode": "autopilot",
        "counters": {"climate_loop": {"pi_integral_error": 2.0}},
    }
    legacy_loop = StoredGrowboxState.from_dict(legacy_raw).counters.climate_loop
    assert legacy_loop.pi_integral_error == pytest.approx(2.0)
    assert legacy_loop.mold_guard_latched is False
    assert legacy_loop.high_temp_override_latched is False
    assert legacy_loop.circ_heat_boost_latched is False
    assert legacy_loop.circ_rh_boost_latched is False
    assert legacy_loop.circ_stratification_latched is False
    assert legacy_loop.circ_anti_stagnation_latched is False
    assert legacy_loop.room_mold_breach_latched is False
    assert legacy_loop.last_exhaust_pct is None

    # Out-of-bounds / non-finite last_exhaust_pct clamps cleanly into [0.0, 100.0] or None.
    assert (
        StoredGrowboxState.from_dict(
            {"counters": {"climate_loop": {"last_exhaust_pct": -15.0}}}
        ).counters.climate_loop.last_exhaust_pct
        == 0.0
    )

    # In-memory missing_temp_since_utc is never persisted to disk and always loads as None.
    with_missing_ts = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        operating_mode=OperatingMode.AUTOPILOT,
        counters=PersistentCounters(climate_loop=ClimateLoopState(missing_temp_since_utc=t0)),
    )
    serialized_loop = with_missing_ts.to_dict()["counters"]["climate_loop"]
    assert "missing_temp_since_utc" not in serialized_loop
    assert (
        StoredGrowboxState.from_dict(
            {"counters": {"climate_loop": {"missing_temp_since_utc": t0.isoformat()}}}
        ).counters.climate_loop.missing_temp_since_utc
        is None
    )
    assert (
        StoredGrowboxState.from_dict(
            {"counters": {"climate_loop": {"last_exhaust_pct": 140.0}}}
        ).counters.climate_loop.last_exhaust_pct
        == 100.0
    )
    assert (
        StoredGrowboxState.from_dict(
            {"counters": {"climate_loop": {"last_exhaust_pct": float("nan")}}}
        ).counters.climate_loop.last_exhaust_pct
        is None
    )

    # apply_phase_change preserves last_exhaust_pct and room_mold_breach_latched, resets tent latches.
    apply_phase_change(state, now=t0, next_phase=GrowthPhase.LATE_VEG)
    post_phase = state.counters.climate_loop
    assert post_phase.last_exhaust_pct == pytest.approx(42.3456)
    assert post_phase.room_mold_breach_latched is True
    assert post_phase.mold_guard_latched is False
    assert post_phase.high_temp_override_latched is False
    assert post_phase.circ_heat_boost_latched is False
    assert post_phase.circ_rh_boost_latched is False
    assert post_phase.circ_stratification_latched is False
    assert post_phase.circ_anti_stagnation_latched is False
