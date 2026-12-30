"""Tests for RunMetadata, journal CRUD, snapshot deletion, 4x/day slots, and ZIP export."""

from __future__ import annotations

import asyncio
import io
import json
import os
import zipfile
from collections.abc import Callable, Sequence
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from typing import cast
from unittest.mock import AsyncMock, MagicMock, patch

import probatio as vol
import pytest
from aiohttp import web
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import Event, HomeAssistant, State, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.coercion import opt_float
from custom_components.kraut_control.const import (
    CONF_AUTO_EXPORT_FORMAT,
    CONF_GENETICS_TYPE,
    CONF_TENT_CAMERAS,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DOMAIN,
    EVENT_KRAUT_CONTROL_ACTIVITY,
    EXPORT_DIR_NAME,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_TRICHOME_CHECK,
    MAX_AI_CHECK_ENTRIES_PER_RUN,
    MAX_JOURNAL_CONTENT_LENGTH,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    MAX_JOURNAL_SNAPSHOT_PATHS,
    MAX_JOURNAL_TITLE_LENGTH,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_DELETE_JOURNAL_ENTRY,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
)
from custom_components.kraut_control.engine.models import (
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    OperatingMode,
)
from custom_components.kraut_control.engine.photoperiod import evaluate_photoperiod_window
from custom_components.kraut_control.flows import build_options_tuning_schema
from custom_components.kraut_control.frontend import (
    KrautControlExportZipView,
    KrautControlSnapshotView,
    build_journal_response,
)
from custom_components.kraut_control.frontend.export_zip_view import (
    _STREAM_CHUNK_BYTES,
    _build_media_archive_plan,
    _write_export_zip_to_tempfile,
    cleanup_stale_export_temp_files,
)
from custom_components.kraut_control.frontend.snapshots_view import (
    _etag_matches,
    collect_entry_allowed_snapshot_paths,
)
from custom_components.kraut_control.frontend.widgets import build_light_cycle_response
from custom_components.kraut_control.frontend.widgets.journal import (
    _serialize_timeline_items,
    _snapshot_api_url,
    resolve_active_timelapse_rel_paths,
)
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    PhaseRecord,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
    bound_run_journal,
    compute_yield_grams_per_kwh,
    normalize_journal_content,
    normalize_journal_title,
)
from custom_components.kraut_control.runs.export import (
    RUN_SELECTION_CURRENT,
    async_build_growbox_export,
    format_export_markdown,
)
from custom_components.kraut_control.runs.journal import (
    _pick_closest_history_value,
    _pick_closest_stat_mean,
    async_backfill_climate_context,
    parse_journal_timestamp,
)
from custom_components.kraut_control.runs.journal_service import (
    _coerce_tags,
    _index_run_media_by_path,
    _normalize_ai_metadata,
    _normalize_container_ids,
    _normalize_explicit_snapshot_args,
    _parse_trichome_reading,
    _recompute_curing_last_burped,
    _resolve_initial_tags,
    _validate_and_resolve_media_paths,
)
from custom_components.kraut_control.runs.lifecycle import (
    UNSET,
    apply_update_run_metadata,
    async_maybe_auto_export,
    resolve_run_context_for_timestamp,
)
from custom_components.kraut_control.runs.snapshot_service import (
    find_persisted_archived_timelapse,
    update_archived_timelapse_fields,
)
from custom_components.kraut_control.runs.snapshots import (
    async_generate_run_timelapse,
    async_save_uploaded_journal_photo,
    delete_snapshot_file_safe,
    select_due_snapshot_slot,
    timelapse_rel_path_for_run,
    unique_run_media,
)

from ._helpers import (
    CaptureStreamRequest,
    invoke_zip_view,
    make_growbox_entry,
    make_jpeg_bytes,
    patch_camera_fetch,
    setup_journal_tent,
    status_entity_id,
)


def _as_web_request(req: CaptureStreamRequest) -> web.Request:
    """Adapt ``CaptureStreamRequest`` to ``web.Request`` for in-memory aiohttp view calls."""
    return cast(web.Request, req)


async def _get_snapshot(
    hass: HomeAssistant,
    entry_id: str,
    file_path: str,
    *,
    if_none_match: str | None = None,
) -> web.StreamResponse:
    """Invoke ``KrautControlSnapshotView.get`` in memory with optional ``If-None-Match``."""
    req = CaptureStreamRequest(hass)
    if if_none_match is not None:
        req.headers["If-None-Match"] = if_none_match
    return await KrautControlSnapshotView().get(_as_web_request(req), entry_id, file_path)


def _require_nested_dict(resp: object, key: str = "entry") -> dict[str, object]:
    """Assert a service response is a dict containing a dict at ``key`` and return it."""
    assert isinstance(resp, dict)
    nested = resp[key]
    assert isinstance(nested, dict)
    return cast(dict[str, object], nested)


def test_store_run_metadata_roundtrip_and_yield_efficiency() -> None:
    """Verify RunMetadata roundtrip, g/kWh calculation, and archived-run update sync."""
    assert compute_yield_grams_per_kwh(180.0, 120.0) == 1.5
    assert compute_yield_grams_per_kwh(None, 120.0) is None
    assert compute_yield_grams_per_kwh(180.0, 0.0) is None
    assert compute_yield_grams_per_kwh(0.0, 100.0) is None
    assert compute_yield_grams_per_kwh(float("nan"), 100.0) is None

    # Full RunMetadata roundtrip on active and archived runs
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    arch1 = LastRunSummary(
        finished_at=now - timedelta(days=30),
        total_days=80,
        flower_days=56,
        total_energy_kwh=100.0,
        run_id="run-001",
        run_number=1,
        metadata=RunMetadata(
            run_name="Winter Run",
            genetics_type="photoperiod",
            cultivar="Northern Lights #5",
            breeder="Sensi",
            plant_count=3,
            substrate_note="11 L Bio-Erde",
            dry_yield_grams=150.0,
        ),
    )
    arch2 = LastRunSummary(
        finished_at=now - timedelta(days=2),
        total_days=75,
        flower_days=50,
        total_energy_kwh=80.0,
        run_id="run-002",
        run_number=2,
        metadata=RunMetadata(run_name="Spring Run", genetics_type="autoflower"),
    )
    assert arch1.metadata.cultivar == "Northern Lights #5"
    assert arch1.yield_grams_per_kwh == 1.5

    state = StoredGrowboxState(
        run_counter=3,
        current_run_metadata=RunMetadata(
            run_name="Summer Run",
            cultivar="Amnesia",
            breeder="Dutch Passion",
            genetics_type="photoperiod",
            plant_count=2,
            substrate_note="15 L Living Soil",
            dry_yield_grams=None,
        ),
        run_history=[arch1, arch2],
    )
    reloaded = StoredGrowboxState.from_dict(state.to_dict())
    assert reloaded.current_run_metadata.cultivar == "Amnesia"
    assert reloaded.current_run_metadata.plant_count == 2
    assert reloaded.run_history[0].metadata.dry_yield_grams == 150.0
    assert reloaded.run_history[0].yield_grams_per_kwh == 1.5

    # Updating older archived run does NOT overwrite last_run_summary
    updated_arch1 = LastRunSummary(
        finished_at=arch1.finished_at,
        total_days=arch1.total_days,
        flower_days=arch1.flower_days,
        total_energy_kwh=arch1.total_energy_kwh,
        run_id="run-001",
        run_number=1,
        metadata=RunMetadata(run_name="Winter Run Edited", dry_yield_grams=165.0),
    )
    assert reloaded.update_archived_run(updated_arch1) is True
    assert reloaded.run_history[0].metadata.run_name == "Winter Run Edited"
    assert reloaded.last_run_summary is not None
    assert reloaded.last_run_summary.run_id == "run-002"

    # Updating latest archived run updates run_history[-1] (reflected by last_run_summary)
    updated_arch2 = LastRunSummary(
        finished_at=arch2.finished_at,
        total_days=arch2.total_days,
        flower_days=arch2.flower_days,
        total_energy_kwh=arch2.total_energy_kwh,
        run_id="run-002",
        run_number=2,
        metadata=RunMetadata(run_name="Spring Run Edited", dry_yield_grams=120.0),
    )
    assert reloaded.update_archived_run(updated_arch2) is True
    assert reloaded.run_history[-1].metadata.dry_yield_grams == 120.0
    assert reloaded.last_run_summary is not None
    assert reloaded.last_run_summary.metadata.dry_yield_grams == 120.0

    # update_archived_run matches by run_id and returns False when missing
    solo_state = StoredGrowboxState(run_history=[arch1])
    assert solo_state.update_archived_run(updated_arch1) is True
    assert len(solo_state.run_history) == 1
    assert solo_state.update_archived_run(updated_arch2) is False


def test_4x_per_day_snapshot_slots_photoperiod_overnight_and_24_0() -> None:
    """Verify 4x/day snapshot scheduling for both photoperiod (incl. overnight) and 24/0."""
    # 1) 24/0 continuous light: 4 clock windows
    win_24 = evaluate_photoperiod_window(
        time(2, 0),
        lights_on_time=time(6, 0),
        hours_on=24.0,
        lock_light_off=False,
    )
    captured_24: list[str] = []
    for hr, expected in (
        (2, "2026-12-15:slot_1"),
        (8, "2026-12-15:slot_2"),
        (14, "2026-12-15:slot_3"),
        (20, "2026-12-15:slot_4"),
    ):
        slot = select_due_snapshot_slot(
            snapshots_per_day=4,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_24,
            local_time=time(hr, 0),
            local_date="2026-12-15",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=captured_24,
            hours_on=24.0,
        )
        assert slot == expected
        captured_24.append(slot)
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=4,
                active_phase=GrowthPhase.EARLY_VEG,
                photoperiod=win_24,
                local_time=time(hr, 30),
                local_date="2026-12-15",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=captured_24,
                hours_on=24.0,
            )
            is None
        )

    # 2) Overnight 18/6 photoperiod (10:00 -> 04:00): all 4 slots anchor on cycle start date
    captured_photo: list[str] = []
    # 10:00 lights-on -> 18h = 1080 min; slots start around +2.2h, +6.7h, +11.3h, +15.8h
    for dt_local, expected_slot in (
        (datetime(2026, 12, 14, 12, 30, tzinfo=UTC), "2026-12-14:slot_1"),
        (datetime(2026, 12, 14, 17, 0, tzinfo=UTC), "2026-12-14:slot_2"),
        (datetime(2026, 12, 14, 21, 30, tzinfo=UTC), "2026-12-14:slot_3"),
        (datetime(2026, 12, 15, 2, 0, tzinfo=UTC), "2026-12-14:slot_4"),
    ):
        win = evaluate_photoperiod_window(
            dt_local.time(),
            lights_on_time=time(10, 0),
            hours_on=18.0,
            lock_light_off=False,
            local_dt=dt_local,
        )
        slot = select_due_snapshot_slot(
            snapshots_per_day=4,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win,
            local_time=dt_local.time(),
            local_date=dt_local.date().isoformat(),
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=captured_photo,
            hours_on=18.0,
            local_dt=dt_local,
        )
        assert slot == expected_slot
        captured_photo.append(slot)

    # At 00:01 after midnight with slot_3 already captured on 2026-12-14, no duplicate fires!
    dt_midnight = datetime(2026, 12, 15, 0, 1, tzinfo=UTC)
    win_mid = evaluate_photoperiod_window(
        dt_midnight.time(),
        lights_on_time=time(10, 0),
        hours_on=18.0,
        lock_light_off=False,
        local_dt=dt_midnight,
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=4,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_mid,
            local_time=dt_midnight.time(),
            local_date=dt_midnight.date().isoformat(),
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=captured_photo,
            hours_on=18.0,
            local_dt=dt_midnight,
        )
        is None
    )


async def test_migration_v14_to_v15_converts_csv_and_defensive_fallbacks(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify unsupported CSV format falls back to markdown in schema/export and fails service."""
    hass.config.config_dir = str(tmp_path)

    # Defensive fallback in options tuning schema when invalid csv is passed directly
    schema = build_options_tuning_schema({CONF_AUTO_EXPORT_FORMAT: "csv"})
    validated = schema({"dashboard_export": {}})
    assert validated["dashboard_export"][CONF_AUTO_EXPORT_FORMAT] == DEFAULT_AUTO_EXPORT_FORMAT

    # Defensive fallback if an entry carries invalid export format "csv"
    stray_entry = make_growbox_entry(
        name="Stray CSV",
        options={CONF_AUTO_EXPORT_FORMAT: "csv"},
    )
    stray_entry.add_to_hass(hass)
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    summary = LastRunSummary(
        finished_at=now,
        total_days=10,
        flower_days=0,
        total_energy_kwh=5.0,
        run_id="run-001",
    )
    st = StoredGrowboxState(run_history=[summary])
    saved = await async_maybe_auto_export(
        hass,
        stray_entry,
        st,
        summary,
        save_export=True,
        now=now,
    )
    assert saved is not None
    assert saved.endswith(".md")

    entry = await setup_journal_tent(hass, name="No CSV Tent", with_camera=False)
    status_eid = status_entity_id(hass, entry.entry_id)
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_EXPORT_RUN_DATA,
            {"entity_id": status_eid, "format": "csv"},
            blocking=True,
            return_response=True,
        )


async def test_run_metadata_genetics_yield_and_options_flow(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify start_new_run, finish_run yield, update_run_metadata, and options flow."""
    hass.config.config_dir = str(tmp_path)
    entry = await setup_journal_tent(
        hass, name="Meta Tent", genetics=GeneticsType.PHOTOPERIOD.value
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    # 1) Update active run metadata including genetics switch (in-place, no reload!)
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as mock_reload:
        resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_RUN_METADATA,
            {
                "entity_id": status_eid,
                "run_name": "Winter Run #1",
                "cultivar": "Northern Lights #5",
                "breeder": "Sensi Seeds",
                "genetics_type": GeneticsType.AUTOFLOWER.value,
                "plant_count": 3,
                "substrate_note": "11 L Bio-Erde",
            },
            blocking=True,
            return_response=True,
        )
        await hass.async_block_till_done()
        mock_reload.assert_not_called()
    resp_run = _require_nested_dict(resp, "run")
    assert resp_run["cultivar"] == "Northern Lights #5"
    assert resp_run["genetics_type"] == GeneticsType.AUTOFLOWER.value
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value

    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        energy=EnergyCounters(energy_kwh_current_run=100.0),
    )

    # 2) Finish run with dry_yield_grams -> archives metadata & computes g/kWh
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {
            "entity_id": status_eid,
            "next_phase": GrowthPhase.DRYING.value,
            "dry_yield_grams": 160.0,
            "notes": "Clean harvest",
        },
        blocking=True,
    )
    archived = coord.stored_state.last_run_summary
    assert archived is not None
    assert archived.metadata.cultivar == "Northern Lights #5"
    assert archived.metadata.dry_yield_grams == 160.0
    assert archived.yield_grams_per_kwh == 1.6

    # Editing dry_yield_grams while in Drying (post-harvest bridge) updates archived run too
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {"entity_id": status_eid, "dry_yield_grams": 175.0},
        blocking=True,
    )
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.metadata.dry_yield_grams == 175.0

    # 3) Start new run switching genetics back to photoperiod (archive stays autoflower!)
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as mock_reload:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_START_NEW_RUN,
            {
                "entity_id": status_eid,
                "run_name": "Spring Photo Run",
                "genetics_type": GeneticsType.PHOTOPERIOD.value,
                "cultivar": "Super Silver Haze",
                "breeder": "Green House",
                "plant_count": 2,
                "substrate_note": "15 L Coco",
                "initial_phase": GrowthPhase.SEEDLING.value,
            },
            blocking=True,
        )
        await hass.async_block_till_done()
        mock_reload.assert_not_called()
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
    assert coord.stored_state.current_run_id == "run-002"
    assert coord.stored_state.current_run_metadata.cultivar == "Super Silver Haze"
    assert coord.stored_state.run_history[0].metadata.genetics_type == GeneticsType.AUTOFLOWER.value

    # 4) Edit archived run-001 genetics_type -> updates BOTH run_history AND last_run_summary,
    #    and NEVER overwrites active entry.data[CONF_GENETICS_TYPE]!
    arch_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": status_eid,
            "run_id": "run-001",
            "genetics_type": GeneticsType.AUTOFLOWER.value,
            "dry_yield_grams": 200.0,
            "breeder": "",
        },
        blocking=True,
        return_response=True,
    )
    arch_run = _require_nested_dict(arch_resp, "run")
    assert arch_run["yield_grams_per_kwh"] == 2.0
    assert arch_run["breeder"] is None
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
    assert coord.stored_state.run_history[0].metadata.dry_yield_grams == 200.0
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.metadata.dry_yield_grams == 200.0

    with pytest.raises(ServiceValidationError) as missing_run_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_RUN_METADATA,
            {"entity_id": status_eid, "run_id": "run-999", "run_name": "Nope"},
            blocking=True,
        )
    assert missing_run_err.value.translation_key == "run_not_found"

    exp = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection="run-001",
        include_statistics=False,
        include_timelapse=False,
    )
    assert exp["runs"][0]["dry_yield_grams"] == 200.0
    assert exp["runs"][0]["yield_grams_per_kwh"] == 2.0
    md = format_export_markdown([exp])
    assert "Northern Lights #5" in md
    assert "200.0 g (2.0 g/kWh)" in md
    assert "11 L Bio-Erde" in md

    j_ws = build_journal_response(hass, growbox="Meta Tent", run_id="run-001")
    assert j_ws["selected_run"]["cultivar"] == "Northern Lights #5"
    assert j_ws["selected_run"]["yield_grams_per_kwh"] == 2.0
    assert j_ws["selected_run"]["export_zip_url"] is not None
    assert j_ws["selected_run"]["export_zip_url"].endswith(f"/{entry.entry_id}/run-001")
    assert len(j_ws["phases"]) >= 1

    # 5) Run lifecycle services (genetics + dry_yield_grams)
    await coord.async_start_new_run(
        initial_phase=GrowthPhase.SEEDLING,
        phase_day=1,
        operating_mode=OperatingMode.AUTOPILOT,
        run_name="Flow Auto Run",
        genetics_type=GeneticsType.AUTOFLOWER,
    )
    assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.AUTOFLOWER.value

    await coord.async_finish_run(
        next_phase=GrowthPhase.CURING,
        dry_yield_grams=142.5,
        save_export=False,
    )
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.metadata.dry_yield_grams == 142.5


async def test_journal_timestamp_parsing_history_pickers_and_bounds(
    hass: HomeAssistant,
) -> None:
    """Verify journal timestamp parsing, history/LTS pickers, context resolution, and bounds."""
    assert parse_journal_timestamp(None) is None
    assert parse_journal_timestamp("   ") is None
    naive_dt = datetime(2026, 6, 10, 12, 0)
    expected_utc = dt_util.as_utc(naive_dt.replace(tzinfo=dt_util.get_default_time_zone()))
    parsed_naive = parse_journal_timestamp(naive_dt)
    assert parsed_naive == expected_utc
    assert parsed_naive.tzinfo == UTC
    assert parse_journal_timestamp("2026-06-10T12:00:00") == expected_utc
    with pytest.raises(ServiceValidationError) as bad_ts_err:
        parse_journal_timestamp("not-a-timestamp")
    assert bad_ts_err.value.translation_key == "invalid_journal_timestamp"

    t_ref = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    assert (
        _pick_closest_history_value(
            [
                {"state": "bad", "last_updated": t_ref},
                {"state": "24.2", "last_updated": t_ref - timedelta(minutes=2)},
                {"state": "23.1", "last_updated": (t_ref - timedelta(minutes=10)).isoformat()},
                {"state": "25.0", "last_updated": (t_ref + timedelta(minutes=5)).timestamp()},
                {"state": "26.0", "last_updated": t_ref + timedelta(minutes=15)},
            ],
            t_ref,
        )
        == 24.2
    )
    assert (
        _pick_closest_history_value(
            [
                {"state": "25.4", "last_updated": t_ref + timedelta(minutes=3)},
                {"state": "26.0", "last_updated": t_ref + timedelta(minutes=9)},
            ],
            t_ref,
        )
        == 25.4
    )
    assert (
        _pick_closest_stat_mean(
            [
                {"start": t_ref - timedelta(minutes=20), "mean": 23.8},
                {"start": (t_ref - timedelta(hours=3)).timestamp(), "mean": 21.0},
                {"start": "bad", "mean": 99.0},
            ],
            t_ref,
        )
        == 23.8
    )

    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    run_start = now - timedelta(days=15)
    flower_start = now - timedelta(days=5)
    phase_history = [
        PhaseRecord(
            phase=GrowthPhase.EARLY_VEG.value,
            started_at=run_start,
            ended_at=flower_start,
            duration_days=10,
        ),
        PhaseRecord(phase=GrowthPhase.EARLY_FLOWER.value, started_at=flower_start),
    ]
    assert resolve_run_context_for_timestamp(
        timestamp_utc=run_start - timedelta(hours=1),
        run_started_at=run_start,
        phase_history=phase_history,
        fallback_phase="early_veg",
        fallback_phase_started_at=run_start,
    ) == (1, GrowthPhase.EARLY_VEG.value, 1)
    assert resolve_run_context_for_timestamp(
        timestamp_utc=now,
        run_started_at=run_start,
        phase_history=[],
        fallback_phase="early_flower",
        fallback_phase_started_at=flower_start,
    ) == (16, "early_flower", 6)

    assert await async_backfill_climate_context(hass, "nonexistent-entry", now) == (
        None,
        None,
        None,
    )
    many = [
        RunJournalEntry(
            entry_id=f"id-{i}",
            timestamp_utc=now + timedelta(seconds=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            content=f"note {i}",
        )
        for i in range(510)
    ]
    assert len(bound_run_journal(many)) == 500


async def test_journal_backdating_recorder_backfill_and_active_crud(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify backdated notes, Recorder history + LTS fallback, live sort, edit, and delete."""
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Journal CRUD Tent")
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    run_start = now - timedelta(days=15)
    flower_start = now - timedelta(days=5)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=run_start,
        phase_started_at=flower_start,
    )
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    coord.stored_state.current_run_phase_history = [
        PhaseRecord(
            phase=GrowthPhase.EARLY_VEG.value,
            started_at=run_start,
            ended_at=flower_start,
            duration_days=10,
        ),
        PhaseRecord(phase=GrowthPhase.EARLY_FLOWER.value, started_at=flower_start),
    ]

    # 1) Backdated entry during early_veg (12 days ago -> raw history has temp, LTS has rh + vpd!)
    back_ts = run_start + timedelta(days=3, hours=2)
    mock_rec = MagicMock()

    async def _recorder_exec(
        fn: Callable[..., object], *args: object
    ) -> dict[str, list[State]] | dict[str, list[dict[str, float]]]:
        fn_name = getattr(fn, "__name__", "")
        if "significant_states" in fn_name:
            eids = cast(Sequence[str], args[3])
            out: dict[str, list[State]] = {}
            for eid in eids:
                if "canopy_temperature" in eid:
                    out[eid] = [State(eid, "24.8", last_updated=back_ts - timedelta(minutes=5))]
            return out
        # statistics_during_period fallback for RH & VPD (> 10 days old)
        stat_ids = cast(set[str], args[3])
        period = args[4]
        stats_out: dict[str, list[dict[str, float]]] = {}
        for sid in stat_ids:
            if period == "hour" and "canopy_humidity" in sid:
                stats_out[sid] = [{"start": back_ts.timestamp(), "mean": 61.4}]
            elif period == "day" and "leaf_vpd" in sid:
                stats_out[sid] = [{"start": back_ts.timestamp(), "mean": 1.05}]
        return stats_out

    mock_rec.async_add_executor_job = AsyncMock(side_effect=_recorder_exec)

    with patch("homeassistant.components.recorder.get_instance", return_value=mock_rec):
        resp_back = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Backdated topping note",
                "category": "training",
                "timestamp": back_ts.isoformat(),
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    back_entry = _require_nested_dict(resp_back)
    assert back_entry["phase"] == GrowthPhase.EARLY_VEG.value
    assert back_entry["run_day"] == 4
    assert back_entry["phase_day"] == 4
    assert back_entry["canopy_temp_c"] == 24.8
    assert back_entry["canopy_rh_pct"] == 61.4
    assert back_entry["leaf_vpd_kpa"] == 1.05
    assert back_entry["snapshot_status"] == "skipped_backdated"

    with pytest.raises(ServiceValidationError) as early_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Too early",
                "timestamp": (run_start - timedelta(days=2)).isoformat(),
            },
            blocking=True,
        )
    assert early_err.value.translation_key == "journal_timestamp_out_of_range"
    with pytest.raises(ServiceValidationError) as future_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "In the future",
                "timestamp": (now + timedelta(hours=2)).isoformat(),
            },
            blocking=True,
        )
    assert future_err.value.translation_key == "journal_timestamp_out_of_range"

    live_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "text": "Current flower note", "category": "milestone"},
        blocking=True,
        return_response=True,
    )
    assert _require_nested_dict(live_resp)["content"] == "Current flower note"
    assert [e.content for e in coord.stored_state.current_run_journal] == [
        "Backdated topping note",
        "Current flower note",
    ]

    # Moving timestamp without Recorder clears stale climate backfill and updates phase
    moved_ts = flower_start + timedelta(days=2)
    with patch(
        "homeassistant.components.recorder.get_instance",
        side_effect=RuntimeError("no recorder"),
    ):
        upd_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "entry_id": back_entry["entry_id"],
                "text": "Updated flower training note",
                "category": "defoliation",
                "timestamp": moved_ts.isoformat(),
                "snapshot_paths": [],
            },
            blocking=True,
            return_response=True,
        )
    upd_entry = _require_nested_dict(upd_resp)
    assert upd_entry["phase"] == GrowthPhase.EARLY_FLOWER.value
    assert upd_entry["content"] == "Updated flower training note"
    assert upd_entry["category"] == "defoliation"
    assert upd_entry["canopy_temp_c"] is None

    with pytest.raises(ServiceValidationError) as empty_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_JOURNAL_ENTRY,
            {"entity_id": status_eid, "entry_id": back_entry["entry_id"], "text": "   "},
            blocking=True,
        )
    assert empty_err.value.translation_key == "journal_text_empty"
    with pytest.raises(ServiceValidationError) as missing_id_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_JOURNAL_ENTRY,
            {"entity_id": status_eid, "entry_id": "missing-id", "text": "ok"},
            blocking=True,
        )
    assert missing_id_err.value.translation_key == "journal_entry_not_found"

    del_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": back_entry["entry_id"]},
        blocking=True,
        return_response=True,
    )
    assert isinstance(del_resp, dict)
    assert del_resp["deleted"] == [
        {
            "growbox": "Journal CRUD Tent",
            "run_id": coord.stored_state.current_run_id,
            "entry_id": back_entry["entry_id"],
            "deleted_files": [],
        }
    ]
    assert [e.content for e in coord.stored_state.current_run_journal] == ["Current flower note"]


async def test_journal_crud_on_archived_runs_syncs_summary(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify archived-run journal add/update/delete sync run_history and last_run_summary."""
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Journal Archive Tent")
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    run_start = now - timedelta(days=15)
    flower_start = now - timedelta(days=5)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=run_start,
        phase_started_at=flower_start,
    )
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    coord.stored_state.current_run_phase_history = [
        PhaseRecord(
            phase=GrowthPhase.EARLY_VEG.value,
            started_at=run_start,
            ended_at=flower_start,
            duration_days=10,
        ),
        PhaseRecord(phase=GrowthPhase.EARLY_FLOWER.value, started_at=flower_start),
    ]

    await coord.async_finish_run(next_phase=GrowthPhase.CURING)
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)

    arch_add = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "run_id": "run-001",
            "text": "Retroactive cure review",
            "category": "milestone",
            "timestamp": (flower_start + timedelta(days=1)).isoformat(),
            "use_latest_snapshot": True,
        },
        blocking=True,
        return_response=True,
    )
    arch_add_entry = _require_nested_dict(arch_add)
    arch_entry_id = arch_add_entry["entry_id"]
    assert arch_add_entry["run_id"] == "run-001"
    assert arch_add_entry["snapshot_status"] == "no_snapshot_available"
    assert coord.stored_state.last_run_summary is not None
    assert any(j.entry_id == arch_entry_id for j in coord.stored_state.last_run_summary.journal)
    assert any(j.entry_id == arch_entry_id for j in coord.stored_state.run_history[0].journal)

    # Update archived journal entry (finds it even when run_id omitted!)
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": arch_entry_id,
            "text": "Retroactive cure review v2",
            "timestamp": (flower_start + timedelta(days=2)).isoformat(),
        },
        blocking=True,
    )
    assert any(
        j.content == "Retroactive cure review v2"
        for j in coord.stored_state.last_run_summary.journal
    )

    # Delete archived journal entry syncs both run_history and last_run_summary
    await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "run_id": "run-001", "entry_id": arch_entry_id},
        blocking=True,
    )
    assert all(j.entry_id != arch_entry_id for j in coord.stored_state.last_run_summary.journal)
    assert all(j.entry_id != arch_entry_id for j in coord.stored_state.run_history[0].journal)

    with pytest.raises(ServiceValidationError) as bad_arch_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {"entity_id": status_eid, "run_id": "run-999", "text": "Nope"},
            blocking=True,
        )
    assert bad_arch_err.value.translation_key == "run_not_found"


async def test_delete_snapshot_and_streaming_zip_export(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify unified delete_journal_entry (ref-counted JPEG/timelapse sync) and streaming ZIP export."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    day_ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(day_ts)
    entry = await setup_journal_tent(hass, name="Zip Snap Tent", with_camera=True)
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    with patch_camera_fetch(
        side_effect=[
            make_jpeg_bytes(color=(20, 120, 30)),
            make_jpeg_bytes(color=(30, 140, 40)),
            make_jpeg_bytes(color=(40, 160, 50)),
        ]
    ):
        snap1_entry = await coord.async_capture_snapshot(slot_key="manual")
        snap2_entry = await coord.async_capture_snapshot(slot_key="manual")
        snap3_entry = await coord.async_capture_snapshot(slot_key="manual")
        assert snap1_entry is not None and snap2_entry is not None and snap3_entry is not None
        snap1 = snap1_entry.media[0]
        snap2 = snap2_entry.media[0]
        snap3 = snap3_entry.media[0]
        snap1_entry_id = snap1_entry.entry_id
        snap2_entry_id = snap2_entry.entry_id
        j_entry, _, _ = await coord.async_add_journal_entry(
            text="Linked photo note",
            snapshot_paths=[snap1.file_path],
        )

    # Pre-generate timelapse.gif on disk so ZIP includes it without on-the-fly PIL rendering!
    tl_rel = await async_generate_run_timelapse(
        hass,
        growbox_name="Zip Snap Tent",
        run_id=coord.stored_state.current_run_id,
        snapshot_rel_paths=[snap1.file_path, snap2.file_path, snap3.file_path],
    )
    assert tl_rel is not None
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    assert (export_dir / tl_rel).is_file()

    # 1) Streaming ZIP endpoint for active run (never triggers PIL timelapse generation!)
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_generate_run_timelapse"
    ) as mock_tl_gen:
        status, headers, zip_bytes = await invoke_zip_view(
            hass, entry.entry_id, coord.stored_state.current_run_id
        )
        mock_tl_gen.assert_not_called()
    assert status == 200
    assert headers["Content-Type"] == "application/zip"
    assert "attachment; filename=" in headers["Content-Disposition"]
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        names = set(zf.namelist())
        assert "report.md" in names
        assert "report.json" in names
        assert "timelapse.gif" in names
        photo_names = [n for n in names if n.startswith("photos/")]
        assert len(photo_names) == 3
        # Already-compressed media use ZIP_STORED; text reports use ZIP_DEFLATED
        assert zf.getinfo("report.md").compress_type == zipfile.ZIP_DEFLATED
        assert zf.getinfo("timelapse.gif").compress_type == zipfile.ZIP_STORED
        assert zf.getinfo(photo_names[0]).compress_type == zipfile.ZIP_STORED
        md_content = zf.read("report.md").decode("utf-8")
        assert "./photos/" in md_content
        assert "./timelapse.gif" in md_content
        parsed_json = json.loads(zf.read("report.json").decode("utf-8"))
        assert parsed_json["growbox"]["name"] == "Zip Snap Tent"

    st_404, _, _ = await invoke_zip_view(hass, "no-such-entry", "current")
    assert st_404 == 404
    st_400, _, _ = await invoke_zip_view(hass, entry.entry_id, "../etc")
    assert st_400 == 400
    st_run_404, _, _ = await invoke_zip_view(hass, entry.entry_id, "run-999")
    assert st_run_404 == 404

    # 2) Deleting snap1's original entry while j_entry still references snap1 keeps the JPEG on disk!
    del_snap1_entry = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": snap1_entry_id},
        blocking=True,
        return_response=True,
    )
    assert isinstance(del_snap1_entry, dict)
    assert del_snap1_entry["deleted"] == [
        {
            "growbox": "Zip Snap Tent",
            "run_id": coord.stored_state.current_run_id,
            "entry_id": snap1_entry_id,
            "deleted_files": [],
        }
    ]
    assert (export_dir / snap1.file_path).is_file()
    assert snap1.file_path in collect_entry_allowed_snapshot_paths(entry)

    # Now unlink snap1 from j_entry -> zero refs remain -> deletes JPEG and rebuilds timelapse (>=2 left)
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": j_entry.entry_id, "snapshot_paths": []},
        blocking=True,
        return_response=True,
    )
    assert not (export_dir / snap1.file_path).exists()
    assert (export_dir / tl_rel).is_file()
    assert snap1.file_path not in collect_entry_allowed_snapshot_paths(entry)

    # HTTP snapshot view immediately returns 404 for deleted snap1
    resp_404 = await _get_snapshot(hass, entry.entry_id, snap1.file_path)
    assert resp_404.status == 404

    # 3) Multi-run ZIP ("all") namespaces archived media per run
    await coord.async_finish_run(next_phase=GrowthPhase.CURING)
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    st_all, _, zip_all_bytes = await invoke_zip_view(hass, entry.entry_id, "all")
    assert st_all == 200
    with zipfile.ZipFile(io.BytesIO(zip_all_bytes), "r") as zf:
        all_names = set(zf.namelist())
        assert any(n.startswith("photos/run_001/") for n in all_names)
        assert "run_001/timelapse.gif" in all_names

    # 4) Delete snap2's entry on archived run-001 -> <2 snapshots remain -> deletes stale timelapse.gif
    #    AND synchronously updates BOTH run_history and last_run_summary!
    del_arch = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "run_id": "run-001", "entry_id": snap2_entry_id},
        blocking=True,
        return_response=True,
    )
    assert isinstance(del_arch, dict)
    assert del_arch["deleted"] == [
        {
            "growbox": "Zip Snap Tent",
            "run_id": "run-001",
            "entry_id": snap2_entry_id,
            "deleted_files": [snap2.file_path],
        }
    ]
    assert not (export_dir / snap2.file_path).exists()
    assert not (export_dir / tl_rel).exists()
    assert coord.stored_state.last_run_summary is not None
    assert len(unique_run_media(coord.stored_state.last_run_summary.journal)) == 1
    assert coord.stored_state.last_run_summary.timelapse_paths == ()
    assert snap2.file_path not in collect_entry_allowed_snapshot_paths(entry)

    # 5) Path traversal & invalid delete safety checks
    assert delete_snapshot_file_safe(export_dir, "../outside.jpg") is False
    assert delete_snapshot_file_safe(export_dir, "snapshots/foo/bar.txt") is False
    assert delete_snapshot_file_safe(export_dir, "/etc/passwd") is False
    assert delete_snapshot_file_safe(export_dir, "snapshots/missing.jpg") is False
    with pytest.raises(ServiceValidationError) as missing_del_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_DELETE_JOURNAL_ENTRY,
            {"entity_id": status_eid, "run_id": "run-999", "entry_id": "no-such-id"},
            blocking=True,
        )
    assert missing_del_err.value.translation_key == "run_not_found"

    # Archive plan duplicate basename disambiguation
    dup_files = _build_media_archive_plan(
        growbox_name="Tent",
        runs=[
            {
                "run_id": "run-001",
                "snapshots": [
                    {"file_path": "snapshots/a/same.jpg"},
                    {"file_path": "snapshots/b/same.jpg"},
                ],
                "journal": [],
                "timelapse_path": None,
            }
        ],
        allowed_paths={"snapshots/a/same.jpg", "snapshots/b/same.jpg"},
    )
    dup_plan = dict(dup_files)
    assert dup_plan["snapshots/a/same.jpg"] == "photos/same.jpg"
    assert dup_plan["snapshots/b/same.jpg"] == "photos/same_2.jpg"
    assert len(dup_files) == 2

    with (
        patch("zipfile.ZipFile.writestr", side_effect=OSError("disk full")),
        pytest.raises(OSError),
    ):
        _write_export_zip_to_tempfile(
            export_dir=export_dir,
            growbox_name="Tent",
            payload={
                "exported_at": "",
                "growbox": {"name": "T", "genetics_type": "p", "active_phase": "a"},
                "runs": [],
            },
            file_entries=[],
        )
    assert timelapse_rel_path_for_run("Tent", "run-001") == "snapshots/tent/run_001/timelapse.gif"


async def test_journal_recorder_backfill_edge_cases_and_lts_short_circuit(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Cover journal parsing, Recorder fallbacks, LTS short-circuits, and solo metadata."""
    hass.config.config_dir = str(tmp_path)
    entry = await setup_journal_tent(hass, name="Backfill Edge Tent", with_camera=True)

    aware_dt = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    assert parse_journal_timestamp(aware_dt) == aware_dt
    assert opt_float(True) is None
    assert opt_float(None) is None
    assert opt_float(24.5) == 24.5
    assert opt_float("nan") is None
    assert (
        _pick_closest_history_value(
            [
                {"state": "22.0", "last_updated": "invalid-iso"},
                {"state": "22.5", "last_updated": None},
            ],
            aware_dt,
        )
        is None
    )
    assert (
        _pick_closest_stat_mean(
            [{"start": aware_dt.timestamp(), "mean": "bad"}],
            aware_dt,
        )
        is None
    )

    failing_rec = MagicMock()
    failing_rec.async_add_executor_job = AsyncMock(side_effect=RuntimeError("db error"))
    with patch("homeassistant.components.recorder.get_instance", return_value=failing_rec):
        assert await async_backfill_climate_context(hass, entry.entry_id, aware_dt) == (
            None,
            None,
            None,
        )

    # All 3 channels resolved from raw history skips LTS statistics query entirely
    full_hist_rec = MagicMock()

    async def _all_raw(fn: Callable[..., object], *args: object) -> dict[str, list[State]]:
        del fn
        return {
            eid: [State(eid, "22.0", last_updated=aware_dt - timedelta(minutes=1))]
            for eid in cast(Sequence[str], args[3])
        }

    full_hist_rec.async_add_executor_job = AsyncMock(side_effect=_all_raw)
    with patch("homeassistant.components.recorder.get_instance", return_value=full_hist_rec):
        t_c, rh_p, vpd_k = await async_backfill_climate_context(hass, entry.entry_id, aware_dt)
        assert (t_c, rh_p, vpd_k) == (22.0, 22.0, 22.0)
        assert full_hist_rec.async_add_executor_job.await_count == 1

    # Hour-only LTS fills all 3 metrics and breaks before day loop
    hour_rec = MagicMock()

    async def _hour_only(
        fn: Callable[..., object], *args: object
    ) -> dict[str, list[dict[str, float]]]:
        fn_name = getattr(fn, "__name__", "")
        if "significant_states" in fn_name:
            return {}
        return {
            sid: [{"start": aware_dt.timestamp(), "mean": 23.0}] for sid in cast(set[str], args[3])
        }

    hour_rec.async_add_executor_job = AsyncMock(side_effect=_hour_only)
    with patch("homeassistant.components.recorder.get_instance", return_value=hour_rec):
        assert await async_backfill_climate_context(hass, entry.entry_id, aware_dt) == (
            23.0,
            23.0,
            23.0,
        )
        assert hour_rec.async_add_executor_job.await_count == 2

    solo_arch = LastRunSummary(
        finished_at=aware_dt,
        total_days=50,
        flower_days=30,
        total_energy_kwh=40.0,
        run_id="run-001",
    )
    solo_state = StoredGrowboxState(run_counter=2, run_history=[solo_arch])
    is_act, rid, meta_res, new_gen = apply_update_run_metadata(
        entry,
        solo_state,
        run_id="run-001",
        genetics_type="invalid_value",
        cultivar="Solo Haze",
    )
    assert is_act is False and rid == "run-001" and new_gen is None
    assert meta_res.cultivar == "Solo Haze"

    # Timestamp after last closed phase falls back to last phase segment
    closed_hist = [
        PhaseRecord(
            phase="early_veg",
            started_at=aware_dt - timedelta(days=10),
            ended_at=aware_dt - timedelta(days=5),
            duration_days=5,
        )
    ]
    assert (
        resolve_run_context_for_timestamp(
            timestamp_utc=aware_dt,
            run_started_at=aware_dt - timedelta(days=10),
            phase_history=closed_hist,
            fallback_phase="early_veg",
            fallback_phase_started_at=aware_dt - timedelta(days=10),
        )[1]
        == "early_veg"
    )


async def test_archived_snapshot_deletion_timelapse_regen_and_zip_plan(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Cover snapshot errors, archived auto-discovery delete, timelapse regen, and ZIP dedup."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    day_ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(day_ts)
    entry = await setup_journal_tent(hass, name="Edge Tent", with_camera=True)
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    assert delete_snapshot_file_safe(export_dir, "") is False
    assert delete_snapshot_file_safe(export_dir, "other_dir/not_a_snapshot.jpg") is False
    assert (
        await async_generate_run_timelapse(
            hass, growbox_name="Edge Tent", run_id="run-001", snapshot_rel_paths=["one.jpg"]
        )
        is None
    )
    bad_file = export_dir / "snapshots" / "edge_tent" / "run_001" / "err.jpg"
    bad_file.parent.mkdir(parents=True, exist_ok=True)
    bad_file.write_bytes(make_jpeg_bytes())
    with patch.object(Path, "unlink", side_effect=OSError("locked")):
        assert delete_snapshot_file_safe(export_dir, "snapshots/edge_tent/run_001/err.jpg") is False

    with patch_camera_fetch(
        side_effect=[
            make_jpeg_bytes(color=(10, 80, 20)),
            make_jpeg_bytes(color=(20, 90, 30)),
            make_jpeg_bytes(color=(30, 100, 40)),
        ]
    ):
        s1_entry = await coord.async_capture_snapshot(slot_key="manual")
        s2_entry = await coord.async_capture_snapshot(slot_key="manual")
        s3_entry = await coord.async_capture_snapshot(slot_key="manual")
        assert s1_entry is not None and s2_entry is not None and s3_entry is not None
        s1, s2, s3 = s1_entry.media[0], s2_entry.media[0], s3_entry.media[0]

    s3_entry_id = s3_entry.entry_id
    tl_rel = await async_generate_run_timelapse(
        hass,
        growbox_name="Edge Tent",
        run_id="run-001",
        snapshot_rel_paths=[s1.file_path, s2.file_path, s3.file_path],
    )
    assert tl_rel is not None
    await coord.async_finish_run(next_phase=GrowthPhase.CURING)
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)

    # Archived runs skip live camera capture but allow reusing the run's latest snapshot
    resp_skip = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "run_id": "run-001",
            "text": "Archived with cam flag",
            "attach_snapshot": True,
        },
        blocking=True,
        return_response=True,
    )
    skip_entry = _require_nested_dict(resp_skip)
    assert skip_entry["snapshot_status"] == "skipped_backdated"

    resp_reuse = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "run_id": "run-001",
            "text": "Archived reusing latest",
            "use_latest_snapshot": True,
        },
        blocking=True,
        return_response=True,
    )
    reuse_entry = _require_nested_dict(resp_reuse)
    assert reuse_entry["snapshot_status"] == "reused_latest"
    assert reuse_entry["snapshot_paths"] == [s3.file_path]
    reuse_entry_id = str(reuse_entry["entry_id"])

    # Delete s3's snapshot entry AND unlink from reuse_entry on archived run WITHOUT passing run_id
    # -> auto-discovers archived run, cleans up JPEG, and regenerates timelapse (>= 2 left!)
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": reuse_entry_id, "snapshot_paths": []},
        blocking=True,
        return_response=True,
    )
    del_auto = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": s3_entry_id},
        blocking=True,
        return_response=True,
    )
    assert isinstance(del_auto, dict)
    assert del_auto["deleted"] == [
        {
            "growbox": "Edge Tent",
            "run_id": "run-001",
            "entry_id": s3_entry_id,
            "deleted_files": [s3.file_path],
        }
    ]
    assert not (export_dir / s3.file_path).exists()
    assert (export_dir / tl_rel).is_file()

    with pytest.raises(ServiceValidationError) as missing_cur_err:
        await coord.async_delete_journal_entry(entry_id="missing", run_id="current")
    assert missing_cur_err.value.translation_key == "journal_entry_not_found"
    with pytest.raises(ServiceValidationError) as missing_run_err:
        await coord.async_delete_journal_entry(entry_id="missing", run_id="run-999")
    assert missing_run_err.value.translation_key == "run_not_found"
    with pytest.raises(ServiceValidationError) as missing_any_err:
        await coord.async_delete_journal_entry(entry_id="missing")
    assert missing_any_err.value.translation_key == "journal_entry_not_found"

    # Duplicate 3x basenames disambiguate and journal-linked snapshots are included
    files3 = _build_media_archive_plan(
        growbox_name="Edge Tent",
        runs=[
            {
                "run_id": "run-001",
                "snapshots": [
                    {"file_path": "snapshots/a/p.jpg"},
                    {"file_path": "snapshots/b/p.jpg"},
                    {"file_path": "snapshots/c/p.jpg"},
                ],
                "journal": [{"snapshot_paths": ["snapshots/d/j.jpg"]}],
                "timelapse_paths": {},
            }
        ],
        allowed_paths={
            "snapshots/a/p.jpg",
            "snapshots/b/p.jpg",
            "snapshots/c/p.jpg",
            "snapshots/d/j.jpg",
        },
    )
    plan3 = dict(files3)
    assert plan3["snapshots/c/p.jpg"] == "photos/p_3.jpg"
    assert plan3["snapshots/d/j.jpg"] == "photos/j.jpg"
    assert len(files3) == 4


async def test_journal_category_only_edit_breeder_markdown_and_light_cycle_genetics(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify category-only journal edits, breeder Markdown rows, and live genetics badge."""
    hass.config.config_dir = str(tmp_path)
    entry = await setup_journal_tent(hass, name="Edge Tent")
    coord = entry.runtime_data.coordinator
    aware_dt = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)

    live_entry, _, _ = await coord.async_add_journal_entry(text="Keep this text")
    upd_same, _ = await coord.async_update_journal_entry(
        entry_id=live_entry.entry_id,
        category="ipm",
        timestamp=live_entry.timestamp_utc.isoformat(),
    )
    assert upd_same.content == "Keep this text"
    assert upd_same.category == "ipm"

    md_breeder = format_export_markdown(
        [
            {
                "exported_at": aware_dt.isoformat(),
                "growbox": {
                    "name": "Edge Tent",
                    "genetics_type": "photoperiod",
                    "active_phase": "early_veg",
                },
                "runs": [
                    {
                        "run_id": "run-001",
                        "status": "completed",
                        "cultivar": "Haze",
                        "breeder": "Sensi Seeds",
                        "plant_count": 2,
                        "total_days": 60,
                        "flower_days": 40,
                    }
                ],
            }
        ]
    )
    assert "| Breeder | Sensi Seeds |" in md_breeder

    lc_before = build_light_cycle_response(hass, growbox="Edge Tent", language="de")
    assert lc_before["found"] is True
    assert lc_before["genetics_type"] == "photoperiod"
    assert "labels" not in lc_before

    await coord.async_update_run_metadata(genetics_type="autoflower")
    lc_after = build_light_cycle_response(hass, growbox="Edge Tent", language="en")
    assert lc_after["found"] is True
    assert lc_after["genetics_type"] == "autoflower"
    assert "labels" not in lc_after


async def _setup_sec_tent_with_two_snaps(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> tuple[
    MockConfigEntry,
    Path,
    datetime,
    datetime,
    str,
    str,
    RunJournalEntry,
    RunJournalEntry,
]:
    """Set up a flowering journal tent with two persisted snapshot entries."""
    hass.config.config_dir = str(tmp_path)
    run_start = datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
    now = datetime(2026, 6, 20, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Security Tent", with_camera=True)
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=run_start,
        phase_started_at=run_start,
        energy=EnergyCounters(energy_kwh_current_run=120.0),
    )
    coord.stored_state.current_run_phase_history = [
        PhaseRecord(phase=GrowthPhase.EARLY_FLOWER.value, started_at=run_start),
    ]
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER

    snap_rel_1 = "snapshots/security_tent/run_001/day010_s1.jpg"
    snap_rel_2 = "snapshots/security_tent/run_001/day012_s2.jpg"
    (export_dir / snap_rel_1).parent.mkdir(parents=True, exist_ok=True)
    (export_dir / snap_rel_1).write_bytes(make_jpeg_bytes(size=(16, 16), color=(20, 140, 40)))
    (export_dir / snap_rel_2).write_bytes(make_jpeg_bytes(size=(16, 16), color=(40, 160, 60)))
    snap1_entry = RunJournalEntry(
        entry_id="snap-s1",
        timestamp_utc=run_start + timedelta(days=9),
        run_day=10,
        phase=GrowthPhase.EARLY_FLOWER.value,
        phase_day=10,
        tags=("snapshot",),
        media=(JournalMedia(file_path=snap_rel_1, captured_at=run_start + timedelta(days=9)),),
    )
    snap2_entry = RunJournalEntry(
        entry_id="snap-s2",
        timestamp_utc=run_start + timedelta(days=11),
        run_day=12,
        phase=GrowthPhase.EARLY_FLOWER.value,
        phase_day=12,
        tags=("snapshot",),
        media=(JournalMedia(file_path=snap_rel_2, captured_at=run_start + timedelta(days=11)),),
    )
    coord.stored_state.current_run_journal = [snap1_entry, snap2_entry]
    return entry, export_dir, run_start, now, snap_rel_1, snap_rel_2, snap1_entry, snap2_entry


async def test_journal_snapshot_security_concurrency_and_post_harvest_edits(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify journal path safety, concurrency guards, and post-harvest drying edits."""
    (
        entry,
        export_dir,
        run_start,
        now,
        snap_rel_1,
        snap_rel_2,
        snap1_entry,
        snap2_entry,
    ) = await _setup_sec_tent_with_two_snaps(hass, freezer, tmp_path)
    coord = entry.runtime_data.coordinator

    # update_journal_entry rejects cross-growbox, traversal & markdown-injection paths
    j1, _, _ = await coord.async_add_journal_entry(
        text="Flower note",
        use_latest_snapshot=True,
    )
    assert j1.snapshot_paths == (snap_rel_2,)

    for bad_path in (
        "snapshots/other_tent/run_001/stolen.jpg",
        "../outside.jpg",
        "snapshots/security_tent/run_001/foo.jpg) [evil](https://example.invalid",
        "snapshots/security_tent\\run_001/day010_s1.jpg",
    ):
        with pytest.raises(ServiceValidationError) as err_info:
            await coord.async_update_journal_entry(
                entry_id=j1.entry_id,
                snapshot_paths=[bad_path],
            )
        assert err_info.value.translation_key == "snapshot_not_found"

    # Legitimate snapshot from the same run is allowed
    upd_ok, _ = await coord.async_update_journal_entry(
        entry_id=j1.entry_id,
        snapshot_paths=[snap_rel_1],
    )
    assert upd_ok.snapshot_paths == (snap_rel_1,)

    # Lost-update protection during async_update_journal_entry timestamp backfill
    moved_ts = run_start + timedelta(days=5)

    async def _backfill_with_concurrent_unlink(
        _hass: HomeAssistant, _entry_id: str, _target: datetime
    ) -> tuple[float | None, float | None, float | None]:
        # Simulate concurrent unlink of media while backfill awaits
        for idx, item in enumerate(coord.stored_state.current_run_journal):
            if item.entry_id == j1.entry_id:
                coord.stored_state.current_run_journal[idx] = replace(item, media=())
        return 24.5, 52.0, 1.15

    with patch(
        "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
        side_effect=_backfill_with_concurrent_unlink,
    ):
        upd_race, _ = await coord.async_update_journal_entry(
            entry_id=j1.entry_id,
            text="Concurrent edit",
            timestamp=moved_ts.isoformat(),
        )
    assert upd_race.content == "Concurrent edit"
    assert upd_race.snapshot_paths == ()  # Concurrent unlink preserved, not clobbered

    # Run change during journal snapshot capture cleans up orphan JPEG & marks status
    orphan_rel = "snapshots/security_tent/run_001/day019_orphan.jpg"
    orphan_disk = export_dir / orphan_rel
    orphan_disk.write_bytes(make_jpeg_bytes(size=(16, 16), color=(90, 90, 90)))
    orphan_rec = JournalMedia(
        captured_at=now,
        file_path=orphan_rel,
    )

    async def _capture_and_advance_run(*_args: object, **_kwargs: object) -> JournalMedia:
        coord.stored_state.run_counter += 1
        return orphan_rec

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch(
            "custom_components.kraut_control.runs.journal_service.async_capture_run_snapshot",
            side_effect=_capture_and_advance_run,
        ),
    ):
        raced_entry, snap_status, resolved_rid = await coord.async_add_journal_entry(
            text="Race capture note",
            attach_snapshot=True,
        )
    assert resolved_rid == "run-002"
    assert raced_entry.snapshot_paths == ()
    assert snap_status == "discarded_run_changed"
    assert not orphan_disk.exists()

    # Post-harvest DRYING state: run-001 is archived while current_run_id stays run-001
    coord.stored_state.run_counter = 1
    coord.stored_state.current_run_journal = [snap1_entry, snap2_entry, upd_race]
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    assert coord.stored_state.current_run_id == "run-001"
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.run_id == "run-001"

    # Edit, backdated add, and entry delete on run_id="run-001" during DRYING
    upd_post, upd_rid = await coord.async_update_journal_entry(
        entry_id=j1.entry_id,
        text="Edited during drying",
        run_id="run-001",
    )
    assert upd_rid == "run-001"
    assert upd_post.content == "Edited during drying"

    back_ts = run_start + timedelta(days=3)
    freezer.move_to(now + timedelta(days=1))
    with patch(
        "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
        new=AsyncMock(return_value=(None, None, None)),
    ):
        back_added, _, back_rid = await coord.async_add_journal_entry(
            text="Backdated flowering note during drying",
            timestamp=back_ts.isoformat(),
            run_id="run-001",
        )
    assert back_rid == "run-001"
    assert any(
        e.entry_id == back_added.entry_id for e in coord.stored_state.last_run_summary.journal
    )

    del_snap_rid, del_snap_files = await coord.async_delete_journal_entry(
        entry_id=snap1_entry.entry_id, run_id="run-001"
    )
    assert del_snap_rid == "run-001"
    assert del_snap_files == [snap_rel_1]
    assert not (export_dir / snap_rel_1).exists()

    del_j_rid, del_j_files = await coord.async_delete_journal_entry(
        entry_id=back_added.entry_id, run_id="run-001"
    )
    assert del_j_rid == "run-001"
    assert del_j_files == []


async def test_journal_snapshot_http_caching_zip_cleanup_and_timestamp_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify SnapshotView ETag/304/symlink guards, ZIP cancellation cleanup, and timestamp guards."""
    (
        entry,
        export_dir,
        _run_start,
        now,
        _snap_rel_1,
        snap_rel_2,
        _snap1_entry,
        _snap2_entry,
    ) = await _setup_sec_tent_with_two_snaps(hass, freezer, tmp_path)
    coord = entry.runtime_data.coordinator
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)

    # SnapshotView 304 skips read_bytes(), supports weak/multi ETags, rejects symlinks
    assert _etag_matches(None, '"abc"') is False
    assert _etag_matches("*", '"abc"') is True
    assert _etag_matches('W/"abc"', '"abc"') is True
    assert _etag_matches('"other", W/"abc"', '"abc"') is True
    assert _etag_matches('"other"', '"abc"') is False

    resp_200 = await _get_snapshot(hass, entry.entry_id, snap_rel_2)
    assert resp_200.status == 200
    etag = resp_200.headers["ETag"]

    with patch.object(Path, "read_bytes", side_effect=AssertionError("should not read on 304")):
        resp_304 = await _get_snapshot(
            hass, entry.entry_id, snap_rel_2, if_none_match=f'"old", W/{etag}'
        )
    assert resp_304.status == 304

    symlink_rel = "snapshots/security_tent/run_001/sym_link.jpg"
    symlink_path = export_dir / symlink_rel
    symlink_path.symlink_to(export_dir / snap_rel_2)
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="sym-snap",
            timestamp_utc=now,
            run_day=1,
            phase=GrowthPhase.DRYING.value,
            phase_day=1,
            tags=("snapshot",),
            media=(JournalMedia(file_path=symlink_rel, captured_at=now),),
        )
    ]
    resp_sym = await _get_snapshot(hass, entry.entry_id, symlink_rel)
    assert resp_sym.status == 404
    symlink_path.unlink()

    # _write_export_zip_to_tempfile skips vanished/unreadable files gracefully
    orig_open = os.open

    def _flaky_open(path: str | bytes | os.PathLike[str], flags: int, mode: int = 0o700) -> int:
        if str(path).endswith("day012_s2.jpg"):
            raise FileNotFoundError("vanished during zip")
        return orig_open(path, flags, mode)

    with patch("custom_components.kraut_control.frontend.export_zip_view.os.open", new=_flaky_open):
        zip_tmp, zip_size = _write_export_zip_to_tempfile(
            export_dir=export_dir,
            growbox_name="Security Tent",
            payload={
                "exported_at": now.isoformat(),
                "growbox": {
                    "name": "Security Tent",
                    "genetics_type": "photoperiod",
                    "active_phase": "drying",
                },
                "runs": [
                    {
                        "run_id": "run-001",
                        "status": "completed",
                        "total_days": 20,
                        "flower_days": 20,
                        "snapshots": [{"file_path": snap_rel_2}],
                    }
                ],
            },
            file_entries=[(snap_rel_2, "photos/day012_s2.jpg")],
        )
    try:
        assert zip_size > 0
        with zipfile.ZipFile(zip_tmp, "r") as zf:
            assert "report.md" in zf.namelist()
            assert "photos/day012_s2.jpg" not in zf.namelist()
    finally:
        zip_tmp.unlink(missing_ok=True)

    # CancelledError during executor ZIP build cleans up the orphaned temp file
    orphan_zip = tmp_path / "cancelled_export.zip"
    orphan_zip.write_bytes(b"PK\x05\x06" + b"\x00" * 18)
    cancelled_fut: asyncio.Future[tuple[Path, int]] = hass.loop.create_future()
    build_started = asyncio.Event()

    def _fake_exec(fn: Callable[..., object], *args: object) -> asyncio.Future[object]:
        if getattr(fn, "func", fn) is _write_export_zip_to_tempfile:
            build_started.set()
            return cast(asyncio.Future[object], cancelled_fut)
        return hass.loop.run_in_executor(None, fn, *args)

    zip_view = KrautControlExportZipView()
    with patch.object(hass, "async_add_executor_job", side_effect=_fake_exec):
        task = hass.async_create_task(
            zip_view.get(_as_web_request(CaptureStreamRequest(hass)), entry.entry_id, "run-001")
        )
        await build_started.wait()
        await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    # Now resolve the background future as if the executor thread just finished.
    # done_callback runs outside any Task, so HA tracks _unlink_file in _background_tasks.
    cancelled_fut.set_result((orphan_zip, orphan_zip.stat().st_size))
    await asyncio.sleep(0)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not orphan_zip.exists()

    # journal._pick_closest_* ignore bool and non-finite numeric timestamps
    assert (
        _pick_closest_history_value(
            [
                {"state": "22.5", "last_updated": True},
                {"state": "23.0", "last_updated": float("nan")},
                {"state": "24.0", "last_updated": float("inf")},
            ],
            now,
        )
        is None
    )
    assert (
        _pick_closest_stat_mean(
            [
                {"start": True, "mean": 22.0},
                {"start": float("nan"), "mean": 23.0},
                {"start": float("inf"), "mean": 24.0},
            ],
            now,
        )
        is None
    )


async def _setup_multi_photo_tent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> tuple[MockConfigEntry, datetime, JournalMedia, JournalMedia]:
    """Set up a two-camera journal tent seeded with two snapshot entries."""
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="MultiPhoto Journal Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.main", "label": "Main"},
                {"entity_id": "camera.close", "label": "Close-up"},
            ],
        },
    )
    coord = entry.runtime_data.coordinator
    m1 = JournalMedia(
        captured_at=now - timedelta(hours=2),
        file_path="snapshots/multiphoto_journal_tent/run_001/d1.jpg",
        camera_id="camera.main",
        camera_label="Main",
    )
    m2 = JournalMedia(
        captured_at=now - timedelta(hours=1),
        file_path="snapshots/multiphoto_journal_tent/run_001/d1_close.jpg",
        camera_id="camera.close",
        camera_label="Close-up",
    )
    snap_e1 = RunJournalEntry(
        entry_id="snap-e1",
        timestamp_utc=now - timedelta(hours=2),
        run_day=5,
        phase="early_flower",
        phase_day=3,
        tags=("snapshot",),
        content="Canopy check",
        starred=True,
        media=(m1,),
    )
    snap_e2 = RunJournalEntry(
        entry_id="snap-e2",
        timestamp_utc=now - timedelta(hours=1),
        run_day=5,
        phase="early_flower",
        phase_day=3,
        tags=("snapshot",),
        media=(m2,),
    )
    coord.stored_state.current_run_journal = [snap_e1, snap_e2]
    return entry, now, m1, m2


async def test_multi_photo_journal_entries_unlink_and_ws_camera_metadata(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify multi-photo journal CRUD, unified tags/star/timelapse edit, Markdown & WS cameras."""
    entry, now, m1, m2 = await _setup_multi_photo_tent(hass, freezer, tmp_path)
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    # 1) Create a journal entry linked to BOTH photos via snapshot_paths & custom + preset tags.
    add_res = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "text": "Checked canopy and close-up trichomes",
            "tags": ["milestone", "Pheno #2", "pheno #2"],
            "snapshot_paths": [m1.file_path, m2.file_path],
        },
        blocking=True,
        return_response=True,
    )
    entry_out = _require_nested_dict(add_res)
    assert "snapshot_path" not in entry_out
    assert entry_out["snapshot_paths"] == [m1.file_path, m2.file_path]
    assert entry_out["tags"] == ["milestone", "Pheno #2"]
    entry_id = str(entry_out["entry_id"])

    # 2) WS journal payload exposes cameras[], snapshot metadata, and unified timeline entries
    payload = build_journal_response(hass, growbox="MultiPhoto Journal Tent", language="en")
    assert payload["found"] is True
    assert len(payload["cameras"]) == 2
    assert payload["cameras"][0]["entity_id"] == "camera.main"
    assert payload["cameras"][0]["label"] == "Main"
    assert payload["cameras"][0]["snapshot_count"] == 1
    assert payload["cameras"][1]["entity_id"] == "camera.close"
    assert payload["snapshots"][0]["starred"] is True
    assert payload["snapshots"][0]["note"] == "Canopy check"
    assert payload["snapshots"][0]["entry_id"] == "snap-e1"
    j_item = next(t for t in payload["timeline"] if t["entry_id"] == entry_id)
    assert [m["file_path"] for m in j_item["media"]] == [m1.file_path, m2.file_path]
    assert len(j_item["media"]) == 2
    assert j_item["tags"] == ["milestone", "Pheno #2"]

    # Markdown renders multi-photo links ([photo 1](...), [photo 2](...)).
    exp = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now,
    )
    md = format_export_markdown([exp])
    assert "[photo 1](" in md and "[photo 2](" in md

    # 3) Editing a snapshot entry directly: clear tags, toggle star, set per-media timelapse flag,
    #    and edit media_exclude_from_timelapse propagates to other entries sharing the same file!
    upd_snap = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": "snap-e1",
            "tags": [],
            "text": "",
            "starred": False,
            "media_exclude_from_timelapse": {m1.file_path: True},
        },
        blocking=True,
        return_response=True,
    )
    snap_entry = _require_nested_dict(upd_snap)
    assert snap_entry["tags"] == []
    assert snap_entry["content"] == ""
    assert bool(snap_entry.get("starred")) is False
    # Shared media ref on entry_id also received exclude_from_timelapse=True
    linked_ref = next(e for e in coord.stored_state.current_run_journal if e.entry_id == entry_id)
    assert linked_ref.media[0].exclude_from_timelapse is True

    # 4) update_journal_entry with snapshot_paths=[] clears all photo attachments.
    upd_res = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": entry_id,
            "snapshot_paths": [],
        },
        blocking=True,
        return_response=True,
    )
    upd_entry = _require_nested_dict(upd_res)
    assert "snapshot_path" not in upd_entry
    assert upd_entry["snapshot_paths"] == []

    # 5) attach_snapshot with explicit secondary camera_entity_id captures from that camera,
    #    and unknown camera_entity_id raises ServiceValidationError.
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(make_jpeg_bytes()),
    ):
        sec_res = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Live close-up capture",
                "attach_snapshot": True,
                "camera_entity_id": "camera.close",
            },
            blocking=True,
            return_response=True,
        )
        sec_entry = _require_nested_dict(sec_res)
        assert sec_entry["snapshot_status"] == "captured"
        sec_paths = sec_entry["snapshot_paths"]
        assert isinstance(sec_paths, list) and sec_paths
        assert "camera_close" in str(sec_paths[0])
        with pytest.raises(ServiceValidationError) as bad_cam_err:
            await hass.services.async_call(
                DOMAIN,
                SERVICE_ADD_JOURNAL_ENTRY,
                {
                    "entity_id": status_eid,
                    "text": "Bad cam capture",
                    "attach_snapshot": True,
                    "camera_entity_id": "camera.does_not_exist",
                },
                blocking=True,
                return_response=True,
            )
        assert bad_cam_err.value.translation_key == "camera_not_configured"


async def test_multi_photo_media_path_validation_and_archived_attach(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify media path resolution caps, active timelapse paths, and archived snapshot attach."""
    entry, now, _m1, m2 = await _setup_multi_photo_tent(hass, freezer, tmp_path)
    coord = entry.runtime_data.coordinator

    assert resolve_active_timelapse_rel_paths(hass, growbox="MultiPhoto Journal Tent") == (
        "snapshots/multiphoto_journal_tent/run_001/timelapse.gif",
        "snapshots/multiphoto_journal_tent/run_001/timelapse_camera_close.gif",
    )
    assert _validate_and_resolve_media_paths(None, run_entries=[], existing_media=()) == ()
    assert _validate_and_resolve_media_paths(123, run_entries=[], existing_media=()) == ()
    many_entries = [
        RunJournalEntry(
            entry_id=f"me-{i}",
            timestamp_utc=now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(JournalMedia(file_path=f"snapshots/t/r1/f{i}.jpg", captured_at=now),),
        )
        for i in range(10)
    ]
    capped = _validate_and_resolve_media_paths(
        [e.media[0].file_path for e in many_entries],
        run_entries=many_entries,
        existing_media=(),
    )
    assert len(capped) == MAX_JOURNAL_SNAPSHOT_PATHS

    single_add, _, _ = await coord.async_add_journal_entry(
        text="Single explicit photo",
        snapshot_paths=[m2.file_path],
    )
    assert single_add.snapshot_paths == (m2.file_path,)

    # Archive, start run-002, then attach explicit snapshot_paths to archived run-001 + query WS payload.
    freezer.move_to(now + timedelta(days=1))
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    arch_entry, _, arch_rid = await coord.async_add_journal_entry(
        text="Retroactive photo note",
        run_id="run-001",
        snapshot_paths=[m2.file_path],
    )
    assert arch_rid == "run-001"
    assert arch_entry.snapshot_paths == (m2.file_path,)
    arch_payload = build_journal_response(
        hass, growbox="MultiPhoto Journal Tent", run_id="run-001", language="en"
    )
    assert arch_payload["found"] is True
    assert len(arch_payload["cameras"]) == 2


def test_plural_timelapse_and_zip_archive_edge_helpers(tmp_path: Path) -> None:
    """Exercise plural-only timelapse resolution, archived updates, and ZIP defensive paths."""
    assert _snapshot_api_url("e1", "") is None
    assert _snapshot_api_url("e1", "  ") is None
    t_same = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    ordered_tl = _serialize_timeline_items(
        entry_id="e1",
        journal=[
            RunJournalEntry(
                entry_id="a1",
                timestamp_utc=t_same,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("note",),
                content="Older tie",
            ),
            RunJournalEntry(
                entry_id="b2",
                timestamp_utc=t_same,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("note",),
                content="Newer tie",
            ),
            RunJournalEntry(
                entry_id="c3",
                timestamp_utc=t_same + timedelta(seconds=1),
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("note",),
                content="Newest",
            ),
        ],
        lang="en",
        labels={},
    )
    assert [item["entry_id"] for item in ordered_tl] == ["c3", "b2", "a1"]

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    arch = LastRunSummary(
        finished_at=now,
        total_days=10,
        flower_days=0,
        total_energy_kwh=5.0,
        timelapse_paths=(
            ("camera.top", "snapshots/t/run_001/timelapse.gif"),
            ("image.side", "snapshots/t/run_001/timelapse_image_side.gif"),
        ),
    )
    assert (
        find_persisted_archived_timelapse(
            arch.timelapse_paths, effective_cam_id="camera.top", is_primary=True
        )
        == "snapshots/t/run_001/timelapse.gif"
    )
    assert (
        find_persisted_archived_timelapse(
            arch.timelapse_paths, effective_cam_id=None, is_primary=True
        )
        == "snapshots/t/run_001/timelapse.gif"
    )

    arch_prim = LastRunSummary(
        finished_at=now,
        total_days=10,
        flower_days=0,
        total_energy_kwh=5.0,
        timelapse_paths=(("primary", "snapshots/t/run_001/timelapse.gif"),),
    )
    assert (
        find_persisted_archived_timelapse(
            arch_prim.timelapse_paths, effective_cam_id=None, is_primary=True
        )
        == "snapshots/t/run_001/timelapse.gif"
    )

    # Replacing "primary" key with explicit primary camera_id drops legacy "primary" key
    promoted = update_archived_timelapse_fields(
        arch_prim,
        effective_cam_id="camera.top",
        is_primary=True,
        final_tl_path="snapshots/t/run_001/timelapse.gif",
    )
    assert dict(promoted.timelapse_paths) == {"camera.top": "snapshots/t/run_001/timelapse.gif"}

    # Clearing an unrelated camera key must never wipe another camera's /timelapse.gif entry
    unrelated_clear = update_archived_timelapse_fields(
        arch,
        effective_cam_id="camera.other",
        is_primary=True,
        final_tl_path=None,
    )
    assert dict(unrelated_clear.timelapse_paths) == {
        "camera.top": "snapshots/t/run_001/timelapse.gif",
        "image.side": "snapshots/t/run_001/timelapse_image_side.gif",
    }

    # Deleting the owning primary camera removes its entry while preserving secondary cameras
    cleared = update_archived_timelapse_fields(
        arch,
        effective_cam_id="camera.top",
        is_primary=True,
        final_tl_path=None,
    )
    assert dict(cleared.timelapse_paths) == {
        "image.side": "snapshots/t/run_001/timelapse_image_side.gif"
    }

    # Non-primary with no camera_id is a clean no-op
    untouched = update_archived_timelapse_fields(
        arch,
        effective_cam_id=None,
        is_primary=False,
        final_tl_path=None,
    )
    assert untouched.timelapse_paths == arch.timelapse_paths

    # _build_media_archive_plan ignores non-mapping journal entries
    entries = _build_media_archive_plan(
        growbox_name="Helper Tent",
        runs=[
            {
                "run_id": "run-001",
                "snapshots": [],
                "journal": ["not-a-dict"],
            }
        ],
        allowed_paths=set(),
    )
    assert entries == []

    # _write_export_zip_to_tempfile skips symlinks & missing files, keeps default timelapse if packed
    export_dir = tmp_path / "exports"
    snaps_dir = export_dir / "snapshots" / "helper_tent" / "run_001"
    snaps_dir.mkdir(parents=True, exist_ok=True)
    tl_file = snaps_dir / "timelapse.gif"
    tl_file.write_bytes(b"GIF89a")
    outside = tmp_path / "secret.jpg"
    outside.write_bytes(b"secret")
    sym = snaps_dir / "link.jpg"
    sym.symlink_to(outside)

    zip_path, size = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Helper Tent",
        payload={
            "exported_at": now.isoformat(),
            "growbox": {
                "name": "Helper Tent",
                "genetics_type": "photoperiod",
                "active_phase": "early_veg",
            },
            "runs": [
                {
                    "run_id": "run-001",
                    "status": "active",
                    "total_days": 5,
                    "flower_days": 0,
                }
            ],
        },
        file_entries=[
            ("snapshots/helper_tent/run_001/link.jpg", "photos/link.jpg"),
            ("snapshots/helper_tent/run_001/missing.jpg", "photos/missing.jpg"),
            ("snapshots/helper_tent/run_001/timelapse.gif", "timelapse.gif"),
        ],
    )
    try:
        assert size > 0
        with zipfile.ZipFile(zip_path, "r") as zf:
            names = set(zf.namelist())
            assert "timelapse.gif" in names
            assert "photos/link.jpg" not in names
            assert "photos/missing.jpg" not in names
            assert "timelapse.gif" in zf.read("report.md").decode("utf-8")
    finally:
        zip_path.unlink(missing_ok=True)


async def test_journal_nan_trichomes_archived_uploads_and_atomic_orphan_cleanup(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify NaN/Inf trichome rejection, archived-run uploads, and partial-failure cleanup."""
    hass.config.config_dir = str(tmp_path)
    entry = await setup_journal_tent(hass, name="Atomic Journal Tent", with_camera=True)
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    # 1) Non-finite trichome values raise ServiceValidationError instead of ValueError/OverflowError
    for bad in (float("nan"), float("inf"), float("-inf")):
        with pytest.raises(ServiceValidationError) as exc_info:
            _parse_trichome_reading(bad, 50, 50)
        assert exc_info.value.translation_key == "invalid_trichome_reading"

    # 2) Partial upload failure on active run cleans up all already-written JPEGs
    written_before_fail: list[str] = []
    call_count = 0

    async def _fail_second_upload(
        hass_arg: HomeAssistant,
        *,
        raw_bytes: bytes,
        growbox_name: str,
        run_id: str,
        run_day: int,
        now_utc: datetime,
    ) -> JournalMedia | None:
        nonlocal call_count
        call_count += 1
        if call_count == 2:
            raise OSError("disk full on second photo")
        rec = await async_save_uploaded_journal_photo(
            hass_arg,
            raw_bytes=raw_bytes,
            growbox_name=growbox_name,
            run_id=run_id,
            run_day=run_day,
            now_utc=now_utc,
        )
        assert rec is not None
        written_before_fail.append(rec.file_path)
        return rec

    with (
        patch(
            "custom_components.kraut_control.runs.journal_service.async_save_uploaded_journal_photo",
            side_effect=_fail_second_upload,
        ),
        pytest.raises(OSError, match="disk full"),
    ):
        await coord.async_add_journal_entry(
            text="Two uploads where 2nd fails",
            uploaded_photos=[make_jpeg_bytes(), make_jpeg_bytes()],
        )
    assert len(written_before_fail) == 1
    assert not (export_dir / written_before_fail[0]).exists()

    # 3) Archived run supports uploaded_photos and cleans up written JPEGs on save failure
    await coord.async_finish_run(next_phase=GrowthPhase.CURING)
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    arch_entry, _status, resolved_run_id = await coord.async_add_journal_entry(
        text="Archived harvest macro",
        run_id="run-001",
        uploaded_photos=[make_jpeg_bytes()],
    )
    assert resolved_run_id == "run-001"
    assert len(arch_entry.snapshot_paths) == 1
    saved_arch_path = arch_entry.snapshot_paths[0]
    assert (export_dir / saved_arch_path).is_file()
    arch_run = coord.find_archived_run("run-001")
    assert arch_run is not None
    assert any(
        m.file_path == saved_arch_path and m.source == "upload"
        for e in arch_run.journal
        for m in e.media
    )

    arch_written: list[str] = []

    async def _track_arch_upload(
        hass_arg: HomeAssistant,
        *,
        raw_bytes: bytes,
        growbox_name: str,
        run_id: str,
        run_day: int,
        now_utc: datetime,
    ) -> JournalMedia | None:
        rec = await async_save_uploaded_journal_photo(
            hass_arg,
            raw_bytes=raw_bytes,
            growbox_name=growbox_name,
            run_id=run_id,
            run_day=run_day,
            now_utc=now_utc,
        )
        assert rec is not None
        arch_written.append(rec.file_path)
        return rec

    with (
        patch(
            "custom_components.kraut_control.runs.journal_service.async_save_uploaded_journal_photo",
            side_effect=_track_arch_upload,
        ),
        patch.object(coord.store, "async_save", side_effect=OSError("store write failed")),
        pytest.raises(OSError, match="store write failed"),
    ):
        await coord.async_add_journal_entry(
            text="Archived upload rolled back",
            run_id="run-001",
            uploaded_photos=[make_jpeg_bytes()],
        )
    assert len(arch_written) == 1
    assert not (export_dir / arch_written[0]).exists()


async def test_export_zip_tmp_dir_cleanup_streaming_and_snapshot_file_response(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify export ZIP .tmp staging/cleanup, 256 KB single-handle streaming, and FileResponse."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    assert _STREAM_CHUNK_BYTES == 256 * 1024

    # 1) Stale temp ZIPs in <export_dir>/.tmp/ are removed while unrelated files/symlinks stay
    tmp_dir = export_dir / ".tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    stale_zip = tmp_dir / "kraut_control_export_stale123.zip"
    stale_zip.write_bytes(b"stale")
    keep_note = tmp_dir / "unrelated.txt"
    keep_note.write_text("keep", encoding="utf-8")
    outside = tmp_path / "outside.zip"
    outside.write_bytes(b"outside")
    sym_zip = tmp_dir / "kraut_control_export_sym.zip"
    sym_zip.symlink_to(outside)

    removed = cleanup_stale_export_temp_files(export_dir)
    assert removed == 1
    assert not stale_zip.exists()
    assert keep_note.exists()
    assert outside.exists()

    # Nonexistent .tmp/, unreadable .tmp/, and failing unlink return 0 safely.
    assert cleanup_stale_export_temp_files(tmp_path / "missing_dir") == 0
    stale_err = tmp_dir / "kraut_control_export_err.zip"
    stale_err.write_bytes(b"err")
    with patch.object(Path, "unlink", side_effect=OSError("locked")):
        assert cleanup_stale_export_temp_files(export_dir) == 0
    stale_err.unlink(missing_ok=True)
    with patch.object(Path, "iterdir", side_effect=OSError("denied")):
        assert cleanup_stale_export_temp_files(export_dir) == 0

    # 2) _write_export_zip_to_tempfile stages inside <export_dir>/.tmp/
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    zip_path, _sz = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="Tmp Stage Tent",
        payload={
            "exported_at": now.isoformat(),
            "growbox": {
                "name": "Tmp Stage Tent",
                "genetics_type": "photoperiod",
                "active_phase": "early_veg",
            },
            "runs": [
                {
                    "run_id": "run-001",
                    "status": "active",
                    "total_days": 2,
                    "flower_days": 0,
                }
            ],
        },
        file_entries=[],
    )
    try:
        assert zip_path.parent == tmp_dir.resolve()
    finally:
        zip_path.unlink(missing_ok=True)

    # 3) KrautControlSnapshotView returns FileResponse with private/ETag/nosniff headers and 304
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Stream View Tent", with_camera=True)
    coord = entry.runtime_data.coordinator
    with patch_camera_fetch(make_jpeg_bytes()):
        rec_entry = await coord.async_capture_snapshot()
    assert rec_entry is not None and rec_entry.media
    rec = rec_entry.media[0]

    resp = await _get_snapshot(hass, entry.entry_id, rec.file_path)
    assert isinstance(resp, web.FileResponse)
    assert resp.status == 200
    assert resp.content_type == "image/jpeg"
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    assert resp.headers["Cache-Control"] == "private, max-age=300"
    etag = resp.headers["ETag"]

    resp_304 = await _get_snapshot(hass, entry.entry_id, rec.file_path, if_none_match=etag)
    assert resp_304.status == 304
    assert resp_304.headers["ETag"] == etag

    # Mutable timelapse GIFs force ETag revalidation (no-cache) instead of 5-minute HTTP caching.
    tl_rel = timelapse_rel_path_for_run("Stream View Tent", coord.stored_state.current_run_id)
    tl_disk = Path(hass.config.path(EXPORT_DIR_NAME)) / tl_rel
    tl_disk.parent.mkdir(parents=True, exist_ok=True)
    tl_disk.write_bytes(b"GIF89a")
    resp_gif = await _get_snapshot(hass, entry.entry_id, tl_rel)
    assert isinstance(resp_gif, web.FileResponse)
    assert resp_gif.status == 200
    assert resp_gif.content_type == "image/gif"
    assert resp_gif.headers["Cache-Control"] == "private, no-cache"
    gif_etag = resp_gif.headers["ETag"]
    resp_gif_304 = await _get_snapshot(hass, entry.entry_id, tl_rel, if_none_match=gif_etag)
    assert resp_gif_304.status == 304
    assert resp_gif_304.headers["Cache-Control"] == "private, no-cache"

    # 4) Export ZIP streaming cleans up temp ZIP even when client write raises CancelledError
    async def _fake_prepare(
        self: web.StreamResponse, request: web.BaseRequest
    ) -> web.StreamResponse:
        del request
        return self

    zip_view = KrautControlExportZipView()
    with (
        patch.object(web.StreamResponse, "prepare", new=_fake_prepare),
        patch.object(
            web.StreamResponse, "write", new=AsyncMock(side_effect=asyncio.CancelledError)
        ),
    ):
        with pytest.raises(asyncio.CancelledError):
            await zip_view.get(
                _as_web_request(CaptureStreamRequest(hass)),
                entry.entry_id,
                "current",
            )
    # Only the intentionally-untouched symlink from step 1 remains; the cancelled temp ZIP was removed.
    assert [p.name for p in tmp_dir.glob("kraut_control_export_*.zip")] == [
        "kraut_control_export_sym.zip"
    ]


async def test_shared_media_ownership_upload_exclusion_timelapse_sync_and_cross_run_delete(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify shared ownership/desync, upload exclusion protection, timelapse sync, and cross-run
    disk delete safety.
    """
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 8, 10, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Integrity Tent", with_camera=True)
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(days=20),
        phase_started_at=now - timedelta(days=10),
    )

    p1 = "snapshots/integrity_tent/run_001/day010.jpg"
    p2 = "snapshots/integrity_tent/run_001/day012.jpg"
    p_up = "snapshots/integrity_tent/run_001/day012_upload.jpg"
    for rel in (p1, p2, p_up):
        fp = export_dir / rel
        fp.parent.mkdir(parents=True, exist_ok=True)
        fp.write_bytes(make_jpeg_bytes())

    t1 = now - timedelta(days=10)
    t2 = now - timedelta(days=8)
    snap_0 = RunJournalEntry(
        entry_id="snap-0",
        timestamp_utc=t1,
        run_day=10,
        phase="early_veg",
        phase_day=10,
        tags=("snapshot",),
        content="",
        starred=False,
        media=(
            JournalMedia(
                file_path=p1,
                captured_at=t1,
                camera_id="camera.journal_cam",
                camera_label="Tent Cam",
                exclude_from_timelapse=False,
            ),
        ),
    )
    note_1 = RunJournalEntry(
        entry_id="note-1",
        timestamp_utc=t2,
        run_day=12,
        phase="early_flower",
        phase_day=2,
        tags=("training",),
        content="Topped canopy",
        starred=True,
        media=(
            JournalMedia(
                file_path=p1,
                captured_at=t1,
                camera_id="camera.journal_cam",
                camera_label="Tent Cam",
                exclude_from_timelapse=True,  # Intentional desync vs snap-0 (False)
            ),
            JournalMedia(
                file_path=p_up,
                captured_at=t2,
                source="upload",
                exclude_from_timelapse=True,
            ),
        ),
    )
    snap_2 = RunJournalEntry(
        entry_id="snap-2",
        timestamp_utc=t2 + timedelta(hours=1),
        run_day=12,
        phase="early_flower",
        phase_day=2,
        tags=("snapshot",),
        content="",
        media=(
            JournalMedia(
                file_path=p2,
                captured_at=t2 + timedelta(hours=1),
                camera_id="camera.journal_cam",
                camera_label="Tent Cam",
                exclude_from_timelapse=False,
            ),
        ),
    )
    coord.stored_state.current_run_journal = [snap_0, note_1, snap_2]

    # unique_run_media sources entry_id, starred, text, tags, run_day consistently from note-1.
    projected = {m.file_path: m for m in unique_run_media(coord.stored_state.current_run_journal)}
    assert projected[p1].entry_id == "note-1"
    assert projected[p1].starred is True
    assert projected[p1].text == "Topped canopy"
    assert projected[p1].tags == ("training",)
    assert projected[p1].run_day == 12
    assert projected[p1].exclude_from_timelapse is True

    # Clearing desync via snap-0 (whose own flag is already False) propagates False to note-1.
    await coord.async_update_journal_entry(entry_id="snap-0", exclude_from_timelapse=False)
    refreshed = {e.entry_id: e for e in coord.stored_state.current_run_journal}
    assert refreshed["snap-0"].media[0].exclude_from_timelapse is False
    assert refreshed["note-1"].media[0].exclude_from_timelapse is False
    assert (
        unique_run_media(coord.stored_state.current_run_journal)[0].exclude_from_timelapse is False
    )

    # Entry-wide exclude_from_timelapse=False on note-1 never clears exclusion on upload media.
    await coord.async_update_journal_entry(entry_id="note-1", exclude_from_timelapse=False)
    note_after = next(e for e in coord.stored_state.current_run_journal if e.entry_id == "note-1")
    upload_media = next(m for m in note_after.media if m.file_path == p_up)
    assert upload_media.source == "upload"
    assert upload_media.exclude_from_timelapse is True

    # add_journal_entry(exclude_from_timelapse=True) on linked photo propagates & removes GIF.
    active_tl_rel = timelapse_rel_path_for_run("Integrity Tent", coord.stored_state.current_run_id)
    active_tl_file = export_dir / active_tl_rel
    active_tl_file.parent.mkdir(parents=True, exist_ok=True)
    active_tl_file.write_bytes(b"GIF89aACTIVE")

    added_excl, _, _ = await coord.async_add_journal_entry(
        text="Blurry latest frame",
        use_latest_snapshot=True,
        exclude_from_timelapse=True,
    )
    assert added_excl.media[0].file_path == p2
    assert added_excl.media[0].exclude_from_timelapse is True
    snap_2_after = next(e for e in coord.stored_state.current_run_journal if e.entry_id == "snap-2")
    assert snap_2_after.media[0].exclude_from_timelapse is True
    # Only 1 eligible frame (p1) remains -> existing timelapse GIF was deleted!
    assert not active_tl_file.exists()

    # Editing timestamp on an unshared owned photo updates m.captured_at & rebuilds timelapse.
    await coord.async_update_journal_entry(entry_id="snap-2", exclude_from_timelapse=False)
    await coord.async_delete_journal_entry(entry_id=added_excl.entry_id)
    active_tl_file.write_bytes(b"GIF89aBEFORE_TS_EDIT")
    new_ts = t1 - timedelta(hours=2)
    upd_ts, _ = await coord.async_update_journal_entry(
        entry_id="snap-2",
        timestamp=new_ts.isoformat(),
    )
    assert upd_ts.timestamp_utc == new_ts
    assert upd_ts.media[0].captured_at == new_ts
    # Timelapse was rebuilt with the reordered frames.
    assert active_tl_file.is_file()
    assert active_tl_file.read_bytes() != b"GIF89aBEFORE_TS_EDIT"

    # Editing timestamp on note-1 must NOT change shared p1's captured_at (different timestamp & shared).
    note_new_ts = t2 + timedelta(hours=4)
    upd_note, _ = await coord.async_update_journal_entry(
        entry_id="note-1",
        timestamp=note_new_ts.isoformat(),
    )
    p1_on_note = next(m for m in upd_note.media if m.file_path == p1)
    p_up_on_note = next(m for m in upd_note.media if m.file_path == p_up)
    assert p1_on_note.captured_at == t1
    assert p_up_on_note.captured_at == note_new_ts

    # Archived cross-run reference check preserves p2 on disk while an archived run
    # references it, and add_journal_entry(exclude_from_timelapse=True) on an archived run prunes
    # and removes the archived timelapse GIF.
    arch_p1 = "snapshots/integrity_tent/run_000/a1.jpg"
    (export_dir / arch_p1).parent.mkdir(parents=True, exist_ok=True)
    (export_dir / arch_p1).write_bytes(make_jpeg_bytes())
    arch_tl_rel = "snapshots/integrity_tent/run_000/timelapse.gif"
    (export_dir / arch_tl_rel).write_bytes(b"GIF89aARCH")
    coord.stored_state.run_history.append(
        LastRunSummary(
            started_at=now - timedelta(days=40),
            finished_at=now - timedelta(days=21),
            total_days=19,
            flower_days=0,
            total_energy_kwh=8.0,
            run_id="run-000",
            run_number=0,
            timelapse_paths=(("camera.journal_cam", arch_tl_rel),),
            journal=(
                RunJournalEntry(
                    entry_id="arch-p1",
                    timestamp_utc=now - timedelta(days=30),
                    run_day=10,
                    phase="early_veg",
                    phase_day=10,
                    tags=("snapshot",),
                    media=(
                        JournalMedia(
                            file_path=arch_p1,
                            captured_at=now - timedelta(days=30),
                            camera_id="camera.journal_cam",
                        ),
                    ),
                ),
                RunJournalEntry(
                    entry_id="arch-p2",
                    timestamp_utc=t2,
                    run_day=5,
                    phase="early_veg",
                    phase_day=5,
                    tags=("snapshot",),
                    media=(
                        JournalMedia(file_path=p2, captured_at=t2, camera_id="camera.journal_cam"),
                    ),
                ),
            ),
        )
    )
    await coord.async_add_journal_entry(
        run_id="run-000",
        text="Exclude archived frame",
        snapshot_paths=[arch_p1],
        exclude_from_timelapse=True,
    )
    arch_after_excl = coord.find_archived_run("run-000")
    assert arch_after_excl is not None
    assert dict(arch_after_excl.timelapse_paths) == {}
    assert not (export_dir / arch_tl_rel).exists()

    _, deleted_active = await coord.async_delete_journal_entry(entry_id="snap-2")
    assert deleted_active == []
    assert (export_dir / p2).is_file()

    # Once the archived reference is also deleted, p2 is removed from disk.
    _, deleted_arch = await coord.async_delete_journal_entry(entry_id="arch-p2", run_id="run-000")
    assert deleted_arch == [p2]
    assert not (export_dir / p2).exists()


async def test_post_harvest_archived_routing_toctou_and_activity_detail(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify post-harvest archived routing, TOCTOU revalidation, and activity details."""
    hass.config.config_dir = str(tmp_path)
    run_start = datetime(2026, 6, 1, 8, 0, 0, tzinfo=UTC)
    # Non-zero seconds reproduce UI minute-truncation (0..59.999s before finished_at).
    finished_at = datetime(2026, 6, 20, 14, 30, 45, tzinfo=UTC)
    freezer.move_to(finished_at)
    entry = await setup_journal_tent(
        hass, name="Post Harvest Tent", genetics=GeneticsType.PHOTOPERIOD.value
    )
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    activity_events: list[dict[str, object]] = []

    @callback
    def _on_activity(event: Event[dict[str, object]]) -> None:
        activity_events.append(dict(event.data))

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    try:
        arch_snap_rel = "snapshots/post_harvest_tent/run_001/day010.jpg"
        arch_snap_disk = export_dir / arch_snap_rel
        arch_snap_disk.parent.mkdir(parents=True, exist_ok=True)
        arch_snap_disk.write_bytes(make_jpeg_bytes())

        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            run_started_at=run_start,
            phase_started_at=run_start,
        )
        coord.stored_state.current_run_phase_history = [
            PhaseRecord(phase="early_flower", started_at=run_start)
        ]
        coord.stored_state.current_run_journal = [
            RunJournalEntry(
                entry_id="arch-snap-1",
                timestamp_utc=run_start + timedelta(days=10),
                run_day=10,
                phase="early_flower",
                phase_day=10,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path=arch_snap_rel,
                        captured_at=run_start + timedelta(days=10),
                        camera_id="camera.journal_cam",
                    ),
                ),
            ),
        ]

        await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
        assert coord.stored_state.current_run_id == "run-001"
        assert coord.stored_state.last_run_summary is not None
        assert coord.stored_state.last_run_summary.run_id == "run-001"
        assert coord.stored_state.current_run_journal == []

        # Default minute-truncated UI timestamp (45s before finished_at) + archived photo
        # must route to the archived run, NOT active Drying (which would raise snapshot_not_found).
        ui_default_ts = datetime(2026, 6, 20, 14, 30, 0, tzinfo=UTC)
        freezer.move_to(finished_at + timedelta(hours=4))
        with patch(
            "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
            new=AsyncMock(return_value=(22.0, 50.0, 1.1)),
        ):
            arch_entry, _, arch_rid = await coord.async_add_journal_entry(
                text="",
                body="\n  ## Harvest check  \nAll milky",
                snapshot_paths=[arch_snap_rel],
                timestamp=ui_default_ts.isoformat(),
                run_id="run-001",
            )
            # Explicit run_id="run-001" with omitted timestamp also routes to archive.
            arch_no_ts, _, arch_no_ts_rid = await coord.async_add_journal_entry(
                text="",
                snapshot_paths=[arch_snap_rel],
                run_id="run-001",
            )
            # Explicit run_id="run-001" with timestamp strictly after finished_at + 60s
            # routes to active Drying, as does run_id="current".
            dry_ts_entry, _, dry_ts_rid = await coord.async_add_journal_entry(
                text="Drying room 60/60",
                timestamp=(finished_at + timedelta(hours=2)).isoformat(),
                run_id="run-001",
            )
            dry_cur_entry, _, dry_cur_rid = await coord.async_add_journal_entry(
                text="Current drying note",
                run_id="current",
            )

        assert arch_rid == "run-001"
        assert arch_no_ts_rid == "run-001"
        assert dry_ts_rid == "run-001"
        assert dry_cur_rid == "run-001"
        arch_now = coord.find_archived_run("run-001")
        assert arch_now is not None
        arch_ids = {e.entry_id for e in arch_now.journal}
        active_ids = {e.entry_id for e in coord.stored_state.current_run_journal}
        assert {arch_entry.entry_id, arch_no_ts.entry_id} <= arch_ids
        assert {dry_ts_entry.entry_id, dry_cur_entry.entry_id} == active_ids

        # Body-only entry falls back to first trimmed body line; photo-only omits blank detail.
        await hass.async_block_till_done()
        journal_evs = [ev for ev in activity_events if ev.get("kind") == "journal_entry"]
        assert any(ev.get("detail") == "## Harvest check" for ev in journal_evs)
        assert any("detail" not in ev for ev in journal_evs)

        # update_run_metadata(run_id="run-001") during Drying edits ONLY archived run-001
        # and NEVER overwrites active entry.data[CONF_GENETICS_TYPE] or current_run_metadata!
        await coord.async_update_run_metadata(
            run_id="run-001",
            genetics_type=GeneticsType.AUTOFLOWER.value,
            cultivar="Archived Cultivar",
        )
        assert entry.data[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
        assert coord.stored_state.current_run_metadata.cultivar != "Archived Cultivar"
        arch_meta_run = coord.find_archived_run("run-001")
        assert arch_meta_run is not None
        assert arch_meta_run.metadata.cultivar == "Archived Cultivar"
        assert arch_meta_run.metadata.genetics_type == GeneticsType.AUTOFLOWER.value

        # Active Drying metadata update via run_id="current" updates active (and mirrors archive).
        await coord.async_update_run_metadata(run_id="current", cultivar="Drying Mirror")
        assert coord.stored_state.current_run_metadata.cultivar == "Drying Mirror"

        # TOCTOU timestamp revalidation inside tick_lock rejects out-of-bounds rollover.
        # Move entry into an active run, then shrink run_started_at during unlocked backfill.
        freezer.move_to(finished_at + timedelta(days=5))

        async def _advance_run_start_during_backfill(
            *_args: object, **_kwargs: object
        ) -> tuple[float | None, float | None, float | None]:
            # Simulate start_new_run / phase_day shift moving run_started_at past target_ts.
            coord.stored_state.counters = replace(
                coord.stored_state.counters,
                run_started_at=finished_at + timedelta(days=3),
            )
            return (21.5, 58.0, 1.0)

        with (
            patch(
                "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
                side_effect=_advance_run_start_during_backfill,
            ),
            pytest.raises(ServiceValidationError) as toctou_err,
        ):
            await coord.async_update_journal_entry(
                entry_id=dry_cur_entry.entry_id,
                timestamp=(finished_at + timedelta(hours=3)).isoformat(),
                run_id="current",
            )
        assert toctou_err.value.translation_key == "journal_timestamp_out_of_range"
    finally:
        unsub()


def test_journal_trichome_tag_text_and_container_id_normalization() -> None:
    """Verify trichome bounds/sentinels, AI metadata, tag/text/body caps, and media indexing."""
    # Trichome parser: valid splits, full clear / UNSET, and invalid/partial/bool/float inputs
    assert _parse_trichome_reading(None, None, None) is None
    assert _parse_trichome_reading(UNSET, UNSET, UNSET) is None
    assert _parse_trichome_reading(15, 70, 15) == TrichomeReading(15, 70, 15)
    assert _parse_trichome_reading(50.0, 40.0, 10.0) == TrichomeReading(50, 40, 10)

    for bad_triple in (
        (True, 99, 0),
        (False, 50, 50),
        (50.5, 49.5, 0),
        (float("nan"), 50, 50),
        (float("inf"), 0, 0),
        (-5, 55, 50),
        (101, 0, -1),
        (20, 70, 20),
        (0, 0, 0),
        (20, 80, UNSET),
        (20, 80, None),
        (None, UNSET, UNSET),
        (None, None, UNSET),
    ):
        with pytest.raises(ServiceValidationError) as tri_err:
            _parse_trichome_reading(*bad_triple)
        assert tri_err.value.translation_key == "invalid_trichome_reading"

    # AI metadata passthrough returns an already-typed AiJournalMetadata instance unchanged
    ai_meta = AiJournalMetadata(ai_task_entity="ai_task.grow_check", language="en")
    assert _normalize_ai_metadata(ai_meta) is ai_meta

    # Title & content normalization handle non-strings and strip trailing spaces after length slicing
    assert normalize_journal_title(None) is None
    assert normalize_journal_title("   \n\t ") is None
    assert normalize_journal_title("  Hello\n  world  ") == "Hello world"
    long_title = "x" * (MAX_JOURNAL_TITLE_LENGTH - 1) + "   tail"
    assert normalize_journal_title(long_title) == "x" * (MAX_JOURNAL_TITLE_LENGTH - 1)
    assert normalize_journal_content(None) == ""
    assert normalize_journal_content(42) == ""
    long_content = "b" * (MAX_JOURNAL_CONTENT_LENGTH - 2) + "   tail"
    assert normalize_journal_content(long_content) == "b" * (MAX_JOURNAL_CONTENT_LENGTH - 2)

    # Tag coercion handles bare strings, mixed sequences, and non-sequences cleanly
    assert _coerce_tags("training") == ("training",)
    assert _coerce_tags(["note", 123, "Custom"]) == ("note", "Custom")
    assert _coerce_tags(None) == ()
    assert _coerce_tags(b"training") == ()
    assert _coerce_tags(123) == ()

    # Bare strings are treated as single IDs rather than iterated character-by-character
    assert _normalize_container_ids("jar_01") == ("jar_01",)
    assert _normalize_container_ids([" jar_01 ", "", "jar_01", "jar_02"]) == ("jar_01", "jar_02")
    assert _normalize_container_ids(cast(Sequence[str], b"jar_01")) == ()
    assert _normalize_explicit_snapshot_args("snapshots/t/r1/a.jpg") == ["snapshots/t/r1/a.jpg"]
    assert _normalize_explicit_snapshot_args(
        ["  ", "snapshots/t/r1/a.jpg", "snapshots/t/r1/a.jpg"]
    ) == ["snapshots/t/r1/a.jpg"]
    assert _normalize_explicit_snapshot_args(cast(Sequence[str], b"snapshots/t/r1/a.jpg")) == []

    # Trichome-only entry defaults to trichome_check; bare/burp-only entry defaults to note
    assert _resolve_initial_tags(
        tags=UNSET,
        category=UNSET,
        has_title_or_content=False,
        has_media=False,
        has_trichomes=True,
    ) == (JOURNAL_TAG_TRICHOME_CHECK,)
    assert _resolve_initial_tags(
        tags=UNSET,
        category=UNSET,
        has_title_or_content=False,
        has_media=False,
        has_trichomes=False,
    ) == (JOURNAL_TAG_NOTE,)

    # Media path indexing ORs exclude_from_timelapse and existing_media preserves entry metadata
    t0 = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=1)
    p1 = "snapshots/t/r1/p1.jpg"
    e_incl = RunJournalEntry(
        entry_id="e-incl",
        timestamp_utc=t0,
        run_day=1,
        phase="early_flower",
        phase_day=1,
        tags=("snapshot",),
        media=(JournalMedia(file_path=p1, captured_at=t0, exclude_from_timelapse=False),),
    )
    e_excl = RunJournalEntry(
        entry_id="e-excl",
        timestamp_utc=t1,
        run_day=1,
        phase="early_flower",
        phase_day=1,
        tags=("note",),
        content="Blurry frame",
        media=(JournalMedia(file_path=p1, captured_at=t1, exclude_from_timelapse=True),),
    )
    indexed = _index_run_media_by_path([e_incl, e_excl])
    assert indexed[p1].exclude_from_timelapse is True

    # Blank/non-string items are skipped, duplicates deduped, and existing_media metadata wins
    own_media = JournalMedia(file_path=p1, captured_at=t1, camera_label="Own Label")
    resolved = _validate_and_resolve_media_paths(
        ["  ", 123, p1, f"/{p1}"],
        run_entries=[e_incl],
        existing_media=(own_media,),
    )
    assert resolved == (own_media,)


async def test_journal_upload_cap_eviction_timelapse_sync_and_store_save_rollback(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify combined capture+upload cap leaves no orphans, eviction syncs timelapses, and failed saves roll back."""
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 9, 1, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Rollback Cap Tent", with_camera=True)
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(days=30),
        phase_started_at=now - timedelta(days=10),
    )

    # 1) Combined live capture (1) + 8 valid uploads + empty + corrupt bytes caps at 8 files on disk
    existing_rel = "snapshots/rollback_cap_tent/run_001/existing_ref.jpg"
    (export_dir / existing_rel).parent.mkdir(parents=True, exist_ok=True)
    (export_dir / existing_rel).write_bytes(make_jpeg_bytes(color=(10, 90, 20)))
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="existing-ref",
            timestamp_utc=now - timedelta(hours=5),
            run_day=20,
            phase="early_veg",
            phase_day=10,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=existing_rel,
                    captured_at=now - timedelta(hours=5),
                    camera_id="camera.journal_cam",
                ),
            ),
        )
    ]

    uploads: list[bytes] = [
        b"",
        b"not-a-jpeg",
        *[make_jpeg_bytes(color=(20 + i * 10, 120, 40)) for i in range(8)],
    ]
    snaps_root = export_dir / "snapshots"
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(make_jpeg_bytes(color=(80, 140, 30))),
    ):
        capped_entry, snap_status, _ = await coord.async_add_journal_entry(
            text="Maxed out photo entry",
            attach_snapshot=True,
            uploaded_photos=uploads,
            snapshot_paths=[existing_rel],
        )
    assert snap_status == "captured"
    assert len(capped_entry.media) == MAX_JOURNAL_SNAPSHOT_PATHS
    # Disk holds exactly existing_rel + 1 camera capture + 7 uploads (no orphaned 8th upload!)
    disk_jpegs = {p.relative_to(export_dir).as_posix() for p in snaps_root.rglob("*.jpg")}
    assert disk_jpegs == {existing_rel, *capped_entry.snapshot_paths}

    # 2) Store save failure on active add rolls back current_run_journal & curing_last_burped
    #    and deletes newly uploaded JPEG from disk.
    journal_before = list(coord.stored_state.current_run_journal)
    burped_before = dict(coord.stored_state.curing_last_burped)
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        await coord.async_add_journal_entry(
            text="Will fail save",
            uploaded_photos=[make_jpeg_bytes(color=(200, 10, 10))],
            curing_container_ids=["jar-rollback"],
        )
    assert coord.stored_state.current_run_journal == journal_before
    assert coord.stored_state.curing_last_burped == burped_before
    assert {p.relative_to(export_dir).as_posix() for p in snaps_root.rglob("*.jpg")} == disk_jpegs

    # 3) Store save failure on update and delete rolls back journal & burp timestamps without
    #    deleting attached media on disk.
    burp_ts = now - timedelta(hours=2)
    burp_entry, _, _ = await coord.async_add_journal_entry(
        text="Burp with photo",
        uploaded_photos=[make_jpeg_bytes(color=(150, 150, 20))],
        curing_container_ids="jar-1",
        timestamp=burp_ts.isoformat(),
    )
    burp_photo = burp_entry.snapshot_paths[0]
    assert coord.stored_state.curing_last_burped["jar-1"] == burp_ts

    with (
        patch(
            "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
            new=AsyncMock(return_value=(None, None, None)),
        ),
        patch.object(coord.store, "async_save", side_effect=OSError("update save failed")),
        pytest.raises(OSError, match="update save failed"),
    ):
        await coord.async_update_journal_entry(
            entry_id=burp_entry.entry_id,
            text="Rolled back edit",
            snapshot_paths=[],
            timestamp=(burp_ts - timedelta(hours=1)).isoformat(),
        )
    reloaded_burp = next(
        e for e in coord.stored_state.current_run_journal if e.entry_id == burp_entry.entry_id
    )
    assert reloaded_burp.content == "Burp with photo"
    assert reloaded_burp.snapshot_paths == (burp_photo,)
    assert coord.stored_state.curing_last_burped["jar-1"] == burp_ts
    assert (export_dir / burp_photo).is_file()

    with (
        patch.object(coord.store, "async_save", side_effect=OSError("delete save failed")),
        pytest.raises(OSError, match="delete save failed"),
    ):
        await coord.async_delete_journal_entry(entry_id=burp_entry.entry_id)
    assert any(e.entry_id == burp_entry.entry_id for e in coord.stored_state.current_run_journal)
    assert coord.stored_state.curing_last_burped["jar-1"] == burp_ts
    assert (export_dir / burp_photo).is_file()

    # 4) Archived store save failure rolls back archived run journal cleanly
    await coord.async_finish_run(next_phase=GrowthPhase.CURING, save_export=False)
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    arch_before = coord.find_archived_run("run-001")
    assert arch_before is not None
    with (
        patch.object(coord.store, "async_save", side_effect=OSError("arch save failed")),
        pytest.raises(OSError, match="arch save failed"),
    ):
        await coord.async_add_journal_entry(
            text="Arch save fails",
            run_id="run-001",
            uploaded_photos=[make_jpeg_bytes(color=(10, 10, 200))],
        )
    assert coord.find_archived_run("run-001") == arch_before

    # 5) Bounded-journal eviction of an older camera entry prunes & removes stale archived GIF,
    #    and an immediately evicted backdated burp entry does not advance curing_last_burped.
    evict_p1 = "snapshots/rollback_cap_tent/run_000/ev1.jpg"
    evict_p2 = "snapshots/rollback_cap_tent/run_000/ev2.jpg"
    evict_tl = "snapshots/rollback_cap_tent/run_000/timelapse.gif"
    for rel in (evict_p1, evict_p2):
        fp = export_dir / rel
        fp.parent.mkdir(parents=True, exist_ok=True)
        fp.write_bytes(make_jpeg_bytes())
    (export_dir / evict_tl).write_bytes(b"GIF89aSTALE")

    arch_base = now - timedelta(days=60)
    full_journal: list[RunJournalEntry] = [
        RunJournalEntry(
            entry_id="ev-cam-0",
            timestamp_utc=arch_base,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            content="Oldest camera note to be evicted",
            media=(
                JournalMedia(
                    file_path=evict_p1,
                    captured_at=arch_base,
                    camera_id="camera.journal_cam",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="ev-cam-1",
            timestamp_utc=arch_base + timedelta(minutes=1),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            content="Second camera note kept",
            media=(
                JournalMedia(
                    file_path=evict_p2,
                    captured_at=arch_base + timedelta(minutes=1),
                    camera_id="camera.journal_cam",
                ),
            ),
        ),
        *[
            RunJournalEntry(
                entry_id=f"fill-{idx:04d}",
                timestamp_utc=arch_base + timedelta(minutes=idx + 2),
                run_day=2,
                phase="early_veg",
                phase_day=2,
                tags=("note",),
                content=f"Filler note {idx}",
            )
            for idx in range(MAX_JOURNAL_ENTRIES_PER_RUN - 2)
        ],
    ]
    coord.stored_state.run_history.insert(
        0,
        LastRunSummary(
            started_at=arch_base - timedelta(hours=1),
            finished_at=arch_base + timedelta(days=5),
            total_days=5,
            flower_days=0,
            total_energy_kwh=4.0,
            run_id="run-000",
            run_number=0,
            timelapse_paths=(("camera.journal_cam", evict_tl),),
            journal=tuple(full_journal),
        ),
    )

    # Adding a newer note evicts ev-cam-0 -> deletes evict_p1 & prunes/removes stale evict_tl!
    await coord.async_add_journal_entry(
        run_id="run-000",
        text="Pushes oldest camera entry out",
        timestamp=(arch_base + timedelta(days=4)).isoformat(),
    )
    arch_evicted = coord.find_archived_run("run-000")
    assert arch_evicted is not None
    assert all(e.entry_id != "ev-cam-0" for e in arch_evicted.journal)
    assert not (export_dir / evict_p1).exists()
    assert (export_dir / evict_p2).is_file()
    assert arch_evicted.timelapse_paths == ()
    assert not (export_dir / evict_tl).exists()

    # Backdated burp entry older than all 500 kept entries is immediately evicted without
    # polluting curing_last_burped.
    await coord.async_add_journal_entry(
        run_id="run-000",
        text="Too old burp note",
        timestamp=(arch_base - timedelta(minutes=30)).isoformat(),
        curing_container_ids=["jar-never-kept"],
    )
    assert "jar-never-kept" not in coord.stored_state.curing_last_burped


async def test_journal_update_delete_edge_cases_burp_recompute_and_toctou_add(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify explicit active run_id routing, partial timelapse maps, upload unlink/delete,
    cross-run timestamp media sync, burp recomputation, and add-path TOCTOU guards.
    """
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 9, 10, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Edge Crud Tent", with_camera=True)
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(days=20),
        phase_started_at=now - timedelta(days=10),
    )

    # 1) Explicit run_id matching active unarchived current_run_id routes to active run;
    #    trichome-only entry defaults to trichome_check tag; partial clear fails, full clear works.
    tri_entry, _, tri_rid = await coord.async_add_journal_entry(
        run_id="run-001",
        trichome_clear_pct=20,
        trichome_cloudy_pct=70,
        trichome_amber_pct=10,
    )
    assert tri_rid == "run-001"
    assert tri_entry.tags == (JOURNAL_TAG_TRICHOME_CHECK,)

    with pytest.raises(ServiceValidationError) as partial_tri_err:
        await coord.async_update_journal_entry(
            entry_id=tri_entry.entry_id,
            trichome_clear_pct=None,
        )
    assert partial_tri_err.value.translation_key == "invalid_trichome_reading"

    cleared_tri, _ = await coord.async_update_journal_entry(
        entry_id=tri_entry.entry_id,
        text="Cleared trichomes",
        trichome_clear_pct=None,
        trichome_cloudy_pct=None,
        trichome_amber_pct=None,
    )
    assert cleared_tri.trichome_reading is None

    # Non-string title=None clears title when content exists; invalid timestamp type raises
    upd_body, _ = await coord.async_update_journal_entry(
        entry_id=tri_entry.entry_id,
        title=None,
        content="Kept via content",
    )
    assert upd_body.title is None
    assert upd_body.content == "Kept via content"

    with pytest.raises(ServiceValidationError) as bad_ts_err:
        await coord.async_update_journal_entry(
            entry_id=tri_entry.entry_id,
            timestamp=12345,
        )
    assert bad_ts_err.value.translation_key == "invalid_journal_timestamp"

    # 2) Partial media_exclude_from_timelapse map with blank/slash keys leaves unmatched photo alone,
    #    and unlinking / deleting upload photos skips camera timelapse sync while removing JPEGs.
    cam_a = "snapshots/edge_crud_tent/run_001/cam_a.jpg"
    cam_b = "snapshots/edge_crud_tent/run_001/cam_b.jpg"
    for rel in (cam_a, cam_b):
        fp = export_dir / rel
        fp.parent.mkdir(parents=True, exist_ok=True)
        fp.write_bytes(make_jpeg_bytes())
    multi_entry = RunJournalEntry(
        entry_id="multi-cam",
        timestamp_utc=now - timedelta(hours=3),
        run_day=18,
        phase="early_veg",
        phase_day=8,
        tags=("snapshot",),
        media=(
            JournalMedia(
                file_path=cam_a,
                captured_at=now - timedelta(hours=3),
                camera_id="camera.journal_cam",
                exclude_from_timelapse=False,
            ),
            JournalMedia(
                file_path=cam_b,
                captured_at=now - timedelta(hours=3),
                camera_id="camera.journal_cam",
                exclude_from_timelapse=False,
            ),
        ),
    )
    coord.stored_state.current_run_journal.append(multi_entry)
    upd_partial, _ = await coord.async_update_journal_entry(
        entry_id="multi-cam",
        media_exclude_from_timelapse={"   ": True, "///": False, cam_a: True},
    )
    assert upd_partial.media[0].exclude_from_timelapse is True
    assert upd_partial.media[1].exclude_from_timelapse is False

    up_entry, _, _ = await coord.async_add_journal_entry(
        text="Upload only",
        uploaded_photos=[make_jpeg_bytes(color=(30, 60, 90)), make_jpeg_bytes(color=(90, 60, 30))],
    )
    up_p1, up_p2 = up_entry.snapshot_paths
    await coord.async_update_journal_entry(entry_id=up_entry.entry_id, snapshot_paths=[up_p1])
    assert not (export_dir / up_p2).exists()
    _, del_up_files = await coord.async_delete_journal_entry(entry_id=up_entry.entry_id)
    assert del_up_files == [up_p1]
    assert not (export_dir / up_p1).exists()

    # 3) _recompute_curing_last_burped scans active + archived entries with mixed order & other jars
    t_old = now - timedelta(days=5)
    t_new = now - timedelta(days=1)
    coord.stored_state.current_run_journal.extend(
        [
            RunJournalEntry(
                entry_id="burp-new",
                timestamp_utc=t_new,
                run_day=19,
                phase="curing",
                phase_day=9,
                tags=("note",),
                content="Newer burp",
                burped_container_ids=("jar-a", "jar-other"),
            ),
            RunJournalEntry(
                entry_id="burp-old",
                timestamp_utc=t_old,
                run_day=15,
                phase="curing",
                phase_day=5,
                tags=("note",),
                content="Older burp",
                burped_container_ids=("jar-a",),
            ),
        ]
    )
    _recompute_curing_last_burped(coord.stored_state, ())
    _recompute_curing_last_burped(coord.stored_state, ("jar-a", "jar-missing"))
    assert coord.stored_state.curing_last_burped["jar-a"] == t_new
    assert "jar-other" not in coord.stored_state.curing_last_burped
    assert "jar-missing" not in coord.stored_state.curing_last_burped

    # Backdated burp note must not move curing_last_burped backward (monotonic advance)
    with patch(
        "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
        new=AsyncMock(return_value=(None, None, None)),
    ):
        await coord.async_add_journal_entry(
            text="Older backdated burp",
            timestamp=(t_old - timedelta(hours=2)).isoformat(),
            curing_container_ids=["jar-a"],
        )
    assert coord.stored_state.curing_last_burped["jar-a"] == t_new

    # 4) Editing timestamp on an archived entry while active run AND another archived run hold media
    #    exercises cross-run _collect_other_referenced_media_paths cleanly.
    arch_shared = "snapshots/edge_crud_tent/run_000/shared.jpg"
    arch_own = "snapshots/edge_crud_tent/run_000/own.jpg"
    arch_other = "snapshots/edge_crud_tent/run_999/other.jpg"
    for rel in (arch_shared, arch_own, arch_other):
        fp = export_dir / rel
        fp.parent.mkdir(parents=True, exist_ok=True)
        fp.write_bytes(make_jpeg_bytes())

    t_arch = now - timedelta(days=35)
    t_arch_moved = t_arch + timedelta(hours=6)
    coord.stored_state.run_history.extend(
        [
            LastRunSummary(
                started_at=now - timedelta(days=45),
                finished_at=now - timedelta(days=25),
                total_days=20,
                flower_days=0,
                total_energy_kwh=10.0,
                run_id="run-000",
                run_number=0,
                journal=(
                    RunJournalEntry(
                        entry_id="arch-edit-ts",
                        timestamp_utc=t_arch,
                        run_day=10,
                        phase="early_veg",
                        phase_day=10,
                        tags=("note",),
                        content="Archived entry with shared + own photo",
                        media=(
                            JournalMedia(file_path=arch_shared, captured_at=t_arch),
                            JournalMedia(file_path=arch_own, captured_at=t_arch),
                        ),
                    ),
                ),
            ),
            LastRunSummary(
                started_at=now - timedelta(days=70),
                finished_at=now - timedelta(days=50),
                total_days=20,
                flower_days=0,
                total_energy_kwh=10.0,
                run_id="run-prev",
                run_number=1,
                journal=(
                    RunJournalEntry(
                        entry_id="arch-other-ref",
                        timestamp_utc=now - timedelta(days=60),
                        run_day=10,
                        phase="early_veg",
                        phase_day=10,
                        tags=("snapshot",),
                        media=(
                            JournalMedia(file_path=arch_shared, captured_at=t_arch),
                            JournalMedia(
                                file_path=arch_other, captured_at=now - timedelta(days=60)
                            ),
                        ),
                    ),
                ),
            ),
        ]
    )
    with patch(
        "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
        new=AsyncMock(return_value=(23.1, 55.2, 1.04)),
    ):
        upd_arch_ts, _ = await coord.async_update_journal_entry(
            entry_id="arch-edit-ts",
            run_id="run-000",
            timestamp=t_arch_moved.isoformat(),
        )
    by_fp = {m.file_path: m for m in upd_arch_ts.media}
    assert by_fp[arch_shared].captured_at == t_arch
    assert by_fp[arch_own].captured_at == t_arch_moved

    # 5) TOCTOU on async_add_journal_entry:
    #    a) Archived run vanishes during unlocked backfill -> raises run_not_found & cleans upload
    vanished_uploads: list[str] = []

    async def _upload_and_drop_archive(
        hass_arg: HomeAssistant,
        *,
        raw_bytes: bytes,
        growbox_name: str,
        run_id: str,
        run_day: int,
        now_utc: datetime,
    ) -> JournalMedia | None:
        rec = await async_save_uploaded_journal_photo(
            hass_arg,
            raw_bytes=raw_bytes,
            growbox_name=growbox_name,
            run_id=run_id,
            run_day=run_day,
            now_utc=now_utc,
        )
        assert rec is not None
        vanished_uploads.append(rec.file_path)
        coord.stored_state.run_history = [
            r for r in coord.stored_state.run_history if r.run_id != "run-prev"
        ]
        return rec

    with (
        patch(
            "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
            new=AsyncMock(return_value=(None, None, None)),
        ),
        patch(
            "custom_components.kraut_control.runs.journal_service.async_save_uploaded_journal_photo",
            side_effect=_upload_and_drop_archive,
        ),
        pytest.raises(ServiceValidationError) as vanished_err,
    ):
        await coord.async_add_journal_entry(
            text="Archive drops mid-upload",
            run_id="run-prev",
            uploaded_photos=[make_jpeg_bytes(color=(12, 34, 56))],
        )
    assert vanished_err.value.translation_key == "run_not_found"
    assert len(vanished_uploads) == 1
    assert not (export_dir / vanished_uploads[0]).exists()

    #    b) Active run rolls over during unlocked upload without attach_snapshot -> discards upload
    rollover_uploads: list[str] = []

    async def _upload_and_rollover(
        hass_arg: HomeAssistant,
        *,
        raw_bytes: bytes,
        growbox_name: str,
        run_id: str,
        run_day: int,
        now_utc: datetime,
    ) -> JournalMedia | None:
        rec = await async_save_uploaded_journal_photo(
            hass_arg,
            raw_bytes=raw_bytes,
            growbox_name=growbox_name,
            run_id=run_id,
            run_day=run_day,
            now_utc=now_utc,
        )
        assert rec is not None
        rollover_uploads.append(rec.file_path)
        coord.stored_state.run_counter += 1
        return rec

    with patch(
        "custom_components.kraut_control.runs.journal_service.async_save_uploaded_journal_photo",
        side_effect=_upload_and_rollover,
    ):
        rolled_entry, rolled_status, rolled_rid = await coord.async_add_journal_entry(
            text="Live note during upload rollover",
            uploaded_photos=[make_jpeg_bytes(color=(65, 43, 21))],
        )
    assert rolled_rid == "run-002"
    assert rolled_status is None
    assert rolled_entry.snapshot_paths == ()
    assert len(rollover_uploads) == 1
    assert not (export_dir / rollover_uploads[0]).exists()

    #    c) Backdated active add whose run_started_at advances past entry_ts during backfill fails
    async def _advance_start_on_add(
        *_args: object, **_kwargs: object
    ) -> tuple[float | None, float | None, float | None]:
        coord.stored_state.counters = replace(
            coord.stored_state.counters,
            run_started_at=now - timedelta(hours=1),
        )
        return (22.0, 55.0, 1.0)

    with (
        patch(
            "custom_components.kraut_control.runs.journal_service.async_backfill_climate_context",
            side_effect=_advance_start_on_add,
        ),
        pytest.raises(ServiceValidationError) as add_toctou_err,
    ):
        await coord.async_add_journal_entry(
            text="Backdated note invalidated by concurrent run start",
            timestamp=(now - timedelta(days=5)).isoformat(),
        )
    assert add_toctou_err.value.translation_key == "journal_timestamp_out_of_range"


async def test_journal_ai_capacity_capture_guards_and_missing_file_delete(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify per-run AI entry cap, attach_snapshot guard statuses, and already-deleted media."""
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 9, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)

    # 1) Tent without a camera reports snapshot_status="no_camera"
    no_cam_entry = await setup_journal_tent(hass, name="No Cam Tent", with_camera=False)
    no_cam_coord = no_cam_entry.runtime_data.coordinator
    added_no_cam, no_cam_status, _ = await no_cam_coord.async_add_journal_entry(
        text="Attempt photo without camera",
        attach_snapshot=True,
    )
    assert no_cam_status == "no_camera"
    assert added_no_cam.snapshot_paths == ()

    # 2) Camera-equipped tent: dark-period guards, capture failure, AI cap, and missing-file delete
    cam_entry = await setup_journal_tent(hass, name="Guard Cap Tent", with_camera=True)
    coord = cam_entry.runtime_data.coordinator

    with patch.object(
        coord, "camera_capture_block_key", return_value="dark_period_flowering_snapshot_blocked"
    ):
        _, fl_status, _ = await coord.async_add_journal_entry(
            text="Flowering dark guard",
            attach_snapshot=True,
        )
    assert fl_status == "dark_period_flowering_guard"

    with patch.object(
        coord, "camera_capture_block_key", return_value="dark_period_snapshot_blocked"
    ):
        _, dark_status, _ = await coord.async_add_journal_entry(
            text="Veg dark guard",
            attach_snapshot=True,
        )
    assert dark_status == "dark_period_guard"

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(None),
    ):
        _, fail_status, _ = await coord.async_add_journal_entry(
            text="Camera offline",
            attach_snapshot=True,
        )
    assert fail_status == "capture_failed"

    # AI entry cap: entries below MAX_AI_CHECK_ENTRIES_PER_RUN succeed; at cap raises
    ai_meta = AiJournalMetadata(ai_task_entity="ai_task.grow_advisor", language="en")
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id=f"ai-{idx:03d}",
            timestamp_utc=now - timedelta(minutes=MAX_AI_CHECK_ENTRIES_PER_RUN - idx),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("ai_check",),
            content=f"AI check {idx}",
            ai_metadata=ai_meta,
        )
        for idx in range(MAX_AI_CHECK_ENTRIES_PER_RUN - 1)
    ]
    last_allowed, _, _ = await coord.async_add_journal_entry(
        text="Final allowed AI check",
        ai_metadata=ai_meta,
    )
    assert last_allowed.ai_metadata == ai_meta

    with pytest.raises(ServiceValidationError) as cap_err:
        await coord.async_add_journal_entry(
            text="Over AI cap",
            ai_metadata=ai_meta,
        )
    assert cap_err.value.translation_key == "journal_ai_check_limit_reached"

    # Deleting an entry whose backing media file is already gone on disk succeeds with empty list
    ghost_rel = "snapshots/guard_cap_tent/run_001/already_removed.jpg"
    coord.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="ghost-media",
            timestamp_utc=now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(JournalMedia(file_path=ghost_rel, captured_at=now, source="upload"),),
        )
    )
    _, deleted_ghost = await coord.async_delete_journal_entry(entry_id="ghost-media")
    assert deleted_ghost == []


async def test_journal_title_content_crud_activity_detail_and_legacy_aliases(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify canonical title/content CRUD, title-only entries, activity detail, and legacy aliases."""
    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 8, 12, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(hass, name="Title Content Tent", with_camera=False)
    coord = entry.runtime_data.coordinator

    activity_details: list[str] = []
    orig_emit = coord.emit_lifecycle_activity

    def _capture_activity(*, kind: str, reason_key: str, detail: str = "") -> None:
        if kind == "journal_entry":
            activity_details.append(detail)
        orig_emit(kind=kind, reason_key=reason_key, detail=detail)

    with patch.object(coord, "emit_lifecycle_activity", side_effect=_capture_activity):
        # 1) Canonical title-only entry is valid and sets activity detail to title
        title_only, _, _ = await coord.async_add_journal_entry(
            title="  Flipped to 12/12\nschedule  ",
            tags=("milestone",),
        )
        assert title_only.title == "Flipped to 12/12 schedule"
        assert title_only.content == ""

        # 2) Canonical title + multi-line content prefers title for activity detail
        both_entry, _, _ = await coord.async_add_journal_entry(
            title="Week 4 Feeding",
            content="## Nutrients\n- 2 ml/L bloom\n- 1 ml/L calmag",
            tags=("watering_feeding",),
        )
        assert both_entry.title == "Week 4 Feeding"
        assert both_entry.content == "## Nutrients\n- 2 ml/L bloom\n- 1 ml/L calmag"

        # 3) Content-only multi-line entry uses first line of content for activity detail
        content_only, _, _ = await coord.async_add_journal_entry(
            content="First summary line\nSecond detail line",
        )
        assert content_only.title is None
        assert content_only.content == "First summary line\nSecond detail line"

        # 4) Explicit title with empty content folds legacy text + body into content
        hybrid_add, _, _ = await coord.async_add_journal_entry(
            title="Explicit Title",
            text="Legacy short text",
            body="Legacy body details",
        )
        assert hybrid_add.title == "Explicit Title"
        assert hybrid_add.content == "Legacy short text\n\nLegacy body details"

        # 5) Explicit title with single legacy text folds cleanly without blank separator
        hybrid_single, _, _ = await coord.async_add_journal_entry(
            title="Single Legacy",
            text="Only legacy text",
        )
        assert hybrid_single.title == "Single Legacy"
        assert hybrid_single.content == "Only legacy text"

        # 6) Trichome-only entry emits empty activity detail
        await coord.async_add_journal_entry(
            trichome_clear_pct=10,
            trichome_cloudy_pct=80,
            trichome_amber_pct=10,
        )

    assert activity_details == [
        "Flipped to 12/12 schedule",
        "Week 4 Feeding",
        "First summary line",
        "Explicit Title",
        "Single Legacy",
        "",
    ]

    # 7) Update matrix: clearing content keeps title-only valid; clearing title keeps content valid
    cleared_content, _ = await coord.async_update_journal_entry(
        entry_id=both_entry.entry_id,
        content=None,
    )
    assert cleared_content.title == "Week 4 Feeding"
    assert cleared_content.content == ""

    restored_content, _ = await coord.async_update_journal_entry(
        entry_id=both_entry.entry_id,
        content="Updated notes",
    )
    cleared_title, _ = await coord.async_update_journal_entry(
        entry_id=restored_content.entry_id,
        title="",
    )
    assert cleared_title.title is None
    assert cleared_title.content == "Updated notes"

    # Clearing both title and content on a text-only entry fails validation
    with pytest.raises(ServiceValidationError) as empty_err:
        await coord.async_update_journal_entry(
            entry_id=both_entry.entry_id,
            title=None,
            content="",
        )
    assert empty_err.value.translation_key == "journal_text_empty"

    # 8) Legacy update aliases: both text + body (with UNSET title vs explicit title) & body-only
    upd_legacy_both, _ = await coord.async_update_journal_entry(
        entry_id=both_entry.entry_id,
        text="Legacy Headline",
        body="Legacy Markdown body",
    )
    assert upd_legacy_both.title == "Legacy Headline"
    assert upd_legacy_both.content == "Legacy Markdown body"

    upd_legacy_with_title, _ = await coord.async_update_journal_entry(
        entry_id=both_entry.entry_id,
        title="Pinned Title",
        text="Part A",
        body="Part B",
    )
    assert upd_legacy_with_title.title == "Pinned Title"
    assert upd_legacy_with_title.content == "Part A\n\nPart B"

    upd_legacy_one_empty, _ = await coord.async_update_journal_entry(
        entry_id=both_entry.entry_id,
        text="Only legacy text kept",
        body=None,
    )
    assert upd_legacy_one_empty.title == "Pinned Title"
    assert upd_legacy_one_empty.content == "Only legacy text kept"

    upd_legacy_body_only, _ = await coord.async_update_journal_entry(
        entry_id=both_entry.entry_id,
        body="Body-only patch",
    )
    assert upd_legacy_body_only.title == "Pinned Title"
    assert upd_legacy_body_only.content == "Body-only patch"

    upd_legacy_clear_body, _ = await coord.async_update_journal_entry(
        entry_id=both_entry.entry_id,
        body=None,
    )
    assert upd_legacy_clear_body.title == "Pinned Title"
    assert upd_legacy_clear_body.content == ""
