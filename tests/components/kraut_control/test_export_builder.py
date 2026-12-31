"""Unit tests for run selection, serialization, timelapse attachment, and export building."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, cast
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import HomeAssistant

from custom_components.kraut_control.cameras import ConfiguredCamera
from custom_components.kraut_control.coercion import safe_ensure_utc
from custom_components.kraut_control.const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTION_HOUR,
)
from custom_components.kraut_control.engine.models import (
    ActionHintState,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    RoleLoadCounters,
    RunType,
    UnmetDemandCounters,
)
from custom_components.kraut_control.persistence import (
    JournalMedia,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
)
from custom_components.kraut_control.runs.export import builder as builder_mod
from custom_components.kraut_control.runs.export.builder import (
    EXPORT_SCHEMA_VERSION,
    RUN_SELECTION_ALL,
    RUN_SELECTION_CURRENT,
    RUN_SELECTION_LATEST,
    _archived_run_to_dict,
    _build_current_run_dict,
    _compute_estimated_cost,
    _dt_to_utc_iso,
    _merge_post_harvest_export_media,
    _optional_non_negative_round,
    _parse_optional_genetics_type,
    _phase_record_to_export_dict,
    _projected_media_to_export_snapshot,
    _resolve_run_stats_window,
    _resolve_statistics_resolution,
    _safe_iso_to_dt,
    _sanitize_electricity_price,
    async_attach_export_timelapses,
    async_build_growbox_export,
)
from custom_components.kraut_control.runs.export_schema import (
    ExportJournalEntry,
    ExportRun,
    ExportSnapshot,
)
from custom_components.kraut_control.runs.repository import ACTIVE_RUN_SELECTOR
from custom_components.kraut_control.runs.snapshots import ProjectedRunMedia
from tools.generate_export_schema import OUTPUT_PATH

from ._helpers import make_growbox_entry
from .test_export_schema import _assert_payload_matches_typeddicts, _validate_against_schema


def _assert_positive_zero(value: object) -> None:
    assert isinstance(value, float)
    assert value == 0.0
    assert math.copysign(1.0, value) > 0.0


def _make_journal_photo_entry(
    *,
    entry_id: str,
    ts: datetime,
    file_path: str,
    phase: str = GrowthPhase.LATE_FLOWER.value,
    camera_id: str | None = "camera.tent",
    source: str = "camera",
    exclude_from_timelapse: bool = False,
    text: str = "",
) -> RunJournalEntry:
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=10,
        phase=phase,
        phase_day=4,
        tags=("snapshot",),
        content=text,
        media=(
            JournalMedia(
                file_path=file_path,
                captured_at=ts,
                source="upload" if source == "upload" else "camera",
                camera_id=camera_id,
                exclude_from_timelapse=exclude_from_timelapse,
            ),
        ),
    )


def test_module_exports_and_repository_selector_alias() -> None:
    """Public module exports stay explicit and reuse ``ACTIVE_RUN_SELECTOR``."""
    assert builder_mod.__all__ == [
        "EXPORT_SCHEMA_VERSION",
        "RUN_SELECTION_ALL",
        "RUN_SELECTION_CURRENT",
        "RUN_SELECTION_LATEST",
        "async_attach_export_timelapses",
        "async_build_growbox_export",
    ]
    assert EXPORT_SCHEMA_VERSION == 1
    assert RUN_SELECTION_LATEST == "latest"
    assert RUN_SELECTION_ALL == "all"
    assert RUN_SELECTION_CURRENT == ACTIVE_RUN_SELECTOR
    assert RUN_SELECTION_CURRENT == "current"


def test_datetime_numeric_and_option_sanitization_helpers() -> None:
    """Verify UTC overflow guards, tariff/cost safety, -0.0 cleanup, and enum normalization."""
    overflow_tz = timezone(timedelta(hours=-5))
    overflow_dt = datetime(9999, 12, 31, 23, 59, tzinfo=overflow_tz)
    offset_tz = timezone(timedelta(hours=2))
    naive_dt = datetime(2026, 7, 1, 12, 0)
    offset_dt = datetime(2026, 7, 1, 14, 0, tzinfo=offset_tz)
    expected_utc = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)

    assert safe_ensure_utc(expected_utc) == expected_utc
    assert safe_ensure_utc(naive_dt) == expected_utc
    assert safe_ensure_utc(offset_dt) == expected_utc
    assert safe_ensure_utc(overflow_dt) is None

    assert _safe_iso_to_dt("2026-07-01T14:00:00+02:00") == expected_utc
    assert _safe_iso_to_dt("9999-12-31T23:59:59-05:00") is None
    assert _safe_iso_to_dt("not-a-date") is None
    assert _safe_iso_to_dt(None) is None

    assert _dt_to_utc_iso(None) is None
    assert _dt_to_utc_iso(naive_dt) == "2026-07-01T12:00:00+00:00"
    assert _dt_to_utc_iso(offset_dt) == "2026-07-01T12:00:00+00:00"
    assert _dt_to_utc_iso(overflow_dt) is None

    _assert_positive_zero(_optional_non_negative_round(-0.0, 4))
    _assert_positive_zero(_optional_non_negative_round(0, 2))
    assert _optional_non_negative_round(1.23456, 4) == 1.2346
    for bad_val in (None, True, False, -0.01, float("nan"), float("inf"), float("-inf"), "1.5"):
        assert _optional_non_negative_round(bad_val, 2) is None

    _assert_positive_zero(_sanitize_electricity_price(0.0))
    _assert_positive_zero(_sanitize_electricity_price(-0.0))
    assert _sanitize_electricity_price("0.42") == 0.42
    for bad_price in (
        None,
        True,
        False,
        -0.1,
        "-0.25",
        float("nan"),
        float("inf"),
        float("-inf"),
        "abc",
    ):
        assert _sanitize_electricity_price(bad_price) == DEFAULT_ELECTRICITY_PRICE_PER_KWH

    assert _compute_estimated_cost(100.0, 0.35) == 35.0
    _assert_positive_zero(_compute_estimated_cost(0.0, -0.0))
    _assert_positive_zero(_compute_estimated_cost(100.0, 0.0))
    assert _compute_estimated_cost(1e308, 10.0) is None
    assert _compute_estimated_cost(-1.0, 0.32) is None
    assert _compute_estimated_cost(10.0, -0.32) is None
    assert _compute_estimated_cost(float("nan"), 0.32) is None
    assert _compute_estimated_cost(10.0, float("inf")) is None
    assert _compute_estimated_cost(cast(float, True), 0.32) is None
    assert _compute_estimated_cost(10.0, cast(float, True)) is None

    assert _parse_optional_genetics_type(GeneticsType.AUTOFLOWER) == "autoflower"
    assert _parse_optional_genetics_type("  PHOTOperiod  ") == "photoperiod"
    assert _parse_optional_genetics_type("   ") is None
    assert _parse_optional_genetics_type("hybrid") is None
    assert _parse_optional_genetics_type(123) is None

    assert _resolve_statistics_resolution(STATISTICS_RESOLUTION_HOUR) == STATISTICS_RESOLUTION_HOUR
    assert _resolve_statistics_resolution(" HOUR ") == STATISTICS_RESOLUTION_HOUR
    assert _resolve_statistics_resolution(STATISTICS_RESOLUTION_DAY) == STATISTICS_RESOLUTION_DAY
    assert _resolve_statistics_resolution("minute") == STATISTICS_RESOLUTION_DAY
    assert _resolve_statistics_resolution(None) == STATISTICS_RESOLUTION_DAY


def test_phase_record_and_projected_media_serialization_invariants() -> None:
    """Enforce ``duration_days >= 1``, numeric hygiene, and UTC timestamps on phases & snapshots."""
    t0 = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(days=5)

    # Valid duration and rounded energy (including -0.0 normalization).
    valid_phase = _phase_record_to_export_dict(
        PhaseRecord(
            phase=GrowthPhase.EARLY_VEG.value,
            started_at=t0,
            ended_at=t1,
            duration_days=6,
            custom_recipe_name="Custom Veg",
            energy_kwh=-0.0,
        ),
        now=t1 + timedelta(days=2),
    )
    assert valid_phase["duration_days"] == 6
    assert valid_phase["custom_recipe_name"] == "Custom Veg"
    _assert_positive_zero(valid_phase["energy_kwh"])

    # Invalid / zero / missing / bool duration_days all recompute via days_since (>= 1).
    for bad_duration in (None, 0, -3, cast(int, True)):
        repaired = _phase_record_to_export_dict(
            PhaseRecord(
                phase=GrowthPhase.STRETCH.value,
                started_at=t0,
                ended_at=t1,
                duration_days=bad_duration,
            ),
            now=t1 + timedelta(days=2),
            active_phase_energy_kwh=99.0,  # ignored on closed phase
        )
        assert repaired["duration_days"] == 6
        assert "energy_kwh" not in repaired

    # Invalid recorded energy_kwh is omitted (does not leak NaN/Inf/negative/bool).
    for bad_energy in (-2.0, float("nan"), float("inf"), cast(float, True)):
        bad_energy_phase = _phase_record_to_export_dict(
            PhaseRecord(
                phase=GrowthPhase.EARLY_FLOWER.value,
                started_at=t0,
                energy_kwh=bad_energy,
            ),
            now=t1,
            active_phase_energy_kwh=25.0,
        )
        assert "energy_kwh" not in bad_energy_phase

    # Open phase with energy_kwh=None falls back to positive active_phase_energy_kwh only.
    open_positive = _phase_record_to_export_dict(
        PhaseRecord(phase=GrowthPhase.EARLY_FLOWER.value, started_at=t0),
        now=t1,
        active_phase_energy_kwh=12.34567,
    )
    assert open_positive["energy_kwh"] == 12.3457
    assert open_positive["ended_at"] is None

    for non_positive in (None, 0.0, 0.00001, -1.0, float("nan"), cast(float, True)):
        open_zero = _phase_record_to_export_dict(
            PhaseRecord(phase=GrowthPhase.EARLY_FLOWER.value, started_at=t0),
            now=t1,
            active_phase_energy_kwh=non_positive,
        )
        assert "energy_kwh" not in open_zero

    # Projected media sanitizes naive timestamps, day bounds, climate values, source, and note.
    snap = _projected_media_to_export_snapshot(
        ProjectedRunMedia(
            entry_id="e1",
            file_path="snapshots/tent/run_001/p1.jpg",
            captured_at=datetime(2026, 7, 2, 8, 30),  # naive -> UTC
            run_day=0,
            phase=GrowthPhase.LATE_FLOWER.value,
            phase_day=cast(int, False),
            source="upload",
            camera_id=None,
            camera_label=None,
            slot_key="journal_upload",
            exclude_from_timelapse=True,
            starred=True,
            text="   ",
            tags=("note",),
            canopy_temp_c=24.567,
            canopy_rh_pct=float("nan"),
            leaf_vpd_kpa=cast(float, True),
        )
    )
    assert snap["captured_at"] == "2026-07-02T08:30:00+00:00"
    assert snap["run_day"] == 1
    assert snap["phase_day"] == 1
    assert snap["source"] == "upload"
    assert snap["note"] is None
    assert snap["canopy_temp_c"] == 24.57
    assert snap["canopy_rh_pct"] is None
    assert snap["leaf_vpd_kpa"] is None
    assert snap["starred"] is True
    assert snap["exclude_from_timelapse"] is True


def test_merge_post_harvest_export_media_dedup_and_chronological_order() -> None:
    """Post-harvest merge deduplicates paths/IDs and sorts both snapshots and journal in UTC."""
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    t_backdated = datetime(2026, 6, 30, 8, 0, tzinfo=UTC)
    t_after = datetime(2026, 7, 2, 12, 0, tzinfo=UTC)

    snap_existing: ExportSnapshot = {
        "captured_at": t0.isoformat(),
        "file_path": "snapshots/t/run_001/s1.jpg",
        "run_day": 10,
        "phase": "late_flower",
        "phase_day": 5,
        "slot_key": None,
        "canopy_temp_c": None,
        "canopy_rh_pct": None,
        "leaf_vpd_kpa": None,
    }
    snap_dup: ExportSnapshot = {**snap_existing}
    snap_blank: ExportSnapshot = {**snap_existing, "file_path": "   "}
    snap_backdated: ExportSnapshot = {
        **snap_existing,
        "captured_at": t_backdated.isoformat(),
        "file_path": "snapshots/t/run_001/s0.jpg",
    }
    snap_unparseable: ExportSnapshot = {
        **snap_existing,
        "captured_at": "bad-ts",
        "file_path": "snapshots/t/run_001/s_bad.jpg",
    }

    j_existing: ExportJournalEntry = {
        "entry_id": "j1",
        "timestamp_utc": t0.isoformat(),
        "run_day": 10,
        "phase": "late_flower",
        "phase_day": 5,
        "category": "note",
        "content": "Archived note",
        "canopy_temp_c": None,
        "canopy_rh_pct": None,
        "leaf_vpd_kpa": None,
    }
    j_dup: ExportJournalEntry = {**j_existing, "content": "Duplicate ignored"}
    j_backdated: ExportJournalEntry = {
        **j_existing,
        "entry_id": "j0",
        "timestamp_utc": t_backdated.isoformat(),
        "content": "Backdated note",
    }
    j_blank_id: ExportJournalEntry = {
        **j_existing,
        "entry_id": "",
        "timestamp_utc": t_after.isoformat(),
        "content": "No-ID note",
    }

    archived = cast(
        ExportRun,
        {
            "run_id": "run-001",
            "snapshots": [snap_existing],
            "journal": [j_existing],
        },
    )
    # Empty extra media/journal is a clean no-op.
    _merge_post_harvest_export_media(
        archived,
        cast(ExportRun, {"run_id": "run-001", "snapshots": [], "journal": []}),
    )
    assert len(archived["snapshots"]) == 1
    assert len(archived["journal"]) == 1

    # Non-empty merge deduplicates and sorts chronologically.
    _merge_post_harvest_export_media(
        archived,
        cast(
            ExportRun,
            {
                "run_id": "run-001",
                "snapshots": [snap_dup, snap_blank, snap_backdated, snap_unparseable],
                "journal": [j_dup, j_blank_id, j_backdated],
            },
        ),
    )
    assert [s["file_path"] for s in archived["snapshots"]] == [
        "snapshots/t/run_001/s_bad.jpg",
        "snapshots/t/run_001/s0.jpg",
        "snapshots/t/run_001/s1.jpg",
    ]
    assert [j["entry_id"] for j in archived["journal"]] == ["j0", "j1", ""]


async def test_run_selection_modes_dual_presence_and_unknown_selector(
    hass: HomeAssistant,
) -> None:
    """Verify latest/current/all/explicit selection, whitespace normalization, and dual-presence."""
    entry = make_growbox_entry(name="Select Tent", entry_id="entry_sel_1")
    entry.add_to_hass(hass)
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    now = t0 + timedelta(days=10)

    # 1) Empty archive: latest, "", and whitespace-only all fall back to active run as "latest".
    empty_state = StoredGrowboxState(
        run_counter=1,
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(run_started_at=t0, phase_started_at=t0),
    )
    for raw_sel in (RUN_SELECTION_LATEST, "", "   "):
        payload = await async_build_growbox_export(
            hass,
            entry,
            empty_state,
            run_selection=raw_sel,
            include_statistics=False,
            include_timelapse=False,
            include_setup_advisor=False,
            now_utc=now,
        )
        assert payload["run_selection"] == RUN_SELECTION_LATEST
        assert len(payload["runs"]) == 1
        assert payload["runs"][0]["status"] == "active"

    # Explicit current_run_id when not archived resolves active run; unknown ID raises KeyError.
    by_cur_id = await async_build_growbox_export(
        hass,
        entry,
        empty_state,
        run_selection="  RUN-001  ",
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=now,
    )
    assert by_cur_id["run_selection"] == "run-001"
    assert by_cur_id["runs"][0]["status"] == "active"

    with pytest.raises(KeyError, match="Unknown run_id 'run-999' for growbox 'Select Tent'"):
        await async_build_growbox_export(
            hass,
            entry,
            empty_state,
            run_selection="run-999",
            include_statistics=False,
            include_timelapse=False,
            include_setup_advisor=False,
            now_utc=now,
        )

    # 2) Dual-presence (post-harvest Drying where archived run_id has whitespace & duplicate ID).
    older_dup = LastRunSummary(
        finished_at=t0 - timedelta(days=30),
        started_at=t0 - timedelta(days=90),
        total_days=60,
        flower_days=35,
        total_energy_kwh=90.0,
        run_id="run-002",
        run_number=2,
        metadata=RunMetadata(run_name="Older Dup"),
    )
    latest_arch = LastRunSummary(
        finished_at=t0 + timedelta(days=5),
        started_at=t0,
        total_days=6,
        flower_days=4,
        total_energy_kwh=50.0,
        run_id="  RUN-002  ",
        run_number=2,
        metadata=RunMetadata(run_name="Harvested Run"),
        journal=(
            _make_journal_photo_entry(
                entry_id="j_arch",
                ts=t0 + timedelta(days=4),
                file_path="snapshots/select_tent/run_002/flower.jpg",
            ),
        ),
    )
    dual_state = StoredGrowboxState(
        run_counter=2,
        active_phase=GrowthPhase.DRYING,
        counters=PersistentCounters(
            run_started_at=t0 + timedelta(days=5), phase_started_at=t0 + timedelta(days=5)
        ),
        run_history=[older_dup, latest_arch],
        current_run_journal=[
            _make_journal_photo_entry(
                entry_id="j_dry",
                ts=t0 + timedelta(days=7),
                file_path="snapshots/select_tent/run_002/dry.jpg",
                phase=GrowthPhase.DRYING.value,
            )
        ],
    )

    # "current" selects active post-harvest session; explicit "run-002" prefers latest archive.
    cur_p = await async_build_growbox_export(
        hass,
        entry,
        dual_state,
        run_selection="  CURRENT  ",
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=now,
    )
    assert cur_p["run_selection"] == "current"
    assert cur_p["runs"][0]["status"] == "active"
    assert cur_p["runs"][0]["active_phase"] == "drying"

    explicit_p = await async_build_growbox_export(
        hass,
        entry,
        dual_state,
        run_selection="RUN-002",
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=now,
    )
    assert explicit_p["runs"][0]["status"] == "completed"
    assert explicit_p["runs"][0]["run_name"] == "Harvested Run"

    # "all" merges post-harvest media into the MOST RECENT matching archive without duplicating.
    all_p = await async_build_growbox_export(
        hass,
        entry,
        dual_state,
        run_selection=RUN_SELECTION_ALL,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=now,
    )
    assert len(all_p["runs"]) == 2
    assert all_p["runs"][0]["snapshots"] == []
    assert [s["file_path"] for s in all_p["runs"][1]["snapshots"]] == [
        "snapshots/select_tent/run_002/flower.jpg",
        "snapshots/select_tent/run_002/dry.jpg",
    ]
    assert [j["entry_id"] for j in all_p["runs"][1]["journal"]] == ["j_arch", "j_dry"]

    # "all" with include_journal_and_media=False skips merging media cleanly.
    all_no_media = await async_build_growbox_export(
        hass,
        entry,
        dual_state,
        run_selection=RUN_SELECTION_ALL,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        include_journal_and_media=False,
        now_utc=now,
    )
    assert len(all_no_media["runs"]) == 2
    assert all_no_media["runs"][1]["snapshots"] == []
    assert all_no_media["runs"][1]["journal"] == []

    # When current_run_id does not match archive, "all" appends the active run.
    dual_state.run_counter = 3
    all_disjoint = await async_build_growbox_export(
        hass,
        entry,
        dual_state,
        run_selection=RUN_SELECTION_ALL,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=now,
    )
    assert [r["status"] for r in all_disjoint["runs"]] == ["completed", "completed", "active"]
    assert all_disjoint["runs"][2]["run_id"] == "run-003"


async def test_active_and_archived_run_serialization_schema_and_numeric_hygiene(
    hass: HomeAssistant,
) -> None:
    """Validate active & archived serialization edge cases against grow-report.v1.schema.json."""
    schema = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    overflow_tz = timezone(timedelta(hours=-5))
    overflow_dt = datetime(9999, 12, 31, 23, 59, tzinfo=overflow_tz)
    t0_naive = datetime(2026, 7, 1, 6, 0)
    now_naive = datetime(2026, 7, 15, 12, 0)

    entry = make_growbox_entry(
        name="Hygiene Tent",
        entry_id="entry_hyg_1",
        genetics_type="invalid_genetics",
        options={CONF_ELECTRICITY_PRICE_PER_KWH: -1.5},
    )
    entry.add_to_hass(hass)

    # 1) Active run with invalid tariff, naive timestamps, empty phase history, noisy role energy.
    active_state = StoredGrowboxState(
        run_counter=0,
        active_phase=GrowthPhase.LATE_FLOWER,
        operating_mode=OperatingMode.AUTOPILOT,
        current_run_metadata=RunMetadata(
            run_name="Hygiene Active",
            genetics_type=" AUTOFLOWER ",
            plant_count=0,
            dry_yield_grams=float("nan"),
            expected_harvest_day=999,
        ),
        counters=PersistentCounters(
            run_started_at=t0_naive,
            phase_started_at=t0_naive,
            energy=EnergyCounters(
                energy_kwh_current_run=100.0,
                phase_energy_kwh=20.0,
                role_energy_kwh=(
                    ("  ", 5.0),
                    ("zero_role", 0.0),
                    ("tiny_role", 0.00001),
                    ("nan_role", float("nan")),
                    ("bool_role", cast(float, True)),
                    ("grow_light", 80.12346),
                ),
            ),
        ),
    )

    payload_active = await async_build_growbox_export(
        hass,
        entry,
        active_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=now_naive,
    )
    _validate_against_schema(payload_active, schema, root=schema)
    _assert_payload_matches_typeddicts(payload_active)

    assert payload_active["exported_at"] == "2026-07-15T12:00:00+00:00"
    assert payload_active["growbox"]["genetics_type"] == "photoperiod"
    run_active = payload_active["runs"][0]
    assert run_active["run_id"] == "run-001"
    assert run_active["run_number"] == 1
    assert run_active["genetics_type"] == "autoflower"
    assert run_active["started_at"] == "2026-07-01T06:00:00+00:00"
    assert run_active["plant_count"] is None
    assert run_active["dry_yield_grams"] is None
    assert run_active["yield_grams_per_kwh"] is None
    assert "expected_harvest_day" not in run_active
    # Negative option fell back to DEFAULT_ELECTRICITY_PRICE_PER_KWH.
    assert run_active["electricity_price_per_kwh"] == DEFAULT_ELECTRICITY_PRICE_PER_KWH
    assert run_active["estimated_cost"] == round(100.0 * DEFAULT_ELECTRICITY_PRICE_PER_KWH, 2)
    assert run_active["role_energy_kwh"] == {"grow_light": 80.1235}
    assert len(run_active["phase_history"]) == 1
    assert run_active["phase_history"][0]["energy_kwh"] == 20.0

    # Overflowing now_utc falls back to dt_util.utcnow(); overflowing phase_started_at skips synthesis;
    # energy * price overflow produces estimated_cost=None; all-invalid role_energy_kwh omitted.
    overflow_state = StoredGrowboxState(
        run_counter=2,
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(
            run_started_at=datetime(2026, 7, 1, 0, 0, tzinfo=UTC),
            phase_started_at=overflow_dt,
            energy=EnergyCounters(
                energy_kwh_current_run=1e308,
                role_energy_kwh=(("grow_light", 0.0),),
            ),
        ),
    )
    overflow_run = _build_current_run_dict(
        entry=entry,
        state=overflow_state,
        now=datetime(2026, 7, 5, 0, 0, tzinfo=UTC),
        price_per_kwh=10.0,
        currency="EUR",
    )
    assert overflow_run["estimated_cost"] is None
    assert overflow_run["phase_history"] == []
    assert "role_energy_kwh" not in overflow_run

    fallback_now_payload = await async_build_growbox_export(
        hass,
        entry,
        active_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=overflow_dt,
    )
    assert datetime.fromisoformat(fallback_now_payload["exported_at"]).tzinfo is not None

    # 2) Archived run with corrupt/edge fields sanitizes cleanly and passes schema validation.
    archived_corrupt = LastRunSummary(
        finished_at=datetime(2026, 7, 10, 12, 0, tzinfo=UTC),
        started_at=datetime(2026, 6, 1, 12, 0, tzinfo=UTC),
        total_days=-5,
        flower_days=cast(int, True),
        total_energy_kwh=float("nan"),
        average_stability_score=140.0,
        run_id="   ",
        run_number=0,
        metadata=RunMetadata(
            genetics_type="bogus",
            plant_count=3,
            dry_yield_grams=150.0,
            expected_harvest_day=65,
        ),
        electricity_price_per_kwh=-0.0,
        estimated_cost=-10.0,
        currency="   ",
        drying_days=-2,
        drying_energy_kwh=float("inf"),
        phase_history=(
            PhaseRecord(
                phase=GrowthPhase.EARLY_VEG.value,
                started_at=datetime(2026, 6, 1, 12, 0, tzinfo=UTC),
                ended_at=datetime(2026, 6, 20, 12, 0, tzinfo=UTC),
                duration_days=0,
            ),
        ),
        timelapse_paths=((" ", " "), ("camera.top", "  snapshots/t/run_001/timelapse.gif  ")),
    )
    archived_dict = _archived_run_to_dict(archived_corrupt, currency="USD")
    assert archived_dict["run_id"] == "run-001"
    assert archived_dict["run_number"] == 1
    assert archived_dict["genetics_type"] is None
    assert archived_dict["plant_count"] == 3
    assert archived_dict["expected_harvest_day"] == 65
    assert archived_dict["total_days"] == 0
    assert archived_dict["flower_days"] == 0
    assert archived_dict["drying_days"] == 0
    _assert_positive_zero(archived_dict["total_energy_kwh"])
    assert archived_dict["yield_grams_per_kwh"] is None
    _assert_positive_zero(archived_dict["electricity_price_per_kwh"])
    assert archived_dict["estimated_cost"] is None
    assert archived_dict["currency"] == "USD"
    assert archived_dict["drying_energy_kwh"] is None
    assert archived_dict["average_stability_score"] == 100.0
    assert archived_dict["phase_history"][0]["duration_days"] == 20
    assert archived_dict["timelapse_paths"] == {
        "camera.top": "snapshots/t/run_001/timelapse.gif",
    }

    # Blank-only timelapse_paths omits key; non-finite stability yields None.
    archived_empty_tl = LastRunSummary(
        finished_at=datetime(2026, 7, 10, 12, 0, tzinfo=UTC),
        total_days=10,
        flower_days=0,
        total_energy_kwh=25.0,
        average_stability_score=float("nan"),
        timelapse_paths=(("", ""),),
    )
    empty_tl_dict = _archived_run_to_dict(archived_empty_tl, currency="EUR")
    assert "timelapse_paths" not in empty_tl_dict
    assert empty_tl_dict["average_stability_score"] is None

    # Full payload containing archived_corrupt validates cleanly against grow-report.v1.schema.json.
    arch_state = StoredGrowboxState(run_history=[archived_corrupt])
    arch_payload = await async_build_growbox_export(
        hass,
        entry,
        arch_state,
        run_selection=RUN_SELECTION_LATEST,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=datetime(2026, 7, 12, 0, 0, tzinfo=UTC),
    )
    _validate_against_schema(arch_payload, schema, root=schema)
    _assert_payload_matches_typeddicts(arch_payload)


async def test_statistics_windows_warnings_advisor_overrides_and_skip_paths(
    hass: HomeAssistant,
) -> None:
    """Verify stats window bounds, Recorder query orchestration, and advisor overrides."""
    t0 = datetime(2026, 7, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(days=10)
    t2 = t0 + timedelta(days=15)
    t_early = t0 + timedelta(days=5)

    # _resolve_run_stats_window edge cases.
    assert _resolve_run_stats_window(cast(ExportRun, {"started_at": None}), now=t2) is None
    assert (
        _resolve_run_stats_window(
            cast(ExportRun, {"started_at": "9999-12-31T23:59:59-05:00"}), now=t2
        )
        is None
    )
    assert (
        _resolve_run_stats_window(
            cast(ExportRun, {"started_at": t2.isoformat(), "finished_at": t1.isoformat()}),
            now=t2,
        )
        is None
    )
    # Both finished_at and drying_finished_at -> max(finished_at, drying_finished_at).
    assert _resolve_run_stats_window(
        cast(
            ExportRun,
            {
                "started_at": t0.isoformat(),
                "finished_at": t1.isoformat(),
                "drying_finished_at": t_early.isoformat(),
            },
        ),
        now=t2,
    ) == (t0, t1)
    assert _resolve_run_stats_window(
        cast(
            ExportRun,
            {
                "started_at": t0.isoformat(),
                "finished_at": t1.isoformat(),
                "drying_finished_at": t2.isoformat(),
            },
        ),
        now=t2,
    ) == (t0, t2)
    # Only drying_finished_at or active fallback to now.
    assert _resolve_run_stats_window(
        cast(
            ExportRun,
            {"started_at": t0.isoformat(), "drying_finished_at": t1.isoformat()},
        ),
        now=t2,
    ) == (t0, t1)
    assert _resolve_run_stats_window(
        cast(ExportRun, {"started_at": t0.isoformat()}),
        now=t2,
    ) == (t0, t2)

    entry = make_growbox_entry(name="Stats Orch Tent", entry_id="entry_stats_1")
    entry.add_to_hass(hass)

    # 1) include_statistics=False never calls _discover_metric_entities.
    state = StoredGrowboxState(
        active_phase=GrowthPhase.SEEDLING,
        counters=PersistentCounters(run_started_at=t0, phase_started_at=t0),
    )
    with patch(
        "custom_components.kraut_control.runs.export.builder._discover_metric_entities",
        side_effect=AssertionError("must not discover entities when include_statistics=False"),
    ):
        no_stats = await async_build_growbox_export(
            hass,
            entry,
            state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=False,
            include_timelapse=False,
            include_setup_advisor=False,
            now_utc=t1,
        )
    assert no_stats["statistics_available"] is False
    assert "statistics_warning" not in no_stats

    # 2) Multi-run query: one invalid window skipped, one valid window returns mixed coverage_pct.
    arch_no_start = LastRunSummary(
        finished_at=t1,
        started_at=None,
        total_days=10,
        flower_days=0,
        total_energy_kwh=10.0,
        run_id="run-001",
        run_number=1,
    )
    multi_state = StoredGrowboxState(
        run_counter=2,
        active_phase=GrowthPhase.EARLY_FLOWER,
        run_history=[arch_no_start],
        counters=PersistentCounters(run_started_at=t0, phase_started_at=t0),
    )
    fake_stats: dict[str, Any] = {
        "canopy_temperature": {
            "entity_id": "sensor.t",
            "unit": "°C",
            "samples": 10,
            "min": 21.0,
            "mean": 24.0,
            "max": 26.0,
            "total_change": None,
            "coverage_pct": 85.0,
            "daily": [],
        },
        "canopy_humidity": {
            "entity_id": "sensor.h",
            "unit": "%",
            "samples": 10,
            "min": 45.0,
            "mean": 52.0,
            "max": 60.0,
            "total_change": None,
            # Omit coverage_pct to exercise non-finite/missing guard.
            "daily": [],
        },
    }
    mock_query = AsyncMock(return_value=(True, fake_stats))
    with (
        patch(
            "custom_components.kraut_control.runs.export.builder._discover_metric_entities",
            return_value={"canopy_temperature": "sensor.t", "canopy_humidity": "sensor.h"},
        ),
        patch(
            "custom_components.kraut_control.runs.export.builder._async_query_period_statistics",
            mock_query,
        ),
    ):
        multi_payload = await async_build_growbox_export(
            hass,
            entry,
            multi_state,
            run_selection=RUN_SELECTION_ALL,
            include_statistics=True,
            statistics_resolution=cast(Any, " HOUR "),
            include_timelapse=False,
            now_utc=datetime(2026, 7, 11, 0, 0),  # naive -> UTC
            advisor_counters_override=PersistentCounters(
                unmet_demand=UnmetDemandCounters(observed_hours=120.0, unmet_dehumidify_hours=40.0),
                role_load=(
                    ("exhaust_fan", RoleLoadCounters(demand_hours=100.0, saturated_hours=70.0)),
                ),
                action_hints=ActionHintState(counts=(("check_filter", 5),)),
            ),
            advisor_phase_override=GrowthPhase.LATE_FLOWER,
        )

    assert mock_query.await_count == 1
    assert multi_payload["statistics_resolution"] == STATISTICS_RESOLUTION_HOUR
    assert multi_payload["statistics_available"] is True
    assert "statistics_warning" not in multi_payload
    assert multi_payload["runs"][0]["statistics"] == {}
    assert set(multi_payload["runs"][1]["statistics"]) == {
        "canopy_temperature",
        "canopy_humidity",
    }
    assert multi_payload["setup_advisor"]["active_phase"] == GrowthPhase.LATE_FLOWER.value
    assert multi_payload["setup_advisor"]["observed_hours"] == 120.0

    # 3) Empty metric entities -> warning; empty stats from Recorder -> warning; default now_utc & advisor.
    with patch(
        "custom_components.kraut_control.runs.export.builder._discover_metric_entities",
        return_value={},
    ):
        no_metrics_payload = await async_build_growbox_export(
            hass,
            entry,
            state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            include_timelapse=False,
            include_setup_advisor=True,
            now_utc=None,
        )
    assert no_metrics_payload["statistics_available"] is False
    assert "No KrautControl telemetry sensors" in str(no_metrics_payload.get("statistics_warning"))
    assert no_metrics_payload["setup_advisor"]["active_phase"] == GrowthPhase.SEEDLING.value

    with (
        patch(
            "custom_components.kraut_control.runs.export.builder._discover_metric_entities",
            return_value={"canopy_temperature": "sensor.t"},
        ),
        patch(
            "custom_components.kraut_control.runs.export.builder._async_query_period_statistics",
            new=AsyncMock(return_value=(True, {})),
        ),
    ):
        empty_stats_payload = await async_build_growbox_export(
            hass,
            entry,
            state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=True,
            include_timelapse=False,
            include_setup_advisor=False,
            now_utc=t1,
        )
    assert empty_stats_payload["statistics_available"] is False
    assert "excluded from Recorder" in str(empty_stats_payload.get("statistics_warning"))
    assert empty_stats_payload["runs"][0]["statistics"] == {}


async def test_async_attach_export_timelapses_and_opt_out_behavior(
    hass: HomeAssistant,
) -> None:
    """Exercise every branch of ``async_attach_export_timelapses`` and ``include_timelapse``."""
    cam_top = ConfiguredCamera(
        entity_id="camera.top",
        label="Top",
        slug="camera_top",
        is_primary=True,
    )
    cam_side = ConfiguredCamera(
        entity_id="camera.side",
        label="Side",
        slug="camera_side",
        is_primary=False,
    )

    def _snap(path: str, cam_id: str | None = None, source: str = "camera") -> ExportSnapshot:
        return {
            "captured_at": "2026-07-01T12:00:00+00:00",
            "file_path": path,
            "run_day": 1,
            "phase": "early_veg",
            "phase_day": 1,
            "slot_key": None,
            "canopy_temp_c": None,
            "canopy_rh_pct": None,
            "leaf_vpd_kpa": None,
            "camera_id": cam_id,
            "source": "upload" if source == "upload" else "camera",
        }

    # 1) timelapse_enabled=False strips existing timelapse_paths and returns False.
    run_disabled = cast(
        ExportRun,
        {
            "run_id": "run-001",
            "snapshots": [],
            "timelapse_paths": {"camera.top": "snapshots/t/run_001/timelapse.gif"},
        },
    )
    assert (
        await async_attach_export_timelapses(
            hass,
            growbox_name="TL Tent",
            selected_runs=[run_disabled],
            timelapse_enabled=False,
        )
        is False
    )
    assert "timelapse_paths" not in run_disabled

    # 2) ensure_fresh=True: skips <2 camera groups, handles primary=None key, rebuild & failure.
    run_fresh_multi = cast(
        ExportRun,
        {
            "run_id": "run-002",
            "snapshots": [
                _snap("snapshots/t/run_002/top1.jpg", "camera.top"),
                _snap("snapshots/t/run_002/top2.jpg", "camera.top"),
                _snap("snapshots/t/run_002/side1.jpg", "camera.side"),  # only 1 frame -> skipped
            ],
        },
    )
    run_fresh_fail = cast(
        ExportRun,
        {
            "run_id": "   ",  # blank -> "run" fallback
            "snapshots": [
                _snap("snapshots/t/run/legacy1.jpg", None),
                _snap("snapshots/t/run/legacy2.jpg", None),
            ],
            "timelapse_paths": {"primary": "snapshots/t/run/stale.gif"},
        },
    )

    async def _fake_ensure(
        _hass: HomeAssistant,
        *,
        growbox_name: str,
        run_id: str,
        snapshot_rel_paths: object,
        output_rel_path: str,
    ) -> tuple[str | None, bool]:
        del growbox_name, snapshot_rel_paths
        if run_id == "run-002":
            return output_rel_path, True
        return None, False

    with patch(
        "custom_components.kraut_control.runs.export.builder.async_ensure_run_timelapse",
        side_effect=_fake_ensure,
    ):
        rebuilt = await async_attach_export_timelapses(
            hass,
            growbox_name="TL Tent",
            selected_runs=[run_fresh_multi, run_fresh_fail],
            configured_cameras=(cam_top, cam_side),
            ensure_fresh=True,
            timelapse_enabled=True,
        )

    assert rebuilt is True
    assert run_fresh_multi["timelapse_paths"] == {
        "camera.top": "snapshots/tl_tent/run_002/timelapse.gif",
    }
    assert "timelapse_paths" not in run_fresh_fail

    # ensure_fresh=True with legacy camera_id=None maps to "primary" key when succeeded.
    run_legacy_ok = cast(
        ExportRun,
        {
            "run_id": "run-003",
            "snapshots": [
                _snap("snapshots/t/run_003/a.jpg", None),
                _snap("snapshots/t/run_003/b.jpg", None),
            ],
        },
    )
    with patch(
        "custom_components.kraut_control.runs.export.builder.async_ensure_run_timelapse",
        new=AsyncMock(return_value=("snapshots/tl_tent/run_003/timelapse.gif", False)),
    ):
        rebuilt_legacy = await async_attach_export_timelapses(
            hass,
            growbox_name="TL Tent",
            selected_runs=[run_legacy_ok],
            ensure_fresh=True,
            timelapse_enabled=True,
        )
    assert rebuilt_legacy is False
    assert run_legacy_ok["timelapse_paths"] == {
        "primary": "snapshots/tl_tent/run_003/timelapse.gif",
    }

    # 3) ensure_fresh=False: malformed snapshots, upload-only skip, non-mapping existing_map, empty return.
    run_bad_snaps = cast(ExportRun, {"run_id": "run-004", "snapshots": "not-a-list"})
    run_uploads_only = cast(
        ExportRun,
        {
            "run_id": "run-005",
            "snapshots": [
                _snap("snapshots/t/run_005/u1.jpg", None, source="upload"),
                _snap("snapshots/t/run_005/u2.jpg", None, source="upload"),
            ],
        },
    )
    run_gen_ok = cast(
        ExportRun,
        {
            "run_id": "run-006",
            "snapshots": [
                _snap("snapshots/t/run_006/c1.jpg", "camera.top"),
                _snap("snapshots/t/run_006/c2.jpg", "camera.top"),
            ],
            "timelapse_paths": "not-a-mapping",
        },
    )
    run_gen_empty = cast(
        ExportRun,
        {
            "run_id": "run-007",
            "snapshots": [
                _snap("snapshots/t/run_007/c1.jpg", "camera.top"),
                _snap("snapshots/t/run_007/c2.jpg", "camera.top"),
            ],
        },
    )

    async def _fake_gen_by_cam(
        _hass: HomeAssistant,
        *,
        growbox_name: str,
        run_id: str,
        camera_groups: object,
        existing_map: object,
    ) -> dict[str, str]:
        del growbox_name, camera_groups
        assert existing_map is None
        if run_id == "run-006":
            return {"camera.top": "snapshots/tl_tent/run_006/timelapse.gif"}
        return {}

    with patch(
        "custom_components.kraut_control.runs.export.builder.async_generate_run_timelapses_by_camera",
        side_effect=_fake_gen_by_cam,
    ) as mock_gen:
        rebuilt_gen = await async_attach_export_timelapses(
            hass,
            growbox_name="TL Tent",
            selected_runs=[run_bad_snaps, run_uploads_only, run_gen_ok, run_gen_empty],
            configured_cameras=(cam_top,),
            ensure_fresh=False,
            timelapse_enabled=True,
        )

    assert rebuilt_gen is False
    assert mock_gen.await_count == 2
    assert run_gen_ok["timelapse_paths"] == {
        "camera.top": "snapshots/tl_tent/run_006/timelapse.gif",
    }
    assert "timelapse_paths" not in run_gen_empty

    # 4) async_build_growbox_export include_timelapse matrix with CONF_CAMERA_TIMELAPSE_GIF opt-out.
    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    archived = LastRunSummary(
        finished_at=t0 + timedelta(days=5),
        started_at=t0,
        total_days=6,
        flower_days=0,
        total_energy_kwh=12.0,
        run_id="run-001",
        timelapse_paths=(("camera.top", "snapshots/opt_tent/run_001/timelapse.gif"),),
        journal=(
            _make_journal_photo_entry(
                entry_id="p1", ts=t0, file_path="snapshots/opt_tent/run_001/a.jpg"
            ),
            _make_journal_photo_entry(
                entry_id="p2",
                ts=t0 + timedelta(hours=1),
                file_path="snapshots/opt_tent/run_001/b.jpg",
            ),
        ),
    )
    opt_state = StoredGrowboxState(run_history=[archived])
    entry_opt_off = make_growbox_entry(
        name="Opt Tent",
        entry_id="entry_opt_off",
        options={CONF_CAMERA_TIMELAPSE_GIF: False},
    )
    entry_opt_off.add_to_hass(hass)

    # include_timelapse=None respects CONF_CAMERA_TIMELAPSE_GIF=False (strips stale paths).
    with patch(
        "custom_components.kraut_control.runs.export.builder.async_generate_run_timelapses_by_camera",
        side_effect=AssertionError("must not build timelapse when opted out"),
    ):
        opt_off_payload = await async_build_growbox_export(
            hass,
            entry_opt_off,
            opt_state,
            run_selection=RUN_SELECTION_LATEST,
            include_statistics=False,
            include_timelapse=None,
            include_setup_advisor=False,
            now_utc=t0 + timedelta(days=6),
        )
    assert "timelapse_paths" not in opt_off_payload["runs"][0]

    # include_timelapse=False skips attachment without stripping persisted archived paths.
    preserved_payload = await async_build_growbox_export(
        hass,
        entry_opt_off,
        opt_state,
        run_selection=RUN_SELECTION_LATEST,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=t0 + timedelta(days=6),
    )
    assert preserved_payload["runs"][0]["timelapse_paths"] == {
        "camera.top": "snapshots/opt_tent/run_001/timelapse.gif",
    }

    # include_timelapse=True explicitly builds even when CONF_CAMERA_TIMELAPSE_GIF=False.
    with patch(
        "custom_components.kraut_control.runs.export.builder.async_generate_run_timelapses_by_camera",
        new=AsyncMock(return_value={"camera.tent": "snapshots/opt_tent/run_001/timelapse.gif"}),
    ) as mock_force:
        forced_payload = await async_build_growbox_export(
            hass,
            entry_opt_off,
            opt_state,
            run_selection=RUN_SELECTION_LATEST,
            include_statistics=False,
            include_timelapse=True,
            include_setup_advisor=False,
            now_utc=t0 + timedelta(days=6),
        )
    assert mock_force.await_count == 1
    assert forced_payload["runs"][0]["timelapse_paths"] == {
        "camera.tent": "snapshots/opt_tent/run_001/timelapse.gif",
    }

    # include_timelapse=None with CONF_CAMERA_TIMELAPSE_GIF=True (default) attaches timelapses.
    entry_opt_on = make_growbox_entry(
        name="Opt On Tent",
        entry_id="entry_opt_on",
        options={CONF_CAMERA_TIMELAPSE_GIF: True},
    )
    entry_opt_on.add_to_hass(hass)
    with patch(
        "custom_components.kraut_control.runs.export.builder.async_generate_run_timelapses_by_camera",
        new=AsyncMock(return_value={"camera.tent": "snapshots/opt_on_tent/run_001/timelapse.gif"}),
    ) as mock_default_on:
        opt_on_payload = await async_build_growbox_export(
            hass,
            entry_opt_on,
            opt_state,
            run_selection=RUN_SELECTION_LATEST,
            include_statistics=False,
            include_timelapse=None,
            include_setup_advisor=False,
            now_utc=t0 + timedelta(days=6),
        )
    assert mock_default_on.await_count == 1
    assert opt_on_payload["runs"][0]["timelapse_paths"] == {
        "camera.tent": "snapshots/opt_on_tent/run_001/timelapse.gif",
    }


async def test_export_current_during_post_harvest_merges_archived_and_drying_frames(
    hass: HomeAssistant,
) -> None:
    """Exporting run_selection='current' in Drying/Curing merges archived + post-harvest frames."""
    t0 = datetime(2026, 7, 1, 10, 0, tzinfo=UTC)
    entry = make_growbox_entry(
        name="Drying Export Tent",
        entry_id="entry_drying_export",
        options={CONF_CAMERA_TIMELAPSE_GIF: True},
    )
    entry.add_to_hass(hass)

    archived_run = LastRunSummary(
        finished_at=t0 + timedelta(days=50),
        started_at=t0,
        total_days=51,
        flower_days=30,
        total_energy_kwh=95.0,
        run_id="run-001",
        run_number=1,
        metadata=RunMetadata(run_name="Harvest 1"),
        timelapse_paths=(("camera.tent", "snapshots/drying_export_tent/run_001/timelapse.gif"),),
        journal=(
            _make_journal_photo_entry(
                entry_id="cult_1",
                ts=t0 + timedelta(days=10),
                file_path="snapshots/drying_export_tent/run_001/cult_1.jpg",
            ),
            _make_journal_photo_entry(
                entry_id="cult_2",
                ts=t0 + timedelta(days=40),
                file_path="snapshots/drying_export_tent/run_001/cult_2.jpg",
            ),
        ),
    )
    state = StoredGrowboxState(
        run_counter=1,
        active_phase=GrowthPhase.DRYING,
        counters=PersistentCounters(
            run_started_at=t0 + timedelta(days=50),
            phase_started_at=t0 + timedelta(days=50),
        ),
        run_history=[archived_run],
        current_run_journal=[
            _make_journal_photo_entry(
                entry_id="dry_1",
                ts=t0 + timedelta(days=52),
                file_path="snapshots/drying_export_tent/run_001/dry_1.jpg",
                phase=GrowthPhase.DRYING.value,
            ),
            _make_journal_photo_entry(
                entry_id="dry_2",
                ts=t0 + timedelta(days=54),
                file_path="snapshots/drying_export_tent/run_001/dry_2.jpg",
                phase=GrowthPhase.DRYING.value,
            ),
        ],
    )

    seen_camera_groups: list[list[str]] = []

    async def _capture_groups(
        _hass: HomeAssistant,
        *,
        growbox_name: str,
        run_id: str,
        camera_groups: Any,
        existing_map: Any = None,
    ) -> dict[str, str]:
        del growbox_name, run_id, existing_map
        for _cam_id, _is_primary, frames in camera_groups:
            seen_camera_groups.append([f.rel_path for f in frames])
        return {"camera.tent": "snapshots/drying_export_tent/run_001/timelapse.gif"}

    with patch(
        "custom_components.kraut_control.runs.export.builder.async_generate_run_timelapses_by_camera",
        side_effect=_capture_groups,
    ):
        payload = await async_build_growbox_export(
            hass,
            entry,
            state,
            run_selection=RUN_SELECTION_CURRENT,
            include_statistics=False,
            include_timelapse=True,
            include_setup_advisor=False,
            now_utc=t0 + timedelta(days=55),
        )

    assert len(payload["runs"]) == 1
    run_out = payload["runs"][0]
    assert run_out["status"] == "active"
    assert run_out["active_phase"] == "drying"
    expected_paths = [
        "snapshots/drying_export_tent/run_001/cult_1.jpg",
        "snapshots/drying_export_tent/run_001/cult_2.jpg",
        "snapshots/drying_export_tent/run_001/dry_1.jpg",
        "snapshots/drying_export_tent/run_001/dry_2.jpg",
    ]
    assert [s["file_path"] for s in run_out["snapshots"]] == expected_paths
    assert [j["entry_id"] for j in run_out["journal"]] == ["cult_1", "cult_2", "dry_1", "dry_2"]
    assert seen_camera_groups == [expected_paths]


async def test_export_mother_run_lineage_cuttings_and_schema_validation(
    hass: HomeAssistant,
) -> None:
    """Mother mode, lineage fields, and cuttings totals export cleanly and pass schema validation."""
    t0 = datetime(2026, 8, 1, 10, 0, tzinfo=UTC)
    schema = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    entry = make_growbox_entry(name="Mother Tent")
    state = StoredGrowboxState(
        active_phase=GrowthPhase.PROPAGATION,
        counters=PersistentCounters(run_started_at=t0, phase_started_at=t0),
        current_run_metadata=RunMetadata(
            run_name="Mother #1",
            cultivar="Alpine Kraut",
            run_type=RunType.MOTHER.value,
            source_mother_entry_id="mom_entry_1",
            source_mother_run_id="run-001",
            source_mother_label="Original Mother",
        ),
        current_run_phase_history=[PhaseRecord(phase=GrowthPhase.PROPAGATION.value, started_at=t0)],
        current_run_journal=[
            RunJournalEntry(
                entry_id="cut-1",
                timestamp_utc=t0 + timedelta(days=5),
                run_day=5,
                phase=GrowthPhase.PROPAGATION.value,
                phase_day=5,
                tags=("cuttings",),
                content="First batch of clones",
                cuttings_count=10,
            ),
            RunJournalEntry(
                entry_id="cut-2",
                timestamp_utc=t0 + timedelta(days=12),
                run_day=12,
                phase=GrowthPhase.PROPAGATION.value,
                phase_day=12,
                tags=("cuttings",),
                content="Second batch",
                cuttings_count=6,
            ),
        ],
    )

    payload = await async_build_growbox_export(
        hass,
        entry,
        state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        include_setup_advisor=False,
        now_utc=t0 + timedelta(days=15),
    )
    run_out = payload["runs"][0]
    assert run_out["run_type"] == "mother"
    assert run_out["source_mother_entry_id"] == "mom_entry_1"
    assert run_out["source_mother_run_id"] == "run-001"
    assert run_out["source_mother_label"] == "Original Mother"
    assert run_out["total_cuttings_taken"] == 16
    assert run_out["journal"][0]["cuttings_count"] == 10
    assert run_out["journal"][1]["cuttings_count"] == 6
    _validate_against_schema(payload, schema, root=schema)
    _assert_payload_matches_typeddicts(payload)

    # Post-harvest journal merge recalculates total_cuttings_taken when extra cuttings entries merge.
    archived_copy: ExportRun = cast(ExportRun, {**run_out, "journal": [run_out["journal"][0]]})
    archived_copy["total_cuttings_taken"] = 10
    extra_copy: ExportRun = cast(ExportRun, {**run_out, "journal": [run_out["journal"][1]]})
    _merge_post_harvest_export_media(archived_copy, extra_copy)
    assert archived_copy["total_cuttings_taken"] == 16
