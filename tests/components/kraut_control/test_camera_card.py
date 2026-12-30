"""Tests for the dedicated Camera Card widget payload & WebSocket commands."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from homeassistant.core import HomeAssistant

from custom_components.kraut_control.const import (
    CAMERA_VIEW_AUTO,
    CAMERA_VIEW_LIVE,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_SHOW_FIELD_GUIDE,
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
from custom_components.kraut_control.frontend.schemas import CameraOverviewPayload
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

from ._helpers import FakeWsConnection, assert_matches_typeddict, make_growbox_entry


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
        content=note or "",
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
    assert _capture_block_reason("   ") is None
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

    # Frames excluded from timelapse are skipped for compare selection
    s_7d_excluded = _make_projected(
        captured_at=now - timedelta(days=7),
        run_day=33,
        file_path="snaps/d33_excluded.jpg",
        exclude_from_timelapse=True,
    )
    assert _find_compare_snapshot([s_latest, s_7d_excluded]) is None

    # Picks frame closest to 7 days (7.1d beats 5.5d and 10d; excluded 7.0d is ignored)
    s_5_5d = _make_projected(
        captured_at=now - timedelta(days=5, hours=12), run_day=35, file_path="snaps/d35.jpg"
    )
    s_7_1d = _make_projected(
        captured_at=now - timedelta(days=7, hours=2), run_day=33, file_path="snaps/d33.jpg"
    )
    s_10d = _make_projected(
        captured_at=now - timedelta(days=10), run_day=30, file_path="snaps/d30.jpg"
    )
    match = _find_compare_snapshot([s_latest, s_3d, s_7d_excluded, s_5_5d, s_7_1d, s_10d])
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
    assert_matches_typeddict(missing, CameraOverviewPayload, label="camera_overview_missing")
    assert missing["found"] is False
    assert missing["language"] == "de"
    assert missing["cameras"] == []
    assert "entry_id" not in missing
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
    assert_matches_typeddict(payload, CameraOverviewPayload, label="camera_overview_empty")
    assert payload["found"] is True
    assert payload["entry_id"] == entry.entry_id
    assert payload["growbox"] == "No Cam Tent"
    assert payload["journal_path"] == "/kraut-control/no_cam_tent-journal"
    assert payload["cameras"] == []
    assert payload["can_capture_snapshot_now"] is False
    assert payload["max_snapshots_per_camera"] == MAX_SNAPSHOTS_PER_RUN

    dash = build_dashboard_config(hass)
    cockpit_cards = dash["views"][0]["sections"][0]["cards"]
    assert all(c.get("type") != "custom:kraut-control-camera-card" for c in cockpit_cards)


async def test_camera_overview_multi_cam_ws_oneshot_and_dark_guards(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify multi-camera WS one-shot payload, strip cap, compare anchor, and dark guards."""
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
    # Seed 8 primary snaps (7d span -> triggers compare + caps strip to 6), 1 side snap,
    # 1 retired/unconfigured camera snap (must be ignored), and 1 user upload (must be excluded).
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
    removed_cam_snap = _make_snap_entry(
        entry_id="removed-0",
        captured_at=now - timedelta(hours=1),
        run_day=40,
        file_path="snapshots/studio_tent/run1/removed_0.jpg",
        camera_id="camera.mc_removed",
        camera_label="Old Cam",
    )
    upload_entry = RunJournalEntry(
        entry_id="upload-0",
        timestamp_utc=now + timedelta(minutes=5),
        run_day=40,
        phase="early_flower",
        phase_day=20,
        tags=("ai_check",),
        media=(
            JournalMedia(
                file_path="snapshots/studio_tent/run1/day040_upload.jpg",
                captured_at=now + timedelta(minutes=5),
                slot_key="journal_upload",
                source="upload",
                exclude_from_timelapse=True,
            ),
        ),
    )
    coord.stored_state.current_run_journal = [
        *primary_snaps,
        side_snap,
        removed_cam_snap,
        upload_entry,
    ]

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
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch.object(coord, "is_currently_lights_on", return_value=True),
    ):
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

    assert conn.errors == []
    assert len(conn.results) == 1
    msg_id, res = conn.results[0]
    assert msg_id == 10
    assert_matches_typeddict(res, CameraOverviewPayload, label="ws_camera_overview")
    assert res["found"] is True
    assert res["camera_view"] == CAMERA_VIEW_LIVE
    assert res["can_capture_snapshot_now"] is True
    assert res["capture_block_reason"] is None
    assert len(res["cameras"]) == 2

    top_cam, side_cam = res["cameras"]
    expected_tl_url = f"/api/kraut_control/snapshots/{entry.entry_id}/{tl_rel}"
    assert top_cam["entity_id"] == "camera.mc_top"
    assert top_cam["label"] == "Canopy Top"
    assert top_cam["is_available"] is True
    assert top_cam["snapshot_count"] == 8
    assert top_cam["last_captured_at"] == now.isoformat()
    assert len(top_cam["recent_snapshots"]) == 6
    assert top_cam["recent_snapshots"][0]["entry_id"] == "top-0"
    assert top_cam["recent_snapshots"][0]["run_day"] == 40
    assert top_cam["recent_snapshots"][0]["starred"] is True
    assert top_cam["recent_snapshots"][0]["note"] == "Looking frosty"
    assert top_cam["compare_snapshot"] is not None
    assert top_cam["compare_snapshot"]["run_day"] == 33
    assert top_cam["compare_days_apart"] == 7
    assert top_cam["has_timelapse"] is True
    assert top_cam["timelapse_url"] == expected_tl_url
    assert top_cam["timelapse_generate_url"] == expected_tl_url

    assert side_cam["entity_id"] == "camera.mc_side"
    assert side_cam["is_available"] is False
    assert side_cam["snapshot_count"] == 1
    assert side_cam["compare_snapshot"] is None
    assert side_cam["compare_days_apart"] is None
    assert side_cam["has_timelapse"] is False
    assert side_cam["timelapse_url"] is None
    assert side_cam["timelapse_generate_url"] is None

    all_paths = {s["file_path"] for cam in res["cameras"] for s in cam["recent_snapshots"]}
    assert "snapshots/studio_tent/run1/removed_0.jpg" not in all_paths
    assert "snapshots/studio_tent/run1/day040_upload.jpg" not in all_paths

    # 2) Flowering dark period blocks both snapshots and live view strictly
    with (
        patch.object(
            coord,
            "camera_capture_block_key",
            return_value="dark_period_flowering_snapshot_blocked",
        ),
        patch.object(coord, "is_currently_lights_on", return_value=False),
    ):
        dark_flw = build_camera_overview_response(hass, growbox="Studio Tent")
    assert_matches_typeddict(dark_flw, CameraOverviewPayload, label="dark_flowering")
    assert dark_flw["can_capture_snapshot_now"] is False
    assert dark_flw["capture_block_reason"] == "dark_period_flowering"
    assert dark_flw["dark_period_light_leak_guard"] is True

    # 3) Non-flowering dark period reports "dark_period" (allowing user opt-in in UI)
    with (
        patch.object(
            coord,
            "camera_capture_block_key",
            return_value="dark_period_snapshot_blocked",
        ),
        patch.object(coord, "is_currently_lights_on", return_value=False),
    ):
        dark_veg = build_camera_overview_response(hass, growbox="Studio Tent")
    assert_matches_typeddict(dark_veg, CameraOverviewPayload, label="dark_veg")
    assert dark_veg["can_capture_snapshot_now"] is False
    assert dark_veg["capture_block_reason"] == "dark_period"

    # 4) Invalid camera_view option safely normalizes to "auto"
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_CAMERA_VIEW: "unexpected"},
    )
    await hass.async_block_till_done()
    auto_payload = build_camera_overview_response(hass, growbox="Studio Tent")
    assert_matches_typeddict(auto_payload, CameraOverviewPayload, label="camera_view_auto")
    assert auto_payload["camera_view"] == CAMERA_VIEW_AUTO

    # Standalone cockpit section resolves camera journal_path to absolute dashboard URL
    cockpit_sec = build_section_config(hass, section="cockpit", growbox="Studio Tent")
    cam_in_sec = cockpit_sec["cards"][-1]
    assert cam_in_sec["type"] == "custom:kraut-control-camera-card"
    assert cam_in_sec["journal_path"] == "/kraut-control/studio_tent-journal"


async def test_camera_overview_ws_subscription_pushes_journal_updates(
    hass: HomeAssistant,
) -> None:
    """Subscribe command pushes initial payload, live journal updates, and stops on unsubscribe."""
    hass.states.async_set("sensor.sub_temp", "24.5")
    hass.states.async_set("sensor.sub_rh", "54.0")
    hass.states.async_set("light.sub_lamp", "on")
    hass.states.async_set("camera.sub_top", "idle", {"friendly_name": "Top Cam"})

    entry = make_growbox_entry(
        name="Sub Tent",
        temp_sensors=("sensor.sub_temp",),
        humidity_sensors=("sensor.sub_rh",),
        grow_light="light.sub_lamp",
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.sub_top", "label": "Canopy Top"}],
            CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 5, 20, 12, 0, tzinfo=UTC)
    coord.stored_state.current_run_journal = [
        _make_snap_entry(
            entry_id="top-initial",
            captured_at=now,
            run_day=40,
            file_path="snapshots/sub_tent/run1/top_initial.jpg",
            camera_id="camera.sub_top",
            camera_label="Canopy Top",
        )
    ]

    ws_handlers = hass.data["websocket_api"]
    sub_handler, sub_schema = ws_handlers[WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW]
    sub_conn = FakeWsConnection()
    try:
        sub_handler(
            hass,
            sub_conn,
            sub_schema(
                {
                    "id": 21,
                    "type": WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW,
                    "growbox": "Sub Tent",
                }
            ),
        )
        await hass.async_block_till_done(wait_background_tasks=True)

        assert sub_conn.errors == []
        assert sub_conn.results == [(21, None)]
        assert 21 in sub_conn.subscriptions
        assert len(sub_conn.messages) == 1
        initial_msg = sub_conn.messages[0]
        assert initial_msg["id"] == 21
        assert initial_msg["type"] == "event"
        initial_payload = initial_msg["event"]
        assert_matches_typeddict(initial_payload, CameraOverviewPayload, label="ws_sub_initial")
        assert initial_payload["cameras"][0]["snapshot_count"] == 1
        assert initial_payload["cameras"][0]["recent_snapshots"][0]["entry_id"] == "top-initial"

        coord.stored_state.current_run_journal.append(
            _make_snap_entry(
                entry_id="top-new",
                captured_at=now + timedelta(minutes=10),
                run_day=41,
                file_path="snapshots/sub_tent/run1/top_new.jpg",
                camera_id="camera.sub_top",
                camera_label="Canopy Top",
            )
        )
        # Uploaded AI close-up photos must not pollute Cockpit camera strips or compare view
        coord.stored_state.current_run_journal.append(
            RunJournalEntry(
                entry_id="upload-1",
                timestamp_utc=now + timedelta(minutes=20),
                run_day=41,
                phase="mid_flower",
                phase_day=20,
                tags=("ai_check",),
                media=(
                    JournalMedia(
                        file_path="snapshots/sub_tent/run1/day041_upload.jpg",
                        captured_at=now + timedelta(minutes=20),
                        slot_key="journal_upload",
                        source="upload",
                        exclude_from_timelapse=True,
                    ),
                ),
            )
        )

        with patch.object(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0):
            async_notify_frontend_update(
                hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_JOURNAL
            )
            await sub_conn.wait_for_messages(2)
            await hass.async_block_till_done(wait_background_tasks=True)

        assert len(sub_conn.messages) == 2
        updated_msg = sub_conn.messages[1]
        assert updated_msg["id"] == 21
        assert updated_msg["type"] == "event"
        updated_payload = updated_msg["event"]
        assert_matches_typeddict(updated_payload, CameraOverviewPayload, label="ws_sub_update")
        updated_top = updated_payload["cameras"][0]
        assert updated_top["snapshot_count"] == 2
        assert updated_top["recent_snapshots"][0]["entry_id"] == "top-new"
        assert all(
            s["file_path"] != "snapshots/sub_tent/run1/day041_upload.jpg"
            for s in updated_top["recent_snapshots"]
        )

        # Unsubscribing stops subsequent journal pushes.
        sub_conn.subscriptions.pop(21)()
        coord.stored_state.current_run_journal.append(
            _make_snap_entry(
                entry_id="top-after-unsub",
                captured_at=now + timedelta(minutes=30),
                run_day=41,
                file_path="snapshots/sub_tent/run1/top_after_unsub.jpg",
                camera_id="camera.sub_top",
                camera_label="Canopy Top",
            )
        )
        with patch.object(ws_subscriptions, "_COALESCE_DELAY_SECONDS", 0.0):
            async_notify_frontend_update(
                hass, entry_id=entry.entry_id, topic=FRONTEND_TOPIC_JOURNAL
            )
            await hass.async_block_till_done(wait_background_tasks=True)
        assert len(sub_conn.messages) == 2
    finally:
        unsub = sub_conn.subscriptions.pop(21, None)
        if unsub is not None:
            unsub()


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

    assert_matches_typeddict(payload, CameraOverviewPayload, label="phase_switch_guard")
    assert payload["found"] is True
    assert payload["phase"] == GrowthPhase.EARLY_FLOWER.value
    assert payload["is_lights_on"] is False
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
            content="",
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
            content="Mainline cola",
            starred=True,
            media=(shared_media,),
        ),
    ]

    before = build_camera_overview_response(hass, growbox="Star Shared Tent")
    assert_matches_typeddict(before, CameraOverviewPayload, label="shared_star_before")
    assert before["found"] is True
    assert len(before["cameras"]) == 1
    assert before["cameras"][0]["snapshot_count"] == 1
    snap_item = before["cameras"][0]["recent_snapshots"][0]
    assert snap_item["entry_id"] == "note-1"
    assert snap_item["starred"] is True
    assert snap_item["note"] == "Mainline cola"

    # Clicking Unstar on the Camera Card targets snap_item["entry_id"] and actually clears the star.
    await coord.async_update_journal_entry(entry_id=snap_item["entry_id"], starred=False)
    after = build_camera_overview_response(hass, growbox="Star Shared Tent")
    assert_matches_typeddict(after, CameraOverviewPayload, label="shared_star_after")
    snap_after = after["cameras"][0]["recent_snapshots"][0]
    assert snap_after["entry_id"] == "note-1"
    assert snap_after["starred"] is False
    assert snap_after["note"] == "Mainline cola"


async def test_camera_overview_exposes_field_guide_path(hass: HomeAssistant) -> None:
    """Camera overview payload includes field_guide_path when enabled and None when disabled."""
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
    assert_matches_typeddict(payload_enabled, CameraOverviewPayload, label="field_guide_enabled")
    assert payload_enabled["found"] is True
    assert payload_enabled["field_guide_path"] == "/kraut-control/field-guide"

    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_SHOW_FIELD_GUIDE: False},
    )
    await hass.async_block_till_done()

    payload_disabled = build_camera_overview_response(hass, growbox="Camera Bridge Tent")
    assert_matches_typeddict(payload_disabled, CameraOverviewPayload, label="field_guide_disabled")
    assert payload_disabled["found"] is True
    assert payload_disabled["field_guide_path"] is None
