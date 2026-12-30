"""Tests for Grow Journal & Photo Timeline (Store, Service, Export, AI, Auth HTTP, WS)."""

from __future__ import annotations

import io
import os
import zipfile
from collections.abc import Callable, Mapping
from dataclasses import replace as dc_replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import pytest
from aiohttp import web
from aiohttp.test_utils import make_mocked_request
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.http import KEY_HASS
from homeassistant.core import HomeAssistant, State
from homeassistant.exceptions import ServiceValidationError
from PIL import Image, ImageSequence

from custom_components.kraut_control.advisors.ai import (
    AI_SECTION_JOURNAL,
    available_ai_sections,
    build_live_context_markdown,
)
from custom_components.kraut_control.const import (
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_GENETICS_TYPE,
    CONF_TENT_CAMERAS,
    DOMAIN,
    EXPORT_DIR_NAME,
    JOURNAL_TAG_MILESTONE,
    JOURNAL_TAG_NOTE,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    JOURNAL_TAG_TRAINING,
    JOURNAL_TAG_TRICHOME_CHECK,
    JOURNAL_TAG_WATERING_FEEDING,
    MAX_JOURNAL_ENTRIES_PER_RUN,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_DELETE_JOURNAL_ENTRY,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SNAPSHOTS_SUBDIR_NAME,
)
from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
from custom_components.kraut_control.engine import GeneticsType, GrowthPhase
from custom_components.kraut_control.frontend import (
    KrautControlSnapshotView,
    build_journal_response,
    build_section_config,
)
from custom_components.kraut_control.frontend.const import (
    API_SNAPSHOTS_BASE_URL,
    WS_TYPE_JOURNAL,
)
from custom_components.kraut_control.frontend.schemas import JournalPayload
from custom_components.kraut_control.frontend.snapshots_view import _normalize_relative_path
from custom_components.kraut_control.frontend.widgets.journal import (
    _serialize_timeline_items,
    _snapshot_api_url,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.logbook import format_activity_message
from custom_components.kraut_control.persistence import (
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
)
from custom_components.kraut_control.runs.export import (
    RUN_SELECTION_CURRENT,
    async_build_growbox_export,
    format_export_markdown,
)
from custom_components.kraut_control.runs.export.markdown import _md_table_cell
from custom_components.kraut_control.runs.snapshot_service import (
    find_persisted_archived_timelapse,
)
from custom_components.kraut_control.runs.snapshots import (
    async_ensure_run_timelapse,
    ensure_run_timelapse_sync,
    is_timelapse_fresh,
    timelapse_rel_path_for_run,
)

from ._helpers import (
    FakeWsConnection,
    assert_matches_typeddict,
    create_tent,
    invoke_zip_view,
    make_jpeg_bytes,
    patch_camera_fetch,
    setup_journal_tent,
    status_entity_id,
)


def _as_dict(value: object) -> dict[str, object]:
    assert isinstance(value, dict)
    return value


def _as_dict_list(value: object) -> list[dict[str, object]]:
    assert isinstance(value, list)
    return [_as_dict(item) for item in value]


def _as_str_list(value: object) -> list[str]:
    assert isinstance(value, list)
    assert all(isinstance(item, str) for item in value)
    return value


def _make_snapshot_request(
    hass: HomeAssistant,
    *,
    headers: Mapping[str, str] | None = None,
) -> web.Request:
    return make_mocked_request(
        "GET",
        API_SNAPSHOTS_BASE_URL,
        headers=dict(headers) if headers is not None else None,
        app={KEY_HASS: hass},
    )


def _sample_gif_bytes() -> bytes:
    buf = io.BytesIO()
    f1 = Image.new("RGB", (16, 16), color=(10, 100, 10))
    f2 = Image.new("RGB", (16, 16), color=(20, 150, 20))
    f1.save(buf, format="GIF", save_all=True, append_images=[f2], duration=200, loop=0)
    return buf.getvalue()


def test_store_journal_roundtrip_validation_and_capping() -> None:
    """StoredGrowboxState persists, validates, caps, and backward-loads journal entries."""
    now = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState()
    for i in range(MAX_JOURNAL_ENTRIES_PER_RUN + 5):
        state.append_journal_entry(
            RunJournalEntry(
                entry_id=f"e{i:03d}",
                timestamp_utc=now + timedelta(minutes=i),
                run_day=10,
                phase="early_veg",
                phase_day=4,
                tags=(JOURNAL_TAG_TRAINING,),
                content=f"Entry {i}",
                canopy_temp_c=24.5,
                canopy_rh_pct=60.0,
                leaf_vpd_kpa=1.08,
                media=(
                    (
                        JournalMedia(
                            file_path="snapshots/tent/run_001/day010.jpg",
                            captured_at=now + timedelta(minutes=i),
                        ),
                    )
                    if i % 2 == 0
                    else ()
                ),
            )
        )
    assert len(state.current_run_journal) == MAX_JOURNAL_ENTRIES_PER_RUN
    assert state.current_run_journal[0].entry_id == "e005"
    assert state.current_run_journal[-1].entry_id == f"e{MAX_JOURNAL_ENTRIES_PER_RUN + 4:03d}"

    state.append_archived_run(
        LastRunSummary(
            finished_at=now,
            total_days=70,
            flower_days=56,
            total_energy_kwh=95.0,
            run_id="run-001",
            run_number=1,
            journal=(state.current_run_journal[-1],),
        )
    )
    raw = state.to_dict()
    # Inject malformed entries & unknown category to test defensive deserialization
    raw["current_run_journal"].append({"timestamp_utc": now.isoformat(), "phase": "early_veg"})
    raw["current_run_journal"].append("not-a-dict")
    raw["current_run_journal"].append(
        {
            "timestamp_utc": (
                now + timedelta(minutes=MAX_JOURNAL_ENTRIES_PER_RUN + 10)
            ).isoformat(),
            "phase": "early_veg",
            "category": "unknown_cat",
            "text": "Fallback category note",
            "run_day": 12,
            "phase_day": 3,
        }
    )

    restored = StoredGrowboxState.from_dict(raw)
    assert len(restored.current_run_journal) == MAX_JOURNAL_ENTRIES_PER_RUN
    assert restored.current_run_journal[0].entry_id == "e006"
    assert restored.current_run_journal[0].canopy_temp_c == 24.5
    assert restored.current_run_journal[0].canopy_rh_pct == 60.0
    assert restored.current_run_journal[0].leaf_vpd_kpa == 1.08
    assert len(restored.current_run_journal[0].media) == 1
    assert restored.current_run_journal[0].media[0].file_path == "snapshots/tent/run_001/day010.jpg"
    assert restored.current_run_journal[-1].category == JOURNAL_TAG_NOTE
    assert restored.current_run_journal[-1].tags == ("unknown_cat",)
    assert restored.current_run_journal[-1].content == "Fallback category note"
    assert len(restored.run_history) == 1
    assert len(restored.run_history[0].journal) == 1
    assert restored.run_history[0].journal[0].content == f"Entry {MAX_JOURNAL_ENTRIES_PER_RUN + 4}"

    # Missing journal keys default cleanly to empty collections
    raw.pop("current_run_journal")
    raw["run_history"][0].pop("journal")
    missing_journal = StoredGrowboxState.from_dict(raw)
    assert missing_journal.current_run_journal == []
    assert missing_journal.run_history[0].journal == ()


async def test_journal_service_climate_context_camera_guards_and_logbook(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify add_journal_entry with climate context, lights-on capture, dark guard, and Logbook."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    day_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(day_now)
    entry = await setup_journal_tent(
        hass,
        name="Alpha Tent",
        phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="06:00:00",
        with_camera=True,
        with_light=True,
        snapshots_per_day=None,
        rh_pct="62.0",
    )
    status_eid = status_entity_id(hass, entry.entry_id)

    with pytest.raises(ServiceValidationError) as empty_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {"entity_id": status_eid, "text": "   "},
            blocking=True,
        )
    assert empty_err.value.translation_key == "journal_text_empty"

    # 1) Lights-ON (12:00 UTC / local) with attach_snapshot=True captures JPEG & records climate
    with patch_camera_fetch(make_jpeg_bytes()) as mock_cam:
        resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Topped side branches and fed CalMag",
                "tags": [JOURNAL_TAG_WATERING_FEEDING],
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    assert resp is not None
    assert mock_cam.call_count == 1
    created = _as_dict(resp["entry"])
    assert created["growbox"] == "Alpha Tent"
    assert created["run_id"] == "run-001"
    assert created["run_day"] == 1
    assert created["phase"] == GrowthPhase.EARLY_FLOWER.value
    assert created["category"] == JOURNAL_TAG_WATERING_FEEDING
    assert created["tags"] == [JOURNAL_TAG_WATERING_FEEDING]
    assert created["snapshot_status"] == "captured"
    created_paths = _as_str_list(created["snapshot_paths"])
    assert len(created_paths) == 1
    assert (tmp_path / EXPORT_DIR_NAME / created_paths[0]).is_file()
    assert created["canopy_temp_c"] == pytest.approx(24.5, abs=0.1)
    assert created["canopy_rh_pct"] == pytest.approx(62.0, abs=0.5)
    assert isinstance(created["leaf_vpd_kpa"], float)
    assert 0.5 < created["leaf_vpd_kpa"] < 2.0

    # 2) Flowering dark period (23:00): Invariant #4 blocks camera capture while saving the note
    freezer.move_to(datetime(2026, 6, 15, 23, 0, tzinfo=UTC))
    with patch_camera_fetch(make_jpeg_bytes()) as mock_cam_dark:
        dark_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Checked humidity at night",
                "category": "note",
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    assert dark_resp is not None
    assert mock_cam_dark.call_count == 0
    dark_entry = _as_dict(dark_resp["entry"])
    assert dark_entry["content"] == "Checked humidity at night"
    assert dark_entry["category"] == JOURNAL_TAG_NOTE
    assert dark_entry["snapshot_status"] == "dark_period_flowering_guard"
    assert dark_entry["snapshot_paths"] == []

    # 3) use_latest_snapshot=True reuses the last daytime photo
    reuse_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "text": "Referenced morning photo for comparison",
            "category": "milestone",
            "use_latest_snapshot": True,
        },
        blocking=True,
        return_response=True,
    )
    assert reuse_resp is not None
    reuse_entry = _as_dict(reuse_resp["entry"])
    assert reuse_entry["category"] == JOURNAL_TAG_MILESTONE
    assert reuse_entry["snapshot_status"] == "reused_latest"
    assert reuse_entry["snapshot_paths"] == created_paths

    # 4) Non-flowering dark period (veg at 02:00) reports dark_period_guard
    coord = entry.runtime_data.coordinator
    coord.stored_state.active_phase = GrowthPhase.EARLY_VEG
    freezer.move_to(datetime(2026, 6, 16, 2, 0, tzinfo=UTC))
    with patch_camera_fetch(make_jpeg_bytes()) as mock_cam_veg_dark:
        veg_dark_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Veg night note",
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    assert veg_dark_resp is not None
    assert mock_cam_veg_dark.call_count == 0
    veg_dark_entry = _as_dict(veg_dark_resp["entry"])
    assert veg_dark_entry["snapshot_status"] == "dark_period_guard"
    assert veg_dark_entry["snapshot_paths"] == []

    # 5) Camera capture failure still preserves the journal note cleanly
    freezer.move_to(day_now)
    with patch_camera_fetch(None):
        fail_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Camera offline note",
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    assert fail_resp is not None
    fail_entry = _as_dict(fail_resp["entry"])
    assert fail_entry["content"] == "Camera offline note"
    assert fail_entry["snapshot_status"] == "capture_failed"
    assert fail_entry["snapshot_paths"] == []

    msg_en = format_activity_message(
        {"kind": "journal_entry", "reason_key": "training", "detail": "LST tie-down"},
        language="en",
    )
    msg_de = format_activity_message(
        {"kind": "journal_entry", "reason_key": "watering_feeding", "detail": "CalMag 1 ml/L"},
        language="de",
    )
    assert msg_en == "Journal (Training): LST tie-down"
    assert msg_de == "Tagebuch (Gießen / Düngen): CalMag 1 ml/L"


async def test_journal_no_camera_and_no_snapshot_branches(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify no_camera and no_snapshot_available branches on a tent without camera."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))
    entry = await setup_journal_tent(
        hass, name="NoCam Tent", with_camera=False, with_light=True, snapshots_per_day=None
    )
    status_eid = status_entity_id(hass, entry.entry_id)

    r1 = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "text": "No cam", "attach_snapshot": True},
        blocking=True,
        return_response=True,
    )
    assert r1 is not None
    r1_entry = _as_dict(r1["entry"])
    assert r1_entry["content"] == "No cam"
    assert r1_entry["snapshot_status"] == "no_camera"
    assert r1_entry["snapshot_paths"] == []

    r2 = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "text": "No snap yet", "use_latest_snapshot": True},
        blocking=True,
        return_response=True,
    )
    assert r2 is not None
    r2_entry = _as_dict(r2["entry"])
    assert r2_entry["content"] == "No snap yet"
    assert r2_entry["snapshot_status"] == "no_snapshot_available"
    assert r2_entry["snapshot_paths"] == []
    assert len(entry.runtime_data.coordinator.stored_state.current_run_journal) == 2


async def test_journal_export_ai_archiving_and_ws_timeline(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify journal in JSON/MD reports, AI context, run archiving, WS & dashboard."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    day_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(day_now)
    entry = await setup_journal_tent(
        hass, name="Timeline Tent", with_camera=True, with_light=True, snapshots_per_day=None
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    coord = entry.runtime_data.coordinator

    # Before any journal entries, 'journal' is not listed as an available AI section
    assert AI_SECTION_JOURNAL not in available_ai_sections(entry)

    with patch_camera_fetch(make_jpeg_bytes()):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "First defoliation pass",
                "category": "defoliation",
                "attach_snapshot": True,
            },
            blocking=True,
        )
        # Also capture one standalone snapshot (not attached to a journal entry)
        await coord.async_capture_snapshot(slot_key="manual")

    assert AI_SECTION_JOURNAL in available_ai_sections(entry)
    ai_md = build_live_context_markdown(hass, coord, selected_sections=[AI_SECTION_JOURNAL])
    assert "Recent Grow Journal Notes" in ai_md
    assert "First defoliation pass" in ai_md

    payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
    )
    assert len(payload["runs"][0]["journal"]) == 2
    md = format_export_markdown([payload])
    assert "#### Grow Journal (2)" in md
    assert "First defoliation pass" in md
    assert "[photo](./snapshots/" in md

    # Write active timelapse.gif so WS exposes has_timelapse alongside the deduped timeline
    active_tl_path = Path(
        hass.config.path(
            EXPORT_DIR_NAME,
            SNAPSHOTS_SUBDIR_NAME,
            "timeline_tent",
            "run_001",
            "timelapse.gif",
        )
    )

    def _write_tl(path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"GIF89a" + b"\x00" * 16)

    await hass.async_add_executor_job(_write_tl, active_tl_path)

    ws_handler = hass.data["websocket_api"][WS_TYPE_JOURNAL][0]
    fake_conn = FakeWsConnection()
    ws_handler(
        hass,
        fake_conn,
        {"id": 1, "type": WS_TYPE_JOURNAL, "language": "de", "growbox": "Timeline Tent"},
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert not fake_conn.errors
    assert len(fake_conn.results) == 1
    msg_id, ws_result = fake_conn.results[0]
    assert msg_id == 1
    assert_matches_typeddict(ws_result, JournalPayload, label="ws_journal")
    assert ws_result["found"] is True
    assert ws_result["selected_run"]["run_id"] == "run-001"
    assert ws_result["selected_run"]["journal_count"] == 2
    assert ws_result["selected_run"]["has_timelapse"] is True
    assert (
        ws_result["selected_run"]["timelapse_url"]
        == f"{API_SNAPSHOTS_BASE_URL}/{entry.entry_id}/snapshots/timeline_tent/run_001/timelapse.gif"
    )
    assert len(ws_result["snapshots"]) == 2
    assert len(ws_result["timeline"]) == 2
    assert all("entry_id" in item for item in ws_result["timeline"])
    assert any(JOURNAL_TAG_SNAPSHOT in item["tags"] for item in ws_result["timeline"])
    assert any("defoliation" in item["tags"] for item in ws_result["timeline"])

    # Phase transition automatically logs an editable/deletable phase_change journal entry
    await coord.async_select_phase_option(GrowthPhase.LATE_VEG.value)
    phase_ws = build_journal_response(hass, language="en", growbox="Timeline Tent")
    phase_items = [i for i in phase_ws["timeline"] if JOURNAL_TAG_PHASE_CHANGE in i["tags"]]
    assert len(phase_items) == 1
    await coord.async_delete_journal_entry(entry_id=phase_items[0]["entry_id"])
    phase_ws_after = build_journal_response(hass, language="en", growbox="Timeline Tent")
    assert not any(JOURNAL_TAG_PHASE_CHANGE in i["tags"] for i in phase_ws_after["timeline"])

    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {"entity_id": status_eid, "next_phase": "drying", "notes": "Clean harvest"},
        blocking=True,
    )
    assert coord.stored_state.current_run_journal == []
    assert len(coord.stored_state.run_history) == 1
    assert len(coord.stored_state.run_history[0].journal) == 2

    await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "text": "Day 4 dry check — stems still bend"},
        blocking=True,
    )

    # During Drying/Curing the active run and the archived cultivation run share run_id
    # "run-001"; the active one is addressed via the unambiguous "current" selector.
    post_harvest = build_journal_response(hass, language="en", growbox="Timeline Tent")
    assert [r["run_id"] for r in post_harvest["runs"]] == ["run-001", "run-001"]
    assert [r["selector"] for r in post_harvest["runs"]] == ["current", "run-001"]
    assert post_harvest["selected_run"]["status"] == "active"
    by_current = build_journal_response(
        hass, language="en", growbox="Timeline Tent", run_id="current"
    )
    assert by_current["selected_run"]["status"] == "active"
    assert by_current["selected_run"]["selector"] == "current"
    by_archive = build_journal_response(
        hass, language="en", growbox="Timeline Tent", run_id="run-001"
    )
    assert by_archive["selected_run"]["status"] == "completed"
    assert by_archive["selected_run"]["selector"] == "run-001"
    assert by_archive["selected_run"]["notes"] == "Clean harvest"
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {"entity_id": status_eid, "next_phase": "curing"},
        blocking=True,
    )
    # Drying-phase note merges into run-001's archived journal
    assert len(coord.stored_state.run_history[0].journal) == 3

    # Curing-phase note must also merge into run-001 when starting a new run
    await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {"entity_id": status_eid, "text": "Day 7 cure burp — 62% RH stable"},
        blocking=True,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {"entity_id": status_eid, "initial_phase": "seedling", "run_name": "Batch 2"},
        blocking=True,
    )
    assert coord.stored_state.current_run_id == "run-002"
    assert coord.stored_state.current_run_journal == []
    assert len(coord.stored_state.run_history[0].journal) == 4
    assert any("Day 7 cure burp" in j.content for j in coord.stored_state.run_history[0].journal)

    archived_resp = build_journal_response(
        hass, language="en", growbox="Timeline Tent", run_id="run-001"
    )
    assert_matches_typeddict(archived_resp, JournalPayload, label="archived_journal")
    assert archived_resp["selected_run"]["run_id"] == "run-001"
    assert archived_resp["selected_run"]["status"] == "completed"
    assert archived_resp["selected_run"]["notes"] == "Clean harvest"
    assert len(archived_resp["runs"]) == 2
    assert archived_resp["runs"][0]["run_id"] == "run-002"
    assert archived_resp["runs"][1]["run_id"] == "run-001"

    missing_resp = build_journal_response(hass, language="en", growbox="Does Not Exist")
    assert_matches_typeddict(missing_resp, JournalPayload, label="missing_journal")
    assert missing_resp["found"] is False

    sec = build_section_config(hass, section="journal", growbox="Timeline Tent", language="de")
    assert sec["cards"][1]["type"] == "custom:kraut-control-journal-card"


async def test_authenticated_snapshot_http_view_and_traversal_protection(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """KrautControlSnapshotView enforces auth, exact entry allowlist, and traversal checks."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    day_now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(day_now)
    entry_a = await setup_journal_tent(
        hass, name="Vault Tent A", with_camera=True, with_light=True, snapshots_per_day=None
    )
    entry_b = await setup_journal_tent(
        hass, name="Vault Tent B", with_camera=True, with_light=True, snapshots_per_day=None
    )

    view = KrautControlSnapshotView()
    assert view.requires_auth is True
    assert view.url is not None
    assert view.url.startswith(API_SNAPSHOTS_BASE_URL)

    with patch_camera_fetch(make_jpeg_bytes()):
        rec_a_entry = await entry_a.runtime_data.coordinator.async_capture_snapshot()
    assert rec_a_entry is not None and rec_a_entry.media
    rec_a = rec_a_entry.media[0]

    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    tl_rel = f"{SNAPSHOTS_SUBDIR_NAME}/vault_tent_a/run_001/timelapse.gif"
    tl_file = export_dir / tl_rel
    await hass.async_add_executor_job(tl_file.write_bytes, _sample_gif_bytes())

    # Create a secret file outside snapshots/ and a symlink inside snapshots/ pointing outside
    secret_file = export_dir / "secret.jpg"
    await hass.async_add_executor_job(secret_file.write_bytes, b"TOP_SECRET")
    symlink_rel = f"{SNAPSHOTS_SUBDIR_NAME}/vault_tent_a/run_001/escape.jpg"
    symlink_file = export_dir / symlink_rel
    await hass.async_add_executor_job(symlink_file.symlink_to, secret_file)

    fake_req = _make_snapshot_request(hass)

    # 1) Valid JPEG on Tent A -> 200 image/jpeg + private cache & nosniff
    resp_jpg = await view.get(fake_req, entry_a.entry_id, rec_a.file_path)
    assert resp_jpg.status == 200
    assert resp_jpg.content_type == "image/jpeg"
    assert resp_jpg.headers["X-Content-Type-Options"] == "nosniff"
    assert resp_jpg.headers["Cache-Control"] == "private, max-age=300"

    # 2) Valid timelapse GIF on Tent A -> 200 image/gif with revalidation cache policy
    resp_gif = await view.get(fake_req, entry_a.entry_id, tl_rel)
    assert resp_gif.status == 200
    assert resp_gif.content_type == "image/gif"
    assert resp_gif.headers["Cache-Control"] == "private, no-cache"

    # 3) Cross-entry isolation: requesting Tent A's snapshot via Tent B's entry_id -> 404
    resp_cross = await view.get(fake_req, entry_b.entry_id, rec_a.file_path)
    assert resp_cross.status == 404
    assert resp_cross.headers["Cache-Control"] == "no-store"
    assert resp_cross.headers["X-Content-Type-Options"] == "nosniff"

    # 4) Unknown entry_id -> 404
    resp_unknown = await view.get(fake_req, "nonexistent-entry", rec_a.file_path)
    assert resp_unknown.status == 404

    # 5) Path traversal, null bytes, backslashes, wrong extensions -> 404
    for bad_path in (
        "../secret.jpg",
        "snapshots/../../secret.jpg",
        "/etc/passwd.jpg",
        "snapshots/vault_tent_a/run_001/note.md",
        "snapshots\\vault_tent_a\\run_001\\a.jpg",
        "snapshots/vault_tent_a/run_001/a.jpg\x00.png",
        "",
        "   ",
    ):
        assert _normalize_relative_path(bad_path) is None
        bad_resp = await view.get(fake_req, entry_a.entry_id, bad_path)
        assert bad_resp.status == 404

    # 6) Symlink escaping snapshots/ root -> 404 even if injected into state allowlist
    entry_a.runtime_data.coordinator.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="sym1",
            timestamp_utc=day_now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            content="Symlink test",
            media=(JournalMedia(file_path=symlink_rel, captured_at=day_now),),
        )
    )
    resp_sym = await view.get(fake_req, entry_a.entry_id, symlink_rel)
    assert resp_sym.status == 404

    # 7) Allowlisted path missing on disk -> 404
    missing_rel = f"{SNAPSHOTS_SUBDIR_NAME}/vault_tent_a/run_001/deleted.jpg"
    entry_a.runtime_data.coordinator.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="miss1",
            timestamp_utc=day_now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            content="Missing file test",
            media=(JournalMedia(file_path=missing_rel, captured_at=day_now),),
        )
    )
    resp_miss = await view.get(fake_req, entry_a.entry_id, missing_rel)
    assert resp_miss.status == 404

    # 8) Archived run snapshot remains accessible after active run lists are cleared
    entry_a.runtime_data.coordinator.stored_state.append_archived_run(
        LastRunSummary(
            finished_at=day_now,
            total_days=60,
            flower_days=45,
            total_energy_kwh=80.0,
            run_id="run-001",
            run_number=1,
            timelapse_paths=(("primary", tl_rel),),
            journal=(
                RunJournalEntry(
                    entry_id="arch1",
                    timestamp_utc=day_now,
                    run_day=12,
                    phase="early_flower",
                    phase_day=5,
                    tags=("milestone",),
                    content="Archived milestone",
                    media=(rec_a,),
                ),
            ),
        )
    )
    entry_a.runtime_data.coordinator.stored_state.current_run_journal = []
    resp_arch = await view.get(fake_req, entry_a.entry_id, rec_a.file_path)
    assert resp_arch.status == 200

    # Flowering active run & active_timelapse_rel_paths coverage
    coord_a = entry_a.runtime_data.coordinator
    coord_a.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    coord_a.stored_state.flower_started_at = day_now - timedelta(days=5)
    coord_a.stored_state.current_run_phase_history = []
    coord_a.stored_state.run_history = coord_a.stored_state.run_history[-1:]
    flower_resp = build_journal_response(
        hass,
        language="en",
        growbox="Vault Tent A",
        active_timelapse_rel_paths={tl_rel},
    )
    assert flower_resp["found"] is True
    assert flower_resp["selected_run"]["flower_days"] >= 1
    assert flower_resp["selected_run"]["has_timelapse"] is True
    assert len(flower_resp["runs"]) == 2

    # Cover last_run_summary-only allowlist fallback and OSError on unreadable snapshot
    coord_a.stored_state.run_history.append(
        LastRunSummary(
            finished_at=day_now,
            total_days=10,
            flower_days=0,
            total_energy_kwh=5.0,
            run_id="run-099",
            run_number=99,
            journal=(
                RunJournalEntry(
                    entry_id="arch99",
                    timestamp_utc=day_now,
                    run_day=1,
                    phase="early_veg",
                    phase_day=1,
                    tags=("snapshot",),
                    media=(rec_a,),
                ),
            ),
        )
    )
    resp_last_only = await view.get(fake_req, entry_a.entry_id, rec_a.file_path)
    assert resp_last_only.status == 200
    with patch.object(Path, "stat", side_effect=OSError("disk error")):
        resp_ioerr = await view.get(fake_req, entry_a.entry_id, rec_a.file_path)
        assert resp_ioerr.status == 404

    # Minimal journal entry (no climate context, no photo) in Markdown export & AI context
    coord_a.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="bare1",
            timestamp_utc=day_now,
            run_day=3,
            phase="early_veg",
            phase_day=3,
            tags=("note",),
            content="Plain note without climate or photo",
        )
    ]
    ai_bare = build_live_context_markdown(hass, coord_a, selected_sections=[AI_SECTION_JOURNAL])
    assert "Plain note without climate or photo" in ai_bare
    bare_export = await async_build_growbox_export(
        hass,
        entry_a,
        coord_a.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
    )
    bare_md = format_export_markdown([bare_export])
    assert "Plain note without climate or photo" in bare_md
    coord_a.stored_state.current_run_journal = []
    assert build_live_context_markdown(hass, coord_a, selected_sections=[AI_SECTION_JOURNAL]) == ""

    # ETag & 304 Not Modified on authenticated snapshots view
    etag = resp_last_only.headers.get("ETag")
    assert etag is not None
    req_304 = _make_snapshot_request(hass, headers={"If-None-Match": etag})
    resp_304 = await view.get(req_304, entry_a.entry_id, rec_a.file_path)
    assert resp_304.status == 304
    assert resp_304.headers["ETag"] == etag
    assert resp_304.headers["X-Content-Type-Options"] == "nosniff"


async def test_export_md_hardening_no_gif_reencode_and_diagnostics_redaction(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify MD table escaping, read-only export, & legacy URL redaction."""
    # 1) Markdown table escaping and timeline chronological ordering
    assert _md_table_cell("Recipe | A\nLine 2") == "Recipe \\| A Line 2"
    assert _md_table_cell(None) == ""
    t_base = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    tl_sorted = _serialize_timeline_items(
        entry_id="e1",
        journal=[
            RunJournalEntry(
                entry_id="e-old",
                timestamp_utc=t_base,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("note",),
                content="First",
            ),
            RunJournalEntry(
                entry_id="e-new",
                timestamp_utc=t_base + timedelta(seconds=1),
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("note",),
                content="Second",
            ),
        ],
        lang="en",
        labels={},
    )
    assert [row["entry_id"] for row in tl_sorted] == ["e-new", "e-old"]

    # 2) Sensitive journal/snapshot fields stay redacted in Diagnostics export
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    entry = await setup_journal_tent(
        hass, name="Legacy Cam Tent", with_light=True, snapshots_per_day=None
    )
    status_eid = status_entity_id(hass, entry.entry_id)
    hass.config_entries.async_update_entry(
        entry,
        options={
            **dict(entry.options),
            "export_path": "/secret/local/exports",
        },
    )
    await hass.async_block_till_done()
    diag = await async_get_config_entry_diagnostics(hass, entry)
    assert diag["entry"]["options"]["export_path"] == "**REDACTED**"

    # 3) Read-only export_run_data (save_to_file=False) does NOT invoke Pillow GIF generation,
    #    whereas save_to_file=True with include_timelapse=True DOES.
    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="snap-d1",
            timestamp_utc=now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(file_path="snapshots/legacy_cam_tent/run_001/d1.jpg", captured_at=now),
            ),
        ),
        RunJournalEntry(
            entry_id="snap-d2",
            timestamp_utc=now + timedelta(days=1),
            run_day=2,
            phase="early_veg",
            phase_day=2,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/legacy_cam_tent/run_001/d2.jpg",
                    captured_at=now + timedelta(days=1),
                ),
            ),
        ),
    ]
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_generate_run_timelapse",
        return_value="snapshots/legacy_cam_tent/run_001/timelapse.gif",
    ) as mock_gen_tl:
        resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_EXPORT_RUN_DATA,
            {
                "entity_id": status_eid,
                "run_selection": "current",
                "format": "markdown",
                "include_statistics": False,
                "include_timelapse": True,
                "save_to_file": False,
            },
            blocking=True,
            return_response=True,
        )
        assert isinstance(resp, dict)
        assert resp["format"] == "markdown"
        assert isinstance(resp["content"], str) and "Legacy Cam Tent" in resp["content"]
        assert "saved_paths" not in resp
        mock_gen_tl.assert_not_called()

        resp_save = await hass.services.async_call(
            DOMAIN,
            SERVICE_EXPORT_RUN_DATA,
            {
                "entity_id": status_eid,
                "run_selection": "current",
                "format": "json",
                "include_statistics": False,
                "include_timelapse": True,
                "save_to_file": True,
            },
            blocking=True,
            return_response=True,
        )
        assert isinstance(resp_save, dict)
        assert resp_save["format"] == "json"
        saved_paths = _as_str_list(resp_save["saved_paths"])
        assert len(saved_paths) == 1
        assert await hass.async_add_executor_job(Path(saved_paths[0]).is_file)
        mock_gen_tl.assert_called_once()

    # 4) Concurrent run change during snapshot capture drops stale snapshot path & cleans up file
    stale_rel = "snapshots/legacy_cam_tent/run_001/stale.jpg"
    stale_file = Path(hass.config.path(EXPORT_DIR_NAME)) / stale_rel

    def _write_stale_file() -> None:
        stale_file.parent.mkdir(parents=True, exist_ok=True)
        stale_file.write_bytes(make_jpeg_bytes())

    async def _snap_while_run_switches(*_args: object, **_kwargs: object) -> JournalMedia:
        await hass.async_add_executor_job(_write_stale_file)
        coord.stored_state.run_counter += 1
        return JournalMedia(
            captured_at=now,
            file_path=stale_rel,
        )

    with (
        patch(
            "custom_components.kraut_control.runs.journal_service.async_capture_run_snapshot",
            side_effect=_snap_while_run_switches,
        ),
        patch.object(coord, "camera_capture_block_key", return_value=None),
    ):
        j_entry, snap_status, resolved_run_id = await coord.async_add_journal_entry(
            text="Added during run rollover",
            attach_snapshot=True,
        )
        assert j_entry.snapshot_paths == ()
        assert snap_status == "discarded_run_changed"
        assert resolved_run_id == coord.stored_state.current_run_id
        assert not stale_file.exists()


async def test_active_run_zip_and_snapshot_view_timelapse_generation(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """ZIP & Play Timelapse build/refresh active-run GIFs, honor options, and cache fresh GIFs."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    tent = await create_tent(hass, "Timelapse Zip Tent")
    coord = tent.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    def _write_jpeg(rel_path: str, color: tuple[int, int, int]) -> Path:
        target = export_dir / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(make_jpeg_bytes(color=color))
        return target

    async def _fetch_zip(run_sel: str) -> tuple[int, dict[str, str], bytes]:
        return await invoke_zip_view(hass, tent.entry_id, run_sel)

    # 1) Single snapshot (< 2 photos): ZIP succeeds WITHOUT timelapse.gif
    s1_rel = "snapshots/timelapse_zip_tent/run_001/day001.jpg"
    await hass.async_add_executor_job(_write_jpeg, s1_rel, (120, 40, 40))
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="snap-1",
            timestamp_utc=now - timedelta(hours=2),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(JournalMedia(file_path=s1_rel, captured_at=now - timedelta(hours=2)),),
        )
    ]
    status, headers, raw_zip = await _fetch_zip("current")
    assert status == 200
    assert "run_1" in headers["Content-Disposition"]
    assert "run_001" not in headers["Content-Disposition"]
    with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
        assert "timelapse.gif" not in zf.namelist()
        assert "#### Timelapse" not in zf.read("report.md").decode("utf-8")

    # 2) Three snapshots on active run: ZIP generates & packs timelapse.gif + links it in report.md
    s2_rel = "snapshots/timelapse_zip_tent/run_001/day002.jpg"
    s3_rel = "snapshots/timelapse_zip_tent/run_001/day003.jpg"
    await hass.async_add_executor_job(_write_jpeg, s2_rel, (40, 120, 40))
    p3 = await hass.async_add_executor_job(_write_jpeg, s3_rel, (40, 40, 120))
    coord.stored_state.current_run_journal.extend(
        [
            RunJournalEntry(
                entry_id="snap-2",
                timestamp_utc=now - timedelta(hours=1),
                run_day=2,
                phase="early_veg",
                phase_day=2,
                tags=("snapshot",),
                media=(JournalMedia(file_path=s2_rel, captured_at=now - timedelta(hours=1)),),
            ),
            RunJournalEntry(
                entry_id="snap-3",
                timestamp_utc=now,
                run_day=3,
                phase="early_veg",
                phase_day=3,
                tags=("snapshot",),
                media=(JournalMedia(file_path=s3_rel, captured_at=now),),
            ),
        ]
    )
    # Journal payload exposes timelapse_enabled + timelapse_generate_url even before GIF exists on disk
    j_before = build_journal_response(hass, growbox=tent.title, language="en")
    assert j_before["timelapse_enabled"] is True
    assert j_before["selected_run"]["has_timelapse"] is False
    assert j_before["selected_run"]["timelapse_generate_url"] is not None

    status, _headers, raw_zip = await _fetch_zip("current")
    assert status == 200
    with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
        assert "timelapse.gif" in zf.namelist()
        gif_bytes = zf.read("timelapse.gif")
        assert gif_bytes.startswith(b"GIF8")
        with Image.open(io.BytesIO(gif_bytes)) as zgif:
            comment = zgif.info.get("comment")
            assert isinstance(comment, bytes) and comment.startswith(b"kc-tl:v2:")
            assert [fr.info.get("duration") for fr in ImageSequence.Iterator(zgif)] == [
                150,
                150,
                150,
            ]
        md_text = zf.read("report.md").decode("utf-8")
        assert "#### Timelapse" in md_text
        assert "![Timelapse — Run #1](./timelapse.gif)" in md_text

    tl_rel = timelapse_rel_path_for_run(tent.title, coord.stored_state.current_run_id)
    tl_path = export_dir / tl_rel
    assert await hass.async_add_executor_job(
        is_timelapse_fresh, export_dir, tl_rel, [s1_rel, s2_rel, s3_rel]
    )

    # 3) Second download reuses cached fresh GIF without rebuilding
    with patch(
        "custom_components.kraut_control.runs.snapshots.build_timelapse_gif",
    ) as mock_build:
        rel_out, rebuilt = await hass.async_add_executor_job(
            ensure_run_timelapse_sync, export_dir, [s1_rel, s2_rel, s3_rel], tl_rel
        )
        assert rel_out == tl_rel
        assert rebuilt is False
        mock_build.assert_not_called()

    # 4) Stale GIF (mtime older than newest snapshot) is regenerated on download
    stale_ts = p3.stat().st_mtime - 120.0
    await hass.async_add_executor_job(os.utime, tl_path, (stale_ts, stale_ts))
    assert not await hass.async_add_executor_job(
        is_timelapse_fresh, export_dir, tl_rel, [s1_rel, s2_rel, s3_rel]
    )
    rel_out, rebuilt = await hass.async_add_executor_job(
        ensure_run_timelapse_sync, export_dir, [s1_rel, s2_rel, s3_rel], tl_rel
    )
    assert rel_out == tl_rel
    assert rebuilt is True
    assert await hass.async_add_executor_job(
        is_timelapse_fresh, export_dir, tl_rel, [s1_rel, s2_rel, s3_rel]
    )

    # 5) Play Timelapse on-demand hook in KrautControlSnapshotView generates missing GIF
    await hass.async_add_executor_job(tl_path.unlink)
    snap_view = KrautControlSnapshotView()
    snap_req = _make_snapshot_request(hass)

    snap_resp = await snap_view.get(snap_req, tent.entry_id, tl_rel)
    assert isinstance(snap_resp, web.FileResponse)
    assert snap_resp.status == 200
    assert snap_resp.content_type == "image/gif"
    assert (await hass.async_add_executor_job(tl_path.read_bytes)).startswith(b"GIF8")

    # 5b) Legacy pre-v2 GIF (newer mtime, no kc-tl:v2: comment) auto-rebuilds via view and ZIP
    def _write_legacy_gif(path: Path) -> None:
        f_a = Image.new("RGB", (64, 48), (120, 40, 40)).convert("P", palette=Image.Palette.ADAPTIVE)
        f_b = Image.new("RGB", (64, 48), (40, 120, 40)).convert("P", palette=Image.Palette.ADAPTIVE)
        try:
            f_a.save(path, format="GIF", save_all=True, append_images=[f_b], duration=450, loop=0)
        finally:
            f_a.close()
            f_b.close()
        future = p3.stat().st_mtime + 120.0
        os.utime(path, (future, future))

    def _read_gif_comment_and_durations(path: Path) -> tuple[object, list[object]]:
        with Image.open(path) as gif:
            return gif.info.get("comment"), [
                fr.info.get("duration") for fr in ImageSequence.Iterator(gif)
            ]

    await hass.async_add_executor_job(_write_legacy_gif, tl_path)
    snap_rebuilt_resp = await snap_view.get(snap_req, tent.entry_id, tl_rel)
    assert snap_rebuilt_resp.status == 200
    view_comment, view_durations = await hass.async_add_executor_job(
        _read_gif_comment_and_durations, tl_path
    )
    assert isinstance(view_comment, bytes) and view_comment.startswith(b"kc-tl:v2:")
    assert view_durations == [150, 150, 150]

    await hass.async_add_executor_job(_write_legacy_gif, tl_path)
    status_legacy_zip, _headers_legacy, raw_legacy_zip = await _fetch_zip("current")
    assert status_legacy_zip == 200
    with zipfile.ZipFile(io.BytesIO(raw_legacy_zip)) as zf:
        with Image.open(io.BytesIO(zf.read("timelapse.gif"))) as rebuilt_zip_gif:
            z_comment = rebuilt_zip_gif.info.get("comment")
            assert isinstance(z_comment, bytes) and z_comment.startswith(b"kc-tl:v2:")
            assert [fr.info.get("duration") for fr in ImageSequence.Iterator(rebuilt_zip_gif)] == [
                150,
                150,
                150,
            ]

    # 6) Disabling CONF_CAMERA_TIMELAPSE_GIF omits timelapse from ZIP & journal generation URL
    hass.config_entries.async_update_entry(
        tent,
        options={**tent.options, CONF_CAMERA_TIMELAPSE_GIF: False},
    )
    await hass.async_block_till_done()
    j_off = build_journal_response(hass, growbox=tent.title, language="en")
    assert j_off["timelapse_enabled"] is False
    assert j_off["selected_run"]["timelapse_generate_url"] is None

    status, _headers, raw_zip_off = await _fetch_zip("current")
    assert status == 200
    with zipfile.ZipFile(io.BytesIO(raw_zip_off)) as zf:
        assert "timelapse.gif" not in zf.namelist()
        assert "#### Timelapse" not in zf.read("report.md").decode("utf-8")


async def test_timelapse_generation_edge_cases_legacy_path_and_orphan_guard(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify timelapse subsampling, error guards, legacy renamed-growbox path, and orphan GIF guard."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    tent = await create_tent(hass, "Timelapse Edge Tent")
    coord = tent.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    def _write_jpeg(rel_path: str, color: tuple[int, int, int]) -> Path:
        target = export_dir / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(make_jpeg_bytes(color=color))
        return target

    s1_rel = "snapshots/timelapse_edge_tent/run_001/day001.jpg"
    s2_rel = "snapshots/timelapse_edge_tent/run_001/day002.jpg"
    s3_rel = "snapshots/timelapse_edge_tent/run_001/day003.jpg"
    await hass.async_add_executor_job(_write_jpeg, s1_rel, (120, 40, 40))
    await hass.async_add_executor_job(_write_jpeg, s2_rel, (40, 120, 40))
    await hass.async_add_executor_job(_write_jpeg, s3_rel, (40, 40, 120))
    tl_rel = timelapse_rel_path_for_run(tent.title, coord.stored_state.current_run_id)

    # 1) Edge cases: < 2 photos, missing file freshness, subsampling, timeout & executor failure
    assert ensure_run_timelapse_sync(export_dir, [s1_rel], tl_rel) == (None, False)
    assert not is_timelapse_fresh(export_dir, tl_rel, [s1_rel, "snapshots/missing.jpg"])
    assert await async_ensure_run_timelapse(
        hass, growbox_name=tent.title, run_id="run-001", snapshot_rel_paths=[s1_rel]
    ) == (None, False)
    # Even frame subsampling caps frames while preserving first, middle, and last frames
    subsampled_rel, subsampled_rebuilt = await hass.async_add_executor_job(
        lambda: ensure_run_timelapse_sync(
            export_dir,
            [s1_rel, s3_rel, s2_rel, s1_rel, s3_rel],
            tl_rel,
            max_frames=3,
        )
    )
    assert subsampled_rel == tl_rel
    assert subsampled_rebuilt is True

    def _gif_frame_count(path: Path) -> int:
        with Image.open(path) as gif:
            return int(getattr(gif, "n_frames", 1))

    assert await hass.async_add_executor_job(_gif_frame_count, export_dir / tl_rel) == 3
    with patch(
        "custom_components.kraut_control.runs.snapshots.asyncio.wait_for",
        side_effect=TimeoutError,
    ):
        assert await async_ensure_run_timelapse(
            hass,
            growbox_name=tent.title,
            run_id="run-001",
            snapshot_rel_paths=[s1_rel, s2_rel],
        ) == (None, False)
    with patch(
        "custom_components.kraut_control.runs.snapshots.asyncio.wait_for",
        side_effect=RuntimeError("pil failed"),
    ):
        assert await async_ensure_run_timelapse(
            hass,
            growbox_name=tent.title,
            run_id="run-001",
            snapshot_rel_paths=[s1_rel, s2_rel],
        ) == (None, False)

    # 2) Archived run with legacy renamed-growbox timelapse_path rebuilds at exact requested path
    hass.config_entries.async_update_entry(
        tent,
        options={**tent.options, CONF_CAMERA_TIMELAPSE_GIF: True},
    )
    await hass.async_block_till_done()
    coord = tent.runtime_data.coordinator
    legacy_tl_rel = "snapshots/old_tent_name/run_000/timelapse.gif"
    coord.stored_state.run_history.append(
        LastRunSummary(
            finished_at=now,
            total_days=40,
            flower_days=20,
            total_energy_kwh=30.0,
            run_id="run-000",
            run_number=0,
            timelapse_paths=(("primary", legacy_tl_rel),),
            journal=(
                RunJournalEntry(
                    entry_id="leg-1",
                    timestamp_utc=now,
                    run_day=1,
                    phase="early_veg",
                    phase_day=1,
                    tags=("snapshot",),
                    media=(JournalMedia(file_path=s1_rel, captured_at=now),),
                ),
                RunJournalEntry(
                    entry_id="leg-2",
                    timestamp_utc=now + timedelta(hours=1),
                    run_day=2,
                    phase="early_veg",
                    phase_day=2,
                    tags=("snapshot",),
                    media=(JournalMedia(file_path=s2_rel, captured_at=now + timedelta(hours=1)),),
                ),
            ),
        )
    )
    snap_view = KrautControlSnapshotView()
    snap_req = _make_snapshot_request(hass)
    legacy_resp = await snap_view.get(snap_req, tent.entry_id, legacy_tl_rel)
    assert legacy_resp.status == 200
    assert legacy_resp.content_type == "image/gif"
    assert (export_dir / legacy_tl_rel).is_file()

    # 3) Orphaned timelapse.gif on disk is NOT packed when a run has < 2 photos
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="snap-only-1",
            timestamp_utc=now - timedelta(hours=2),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(JournalMedia(file_path=s1_rel, captured_at=now - timedelta(hours=2)),),
        )
    ]
    assert (export_dir / tl_rel).is_file()
    status_1p, _headers_1p, raw_zip_1p = await invoke_zip_view(hass, tent.entry_id, "current")
    assert status_1p == 200
    with zipfile.ZipFile(io.BytesIO(raw_zip_1p)) as zf:
        assert "timelapse.gif" not in zf.namelist()
        assert "#### Timelapse" not in zf.read("report.md").decode("utf-8")


def test_journal_widget_helper_edge_cases() -> None:
    """Verify journal widget URL, timestamp sort, and archived primary timelapse helpers."""
    assert _snapshot_api_url("e1", None) is None
    assert _snapshot_api_url("e1", "   ") is None
    assert (
        _snapshot_api_url("e1", "/snapshots/t/a.jpg")
        == f"{API_SNAPSHOTS_BASE_URL}/e1/snapshots/t/a.jpg"
    )
    assert _serialize_timeline_items(entry_id="e1", journal=(), lang="en", labels={}) == []

    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    run_named = LastRunSummary(
        finished_at=now,
        total_days=20,
        flower_days=5,
        total_energy_kwh=10.0,
        run_id="run-001",
        timelapse_paths=(
            ("camera.top", "snapshots/t/run_001/timelapse.gif"),
            ("image.side", "snapshots/t/run_001/timelapse_image_side.gif"),
        ),
    )
    assert (
        find_persisted_archived_timelapse(
            run_named.timelapse_paths, effective_cam_id="camera.top", is_primary=True
        )
        == "snapshots/t/run_001/timelapse.gif"
    )
    assert (
        find_persisted_archived_timelapse(
            run_named.timelapse_paths, effective_cam_id=None, is_primary=True
        )
        == "snapshots/t/run_001/timelapse.gif"
    )
    assert (
        find_persisted_archived_timelapse(
            run_named.timelapse_paths, effective_cam_id="camera.missing", is_primary=False
        )
        is None
    )
    run_primary_key = LastRunSummary(
        finished_at=now,
        total_days=20,
        flower_days=5,
        total_energy_kwh=10.0,
        run_id="run-002",
        timelapse_paths=(("primary", "snapshots/t/run_002/timelapse.gif"),),
    )
    assert (
        find_persisted_archived_timelapse(
            run_primary_key.timelapse_paths, effective_cam_id=None, is_primary=True
        )
        == "snapshots/t/run_002/timelapse.gif"
    )


async def test_journal_widget_post_harvest_zip_live_dark_guard_and_multicam_timelapse(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify active ZIP selector, live flowering dark guard, and primary-bucket timelapse gating."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    now = datetime(2026, 6, 15, 2, 0, tzinfo=UTC)  # 02:00 = dark period (lights 06:00-24:00)
    freezer.move_to(now)
    entry = await setup_journal_tent(
        hass, name="Parity Tent", with_camera=True, with_light=True, snapshots_per_day=None
    )
    coord = entry.runtime_data.coordinator

    # 1) Live build_effective_targets() parity before next coordinator tick:
    #    coord.data still holds stale late_veg targets (dark_period_light_leak_guard=False),
    #    while stored_state switched to early_flower + photoperiod.
    hass.config_entries.async_update_entry(
        entry,
        data={**dict(entry.data), CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value},
        options={
            **dict(entry.options),
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.tent_top", "label": "Top"},
                {"entity_id": "camera.tent_side", "label": "Side"},
            ],
        },
    )
    await hass.async_block_till_done()
    # Re-fetch coordinator after options update triggered entry reload.
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    coord.data = dc_replace(
        coord.data,
        snapshot=dc_replace(
            coord.data.snapshot,
            targets=dc_replace(
                coord.data.snapshot.targets,
                dark_period_light_leak_guard=False,
            ),
        ),
    )
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    resp_dark = build_journal_response(hass, language="en", growbox="Parity Tent")
    assert resp_dark["can_capture_snapshot_now"] is False
    assert resp_dark["dark_period_light_leak_guard"] is True

    # 2) Multi-camera primary-bucket timelapse gating:
    #    1 primary + 2 secondary snapshots -> run-level timelapse_generate_url is None
    #    (primary timelapse.gif would 404), while secondary camera has timelapse_generate_url.
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="mc-top1",
            timestamp_utc=now,
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/parity_tent/run_001/top1.jpg",
                    captured_at=now,
                    camera_id="camera.tent_top",
                    camera_label="Top",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="mc-side1",
            timestamp_utc=now + timedelta(hours=1),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/parity_tent/run_001/side1.jpg",
                    captured_at=now + timedelta(hours=1),
                    camera_id="camera.tent_side",
                    camera_label="Side",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="mc-side2",
            timestamp_utc=now + timedelta(hours=2),
            run_day=2,
            phase="early_flower",
            phase_day=2,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/parity_tent/run_001/side2.jpg",
                    captured_at=now + timedelta(hours=2),
                    camera_id="camera.tent_side",
                    camera_label="Side",
                ),
            ),
        ),
    ]
    resp_mc = build_journal_response(hass, language="en", growbox="Parity Tent")
    assert_matches_typeddict(resp_mc, JournalPayload, label="multicam_journal")
    assert resp_mc["selected_run"]["timelapse_generate_url"] is None
    cam_by_id = {c["entity_id"]: c for c in resp_mc["cameras"]}
    assert cam_by_id["camera.tent_top"]["timelapse_generate_url"] is None
    side_tl_url = cam_by_id["camera.tent_side"]["timelapse_generate_url"]
    assert side_tl_url is not None and side_tl_url.endswith("timelapse_camera_tent_side.gif")

    # 3) Post-harvest shared run_id: active run export_zip_url uses /current, archived uses /run-001.
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    resp_ph = build_journal_response(hass, language="en", growbox="Parity Tent")
    assert_matches_typeddict(resp_ph, JournalPayload, label="post_harvest_journal")
    assert len(resp_ph["runs"]) == 2
    active_run, archived_run = resp_ph["runs"][0], resp_ph["runs"][1]
    assert active_run["run_id"] == archived_run["run_id"] == "run-001"
    assert active_run["export_zip_url"] is not None
    assert active_run["export_zip_url"].endswith(f"/{entry.entry_id}/current")
    assert archived_run["export_zip_url"] is not None
    assert archived_run["export_zip_url"].endswith(f"/{entry.entry_id}/run-001")
    # Archived run also respects primary-bucket timelapse gating (1 primary, 2 secondary -> None).
    assert archived_run["timelapse_generate_url"] is None


def test_logbook_journal_entry_formatting_with_and_without_detail() -> None:
    """Verify Logbook journal formatting omits dangling colon when detail is empty."""
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": "training", "detail": "LST tie-down"},
            language="en",
        )
        == "Journal (Training): LST tie-down"
    )
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": "training", "detail": "LST tie-down"},
            language="de",
        )
        == "Tagebuch (Training): LST tie-down"
    )
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": "snapshot", "detail": ""},
            language="en",
        )
        == "Journal (Snapshot)"
    )
    assert (
        format_activity_message(
            {"kind": "journal_entry", "reason_key": "snapshot", "detail": "   "},
            language="de",
        )
        == "Tagebuch (Snapshot)"
    )


async def test_journal_service_crud_trichomes_backdate_and_shared_photo_delete(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify add/update/delete services, trichomes, shared-photo refcount, and validation."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    start_ts = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    freezer.move_to(start_ts)
    entry = await setup_journal_tent(
        hass,
        name="CRUD Tent",
        phase=GrowthPhase.LATE_FLOWER.value,
        lights_on_time="06:00:00",
        with_camera=True,
        with_light=True,
        snapshots_per_day=None,
    )
    status_eid = status_entity_id(hass, entry.entry_id)

    later_ts = start_ts + timedelta(hours=3)
    freezer.move_to(later_ts)
    with patch_camera_fetch(make_jpeg_bytes()):
        add_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Amber trichomes appearing on upper colas",
                "body": "Loupe 60x check across three colas.",
                "tags": [JOURNAL_TAG_TRICHOME_CHECK],
                "starred": True,
                "trichome_clear_pct": 10,
                "trichome_cloudy_pct": 70,
                "trichome_amber_pct": 20,
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )
    assert add_resp is not None
    added = _as_dict(add_resp["entry"])
    entry_id = str(added["entry_id"])
    assert added["starred"] is True
    assert added["title"] == "Amber trichomes appearing on upper colas"
    assert added["content"] == "Loupe 60x check across three colas."
    assert added["trichome_reading"] == {"clear_pct": 10, "cloudy_pct": 70, "amber_pct": 20}
    snap_paths = _as_str_list(added["snapshot_paths"])
    assert len(snap_paths) == 1
    snap_file = tmp_path / EXPORT_DIR_NAME / snap_paths[0]
    assert snap_file.is_file()

    # Reuse the same photo on a second entry so deleting entry #1 preserves the JPEG on disk.
    reuse_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "text": "Comparison entry referencing loupe snapshot",
            "use_latest_snapshot": True,
        },
        blocking=True,
        return_response=True,
    )
    assert reuse_resp is not None
    reuse_id = str(_as_dict(reuse_resp["entry"])["entry_id"])

    # Update text, clear body/trichomes, unstar, and backdate timestamp within run bounds.
    backdated_ts = start_ts + timedelta(hours=1)
    upd_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": entry_id,
            "text": "Updated loupe note",
            "body": None,
            "starred": False,
            "trichome_clear_pct": None,
            "trichome_cloudy_pct": None,
            "trichome_amber_pct": None,
            "timestamp": backdated_ts.isoformat(),
        },
        blocking=True,
        return_response=True,
    )
    assert upd_resp is not None
    updated = _as_dict(upd_resp["entry"])
    assert updated["content"] == "Updated loupe note"
    assert "body" not in updated
    assert "starred" not in updated
    assert "trichome_reading" not in updated
    assert updated["timestamp_utc"] == backdated_ts.isoformat()

    ws_payload = build_journal_response(hass, language="en", growbox="CRUD Tent")
    assert_matches_typeddict(ws_payload, JournalPayload, label="crud_journal")

    # Deleting entry #1 keeps the shared JPEG because entry #2 still references it.
    del1 = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": entry_id},
        blocking=True,
        return_response=True,
    )
    assert del1 is not None
    assert _as_dict_list(del1["deleted"])[0]["deleted_files"] == []
    assert snap_file.is_file()

    # Deleting entry #2 removes the now-unreferenced JPEG from disk.
    del2 = await hass.services.async_call(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        {"entity_id": status_eid, "entry_id": reuse_id},
        blocking=True,
        return_response=True,
    )
    assert del2 is not None
    assert _as_dict_list(del2["deleted"])[0]["deleted_files"] == snap_paths
    assert not snap_file.exists()

    # Validation error contracts for trichomes, timestamps, and missing entry IDs.
    with pytest.raises(ServiceValidationError) as tri_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Bad trichomes",
                "trichome_clear_pct": 50,
                "trichome_cloudy_pct": 50,
                "trichome_amber_pct": 10,
            },
            blocking=True,
        )
    assert tri_err.value.translation_key == "invalid_trichome_reading"

    with pytest.raises(ServiceValidationError) as ts_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {"entity_id": status_eid, "text": "Bad ts", "timestamp": "not-a-timestamp"},
            blocking=True,
        )
    assert ts_err.value.translation_key == "invalid_journal_timestamp"

    with pytest.raises(ServiceValidationError) as bounds_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "text": "Future note",
                "timestamp": (later_ts + timedelta(hours=2)).isoformat(),
            },
            blocking=True,
        )
    assert bounds_err.value.translation_key == "journal_timestamp_out_of_range"

    with pytest.raises(ServiceValidationError) as missing_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_DELETE_JOURNAL_ENTRY,
            {"entity_id": status_eid, "entry_id": "nonexistent-id"},
            blocking=True,
        )
    assert missing_err.value.translation_key == "journal_entry_not_found"


async def test_journal_service_archived_run_backdate_and_recorder_backfill(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify archived-run backdated notes backfill climate via Recorder raw history + LTS."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    run_start = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    freezer.move_to(run_start)
    entry = await setup_journal_tent(
        hass,
        name="Archive Backfill Tent",
        with_camera=True,
        with_light=True,
        snapshots_per_day=None,
    )
    status_eid = status_entity_id(hass, entry.entry_id)

    run_end = run_start + timedelta(days=5)
    freezer.move_to(run_end)
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {"entity_id": status_eid, "next_phase": "drying", "notes": "Batch 1 done"},
        blocking=True,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {"entity_id": status_eid, "initial_phase": "seedling", "run_name": "Batch 2"},
        blocking=True,
    )

    backdate_ts = run_start + timedelta(days=2)
    temp_eid = hass.data["entity_registry"].async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "canopy_temperature")
    )
    rh_eid = hass.data["entity_registry"].async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "canopy_humidity")
    )
    vpd_eid = hass.data["entity_registry"].async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "leaf_vpd")
    )
    assert temp_eid is not None and rh_eid is not None and vpd_eid is not None

    class _FakeRecorder:
        async def async_add_executor_job[R](
            self,
            target: Callable[..., R],
            *args: object,
        ) -> R:
            return target(*args)

    def _fake_history(*_args: object, **_kwargs: object) -> dict[str, list[State]]:
        return {
            temp_eid: [
                State(temp_eid, "23.4", last_updated=backdate_ts - timedelta(minutes=5)),
                State(temp_eid, "25.0", last_updated=backdate_ts + timedelta(minutes=1)),
            ],
            rh_eid: [
                State(rh_eid, "57.5", last_updated=backdate_ts - timedelta(minutes=2)),
            ],
        }

    def _fake_stats(*_args: object, **_kwargs: object) -> dict[str, list[dict[str, object]]]:
        return {
            vpd_eid: [
                {"start": (backdate_ts - timedelta(minutes=30)).timestamp(), "mean": 1.14},
            ]
        }

    with (
        patch("homeassistant.components.recorder.get_instance", return_value=_FakeRecorder()),
        patch(
            "homeassistant.components.recorder.history.get_significant_states",
            side_effect=_fake_history,
        ),
        patch(
            "homeassistant.components.recorder.statistics.statistics_during_period",
            side_effect=_fake_stats,
        ),
        patch_camera_fetch(make_jpeg_bytes()) as mock_cam,
    ):
        resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "run_id": "run-001",
                "timestamp": backdate_ts.isoformat(),
                "text": "Backfilled archived run observation",
                "attach_snapshot": True,
            },
            blocking=True,
            return_response=True,
        )

    assert mock_cam.call_count == 0
    assert resp is not None
    archived_entry = _as_dict(resp["entry"])
    assert archived_entry["run_id"] == "run-001"
    assert archived_entry["run_day"] == 3
    assert archived_entry["snapshot_status"] == "skipped_backdated"
    assert archived_entry["canopy_temp_c"] == 23.4
    assert archived_entry["canopy_rh_pct"] == 57.5
    assert archived_entry["leaf_vpd_kpa"] == 1.14

    ws_archived = build_journal_response(
        hass, language="en", growbox="Archive Backfill Tent", run_id="run-001"
    )
    assert_matches_typeddict(ws_archived, JournalPayload, label="archived_backfill_journal")
    assert any(
        item["content"] == "Backfilled archived run observation" for item in ws_archived["timeline"]
    )

    with pytest.raises(ServiceValidationError) as out_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ADD_JOURNAL_ENTRY,
            {
                "entity_id": status_eid,
                "run_id": "run-001",
                "timestamp": (run_start - timedelta(days=1)).isoformat(),
                "text": "Before run started",
            },
            blocking=True,
        )
    assert out_err.value.translation_key == "journal_timestamp_out_of_range"
