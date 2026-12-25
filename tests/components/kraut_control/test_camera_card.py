"""Tests for the dedicated Camera Card widget payload & WebSocket commands."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CAMERA_VIEW_AUTO,
    CAMERA_VIEW_LIVE,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_TENT_CAMERAS,
    EXPORT_DIR_NAME,
    MAX_SNAPSHOTS_PER_RUN,
)
from custom_components.kraut_control.engine import GrowthPhase, OperatingMode
from custom_components.kraut_control.frontend import (
    async_notify_frontend_update,
    build_dashboard_config,
    build_section_config,
)
from custom_components.kraut_control.frontend import subscriptions as ws_subscriptions
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_CAMERA_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW,
)
from custom_components.kraut_control.frontend.subscriptions import FRONTEND_TOPIC_JOURNAL
from custom_components.kraut_control.frontend.widgets.camera import (
    _capture_block_reason,
    _find_compare_snapshot,
    build_camera_overview_response,
)
from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
from custom_components.kraut_control.runs.snapshots import (
    ProjectedRunMedia,
    timelapse_rel_path_for_run,
)

from ._helpers import FakeWsConnection, make_growbox_entry


def _make_projected(
    *,
    captured_at: datetime,
    run_day: int,
    file_path: str,
    camera_id: str | None = "camera.tent_top",
    camera_label: str | None = "Top View",
    starred: bool = False,
    note: str | None = None,
    exclude_from_timelapse: bool = False,
) -> ProjectedRunMedia:
    return ProjectedRunMedia(
        entry_id=f"e-{run_day}",
        captured_at=captured_at,
        file_path=file_path,
        run_day=run_day,
        phase="early_flower",
        phase_day=max(1, run_day - 20),
        slot_key=f"day{run_day}",
        source="camera",
        canopy_temp_c=24.5,
        canopy_rh_pct=54.0,
        leaf_vpd_kpa=1.18,
        camera_id=camera_id,
        camera_label=camera_label,
        starred=starred,
        text=note or "",
        tags=("snapshot",),
        exclude_from_timelapse=exclude_from_timelapse,
    )


def _make_snap_entry(
    *,
    entry_id: str,
    captured_at: datetime,
    run_day: int,
    file_path: str,
    camera_id: str | None = "camera.tent_top",
    camera_label: str | None = "Top View",
    starred: bool = False,
    note: str | None = None,
    exclude_from_timelapse: bool = False,
) -> RunJournalEntry:
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=captured_at,
        run_day=run_day,
        phase="early_flower",
        phase_day=max(1, run_day - 20),
        tags=("snapshot",),
        text=note or "",
        starred=starred,
        canopy_temp_c=24.5,
        canopy_rh_pct=54.0,
        leaf_vpd_kpa=1.18,
        media=(
            JournalMedia(
                file_path=file_path,
                captured_at=captured_at,
                slot_key=f"day{run_day}",
                camera_id=camera_id,
                camera_label=camera_label,
                exclude_from_timelapse=exclude_from_timelapse,
            ),
        ),
    )


def test_capture_block_reason_and_compare_snapshot_selection() -> None:
    """Pure helpers map guard keys cleanly and pick the closest >= 5d compare frame."""
    assert _capture_block_reason(None) is None
    assert (
        _capture_block_reason("dark_period_flowering_snapshot_blocked") == "dark_period_flowering"
    )
    assert _capture_block_reason("dark_period_snapshot_blocked") == "dark_period"

    now = datetime(2026, 5, 20, 12, 0, tzinfo=UTC)
    s_latest = _make_projected(captured_at=now, run_day=40, file_path="snaps/d40.jpg")
    assert _find_compare_snapshot([]) is None
    assert _find_compare_snapshot([s_latest]) is None

    # All frames < 5 days apart -> no compare pair
    s_3d = _make_projected(
        captured_at=now - timedelta(days=3), run_day=37, file_path="snaps/d37.jpg"
    )
    assert _find_compare_snapshot([s_latest, s_3d]) is None

    # Picks frame closest to 7 days (7.1d beats 5.5d and 10d)
    s_5_5d = _make_projected(
        captured_at=now - timedelta(days=5, hours=12), run_day=35, file_path="snaps/d35.jpg"
    )
    s_7_1d = _make_projected(
        captured_at=now - timedelta(days=7, hours=2), run_day=33, file_path="snaps/d33.jpg"
    )
    s_10d = _make_projected(
        captured_at=now - timedelta(days=10), run_day=30, file_path="snaps/d30.jpg"
    )
    match = _find_compare_snapshot([s_latest, s_3d, s_5_5d, s_7_1d, s_10d])
    assert match is not None
    assert match[0].file_path == "snaps/d33.jpg"
    assert match[1] == 7

    # Tie-break between 6d and 8d (both distance 1 from 7d) prefers the more recent frame (6d)
    s_6d = _make_projected(
        captured_at=now - timedelta(days=6), run_day=34, file_path="snaps/d34.jpg"
    )
    s_8d = _make_projected(
        captured_at=now - timedelta(days=8), run_day=32, file_path="snaps/d32.jpg"
    )
    tie_match = _find_compare_snapshot([s_latest, s_8d, s_6d])
    assert tie_match is not None
    assert tie_match[0].file_path == "snaps/d34.jpg"
    assert tie_match[1] == 6


async def test_camera_overview_not_found_and_empty_cameras(hass: HomeAssistant) -> None:
    """Missing growbox returns found=False; growbox without cameras omits card from dashboard."""
    missing = build_camera_overview_response(hass, growbox="Ghost Tent", language="de")
    assert missing["found"] is False
    assert missing["language"] == "de"
    assert missing["cameras"] == []
    assert "Ghost Tent" in missing["empty_message"]

    hass.states.async_set("sensor.t_temp", "24.0")
    hass.states.async_set("sensor.t_rh", "55.0")
    entry = make_growbox_entry(
        name="No Cam Tent",
        temp_sensors=("sensor.t_temp",),
        humidity_sensors=("sensor.t_rh",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    payload = build_camera_overview_response(hass, growbox="No Cam Tent")
    assert payload["found"] is True
    assert payload["journal_path"] == "/kraut-control/no_cam_tent-journal"
    assert payload["cameras"] == []
    assert payload["can_capture_snapshot_now"] is False
    assert payload["max_snapshots_per_camera"] == MAX_SNAPSHOTS_PER_RUN

    dash = build_dashboard_config(hass)
    cockpit_cards = dash["views"][0]["sections"][0]["cards"]
    assert all(c.get("type") != "custom:kraut-control-camera-card" for c in cockpit_cards)


async def test_camera_overview_multi_cam_dark_guard_and_ws_subscription(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify multi-camera payload, recent strip cap, compare anchor, dark guard, and WS push."""
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.mc_temp", "24.5")
    hass.states.async_set("sensor.mc_rh", "54.0")
    hass.states.async_set("light.mc_lamp", "on")
    hass.states.async_set(
        "camera.mc_top",
        "idle",
        {"friendly_name": "Top Cam", "entity_picture": "/api/camera_proxy/camera.mc_top?token=a"},
    )
    hass.states.async_set("camera.mc_side", "unavailable", {"friendly_name": "Side Cam"})

    entry = make_growbox_entry(
        name="Studio Tent",
        temp_sensors=("sensor.mc_temp",),
        humidity_sensors=("sensor.mc_rh",),
        grow_light="light.mc_lamp",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.mc_top", "label": "Canopy Top"},
                {"entity_id": "camera.mc_side", "label": "Side View"},
            ],
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 5, 20, 12, 0, tzinfo=UTC)
    # Seed 8 snapshots on primary (7d span -> triggers compare + caps strip to 6) and 1 on side
    primary_snaps = [
        _make_snap_entry(
            entry_id=f"top-{offset}",
            captured_at=now - timedelta(days=offset),
            run_day=40 - offset,
            file_path=f"snapshots/studio_tent/run1/top_{offset}.jpg",
            camera_id="camera.mc_top",
            camera_label="Canopy Top",
            starred=(offset == 0),
            note="Looking frosty" if offset == 0 else None,
        )
        for offset in (0, 1, 2, 3, 4, 5, 7, 10)
    ]
    side_snap = _make_snap_entry(
        entry_id="side-0",
        captured_at=now - timedelta(hours=2),
        run_day=40,
        file_path="snapshots/studio_tent/run1/side_0.jpg",
        camera_id="camera.mc_side",
        camera_label="Side View",
    )
    coord.stored_state.current_run_journal = [*primary_snaps, side_snap]

    # Place a real primary timelapse file on disk so WS off-loop stat() picks it up
    tl_rel = timelapse_rel_path_for_run(
        "Studio Tent",
        coord.stored_state.current_run_id,
        camera_id="camera.mc_top",
        is_primary=True,
    )
    tl_file = Path(hass.config.path(EXPORT_DIR_NAME)) / tl_rel
    tl_file.parent.mkdir(parents=True, exist_ok=True)
    tl_file.write_bytes(b"GIF89a")

    # 1) Lights-on one-shot WS command
    ws_handlers = hass.data["websocket_api"]
    oneshot_handler, oneshot_schema = ws_handlers[WS_TYPE_CAMERA_OVERVIEW]
    conn = FakeWsConnection()
    with patch.object(coord, "camera_capture_block_key", return_value=None):
        with patch.object(coord, "is_currently_lights_on", return_value=True):
            oneshot_handler(
                hass,
                conn,
                oneshot_schema(
                    {
                        "id": 10,
                        "type": WS_TYPE_CAMERA_OVERVIEW,
                        "growbox": "Studio Tent",
                        "language": "en",
                    }
                ),
            )
            await hass.async_block_till_done(wait_background_tasks=True)

    assert len(conn.results) == 1
    res = conn.results[0][1]
    assert res["found"] is True
    assert res["camera_view"] == CAMERA_VIEW_LIVE
    assert res["can_capture_snapshot_now"] is True
    assert res["capture_block_reason"] is None
    assert len(res["cameras"]) == 2

    top_cam, side_cam = res["cameras"]
    assert top_cam["entity_id"] == "camera.mc_top"
    assert top_cam["label"] == "Canopy Top"
    assert top_cam["is_available"] is True
    assert top_cam["snapshot_count"] == 8
    assert len(top_cam["recent_snapshots"]) == 6
    assert top_cam["recent_snapshots"][0]["entry_id"] == "top-0"
    assert top_cam["recent_snapshots"][0]["run_day"] == 40
    assert top_cam["recent_snapshots"][0]["starred"] is True
    assert top_cam["recent_snapshots"][0]["note"] == "Looking frosty"
    assert top_cam["compare_snapshot"] is not None
    assert top_cam["compare_snapshot"]["run_day"] == 33
    assert top_cam["compare_days_apart"] == 7
    assert top_cam["has_timelapse"] is True
    assert top_cam["timelapse_url"] is not None

    assert side_cam["entity_id"] == "camera.mc_side"
    assert side_cam["is_available"] is False
    assert side_cam["snapshot_count"] == 1
    assert side_cam["compare_snapshot"] is None
    assert side_cam["timelapse_url"] is None
    assert side_cam["timelapse_generate_url"] is None

    # 2) Flowering dark period blocks both snapshots and live view strictly
    with patch.object(
        coord,
        "camera_capture_block_key",
        return_value="dark_period_flowering_snapshot_blocked",
    ):
        with patch.object(coord, "is_currently_lights_on", return_value=False):
            dark_flw = build_camera_overview_response(hass, growbox="Studio Tent")
    assert dark_flw["can_capture_snapshot_now"] is False
    assert dark_flw["capture_block_reason"] == "dark_period_flowering"
    assert dark_flw["dark_period_light_leak_guard"] is True

    # 3) Non-flowering dark period reports "dark_period" (allowing user opt-in in UI)
    with patch.object(
        coord, "camera_capture_block_key", return_value="dark_period_snapshot_blocked"
    ):
        with patch.object(coord, "is_currently_lights_on", return_value=False):
            dark_veg = build_camera_overview_response(hass, growbox="Studio Tent")
    assert dark_veg["can_capture_snapshot_now"] is False
    assert dark_veg["capture_block_reason"] == "dark_period"

    # 4) Invalid camera_view option safely normalizes to "auto"
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_CAMERA_VIEW: "unexpected"},
    )
    await hass.async_block_till_done()
    coord_after = entry.runtime_data.coordinator
    auto_payload = build_camera_overview_response(hass, growbox="Studio Tent")
    assert auto_payload["camera_view"] == CAMERA_VIEW_AUTO

    # Standalone cockpit section resolves camera journal_path to absolute dashboard URL
    cockpit_sec = build_section_config(hass, section="cockpit", growbox="Studio Tent")
    cam_in_sec = cockpit_sec["cards"][-1]
    assert cam_in_sec["type"] == "custom:kraut-control-camera-card"
    assert cam_in_sec["journal_path"] == "/kraut-control/studio_tent-journal"

    # 5) Subscribe command pushes initial payload and live journal update on new snapshot
    sub_handler, sub_schema = ws_handlers[WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW]
    sub_conn = FakeWsConnection()
    sub_handler(
        hass,
        sub_conn,
        sub_schema(
            {
                "id": 21,
                "type": WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW,
                "growbox": "Studio Tent",
            }
        ),
    )
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(sub_conn.messages) == 1

    coord_after.stored_state.current_run_journal.append(
        _make_snap_entry(
            entry_id="top-new",
            captured_at=now + timedelta(minutes=10),
            run_day=41,
            file_path="snapshots/studio_tent/run1/top_new.jpg",
            camera_id="camera.mc_top",
            camera_label="Canopy Top",
        )
    )
    # Uploaded AI close-up photos must not pollute Cockpit camera strips or compare view
    coord_after.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="upload-1",
            timestamp_utc=now + timedelta(minutes=20),
            run_day=41,
            phase="mid_flower",
            phase_day=20,
            tags=("ai_check",),
            media=(
                JournalMedia(
                    file_path="snapshots/studio_tent/run1/day041_upload.jpg",
                    captured_at=now + timedelta(minutes=20),
                    slot_key="journal_upload",
                    source="upload",
                    exclude_from_timelapse=True,
                ),
            ),
        )
    )
    after_upload = build_camera_overview_response(hass, growbox="Studio Tent")
    top_cam_after = after_upload["cameras"][0]
    assert all(
        s["file_path"] != "snapshots/studio_tent/run1/day041_upload.jpg"
        for s in top_cam_after["recent_snapshots"]
    )

    with patch.object(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0):
        sub_conn.message_event.clear()
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
        await asyncio.wait_for(sub_conn.message_event.wait(), timeout=2.0)
        await hass.async_block_till_done(wait_background_tasks=True)
    assert len(sub_conn.messages) >= 2
    sub_conn.subscriptions[21]()


async def test_camera_overview_dark_guard_uses_live_targets_after_phase_switch(
    hass: HomeAssistant,
) -> None:
    """Switching veg -> flowering updates dark_period_light_leak_guard before the next tick."""
    hass.states.async_set("sensor.lg_temp", "23.0")
    hass.states.async_set("sensor.lg_rh", "56.0")
    hass.states.async_set("light.lg_lamp", "off")
    hass.states.async_set("camera.lg_top", "idle")

    entry = make_growbox_entry(
        name="Guard Parity Tent",
        temp_sensors=("sensor.lg_temp",),
        humidity_sensors=("sensor.lg_rh",),
        grow_light="light.lg_lamp",
        initial_phase=GrowthPhase.EARLY_VEG.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.lg_top", "label": "Top"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # Switch stored phase directly without waiting for a coordinator tick so coord.data.snapshot
    # still holds veg targets while build_effective_targets() reflects early_flower.
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    with patch.object(coord, "is_currently_lights_on", return_value=False):
        payload = build_camera_overview_response(hass, growbox="Guard Parity Tent")

    assert payload["found"] is True
    assert payload["capture_block_reason"] == "dark_period_flowering"
    assert payload["dark_period_light_leak_guard"] is True
    assert payload["can_capture_snapshot_now"] is False


async def test_camera_card_shared_photo_star_unstar_consistency(
    hass: HomeAssistant,
) -> None:
    """Shared photo starred on a linked note reports that note's entry_id so Unstar works."""
    hass.states.async_set("sensor.st_temp", "24.0")
    hass.states.async_set("sensor.st_rh", "54.0")
    hass.states.async_set("light.st_lamp", "on")
    hass.states.async_set("camera.st_top", "idle")

    entry = make_growbox_entry(
        name="Star Shared Tent",
        temp_sensors=("sensor.st_temp",),
        humidity_sensors=("sensor.st_rh",),
        grow_light="light.st_lamp",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.st_top", "label": "Top"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 8, 12, 12, 0, tzinfo=UTC)
    shared_path = "snapshots/star_shared_tent/run_001/day010.jpg"
    shared_media = JournalMedia(
        file_path=shared_path,
        captured_at=now - timedelta(days=2),
        camera_id="camera.st_top",
        camera_label="Top",
        slot_key="2026-08-10:slot_1",
    )
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="snap-0",
            timestamp_utc=now - timedelta(days=2),
            run_day=10,
            phase=GrowthPhase.EARLY_FLOWER.value,
            phase_day=2,
            tags=("snapshot",),
            text="",
            starred=False,
            media=(shared_media,),
        ),
        RunJournalEntry(
            entry_id="note-1",
            timestamp_utc=now - timedelta(days=1),
            run_day=11,
            phase=GrowthPhase.EARLY_FLOWER.value,
            phase_day=3,
            tags=("training",),
            text="Mainline cola",
            starred=True,
            media=(shared_media,),
        ),
    ]

    before = build_camera_overview_response(hass, growbox="Star Shared Tent")
    snap_item = before["cameras"][0]["recent_snapshots"][0]
    assert snap_item["entry_id"] == "note-1"
    assert snap_item["starred"] is True
    assert snap_item["note"] == "Mainline cola"

    # Clicking Unstar on the Camera Card targets snap_item["entry_id"] and actually clears the star.
    await coord.async_update_journal_entry(entry_id=snap_item["entry_id"], starred=False)
    after = build_camera_overview_response(hass, growbox="Star Shared Tent")
    snap_after = after["cameras"][0]["recent_snapshots"][0]
    assert snap_after["entry_id"] == "note-1"
    assert snap_after["starred"] is False
    assert snap_after["note"] == "Mainline cola"


async def test_camera_overview_exposes_field_guide_path(hass: HomeAssistant) -> None:
    """Camera overview payload includes field_guide_path when enabled and None when disabled."""
    from custom_components.kraut_control.const import CONF_SHOW_FIELD_GUIDE

    hass.states.async_set("sensor.fg_cam_t", "24.0")
    hass.states.async_set("sensor.fg_cam_h", "55.0")
    hass.states.async_set("camera.fg_cam_top", "idle")

    entry = make_growbox_entry(
        name="Camera Bridge Tent",
        temp_sensors=("sensor.fg_cam_t",),
        humidity_sensors=("sensor.fg_cam_h",),
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.fg_cam_top", "label": "Top"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    payload_enabled = build_camera_overview_response(hass, growbox="Camera Bridge Tent")
    assert payload_enabled["found"] is True
    assert payload_enabled["field_guide_path"] == "/kraut-control/field-guide"

    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_SHOW_FIELD_GUIDE: False},
    )
    await hass.async_block_till_done()

    payload_disabled = build_camera_overview_response(hass, growbox="Camera Bridge Tent")
    assert payload_disabled["found"] is True
    assert payload_disabled["field_guide_path"] is None
