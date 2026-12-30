"""Tests for camera JPEG snapshots, lights-on scheduling, and timelapse GIF reports."""

from __future__ import annotations

import asyncio
import io
import math
import os
import sys
import time as time_mod
import types
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass
from dataclasses import replace as dc_replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import homeassistant.components as ha_components
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.http import KEY_HASS
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ServiceValidationError
from PIL import Image
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.cameras import (
    ConfiguredCamera,
    resolve_configured_cameras,
)
from custom_components.kraut_control.const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DOMAIN,
    EXPORT_DIR_NAME,
    MAX_SNAPSHOTS_PER_RUN,
    SERVICE_CAPTURE_SNAPSHOT,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SNAPSHOT_FAILURE_COOLDOWN_SECONDS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine.models import (
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    TickResult,
    ZoneEnvironment,
    ZoneKind,
)
from custom_components.kraut_control.engine.photoperiod import (
    PhotoperiodWindow,
    evaluate_photoperiod_window,
)
from custom_components.kraut_control.flows.options_schemas import FORM_PRIMARY_CAMERA
from custom_components.kraut_control.frontend.export_zip_view import (
    _build_media_archive_plan,
    _snapshot_zip_arcname,
    _write_export_zip_to_tempfile,
)
from custom_components.kraut_control.frontend.snapshots_view import (
    KrautControlSnapshotView,
    _find_run_snapshots_for_timelapse,
    collect_entry_allowed_snapshot_paths,
)
from custom_components.kraut_control.frontend.widgets.camera import (
    build_camera_overview_response,
)
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence import (
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
    bound_run_journal,
)
from custom_components.kraut_control.runs.export import (
    RUN_SELECTION_CURRENT,
    async_attach_export_timelapses,
    async_build_growbox_export,
    format_export_markdown,
)
from custom_components.kraut_control.runs.snapshot_service import (
    _async_sync_one_camera_timelapse,
    _remaining_timelapse_paths_for_camera,
    _resolve_archived_camera_role,
    _resolve_archived_primary_camera_id,
    async_capture_snapshot,
    async_commit_journal_entry_with_cleanup,
    async_maybe_capture_scheduled_snapshot,
    async_sync_affected_camera_timelapses,
    find_persisted_archived_timelapse,
    has_due_scheduled_snapshot,
    prune_archived_timelapses_below_threshold,
    update_archived_timelapse_fields,
)
from custom_components.kraut_control.runs.snapshots import (
    MAX_CAMERA_SNAPSHOT_BYTES,
    ProjectedRunMedia,
    _encode_and_write_unique_jpeg,
    _publish_unique_temp_file,
    _resolve_verified_snapshot_target,
    _safe_path_slug,
    async_capture_run_snapshot,
    async_ensure_run_timelapse,
    async_fetch_camera_bytes,
    async_generate_run_timelapse,
    async_generate_run_timelapses_by_camera,
    async_save_uploaded_journal_photo,
    build_timelapse_gif,
    delete_snapshot_file_safe,
    encode_snapshot_jpeg,
    ensure_run_timelapse_sync,
    filter_timelapse_media,
    group_media_by_camera,
    group_snapshot_paths_by_camera,
    is_timelapse_fresh,
    select_due_snapshot_slot,
    unique_run_media,
    unreferenced_media_paths,
    unreferenced_state_evicted_paths,
    unreferenced_state_media_paths,
)

from ._helpers import (
    create_tent,
    make_growbox_entry,
    make_jpeg_bytes,
    patch_camera_fetch,
    register_recording_services,
)


@dataclass(frozen=True, slots=True)
class _MultiCamSetup:
    """Typed return bundle for ``_setup_multicam_tent``."""

    entry: KrautControlConfigEntry
    coordinator: KrautControlCoordinator
    export_dir: Path
    now_utc: datetime
    valid_jpeg_a: bytes
    valid_jpeg_b: bytes


@dataclass(frozen=True, slots=True)
class _SeededMultiCam:
    """Typed return bundle for ``_seed_multicam_two_frames_each``."""

    entry: KrautControlConfigEntry
    coordinator: KrautControlCoordinator
    export_dir: Path
    now_utc: datetime
    side_snap_1: ProjectedRunMedia
    top_snap_2_entry_id: str
    side_snap_2_entry_id: str
    side_snap_2_path: str


def test_select_due_snapshot_slot_scheduling_and_dark_guards() -> None:
    """Verify lights-on scheduling, ramp margins, 24h mode, and strict dark guards."""
    win_on_mid = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=360.0,
        minutes_until_transition=360.0,
        in_pre_dark_purge=False,
    )
    win_dark = PhotoperiodWindow(
        is_lights_on=False,
        minutes_into_period=120.0,
        minutes_until_transition=600.0,
        in_pre_dark_purge=False,
    )

    # Disabled, curing, or dark period never trigger
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=0,
            active_phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=win_on_mid,
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.CURING,
            photoperiod=win_on_mid,
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=win_dark,
            local_time=time(22, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )

    # 1/day triggers at solar noon and never repeats same day
    win_early = PhotoperiodWindow(True, 60.0, 660.0, False)
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_early,
            local_time=time(7, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_on_mid,
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        == "2026-12-10:solar_noon"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_on_mid,
            local_time=time(12, 5),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=("2026-12-10:solar_noon",),
            hours_on=12.0,
        )
        is None
    )

    # Near lights-off margin & zero total duration return None
    win_near_off = PhotoperiodWindow(True, 710.0, 10.0, True)
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_near_off,
            local_time=time(17, 50),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=PhotoperiodWindow(True, 0.0, 0.0, False),
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )

    # 2/day morning & afternoon slots (afternoon boot only captures afternoon)
    win_morning = PhotoperiodWindow(True, 180.0, 540.0, False)
    win_afternoon = PhotoperiodWindow(True, 560.0, 160.0, False)
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.LATE_VEG,
            photoperiod=win_morning,
            local_time=time(9, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        == "2026-12-10:morning"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.LATE_VEG,
            photoperiod=win_afternoon,
            local_time=time(15, 20),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        == "2026-12-10:afternoon"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.LATE_VEG,
            photoperiod=win_afternoon,
            local_time=time(15, 25),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=("2026-12-10:afternoon",),
            hours_on=12.0,
        )
        is None
    )

    # 24/0 continuous light schedule
    win_24h = PhotoperiodWindow(True, 1440.0, 1440.0, False)
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(12, 30),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        == "2026-12-10:solar_noon"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(10, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        == "2026-12-10:morning"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(19, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        == "2026-12-10:afternoon"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(6, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        is None
    )


def test_select_due_snapshot_slot_overnight_midnight_and_dst() -> None:
    """Overnight schedules anchor slot keys to the DST-safe light-cycle start date."""
    berlin = ZoneInfo("Europe/Berlin")

    # 1) Live repro: 10:00–04:00 (18/6) in winter CET crossing midnight 2026-12-14 -> 2026-12-15
    dt_morn = datetime(2026, 12, 14, 13, 37, tzinfo=berlin)
    win_morn = evaluate_photoperiod_window(
        dt_morn.time(), lights_on_time=time(10, 0), hours_on=18.0, local_dt=dt_morn
    )
    assert win_morn.cycle_start_date == "2026-12-14"
    slot1 = select_due_snapshot_slot(
        snapshots_per_day=2,
        active_phase=GrowthPhase.SEEDLING,
        photoperiod=win_morn,
        local_time=dt_morn.time(),
        local_date=dt_morn.date().isoformat(),
        sunrise_ramp_minutes=20.0,
        captured_slot_keys=(),
        hours_on=18.0,
        local_dt=dt_morn,
    )
    assert slot1 == "2026-12-14:morning"

    dt_aft = datetime(2026, 12, 14, 22, 58, tzinfo=berlin)
    win_aft = evaluate_photoperiod_window(
        dt_aft.time(), lights_on_time=time(10, 0), hours_on=18.0, local_dt=dt_aft
    )
    slot2 = select_due_snapshot_slot(
        snapshots_per_day=2,
        active_phase=GrowthPhase.SEEDLING,
        photoperiod=win_aft,
        local_time=dt_aft.time(),
        local_date=dt_aft.date().isoformat(),
        sunrise_ramp_minutes=20.0,
        captured_slot_keys=(slot1,),
        hours_on=18.0,
        local_dt=dt_aft,
    )
    assert slot2 == "2026-12-14:afternoon"

    # Past midnight (00:00:14 on 2026-12-15) is STILL the 2026-12-14 light cycle -> NO 3rd shot!
    dt_midnight = datetime(2026, 12, 15, 0, 0, 14, tzinfo=berlin)
    win_midnight = evaluate_photoperiod_window(
        dt_midnight.time(), lights_on_time=time(10, 0), hours_on=18.0, local_dt=dt_midnight
    )
    assert win_midnight.is_lights_on is True
    assert win_midnight.cycle_start_date == "2026-12-14"
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_midnight,
            local_time=dt_midnight.time(),
            local_date=dt_midnight.date().isoformat(),
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(slot1, slot2),
            hours_on=18.0,
            local_dt=dt_midnight,
        )
        is None
    )

    # Next light day (2026-12-15 13:30) starts a fresh cycle_start_date
    dt_next_day = datetime(2026, 12, 15, 13, 30, tzinfo=berlin)
    win_next = evaluate_photoperiod_window(
        dt_next_day.time(), lights_on_time=time(10, 0), hours_on=18.0, local_dt=dt_next_day
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_next,
            local_time=dt_next_day.time(),
            local_date=dt_next_day.date().isoformat(),
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(slot1, slot2),
            hours_on=18.0,
            local_dt=dt_next_day,
        )
        == "2026-12-15:morning"
    )

    # 2) Overnight 12/12 (20:00-08:00) across Spring-Forward DST (2026-03-28 -> 2026-03-29):
    # 20:00 CET + 12 real hours = 09:00 CEST; 06:30 CEST (9.5h elapsed) -> 2026-03-28:afternoon.
    dt_spring = datetime(2026, 3, 29, 6, 30, tzinfo=berlin)
    win_spring = evaluate_photoperiod_window(
        dt_spring.time(), lights_on_time=time(20, 0), hours_on=12.0, local_dt=dt_spring
    )
    assert win_spring.cycle_start_date == "2026-03-28"
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=win_spring,
            local_time=dt_spring.time(),
            local_date=dt_spring.date().isoformat(),
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=("2026-03-28:morning",),
            hours_on=12.0,
            local_dt=dt_spring,
        )
        == "2026-03-28:afternoon"
    )

    # 3) Fall-Back DST night (2026-10-24 20:00 CEST -> 2026-10-25 07:00 CET, 12 real hours)
    # At 02:30 CET (fold=1, 7.5h elapsed), 1/day solar_noon still anchors to 2026-10-24.
    dt_fall = datetime(2026, 10, 25, 2, 30, tzinfo=berlin, fold=1)
    win_fall = evaluate_photoperiod_window(
        dt_fall.time(), lights_on_time=time(20, 0), hours_on=12.0, local_dt=dt_fall
    )
    assert win_fall.cycle_start_date == "2026-10-24"
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=win_fall,
            local_time=dt_fall.time(),
            local_date=dt_fall.date().isoformat(),
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
            local_dt=dt_fall,
        )
        == "2026-10-24:solar_noon"
    )

    # 4) PhotoperiodWindow without cycle_start_date falls back to local_dt and naive date math
    win_no_cycle_date = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=840.0,
        minutes_until_transition=240.0,
        in_pre_dark_purge=False,
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.LATE_VEG,
            photoperiod=win_no_cycle_date,
            local_time=dt_midnight.time(),
            local_date="2026-12-15",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=18.0,
            local_dt=dt_midnight,
        )
        == "2026-12-14:afternoon"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.LATE_VEG,
            photoperiod=win_no_cycle_date,
            local_time=time(0, 5),
            local_date="2026-12-15",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=18.0,
            local_dt=None,
        )
        == "2026-12-14:afternoon"
    )


def test_encode_snapshot_jpeg_and_timelapse_gif_generation(tmp_path: Path) -> None:
    """Verify non-JPEG inputs normalize to RGB JPEG and timelapse GIF handles resizing."""
    rgba_png = make_jpeg_bytes(mode="RGBA", size=(800, 600), color=(20, 200, 40, 128), fmt="PNG")
    gray_png = make_jpeg_bytes(mode="L", size=(400, 300), color=180, fmt="PNG")
    rgb_webp = make_jpeg_bytes(mode="RGB", size=(200, 150), color=(90, 140, 200), fmt="WEBP")

    for raw in (rgba_png, gray_png, rgb_webp):
        jpg = encode_snapshot_jpeg(raw)
        with Image.open(io.BytesIO(jpg)) as decoded:
            assert decoded.format == "JPEG"
            assert decoded.mode == "RGB"

    snap_dir = tmp_path / "snapshots" / "tent" / "run-001"
    snap_dir.mkdir(parents=True)
    p1 = snap_dir / "day001.jpg"
    p2 = snap_dir / "day002.jpg"
    bad = snap_dir / "corrupt.jpg"
    p1.write_bytes(encode_snapshot_jpeg(rgba_png))
    p2.write_bytes(encode_snapshot_jpeg(gray_png))
    bad.write_bytes(b"not-a-valid-image")

    # Fewer than 2 valid frames yields None
    assert (
        build_timelapse_gif(
            tmp_path,
            ["snapshots/tent/run-001/day001.jpg", "snapshots/tent/run-001/missing.jpg"],
            "snapshots/tent/run-001/timelapse.gif",
        )
        is None
    )

    # 2 valid frames + 1 corrupt + 1 missing still produces valid animated GIF capped to max_width
    out_rel = build_timelapse_gif(
        tmp_path,
        [
            "snapshots/tent/run-001/day001.jpg",
            "snapshots/tent/run-001/corrupt.jpg",
            "snapshots/tent/run-001/missing.jpg",
            "snapshots/tent/run-001/day002.jpg",
        ],
        "snapshots/tent/run-001/timelapse.gif",
        max_width=320,
    )
    assert out_rel == "snapshots/tent/run-001/timelapse.gif"
    gif_file = tmp_path / out_rel
    assert gif_file.is_file()
    with Image.open(gif_file) as gif_img:
        assert gif_img.format == "GIF"
        assert getattr(gif_img, "is_animated", False) is True
        assert getattr(gif_img, "n_frames", 1) == 2
        assert gif_img.size == (320, 240)

    # Small first frame is not upscaled
    small_p = snap_dir / "small.jpg"
    small_p.write_bytes(encode_snapshot_jpeg(rgb_webp))
    out_small = build_timelapse_gif(
        tmp_path,
        ["snapshots/tent/run-001/small.jpg", "snapshots/tent/run-001/day002.jpg"],
        "snapshots/tent/run-001/timelapse_small.gif",
        max_width=640,
    )
    assert out_small == "snapshots/tent/run-001/timelapse_small.gif"
    with Image.open(tmp_path / out_small) as gif_small:
        assert gif_small.size == (200, 150)

    # Reject source/output path traversal outside export_dir; max_frames subsamples
    outside = tmp_path.parent / "escaped_snap.jpg"
    outside.write_bytes(encode_snapshot_jpeg(rgb_webp))
    try:
        assert (
            build_timelapse_gif(
                tmp_path,
                ["../escaped_snap.jpg", "snapshots/tent/run-001/day001.jpg"],
                "snapshots/tent/run-001/escape_src.gif",
            )
            is None
        )
        assert (
            build_timelapse_gif(
                tmp_path,
                ["snapshots/tent/run-001/day001.jpg", "snapshots/tent/run-001/day002.jpg"],
                "../escape_out.gif",
            )
            is None
        )
    finally:
        outside.unlink(missing_ok=True)

    out_sub = build_timelapse_gif(
        tmp_path,
        [
            "snapshots/tent/run-001/day001.jpg",
            "snapshots/tent/run-001/day002.jpg",
            "snapshots/tent/run-001/small.jpg",
            "snapshots/tent/run-001/day001.jpg",
            "snapshots/tent/run-001/day002.jpg",
        ],
        "snapshots/tent/run-001/timelapse_capped.gif",
        max_frames=3,
    )
    assert out_sub == "snapshots/tent/run-001/timelapse_capped.gif"
    with Image.open(tmp_path / out_sub) as gif_cap:
        assert getattr(gif_cap, "n_frames", 1) == 3


async def test_fetch_camera_bytes_and_capture_errors(hass: HomeAssistant, tmp_path: Path) -> None:
    """Verify image.*, camera.*, unsupported domains, and corrupt payload handling."""
    hass.config.config_dir = str(tmp_path)
    png_bytes = make_jpeg_bytes(mode="RGB", size=(40, 30), fmt="PNG")

    with patch(
        "homeassistant.components.image.async_get_image",
        new=AsyncMock(return_value=SimpleNamespace(content=png_bytes)),
    ):
        assert await async_fetch_camera_bytes(hass, "image.tent_snap") == png_bytes

    # ``from homeassistant.components import camera`` resolves via the package attribute when
    # another test already imported the real module, otherwise via sys.modules; the real module
    # may not even import in CI. Patch both so the fake wins in either order.
    fake_cam_mod = types.ModuleType("homeassistant.components.camera")
    setattr(
        fake_cam_mod,
        "async_get_image",
        AsyncMock(return_value=SimpleNamespace(content=png_bytes)),
    )
    with (
        patch.dict(sys.modules, {"homeassistant.components.camera": fake_cam_mod}),
        patch.object(ha_components, "camera", fake_cam_mod, create=True),
    ):
        assert await async_fetch_camera_bytes(hass, "camera.tent_cam") == png_bytes

    with patch(
        "homeassistant.components.image.async_get_image",
        new=AsyncMock(side_effect=RuntimeError("camera offline")),
    ):
        assert await async_fetch_camera_bytes(hass, "image.tent_snap") is None

    assert await async_fetch_camera_bytes(hass, "sensor.not_a_camera") is None

    # Duplicate-second captures auto-suffix _2.jpg; corrupt bytes fail cleanly
    with patch_camera_fetch(png_bytes):
        same_ts = datetime(2026, 12, 10, 12, 0, 0, tzinfo=UTC)
        rec_a = await async_capture_run_snapshot(
            hass,
            camera_entity_id="camera.tent_cam",
            growbox_name="Tent",
            run_id="run-001",
            run_day=1,
            now_utc=same_ts,
        )
        rec_b = await async_capture_run_snapshot(
            hass,
            camera_entity_id="camera.tent_cam",
            growbox_name="Tent",
            run_id="run-001",
            run_day=1,
            now_utc=same_ts,
        )
        assert rec_a is not None and rec_b is not None
        assert rec_a.file_path != rec_b.file_path
        assert rec_b.file_path.endswith("_2.jpg")

    with patch_camera_fetch(b"corrupt-bytes"):
        assert (
            await async_capture_run_snapshot(
                hass,
                camera_entity_id="camera.tent_cam",
                growbox_name="Tent",
                run_id="run-001",
                run_day=1,
                now_utc=datetime(2026, 12, 10, 12, 0, tzinfo=UTC),
            )
            is None
        )


def test_store_snapshot_serialization_bounds_and_legacy_fallback() -> None:
    """Verify Store serialization round-trip, MAX_SNAPSHOTS_PER_RUN cap, and malformed records."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState()
    for idx in range(MAX_SNAPSHOTS_PER_RUN + 5):
        state.append_journal_entry(
            RunJournalEntry(
                entry_id=f"auto-{idx:03d}",
                timestamp_utc=now + timedelta(minutes=idx),
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("snapshot",),
                canopy_temp_c=24.5,
                canopy_rh_pct=55.0,
                leaf_vpd_kpa=1.05,
                media=(
                    JournalMedia(
                        captured_at=now + timedelta(minutes=idx),
                        file_path=f"snapshots/tent/run-001/day{idx:03d}.jpg",
                        slot_key=f"2026-12-10:slot_{idx}",
                    ),
                ),
            )
        )
    assert len(state.current_run_journal) == MAX_SNAPSHOTS_PER_RUN

    state.append_archived_run(
        LastRunSummary(
            finished_at=now,
            total_days=60,
            flower_days=40,
            total_energy_kwh=120.0,
            journal=(state.current_run_journal[-1],),
            timelapse_paths=(("primary", "snapshots/tent/run-001/timelapse.gif"),),
        )
    )

    payload = state.to_dict()
    payload["current_run_journal"].append("invalid")
    payload["current_run_journal"].append({"entry_id": "missing_ts"})
    payload["run_history"][0]["journal"].extend(
        [
            {"bad": True},
            *(payload["current_run_journal"][:MAX_SNAPSHOTS_PER_RUN]),
        ]
    )
    payload["current_run_journal"].append(payload["current_run_journal"][0])

    restored = StoredGrowboxState.from_dict(payload)
    assert len(restored.current_run_journal) == MAX_SNAPSHOTS_PER_RUN
    assert restored.last_run_summary is not None
    assert restored.last_run_summary.timelapse_paths == (
        ("primary", "snapshots/tent/run-001/timelapse.gif"),
    )
    assert len(restored.run_history[0].journal) == MAX_SNAPSHOTS_PER_RUN


async def _setup_photo_tent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    *,
    options: Mapping[str, object] | None = None,
) -> MockConfigEntry:
    """Set up a flowering Photo Tent config entry at 2026-12-10 12:30 UTC."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-12-10T12:30:00+00:00")

    hass.states.async_set("sensor.cam_t", "24.5")
    hass.states.async_set("sensor.cam_h", "52.0")
    hass.states.async_set("light.cam_led", "on", {"brightness": 255})
    hass.states.async_set("camera.tent_cam", "idle")

    entry = make_growbox_entry(
        name="Photo Tent",
        unique_id="photo_tent",
        temp_sensors=("sensor.cam_t",),
        humidity_sensors=("sensor.cam_h",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=10,
        grow_light="light.cam_led",
        lights_on_time="06:00:00",
        operating_mode="advisor",
        options=options or {},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_camera_snapshots_options_schedule_dark_guards_and_cooldown(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Exercise OptionsFlow, scheduled lights-on capture, manual service, dark guards & cooldown."""
    entry = await _setup_photo_tent(hass, freezer, tmp_path)

    # 1) Calling capture_snapshot without camera configured raises translated ServiceValidationError
    with pytest.raises(ServiceValidationError) as no_cam_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {ATTR_ENTITY_ID: "sensor.photo_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert no_cam_err.value.translation_key == "no_camera_configured"
    assert await entry.runtime_data.coordinator.async_capture_snapshot() is None

    # 2) Configure camera + 1 daily snapshot + timelapse GIF via OptionsFlow camera step
    init_res = await hass.config_entries.options.async_init(entry.entry_id)
    assert init_res.get("type") is FlowResultType.MENU
    cam_form = await hass.config_entries.options.async_configure(
        init_res["flow_id"],
        {"next_step_id": "camera"},
    )
    assert cam_form.get("type") is FlowResultType.FORM
    png1 = make_jpeg_bytes(mode="RGB", size=(120, 90), color=(40, 170, 50), fmt="PNG")
    png2 = make_jpeg_bytes(mode="RGB", size=(120, 90), color=(70, 210, 90), fmt="PNG")

    with patch_camera_fetch(png1) as mock_fetch:
        saved_opt = await hass.config_entries.options.async_configure(
            cam_form["flow_id"],
            {
                FORM_PRIMARY_CAMERA: "camera.tent_cam",
                CONF_CAMERA_SNAPSHOTS_PER_DAY: "1",
                CONF_CAMERA_TIMELAPSE_GIF: True,
            },
        )
        await hass.async_block_till_done()
        assert saved_opt.get("type") is FlowResultType.CREATE_ENTRY
        assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 1
        assert entry.options[CONF_CAMERA_TIMELAPSE_GIF] is True

        coord = entry.runtime_data.coordinator
        snaps_1 = unique_run_media(coord.stored_state.current_run_journal)
        assert len(snaps_1) == 1
        first_snap = snaps_1[0]
        assert first_snap.file_path.endswith(".jpg")
        assert first_snap.slot_key == "2026-12-10:solar_noon"
        assert (tmp_path / EXPORT_DIR_NAME / first_snap.file_path).is_file()

        # Subsequent tick on same day does not recapture the same slot
        await coord.async_refresh()
        assert mock_fetch.await_count == 1

    # 3) On-demand capture_snapshot adds a second JPEG frame
    freezer.move_to("2026-12-10T13:00:00+00:00")
    with patch_camera_fetch(png2):
        cap_resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {ATTR_ENTITY_ID: "sensor.photo_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert isinstance(cap_resp, dict)
    cap_snaps = cap_resp["snapshots"]
    assert isinstance(cap_snaps, list)
    assert len(cap_snaps) == 1
    assert isinstance(cap_snaps[0], dict)
    assert str(cap_snaps[0]["file_path"]).endswith(".jpg")
    assert "entry_id" in cap_snaps[0]
    assert len(unique_run_media(coord.stored_state.current_run_journal)) == 2

    # 4) Failed camera fetch during service raises snapshot_capture_failed
    with (
        patch_camera_fetch(None),
        pytest.raises(ServiceValidationError) as fail_err,
    ):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {ATTR_ENTITY_ID: "sensor.photo_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert fail_err.value.translation_key == "snapshot_capture_failed"

    # 5) Guarded photoperiod flowering dark period refuses even allow_dark=True (Invariant 4);
    #    non-guarded dark periods (e.g. early_veg) still allow explicit allow_dark=True
    freezer.move_to("2026-12-10T22:00:00+00:00")
    with pytest.raises(ServiceValidationError) as dark_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {ATTR_ENTITY_ID: "sensor.photo_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert dark_err.value.translation_key == "dark_period_flowering_snapshot_blocked"

    with pytest.raises(ServiceValidationError) as dark_override_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {
                ATTR_ENTITY_ID: "sensor.photo_tent_controller_status",
                "allow_dark": True,
            },
            blocking=True,
            return_response=True,
        )
    assert dark_override_err.value.translation_key == "dark_period_flowering_snapshot_blocked"

    # Switch temporarily to early_veg (no flowering dark-period light-leak guard):
    # allow_dark=False still blocks, allow_dark=True succeeds, then return to early_flower
    await coord.async_select_phase_option("early_veg")
    freezer.move_to("2026-12-11T02:00:00+00:00")
    with pytest.raises(ServiceValidationError) as veg_dark_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {ATTR_ENTITY_ID: "sensor.photo_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert veg_dark_err.value.translation_key == "dark_period_snapshot_blocked"

    with patch_camera_fetch(png2):
        dark_ok = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {
                ATTR_ENTITY_ID: "sensor.photo_tent_controller_status",
                "allow_dark": True,
            },
            blocking=True,
            return_response=True,
        )
    assert isinstance(dark_ok, dict)
    dark_snaps = dark_ok["snapshots"]
    assert isinstance(dark_snaps, list)
    assert len(dark_snaps) == 1
    await coord.async_select_phase_option("early_flower")

    # 6) Failure cooldown prevents hammering an offline camera on every 30s tick
    freezer.move_to("2026-12-11T12:30:00+00:00")
    with patch_camera_fetch(None) as offline_fetch:
        await coord.async_refresh()
        await coord.async_refresh()
        assert offline_fetch.await_count == 1


async def test_camera_snapshots_finish_run_timelapse_export_and_error_resilience(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify finish_run timelapse GIF archiving, Markdown/JSON export, and GIF failure resilience."""
    png1 = make_jpeg_bytes(mode="RGB", size=(120, 90), color=(40, 170, 50), fmt="PNG")
    png2 = make_jpeg_bytes(mode="RGB", size=(120, 90), color=(70, 210, 90), fmt="PNG")
    with patch_camera_fetch(png1):
        entry = await _setup_photo_tent(
            hass,
            freezer,
            tmp_path,
            options={
                CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam"}],
                CONF_CAMERA_SNAPSHOTS_PER_DAY: 1,
                CONF_CAMERA_TIMELAPSE_GIF: True,
            },
        )
    coord = entry.runtime_data.coordinator
    first_snap = unique_run_media(coord.stored_state.current_run_journal)[0]

    # Capture two additional frames for a 3-frame timelapse
    for ts in ("2026-12-10T13:00:00+00:00", "2026-12-10T14:00:00+00:00"):
        freezer.move_to(ts)
        with patch_camera_fetch(png2):
            await hass.services.async_call(
                DOMAIN,
                SERVICE_CAPTURE_SNAPSHOT,
                {ATTR_ENTITY_ID: "sensor.photo_tent_controller_status"},
                blocking=True,
                return_response=True,
            )

    # 1) Finish run with save_export=True archives snapshots & generates timelapse.gif in report
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {
            ATTR_ENTITY_ID: "sensor.photo_tent_controller_status",
            "next_phase": "drying",
            "save_export": True,
        },
        blocking=True,
    )
    archived = coord.stored_state.last_run_summary
    assert archived is not None
    assert len(unique_run_media(archived.journal)) == 3
    assert archived.timelapse_paths
    tl_rel = dict(archived.timelapse_paths).get("camera.tent_cam")
    assert tl_rel is not None
    assert tl_rel.endswith("timelapse.gif")
    assert (tmp_path / EXPORT_DIR_NAME / tl_rel).is_file()
    assert archived.export_path is not None
    report_md = await hass.async_add_executor_job(Path(archived.export_path).read_text, "utf-8")
    assert "#### Timelapse" in report_md
    assert f"./{tl_rel}" in report_md
    assert "#### Grow Photos (3)" in report_md
    assert f"./{first_snap.file_path}" in report_md
    assert coord.stored_state.current_run_journal == []

    # 2) export_run_data returns snapshots + timelapse in Markdown and JSON
    md_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_RUN_DATA,
        {
            ATTR_ENTITY_ID: "sensor.photo_tent_controller_status",
            "run_selection": "latest",
            "format": "markdown",
            "include_statistics": False,
            "include_timelapse": True,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(md_resp, dict)
    assert "markdown" not in md_resp
    assert "#### Timelapse" in str(md_resp["content"])

    json_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_RUN_DATA,
        {
            ATTR_ENTITY_ID: "sensor.photo_tent_controller_status",
            "run_selection": "latest",
            "format": "json",
            "include_statistics": False,
            "include_timelapse": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(json_resp, dict)
    raw_gbs = json_resp["growboxes"]
    assert isinstance(raw_gbs, list)
    gb0 = raw_gbs[0]
    assert isinstance(gb0, dict)
    raw_runs = gb0["runs"]
    assert isinstance(raw_runs, list)
    run_payload = raw_runs[0]
    assert isinstance(run_payload, dict) and isinstance(run_payload["snapshots"], list)
    assert len(run_payload["snapshots"]) == 3
    assert "timelapse_path" not in run_payload
    assert run_payload["timelapse_paths"] == {
        "camera.tent_cam": "snapshots/photo_tent/run_001/timelapse.gif"
    }

    # 3) Timelapse generation exception during auto-export logs warning without failing finish_run
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    coord.stored_state.current_run_journal = list(archived.journal)
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_generate_run_timelapse",
        new=AsyncMock(side_effect=OSError("gif failed")),
    ):
        await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=True)
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.export_path is not None


async def test_snapshot_safety_standby_p0_atomic_writes_and_symlink_guards(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify snapshot safety, size/symlink guards, atomic writes, and timelapse cleanup."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    # Oversized and empty camera payloads rejected before Pillow decode
    with pytest.raises(ValueError, match="maximum allowed size"):
        encode_snapshot_jpeg(b"")
    with pytest.raises(ValueError, match="maximum allowed size"):
        encode_snapshot_jpeg(b"\xff\xd8\xff" + b"0" * MAX_CAMERA_SNAPSHOT_BYTES)

    # _encode_and_write_unique_jpeg rejects outside snapshots_root & handles collisions
    valid_png = make_jpeg_bytes(mode="RGBA", size=(24, 24), fmt="PNG")
    with pytest.raises(ValueError, match="outside snapshots root"):
        _encode_and_write_unique_jpeg(valid_png, export_dir, "escape", "day001")
    first_rel = _encode_and_write_unique_jpeg(valid_png, export_dir, "snapshots/t/run_001", "d1")
    second_rel = _encode_and_write_unique_jpeg(valid_png, export_dir, "snapshots/t/run_001", "d1")
    assert first_rel == "snapshots/t/run_001/d1.jpg"
    assert second_rel == "snapshots/t/run_001/d1_2.jpg"

    # build_timelapse_gif enforces snapshots_root, rejects symlinks, cleans tmp on error
    assert build_timelapse_gif(export_dir, [first_rel, second_rel], "outside_snapshots.gif") is None
    sym_snap = export_dir / "snapshots/t/run_001/sym.jpg"
    sym_snap.symlink_to(export_dir / first_rel)
    assert (
        build_timelapse_gif(
            export_dir,
            ["snapshots/t/run_001/sym.jpg", first_rel],
            "snapshots/t/run_001/timelapse.gif",
        )
        is None
    )
    # delete_snapshot_file_safe rejects symlinks without deleting target
    assert delete_snapshot_file_safe(export_dir, "snapshots/t/run_001/sym.jpg") is False
    assert (export_dir / first_rel).is_file()
    sym_snap.unlink()

    with (
        patch("PIL.Image.Image.save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        build_timelapse_gif(
            export_dir,
            [first_rel, second_rel],
            "snapshots/t/run_001/timelapse.gif",
        )
    assert not list((export_dir / "snapshots/t/run_001").glob(".timelapse_*.tmp"))
    assert not (export_dir / "snapshots/t/run_001/timelapse.gif").exists()

    # Scheduled snapshots blocked in STANDBY, thermal_shutoff_latched & P0 emergencies
    hass.states.async_set("sensor.r8_cam_t", "24.0")
    hass.states.async_set("sensor.r8_cam_h", "55.0")
    hass.states.async_set("light.r8_cam_l", "on")
    entry = make_growbox_entry(
        name="R8 Cam Tent",
        temp_sensors=("sensor.r8_cam_t",),
        humidity_sensors=("sensor.r8_cam_h",),
        grow_light="light.r8_cam_l",
        genetics_type="photoperiod",
        initial_phase=GrowthPhase.EARLY_VEG.value,
        phase_day=1,
        operating_mode="autopilot",
        options={
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.r8_cam"}],
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 2,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    photo_on = PhotoperiodWindow(True, 360.0, 360.0, False)
    targets = coord.build_effective_targets()
    cfg = ControllerConfig()
    env = ZoneEnvironment(
        zone=ZoneKind.GROWBOX,
        temperature_c=24.0,
        relative_humidity_pct=55.0,
    )

    def _tick_res(status: ControllerStatus, *, thermal_latched: bool = False) -> TickResult:
        return TickResult(
            status=status,
            reason_key="test",
            active_priority=coord.data.result.active_priority,
            commands=(),
            safety_events=(),
            next_wakeup_utc=now_utc + timedelta(seconds=30),
            counters=PersistentCounters(thermal_shutoff_latched=thermal_latched),
            is_lights_on=True,
        )

    coord.stored_state.operating_mode = OperatingMode.STANDBY
    assert (
        await async_maybe_capture_scheduled_snapshot(
            coord,
            now_utc=now_utc,
            local_dt=now_utc,
            photo_win=photo_on,
            targets=targets,
            cfg=cfg,
            growbox_env=env,
            result=_tick_res(ControllerStatus.STANDBY),
        )
        is False
    )
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
    for blocked_res in (
        _tick_res(ControllerStatus.EMERGENCY_THERMAL_CUTOFF, thermal_latched=True),
        _tick_res(ControllerStatus.EMERGENCY_LEAK_LOCKOUT),
        _tick_res(ControllerStatus.OPTIMAL, thermal_latched=True),
    ):
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=now_utc,
                local_dt=now_utc,
                photo_win=photo_on,
                targets=targets,
                cfg=cfg,
                growbox_env=env,
                result=blocked_res,
            )
            is False
        )

    # Manual capture shares the scheduled guard (Standby / latched shutoff count as dark)
    orig_counters = coord.stored_state.counters
    with patch.object(coord, "is_currently_lights_on", return_value=True):
        assert coord.camera_capture_block_key() is None
        coord.stored_state.operating_mode = OperatingMode.STANDBY
        assert coord.camera_capture_block_key() == "dark_period_snapshot_blocked"
        with pytest.raises(PermissionError, match="dark_period_snapshot_blocked"):
            await async_capture_snapshot(coord)
        # Non-flowering darkness may be explicitly allowed, e.g. for drying tents.
        assert coord.camera_capture_block_key(allow_dark=True) is None
        coord.stored_state.operating_mode = OperatingMode.AUTOPILOT
        coord.stored_state.counters = dc_replace(orig_counters, thermal_shutoff_latched=True)
        assert coord.camera_capture_block_key() == "dark_period_snapshot_blocked"
        coord.stored_state.counters = orig_counters
        assert coord.camera_capture_block_key() is None
    with patch.object(coord, "is_currently_lights_on", return_value=False):
        assert coord.camera_capture_block_key() == "dark_period_snapshot_blocked"
        assert coord.camera_capture_block_key(allow_dark=True) is None
        # Flowering guard ignores allow_dark (Invariant 4).
        with patch.object(
            coord,
            "build_effective_targets",
            return_value=dc_replace(
                coord.build_effective_targets(), dark_period_light_leak_guard=True
            ),
        ):
            assert (
                coord.camera_capture_block_key(allow_dark=True)
                == "dark_period_flowering_snapshot_blocked"
            )

    # Manual capture notifies listeners and cleans up if run changed mid-capture

    notified = 0

    def _on_update() -> None:
        nonlocal notified
        notified += 1

    unsub = coord.async_add_listener(_on_update)
    try:
        with (
            patch.object(coord, "camera_capture_block_key", return_value=None),
            patch_camera_fetch(valid_png),
        ):
            rec_ok = await async_capture_snapshot(coord)
        assert rec_ok is not None
        assert notified == 1

        # Simulate run change during camera fetch -> discarded & deleted from disk
        raced_paths: list[str] = []

        async def _capture_during_run_change(*_args: object, **_kwargs: object) -> JournalMedia:
            r = await async_capture_run_snapshot(
                hass,
                camera_entity_id="camera.r8_cam",
                growbox_name="R8 Cam Tent",
                run_id="run-001",
                run_day=1,
                now_utc=now_utc + timedelta(seconds=5),
            )
            assert r is not None
            raced_paths.append(r.file_path)
            coord.stored_state.run_counter += 1
            return r

        with (
            patch.object(coord, "camera_capture_block_key", return_value=None),
            patch_camera_fetch(valid_png),
            patch(
                "custom_components.kraut_control.runs.snapshot_service.async_capture_run_snapshot",
                side_effect=_capture_during_run_change,
            ),
        ):
            rec_raced = await async_capture_snapshot(coord)
        assert rec_raced is None
        assert len(raced_paths) == 1
        assert not (export_dir / raced_paths[0]).exists()
    finally:
        unsub()

    # _async_sync_timelapse_after_delete removes old timelapse after growbox rename
    old_tl_rel = "snapshots/old_box/run_001/timelapse.gif"
    old_tl_file = export_dir / old_tl_rel
    old_tl_file.parent.mkdir(parents=True, exist_ok=True)
    old_tl_file.write_bytes(b"GIF89a")
    new_tl = await _async_sync_one_camera_timelapse(
        coord,
        target_is_active=True,
        target_run_id="run-001",
        gb_name="Renamed Box",
        effective_cam_id=None,
        is_primary=True,
        remaining_paths=[first_rel, second_rel],
        existing_tl_path=old_tl_rel,
    )
    assert new_tl == "snapshots/renamed_box/run_001/timelapse.gif"
    assert (export_dir / new_tl).is_file()
    assert not old_tl_file.exists()


async def _setup_multicam_tent(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> _MultiCamSetup:
    """Set up a two-camera growbox frozen in pre-lights-on dark period during initial setup."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-15T04:00:00+00:00")
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    valid_jpeg_a = make_jpeg_bytes(mode="RGB", size=(48, 36), fmt="JPEG")
    valid_jpeg_b = make_jpeg_bytes(mode="RGBA", size=(48, 36), fmt="PNG")

    hass.states.async_set("camera.top", "idle")
    hass.states.async_set("image.side", "2026-07-15T11:00:00+00:00")
    entry: KrautControlConfigEntry = await create_tent(hass, "MultiCam Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.top", "label": "Top View"},
                {"entity_id": "image.side", "label": "Side Canopy"},
            ],
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 2,
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    now_utc = datetime(2026, 7, 15, 11, 0, tzinfo=UTC)
    return _MultiCamSetup(
        entry=entry,
        coordinator=coord,
        export_dir=export_dir,
        now_utc=now_utc,
        valid_jpeg_a=valid_jpeg_a,
        valid_jpeg_b=valid_jpeg_b,
    )


async def _seed_multicam_two_frames_each(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> _SeededMultiCam:
    """Set up MultiCam Tent and capture 2 snapshots per camera (camera.top & image.side)."""
    setup = await _setup_multicam_tent(hass, tmp_path, freezer)
    coord = setup.coordinator
    now_utc = setup.now_utc
    lit_win = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=300.0,
        minutes_until_transition=780.0,
        in_pre_dark_purge=False,
    )
    targets = coord.build_effective_targets()
    cfg = ControllerConfig()
    env = ZoneEnvironment(zone=ZoneKind.GROWBOX, temperature_c=24.5, relative_humidity_pct=56.0)
    tick_res = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="test",
        active_priority=coord.data.result.active_priority,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=True,
    )

    async def _fetch_both(_hass: HomeAssistant, eid: str) -> bytes | None:
        return setup.valid_jpeg_a if eid == "camera.top" else setup.valid_jpeg_b

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(side_effect=_fetch_both),
    ):
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=now_utc,
                local_dt=now_utc,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                growbox_env=env,
                result=tick_res,
            )
            is True
        )
        side_snap_1 = next(
            m
            for m in unique_run_media(coord.stored_state.current_run_journal)
            if m.camera_id == "image.side"
        )
        resp_top = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {
                "entity_id": "sensor.multicam_tent_controller_status",
                "camera_entity_id": "camera.top",
            },
            blocking=True,
            return_response=True,
        )
        resp_side = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {
                "entity_id": "sensor.multicam_tent_controller_status",
                "camera_entity_id": "image.side",
            },
            blocking=True,
            return_response=True,
        )
    assert isinstance(resp_top, dict) and isinstance(resp_side, dict)
    top_snaps = resp_top["snapshots"]
    side_snaps = resp_side["snapshots"]
    assert isinstance(top_snaps, list) and isinstance(side_snaps, list)
    top_snap0 = top_snaps[0]
    side_snap0 = side_snaps[0]
    assert isinstance(top_snap0, dict) and isinstance(side_snap0, dict)
    return _SeededMultiCam(
        entry=setup.entry,
        coordinator=coord,
        export_dir=setup.export_dir,
        now_utc=now_utc,
        side_snap_1=side_snap_1,
        top_snap_2_entry_id=str(top_snap0["entry_id"]),
        side_snap_2_entry_id=str(side_snap0["entry_id"]),
        side_snap_2_path=str(side_snap0["file_path"]),
    )


async def test_multi_camera_dark_guard_independent_cooldowns_and_manual_capture(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify shared flowering dark guard, independent per-camera cooldowns, and manual capture."""
    setup = await _setup_multicam_tent(hass, tmp_path, freezer)
    coord = setup.coordinator
    now_utc = setup.now_utc
    valid_jpeg_a = setup.valid_jpeg_a
    valid_jpeg_b = setup.valid_jpeg_b
    local_dt = now_utc
    lit_win = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=300.0,
        minutes_until_transition=780.0,
        in_pre_dark_purge=False,
    )
    dark_win = PhotoperiodWindow(
        is_lights_on=False,
        minutes_into_period=60.0,
        minutes_until_transition=300.0,
        in_pre_dark_purge=False,
    )
    targets = coord.build_effective_targets()
    cfg = ControllerConfig()
    env = ZoneEnvironment(zone=ZoneKind.GROWBOX, temperature_c=24.5, relative_humidity_pct=56.0)
    tick_res = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="test",
        active_priority=coord.data.result.active_priority,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=True,
    )

    # 1) Shared flowering dark-period guard blocks EVERY configured camera (Invariant #4).
    with (
        patch.object(
            coord,
            "camera_capture_block_key",
            return_value="dark_period_flowering_snapshot_blocked",
        ),
        patch_camera_fetch(valid_jpeg_a) as mock_fetch_blocked,
    ):
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=now_utc,
                local_dt=local_dt,
                photo_win=dark_win,
                targets=targets,
                cfg=cfg,
                growbox_env=env,
                result=tick_res,
            )
            is False
        )
        assert mock_fetch_blocked.await_count == 0
        with pytest.raises(ServiceValidationError) as dark_err:
            await hass.services.async_call(
                DOMAIN,
                SERVICE_CAPTURE_SNAPSHOT,
                {
                    "entity_id": "sensor.multicam_tent_controller_status",
                    "camera_entity_id": "image.side",
                    "allow_dark": True,
                },
                blocking=True,
                return_response=True,
            )
        assert dark_err.value.translation_key == "dark_period_flowering_snapshot_blocked"

    # 2) Independent per-camera failure cooldowns: camera.top fails, image.side still succeeds!
    async def _fetch_top_fails(_hass: HomeAssistant, eid: str) -> bytes | None:
        return None if eid == "camera.top" else valid_jpeg_b

    before_fail = time_mod.monotonic()
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(side_effect=_fetch_top_fails),
    ):
        did_capture = await async_maybe_capture_scheduled_snapshot(
            coord,
            now_utc=now_utc,
            local_dt=local_dt,
            photo_win=lit_win,
            targets=targets,
            cfg=cfg,
            growbox_env=env,
            result=tick_res,
        )
    after_fail = time_mod.monotonic()
    assert did_capture is True
    top_fail = coord.last_snapshot_failure_for_camera("camera.top")
    assert top_fail is not None
    assert before_fail <= top_fail <= after_fail
    assert coord.last_snapshot_failure_for_camera("image.side") is None
    snaps_after_1 = unique_run_media(coord.stored_state.current_run_journal)
    assert len(snaps_after_1) == 1
    side_snap_1 = snaps_after_1[0]
    assert side_snap_1.camera_id == "image.side"
    assert side_snap_1.camera_label == "Side Canopy"
    assert "image_side" in side_snap_1.file_path

    # 3) Next tick within cooldown skips camera.top; after cooldown expires camera.top captures
    #    the same morning slot while image.side is already deduplicated for that slot!
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(valid_jpeg_a) as mock_fetch_cd,
    ):
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=now_utc + timedelta(seconds=60),
                local_dt=local_dt + timedelta(seconds=60),
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                growbox_env=env,
                result=tick_res,
            )
            is False
        )
        assert mock_fetch_cd.await_count == 0

        coord.set_snapshot_failure_for_camera(
            "camera.top",
            top_fail - SNAPSHOT_FAILURE_COOLDOWN_SECONDS - 1.0,
        )
        after_cd = now_utc + timedelta(seconds=950)
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=after_cd,
                local_dt=after_cd,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                growbox_env=env,
                result=tick_res,
            )
            is True
        )
        assert mock_fetch_cd.await_count == 1
    assert coord.last_snapshot_failure_for_camera("camera.top") is None
    snaps_after_2 = unique_run_media(coord.stored_state.current_run_journal)
    assert len(snaps_after_2) == 2
    assert snaps_after_2[1].camera_id == "camera.top"
    assert snaps_after_2[1].camera_label == "Top View"

    # 4) Manual capture_snapshot service supports camera_entity_id and rejects unconfigured cameras.
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(valid_jpeg_a),
    ):
        resp_top = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {
                "entity_id": "sensor.multicam_tent_controller_status",
                "camera_entity_id": "camera.top",
            },
            blocking=True,
            return_response=True,
        )
        resp_side = await hass.services.async_call(
            DOMAIN,
            SERVICE_CAPTURE_SNAPSHOT,
            {
                "entity_id": "sensor.multicam_tent_controller_status",
                "camera_entity_id": "image.side",
            },
            blocking=True,
            return_response=True,
        )
        with pytest.raises(ServiceValidationError) as unknown_cam_err:
            await hass.services.async_call(
                DOMAIN,
                SERVICE_CAPTURE_SNAPSHOT,
                {
                    "entity_id": "sensor.multicam_tent_controller_status",
                    "camera_entity_id": "camera.unknown",
                },
                blocking=True,
                return_response=True,
            )
        assert unknown_cam_err.value.translation_key == "camera_not_configured"
    assert isinstance(resp_top, dict)
    top_snaps = resp_top["snapshots"]
    assert isinstance(top_snaps, list) and isinstance(top_snaps[0], dict)
    assert top_snaps[0]["camera_id"] == "camera.top"
    assert isinstance(resp_side, dict)
    side_snaps = resp_side["snapshots"]
    assert isinstance(side_snaps, list) and isinstance(side_snaps[0], dict)
    assert side_snaps[0]["camera_id"] == "image.side"


async def test_multi_camera_timelapse_export_exclude_flag_and_zip_packaging(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify per-camera timelapses, exclude_from_timelapse pruning, Markdown, and ZIP folders."""
    seeded = await _seed_multicam_two_frames_each(hass, tmp_path, freezer)
    entry = seeded.entry
    coord = seeded.coordinator
    export_dir = seeded.export_dir
    now_utc = seeded.now_utc
    side_snap_1 = seeded.side_snap_1
    side_snap_2_entry_id = seeded.side_snap_2_entry_id
    side_snap_2_path = seeded.side_snap_2_path

    # Export builds per-camera timelapses
    export_payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=True,
        now_utc=now_utc + timedelta(hours=2),
    )
    run_out = export_payload["runs"][0]
    assert "timelapse_path" not in run_out
    assert run_out.get("timelapse_paths") == {
        "camera.top": "snapshots/multicam_tent/run_001/timelapse.gif",
        "image.side": "snapshots/multicam_tent/run_001/timelapse_image_side.gif",
    }
    assert (export_dir / "snapshots/multicam_tent/run_001/timelapse.gif").is_file()
    assert (export_dir / "snapshots/multicam_tent/run_001/timelapse_image_side.gif").is_file()

    # snapshots_view matches secondary per-camera timelapse for on-demand refresh (chronological).
    matched_side = _find_run_snapshots_for_timelapse(
        entry, "snapshots/multicam_tent/run_001/timelapse_image_side.gif"
    )
    assert matched_side is not None
    assert matched_side[0] == "run-001"
    assert [f.rel_path for f in matched_side[1]] == [side_snap_2_path, side_snap_1.file_path]

    # update_journal_entry sets text, star, and exclude_from_timelapse -> removes secondary GIF
    upd_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": "sensor.multicam_tent_controller_status",
            "entry_id": side_snap_2_entry_id,
            "text": "Blurry hand in frame",
            "starred": True,
            "exclude_from_timelapse": True,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(upd_resp, dict)
    upd_entry = upd_resp["entry"]
    assert isinstance(upd_entry, dict)
    assert upd_entry["content"] == "Blurry hand in frame"
    assert upd_entry["starred"] is True
    upd_media = upd_entry["media"]
    assert isinstance(upd_media, list) and isinstance(upd_media[0], dict)
    assert upd_media[0]["exclude_from_timelapse"] is True
    assert not (export_dir / "snapshots/multicam_tent/run_001/timelapse_image_side.gif").exists()
    assert (export_dir / "snapshots/multicam_tent/run_001/timelapse.gif").is_file()

    # Markdown export includes camera label, star icon, text, and secondary timelapse when present.
    assert "timelapse_image_side.gif" in format_export_markdown([export_payload])
    export_after_excl = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now_utc + timedelta(hours=3),
    )
    md = format_export_markdown([export_after_excl])
    assert "Side Canopy" in md
    assert "★" in md
    assert "_Blurry hand in frame_" in md

    # Re-include side_snap_2 so multi-camera ZIP packs BOTH timelapses + multi-run path helper.
    await coord.async_update_journal_entry(
        entry_id=side_snap_2_entry_id,
        exclude_from_timelapse=False,
    )
    export_both = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=False,
        include_timelapse=False,
        now_utc=now_utc + timedelta(hours=3, minutes=5),
    )
    assert (
        _snapshot_zip_arcname(
            rel="snapshots/x/r1/a.jpg",
            raw_cam="camera.top",
            run_slug="run_001",
            multi_run=True,
            multi_cam_run=True,
        )
        == "photos/run_001/camera_top/a.jpg"
    )
    configured_cams = resolve_configured_cameras(entry.options)
    both_runs = list(export_both["runs"])
    await async_attach_export_timelapses(
        hass,
        growbox_name="MultiCam Tent",
        selected_runs=both_runs,
        configured_cameras=configured_cams,
        ensure_fresh=True,
        timelapse_enabled=True,
    )
    file_entries_both = _build_media_archive_plan(
        growbox_name="MultiCam Tent",
        runs=both_runs,
        allowed_paths=collect_entry_allowed_snapshot_paths(entry),
        include_timelapse=True,
        configured_cameras=configured_cams,
    )
    zip_both_path, _ = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="MultiCam Tent",
        payload=export_both,
        file_entries=file_entries_both,
    )
    try:
        with zipfile.ZipFile(zip_both_path) as zf:
            both_names = set(zf.namelist())
        assert "timelapse.gif" in both_names
        assert "timelapse_image_side.gif" in both_names
    finally:
        zip_both_path.unlink(missing_ok=True)

    # Re-exclude side_snap_2 -> ZIP omits secondary timelapse cleanly
    await coord.async_update_journal_entry(
        entry_id=side_snap_2_entry_id,
        exclude_from_timelapse=True,
    )
    runs_list = list(export_after_excl["runs"])
    await async_attach_export_timelapses(
        hass,
        growbox_name="MultiCam Tent",
        selected_runs=runs_list,
        configured_cameras=configured_cams,
        ensure_fresh=True,
        timelapse_enabled=True,
    )
    file_entries = _build_media_archive_plan(
        growbox_name="MultiCam Tent",
        runs=runs_list,
        allowed_paths=collect_entry_allowed_snapshot_paths(entry),
        include_timelapse=True,
        configured_cameras=configured_cams,
    )
    zip_path, _sz = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="MultiCam Tent",
        payload=export_after_excl,
        file_entries=file_entries,
    )
    try:
        with zipfile.ZipFile(zip_path) as zf:
            names = set(zf.namelist())
        assert any(n.startswith("photos/camera_top/") for n in names)
        assert any(n.startswith("photos/image_side/") for n in names)
        assert "timelapse.gif" in names
        assert "timelapse_image_side.gif" not in names
    finally:
        zip_path.unlink(missing_ok=True)

    # _write_export_zip_to_tempfile strips timelapse_paths entries that are not packed into the ZIP.
    missing_tl_payload = {
        **export_both,
        "runs": [
            {
                **export_both["runs"][0],
                "timelapse_paths": {"image.side": "snapshots/multicam_tent/run_001/missing.gif"},
            }
        ],
    }
    zip_miss, _ = _write_export_zip_to_tempfile(
        export_dir=export_dir,
        growbox_name="MultiCam Tent",
        payload=missing_tl_payload,
        file_entries=[],
    )
    try:
        with zipfile.ZipFile(zip_miss) as zf:
            assert "missing.gif" not in zf.read("report.md").decode("utf-8")
    finally:
        zip_miss.unlink(missing_ok=True)


async def test_multi_camera_archived_run_update_timelapse_rebuild_and_helpers(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify archived-run edit/timelapse rebuild, historical camera grouping, & missing-ID errors."""
    seeded = await _seed_multicam_two_frames_each(hass, tmp_path, freezer)
    entry = seeded.entry
    coord = seeded.coordinator
    export_dir = seeded.export_dir
    now_utc = seeded.now_utc
    top_snap_2_entry_id = seeded.top_snap_2_entry_id
    side_snap_2_entry_id = seeded.side_snap_2_entry_id
    await coord.async_update_journal_entry(
        entry_id=side_snap_2_entry_id,
        exclude_from_timelapse=True,
    )

    # Archive run with auto-export and verify update_journal_entry clears text & archived timelapse
    freezer.move_to(now_utc + timedelta(days=1))
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=True)
    arch_upd = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": "sensor.multicam_tent_controller_status",
            "run_id": "run-001",
            "entry_id": top_snap_2_entry_id,
            "text": "",
            "starred": True,
            "exclude_from_timelapse": True,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(arch_upd, dict)
    arch_entry = arch_upd["entry"]
    assert isinstance(arch_entry, dict)
    assert arch_entry["run_id"] == "run-001"
    assert arch_entry["content"] == ""
    assert arch_entry["starred"] is True
    arch_media = arch_entry["media"]
    assert isinstance(arch_media, list) and isinstance(arch_media[0], dict)
    assert arch_media[0]["exclude_from_timelapse"] is True
    arch_after = coord.find_archived_run("run-001")
    assert arch_after is not None and arch_after.timelapse_paths == ()

    # Re-including top_snap_2 on archived run when an old timelapse file exists rebuilds & persists it.
    tl_file = export_dir / "snapshots/multicam_tent/run_001/timelapse.gif"
    tl_file.parent.mkdir(parents=True, exist_ok=True)
    tl_file.write_bytes(b"GIF89a")
    rebuilt_entry, _ = await coord.async_update_journal_entry(
        entry_id=top_snap_2_entry_id,
        run_id="run-001",
        exclude_from_timelapse=False,
    )
    assert rebuilt_entry.media[0].exclude_from_timelapse is False
    arch_rebuilt = coord.find_archived_run("run-001")
    assert (
        arch_rebuilt is not None
        and dict(arch_rebuilt.timelapse_paths).get("camera.top")
        == "snapshots/multicam_tent/run_001/timelapse.gif"
    )
    assert (
        _find_run_snapshots_for_timelapse(entry, "snapshots/multicam_tent/run_001/timelapse.gif")
        is not None
    )

    # group_snapshot_paths_by_camera skips excluded/empty entries and keeps historical cameras.
    configured_cams = resolve_configured_cameras(entry.options)
    grouped = group_snapshot_paths_by_camera(
        [
            {"file_path": "a.jpg", "camera_id": "camera.top", "exclude_from_timelapse": True},
            {"file_path": "", "camera_id": "camera.top"},
            {"file_path": "h1.jpg", "camera_id": "camera.historical"},
            {"file_path": "h2.jpg", "camera_id": "camera.historical"},
        ],
        configured_cameras=configured_cams,
    )
    assert grouped == [("camera.historical", False, ["h1.jpg", "h2.jpg"])]

    with pytest.raises(ServiceValidationError) as missing_entry_err:
        await coord.async_update_journal_entry(entry_id="missing-id", starred=True)
    assert missing_entry_err.value.translation_key == "journal_entry_not_found"
    with pytest.raises(ServiceValidationError) as missing_run_err:
        await coord.async_update_journal_entry(entry_id="missing-id", run_id="run-999")
    assert missing_run_err.value.translation_key == "run_not_found"


async def test_scheduled_snapshot_runs_decoupled_after_tick_lock_and_unloads_cleanly(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Slow camera HTTP fetches must not block tick persistence, command dispatch, or leak ticks."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    # Start in dark period so async_setup() completes before we arm the slow-fetch hook.
    freezer.move_to("2026-12-10T02:00:00+00:00")

    hass.states.async_set("sensor.dec_t", "24.0")
    hass.states.async_set("sensor.dec_h", "55.0")
    hass.states.async_set("switch.dec_light", "off")
    hass.states.async_set("switch.dec_valve", "on")
    hass.states.async_set("binary_sensor.dec_leak", "off")
    hass.states.async_set("camera.dec_cam", "idle")

    entry = make_growbox_entry(
        name="Decoupled Cam Tent",
        temp_sensors=("sensor.dec_t",),
        humidity_sensors=("sensor.dec_h",),
        grow_light="switch.dec_light",
        options={
            CONF_LEAK_SENSOR: "binary_sensor.dec_leak",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.dec_cam", "label": "Main"}],
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 1,
        },
        subentries_data=[
            {
                "data": {
                    CONF_ZONE_NAME: "Bed 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.dec_valve",
                },
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "dec_irr_1",
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    coord = entry.runtime_data.coordinator

    switch_calls = register_recording_services(hass, {"switch": ("turn_on", "turn_off")})

    # Advance past 18/6 solar noon (06:00 + 9h = 15:00) and refresh temp/RH so sensors stay fresh.
    freezer.move_to("2026-12-10T15:30:00+00:00")
    hass.states.async_set("sensor.dec_t", "24.0")
    hass.states.async_set("sensor.dec_h", "55.0")

    png_bytes = make_jpeg_bytes(mode="RGB", size=(80, 60), color=(30, 180, 60), fmt="PNG")
    fetch_started = asyncio.Event()
    release_fetch = asyncio.Event()
    fetch_calls = 0

    async def _slow_fetch(_hass: HomeAssistant, _entity_id: str) -> bytes | None:
        nonlocal fetch_calls
        fetch_calls += 1
        fetch_started.set()
        await release_fetch.wait()
        return png_bytes

    with patch_camera_fetch(new=_slow_fetch):
        await coord.async_refresh()
        await asyncio.wait_for(fetch_started.wait(), timeout=2.0)

        # Tick already persisted state, dispatched grow light ON, and released tick_lock while
        # the slow camera HTTP fetch is still waiting in its background task.
        assert not coord.tick_lock.locked()
        assert any(
            call.service == "turn_on" and call.data["entity_id"] == "switch.dec_light"
            for call in switch_calls
        )
        assert coord.stored_state.current_run_journal == []

        # A second overlapping tick does NOT spawn a duplicate camera fetch task.
        await coord.async_refresh()
        assert fetch_calls == 1

        # An emergency leak tick immediately cuts off the irrigation valve while camera fetch is stuck.
        hass.states.async_set("binary_sensor.dec_leak", "on")
        hass.states.async_set("switch.dec_valve", "on")
        await coord.async_refresh()
        assert coord.data.result.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
        assert any(
            call.service == "turn_off" and call.data["entity_id"] == "switch.dec_valve"
            for call in switch_calls
        )

        # Roll over the active run mid-fetch; when fetch resolves, the orphan JPEG is deleted.
        hass.states.async_set("binary_sensor.dec_leak", "off")
        await coord.async_start_new_run(run_name="Rollover Run")
        release_fetch.set()
        await hass.async_block_till_done()
        assert coord.stored_state.current_run_journal == []
        export_root = tmp_path / EXPORT_DIR_NAME
        assert list(export_root.rglob("*.jpg")) == []

    # Clean cancellation on entry unload while a scheduled snapshot task is still blocked.
    fetch_started2 = asyncio.Event()
    never_release = asyncio.Event()

    async def _hanging_fetch(_hass: HomeAssistant, _entity_id: str) -> bytes | None:
        fetch_started2.set()
        await never_release.wait()
        return png_bytes

    with patch_camera_fetch(new=_hanging_fetch):
        await coord.async_refresh()
        await asyncio.wait_for(fetch_started2.wait(), timeout=2.0)
        assert coord._scheduled_snapshot_task is not None
        assert not coord._scheduled_snapshot_task.done()
        await coord.async_shutdown_entry()
        assert coord._scheduled_snapshot_task is None


def test_update_archived_timelapse_fields_plural_map_transitions() -> None:
    """Verify plural timelapse_paths transitions for primary/secondary cameras and removals."""
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    base = LastRunSummary(
        finished_at=now,
        total_days=30,
        flower_days=10,
        total_energy_kwh=40.0,
        run_id="run-001",
        timelapse_paths=(
            ("primary", "snapshots/t/run_001/timelapse.gif"),
            ("image.side", "snapshots/t/run_001/timelapse_image_side.gif"),
        ),
    )

    # Assigning a named primary camera replaces the generic "primary" slot.
    named_primary = update_archived_timelapse_fields(
        base,
        effective_cam_id="camera.top",
        is_primary=True,
        final_tl_path="snapshots/t/run_001/timelapse.gif",
    )
    assert dict(named_primary.timelapse_paths) == {
        "camera.top": "snapshots/t/run_001/timelapse.gif",
        "image.side": "snapshots/t/run_001/timelapse_image_side.gif",
    }

    # Removing primary timelapse clears only the matching camera/primary key, never unrelated cameras.
    with_legacy = LastRunSummary(
        finished_at=now,
        total_days=30,
        flower_days=10,
        total_energy_kwh=40.0,
        run_id="run-001",
        timelapse_paths=(
            ("camera.old", "snapshots/t/run_001/timelapse.gif"),
            ("image.side", "snapshots/t/run_001/timelapse_image_side.gif"),
        ),
    )
    unrelated_clear = update_archived_timelapse_fields(
        with_legacy,
        effective_cam_id="camera.top",
        is_primary=True,
        final_tl_path=None,
    )
    assert dict(unrelated_clear.timelapse_paths) == {
        "camera.old": "snapshots/t/run_001/timelapse.gif",
        "image.side": "snapshots/t/run_001/timelapse_image_side.gif",
    }
    cleared_primary = update_archived_timelapse_fields(
        with_legacy,
        effective_cam_id="camera.old",
        is_primary=True,
        final_tl_path=None,
    )
    assert dict(cleared_primary.timelapse_paths) == {
        "image.side": "snapshots/t/run_001/timelapse_image_side.gif",
    }

    # Removing secondary camera leaves primary untouched; None non-primary key is a no-op.
    cleared_secondary = update_archived_timelapse_fields(
        named_primary,
        effective_cam_id="image.side",
        is_primary=False,
        final_tl_path=None,
    )
    assert dict(cleared_secondary.timelapse_paths) == {
        "camera.top": "snapshots/t/run_001/timelapse.gif",
    }
    noop = update_archived_timelapse_fields(
        named_primary,
        effective_cam_id=None,
        is_primary=False,
        final_tl_path=None,
    )
    assert noop.timelapse_paths == named_primary.timelapse_paths


def test_snapshot_source_separation_bucket_quota_codec_and_gif_path_guard(
    tmp_path: Path,
) -> None:
    """Verify upload bucket isolation, legacy camera folding, codec round-trip, and GIF path guard."""
    export_dir = tmp_path / EXPORT_DIR_NAME
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)

    # 1) Uploads live in the protected user bucket and never consume scheduled camera quota
    cam_entries = [
        RunJournalEntry(
            entry_id=f"cam-{i}",
            timestamp_utc=now + timedelta(minutes=i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    captured_at=now + timedelta(minutes=i),
                    file_path=f"snapshots/t/run_001/cam_{i}.jpg",
                    slot_key=f"2026-07-10:slot_{i}",
                    camera_id="camera.primary",
                ),
            ),
        )
        for i in range(3)
    ]
    upload_entries = [
        RunJournalEntry(
            entry_id=f"up-{i}",
            timestamp_utc=now + timedelta(minutes=10 + i),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("ai_check",),
            content=f"Upload #{i}",
            media=(
                JournalMedia(
                    captured_at=now + timedelta(minutes=10 + i),
                    file_path=f"snapshots/t/run_001/up_{i}.jpg",
                    slot_key="journal_upload",
                    exclude_from_timelapse=True,
                    source="upload",
                ),
            ),
        )
        for i in range(4)
    ]
    bounded = bound_run_journal(
        [*cam_entries, *upload_entries],
        max_user_entries=3,
        max_auto_per_camera=3,
    )
    assert [e.media[0].file_path for e in bounded if e.media[0].source == "camera"] == [
        "snapshots/t/run_001/cam_0.jpg",
        "snapshots/t/run_001/cam_1.jpg",
        "snapshots/t/run_001/cam_2.jpg",
    ]
    assert [e.media[0].file_path for e in bounded if e.media[0].source == "upload"] == [
        "snapshots/t/run_001/up_1.jpg",
        "snapshots/t/run_001/up_2.jpg",
        "snapshots/t/run_001/up_3.jpg",
    ]
    assert all(
        r.source == "camera" for bucket in group_media_by_camera(bounded) for r in bucket.media
    )

    # Legacy camera_id=None camera snapshots fold into the primary camera consistently
    legacy_cam = RunJournalEntry(
        entry_id="cam-legacy",
        timestamp_utc=now - timedelta(minutes=5),
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot",),
        media=(
            JournalMedia(
                captured_at=now - timedelta(minutes=5),
                file_path="snapshots/t/run_001/legacy.jpg",
                slot_key="2026-07-10:solar_noon",
                camera_id=None,
                source="camera",
            ),
        ),
    )
    assert [
        e.media[0].file_path
        for e in bound_run_journal([legacy_cam, *cam_entries], max_auto_per_camera=3)
    ] == [
        "snapshots/t/run_001/cam_0.jpg",
        "snapshots/t/run_001/cam_1.jpg",
        "snapshots/t/run_001/cam_2.jpg",
    ]

    # Codec round-trips source="upload" and upgrades legacy slot_key="ai_upload" without source
    st_ser = StoredGrowboxState(current_run_journal=[cam_entries[0], upload_entries[0]])
    raw_dict = st_ser.to_dict()
    assert "source" not in raw_dict["current_run_journal"][0]["media"][0]
    assert raw_dict["current_run_journal"][1]["media"][0]["source"] == "upload"
    raw_dict["current_run_journal"][1]["media"][0].pop("source")
    raw_dict["current_run_journal"][1]["media"][0]["slot_key"] = "ai_upload"
    reloaded = StoredGrowboxState.from_dict(raw_dict)
    assert reloaded.current_run_journal[0].media[0].source == "camera"
    assert reloaded.current_run_journal[1].media[0].source == "upload"

    # 2) build_timelapse_gif rejects non-media extensions and traversal via verified validator
    assert (
        build_timelapse_gif(
            export_dir,
            ["snapshots/t/run_001/a.jpg", "snapshots/t/run_001/b.jpg"],
            "snapshots/t/run_001/bad.txt",
        )
        is None
    )


async def test_snapshot_ring_buffer_eviction_cleanup_and_note_preserves_timelapse(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify ring-buffer JPEG eviction cleanup, upload gallery exclusion, and text edit timelapse."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    freezer.move_to(now)

    # Ring-buffer eviction deletes unreferenced JPEGs on disk while preserving shared JPEGs
    hass.states.async_set("sensor.evict_t", "24.0")
    hass.states.async_set("sensor.evict_h", "55.0")
    hass.states.async_set("camera.evict_cam", "idle")
    entry = make_growbox_entry(
        entry_id="01KRAUTEVICT000000000001",
        unique_id="evict_tent",
        name="Evict Tent",
        temp_sensors=("sensor.evict_t",),
        humidity_sensors=("sensor.evict_h",),
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.evict_cam", "label": "Main"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    snaps_dir = export_dir / "snapshots" / "evict_tent" / "run_001"
    snaps_dir.mkdir(parents=True, exist_ok=True)
    oldest_unref_rel = "snapshots/evict_tent/run_001/old_unref.jpg"
    oldest_ref_rel = "snapshots/evict_tent/run_001/old_ref.jpg"
    (export_dir / oldest_unref_rel).write_bytes(make_jpeg_bytes(fmt="JPEG"))
    (export_dir / oldest_ref_rel).write_bytes(make_jpeg_bytes(fmt="JPEG"))

    seeded: list[RunJournalEntry] = [
        RunJournalEntry(
            entry_id="auto-old-unref",
            timestamp_utc=now - timedelta(hours=MAX_SNAPSHOTS_PER_RUN + 2),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    captured_at=now - timedelta(hours=MAX_SNAPSHOTS_PER_RUN + 2),
                    file_path=oldest_unref_rel,
                    slot_key="2026-06-01:slot_1",
                    camera_id="camera.evict_cam",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="auto-old-ref",
            timestamp_utc=now - timedelta(hours=MAX_SNAPSHOTS_PER_RUN + 1),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    captured_at=now - timedelta(hours=MAX_SNAPSHOTS_PER_RUN + 1),
                    file_path=oldest_ref_rel,
                    slot_key="2026-06-01:slot_2",
                    camera_id="camera.evict_cam",
                ),
            ),
        ),
    ]
    for idx in range(MAX_SNAPSHOTS_PER_RUN - 2):
        ts_mid = now - timedelta(hours=MAX_SNAPSHOTS_PER_RUN - idx)
        seeded.append(
            RunJournalEntry(
                entry_id=f"auto-mid-{idx}",
                timestamp_utc=ts_mid,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        captured_at=ts_mid,
                        file_path=f"snapshots/evict_tent/run_001/mid_{idx}.jpg",
                        slot_key=f"2026-06-15:slot_{idx}",
                        camera_id="camera.evict_cam",
                    ),
                ),
            )
        )
    seeded.append(
        RunJournalEntry(
            entry_id="keepref",
            timestamp_utc=now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            content="Keep referenced photo",
            media=(
                JournalMedia(
                    captured_at=now - timedelta(hours=MAX_SNAPSHOTS_PER_RUN + 1),
                    file_path=oldest_ref_rel,
                    camera_id="camera.evict_cam",
                ),
            ),
        )
    )
    coord.stored_state.current_run_journal = seeded

    with patch_camera_fetch(make_jpeg_bytes()):
        rec_a = await coord.async_capture_snapshot(slot_key="2026-07-10:slot_1")
        rec_b = await coord.async_capture_snapshot(slot_key="2026-07-10:slot_2")
    assert rec_a is not None and rec_b is not None
    # Unreferenced evicted JPEG was deleted; shared journal-referenced JPEG was preserved!
    assert not (export_dir / oldest_unref_rel).exists()
    assert (export_dir / oldest_ref_rel).exists()

    # Upload does not appear in camera overview gallery
    await coord.async_add_journal_entry(
        text="Upload close-up",
        uploaded_photos=[make_jpeg_bytes(fmt="JPEG")],
    )
    cam_ov = build_camera_overview_response(hass, growbox="Evict Tent")
    assert all("_upload" not in s["file_path"] for s in cam_ov["cameras"][0]["recent_snapshots"])

    # Text/star edit on active & archived snapshot entries preserves existing timelapse_path
    active_tl_rel = "snapshots/evict_tent/run_001/timelapse.gif"
    (export_dir / active_tl_rel).write_bytes(b"GIF89a")
    rec_a_entry_id = rec_a.entry_id
    upd_active, _ = await coord.async_update_journal_entry(
        entry_id=rec_a_entry_id,
        text="Active note edit",
        starred=True,
    )
    assert upd_active.content == "Active note edit"
    assert (export_dir / active_tl_rel).is_file()

    arch_tl_rel = "snapshots/evict_tent/run_000/timelapse.gif"
    arch_snap_entry = RunJournalEntry(
        entry_id="arch-snap-1",
        timestamp_utc=now - timedelta(days=5),
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot",),
        media=(
            JournalMedia(
                captured_at=now - timedelta(days=5),
                file_path="snapshots/evict_tent/run_000/frame1.jpg",
                camera_id="camera.evict_cam",
            ),
        ),
    )
    coord.stored_state.run_history.append(
        LastRunSummary(
            finished_at=now - timedelta(days=1),
            total_days=10,
            flower_days=0,
            total_energy_kwh=5.0,
            run_id="run-000",
            run_number=1,
            journal=(arch_snap_entry,),
            timelapse_paths=(("camera.evict_cam", arch_tl_rel),),
        )
    )
    upd_arch, _ = await coord.async_update_journal_entry(
        entry_id=arch_snap_entry.entry_id,
        run_id="run-000",
        text="Archived note edit",
    )
    assert upd_arch.content == "Archived note edit"
    arch_run = coord.find_archived_run("run-000")
    assert arch_run is not None
    assert dict(arch_run.timelapse_paths).get("camera.evict_cam") == arch_tl_rel

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_reordered_cameras_preserve_archived_timelapses_and_corrupt_rebuild_cleanup(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Reordering cameras in Options must not overwrite/delete another camera's archived GIF,
    and failed rebuilds (<2 decodable frames) must remove stale GIFs from disk & archive.
    """
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.reorder_t", "24.0")
    hass.states.async_set("sensor.reorder_h", "55.0")
    hass.states.async_set("camera.side", "idle")
    hass.states.async_set("camera.top", "idle")
    # Current Options now have camera.side promoted to primary ahead of camera.top.
    entry = make_growbox_entry(
        entry_id="01KRAUTREORD000000000001",
        unique_id="reorder_tent",
        name="Reorder Tent",
        temp_sensors=("sensor.reorder_t",),
        humidity_sensors=("sensor.reorder_h",),
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.side", "label": "Side"},
                {"entity_id": "camera.top", "label": "Top"},
            ],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    now = datetime(2026, 7, 20, 12, 0, tzinfo=UTC)

    # Seed valid JPEGs for archived run-001 where camera.top was originally primary.
    top_paths: list[str] = []
    side_paths: list[str] = []
    arch_entries: list[RunJournalEntry] = []
    for idx in range(3):
        ts = now - timedelta(days=10 - idx)
        top_rel = f"snapshots/reorder_tent/run_001/top_{idx}.jpg"
        side_rel = f"snapshots/reorder_tent/run_001/side_{idx}.jpg"
        for rel in (top_rel, side_rel):
            p = export_dir / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(make_jpeg_bytes(fmt="JPEG", color=(40 + idx * 30, 100, 60)))
        top_paths.append(top_rel)
        side_paths.append(side_rel)
        arch_entries.append(
            RunJournalEntry(
                entry_id=f"top-{idx}",
                timestamp_utc=ts,
                run_day=idx + 1,
                phase="early_veg",
                phase_day=idx + 1,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path=top_rel,
                        captured_at=ts,
                        camera_id="camera.top",
                        camera_label="Top",
                    ),
                ),
            )
        )
        arch_entries.append(
            RunJournalEntry(
                entry_id=f"side-{idx}",
                timestamp_utc=ts + timedelta(minutes=5),
                run_day=idx + 1,
                phase="early_veg",
                phase_day=idx + 1,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path=side_rel,
                        captured_at=ts + timedelta(minutes=5),
                        camera_id="camera.side",
                        camera_label="Side",
                    ),
                ),
            )
        )

    top_tl_rel = "snapshots/reorder_tent/run_001/timelapse.gif"
    side_tl_rel = "snapshots/reorder_tent/run_001/timelapse_camera_side.gif"
    top_sentinel = b"GIF89aTOP_ORIGINAL_SENTINEL"
    (export_dir / top_tl_rel).write_bytes(top_sentinel)
    (export_dir / side_tl_rel).write_bytes(b"GIF89aSIDE_OLD")

    coord.stored_state.run_history.append(
        LastRunSummary(
            started_at=now - timedelta(days=12),
            finished_at=now - timedelta(days=1),
            total_days=11,
            flower_days=0,
            total_energy_kwh=12.0,
            run_id="run-001",
            run_number=1,
            journal=tuple(arch_entries),
            timelapse_paths=(
                ("camera.side", side_tl_rel),
                ("camera.top", top_tl_rel),
            ),
        )
    )
    coord.stored_state.run_counter = 2

    # 1) Excluding 1 of 3 camera.side frames rebuilds camera.side IN PLACE without touching camera.top.
    await coord.async_update_journal_entry(
        entry_id="side-0",
        run_id="run-001",
        exclude_from_timelapse=True,
    )
    assert (export_dir / top_tl_rel).read_bytes() == top_sentinel
    assert (export_dir / side_tl_rel).is_file()
    assert (export_dir / side_tl_rel).read_bytes() != b"GIF89aSIDE_OLD"
    arch_after_1 = coord.find_archived_run("run-001")
    assert arch_after_1 is not None
    assert dict(arch_after_1.timelapse_paths) == {
        "camera.top": top_tl_rel,
        "camera.side": side_tl_rel,
    }

    # 2) Deleting a second camera.side frame (<2 eligible left) removes ONLY camera.side's GIF & key.
    await coord.async_delete_journal_entry(entry_id="side-1", run_id="run-001")
    assert not (export_dir / side_tl_rel).exists()
    assert (export_dir / top_tl_rel).read_bytes() == top_sentinel
    arch_after_2 = coord.find_archived_run("run-001")
    assert arch_after_2 is not None
    assert dict(arch_after_2.timelapse_paths) == {"camera.top": top_tl_rel}

    # 3) Corrupting one of 2 remaining camera.top JPEGs on delete removes the stale timelapse.gif.
    (export_dir / top_paths[1]).write_bytes(b"not-a-valid-jpeg")
    await coord.async_delete_journal_entry(entry_id="top-0", run_id="run-001")
    assert not (export_dir / top_tl_rel).exists()
    arch_after_3 = coord.find_archived_run("run-001")
    assert arch_after_3 is not None
    assert dict(arch_after_3.timelapse_paths) == {}

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_eviction_cleanup_preserves_jpeg_still_referenced_in_archived_run(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Active-run ring-buffer eviction must not delete JPEGs still referenced in run_history."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(datetime(2026, 7, 22, 12, 0, tzinfo=UTC))
    hass.states.async_set("sensor.xref_t", "24.0")
    hass.states.async_set("sensor.xref_h", "55.0")
    hass.states.async_set("light.xref_lamp", "on")
    hass.states.async_set("camera.xref_cam", "idle")
    entry = make_growbox_entry(
        entry_id="01KRAUTXREF0000000000001",
        unique_id="crossrun_evict_tent",
        name="CrossRun Evict Tent",
        temp_sensors=("sensor.xref_t",),
        humidity_sensors=("sensor.xref_h",),
        grow_light="light.xref_lamp",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.xref_cam", "label": "Cam"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    now = datetime(2026, 7, 22, 12, 0, tzinfo=UTC)

    shared_rel = "snapshots/crossrun_evict_tent/run_001/shared_oldest.jpg"
    shared_file = export_dir / shared_rel
    shared_file.parent.mkdir(parents=True, exist_ok=True)
    shared_file.write_bytes(make_jpeg_bytes(fmt="JPEG"))

    # Fill active bare snapshot bucket to capacity with shared_rel as the oldest frame.
    base_ts = now - timedelta(days=30)
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id=f"bare-{idx:04d}",
            timestamp_utc=base_ts + timedelta(minutes=idx),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=shared_rel
                    if idx == 0
                    else f"snapshots/crossrun_evict_tent/run_001/s_{idx:04d}.jpg",
                    captured_at=base_ts + timedelta(minutes=idx),
                    camera_id="camera.xref_cam",
                    slot_key=f"2026-06-22:slot_{idx}",
                ),
            ),
        )
        for idx in range(MAX_SNAPSHOTS_PER_RUN)
    ]
    # An archived run also references shared_rel.
    coord.stored_state.run_history.append(
        LastRunSummary(
            finished_at=now - timedelta(days=2),
            total_days=20,
            flower_days=0,
            total_energy_kwh=10.0,
            run_id="run-000",
            run_number=1,
            journal=(
                RunJournalEntry(
                    entry_id="arch-ref",
                    timestamp_utc=base_ts,
                    run_day=1,
                    phase="early_veg",
                    phase_day=1,
                    tags=("snapshot",),
                    media=(
                        JournalMedia(
                            file_path=shared_rel,
                            captured_at=base_ts,
                            camera_id="camera.xref_cam",
                        ),
                    ),
                ),
            ),
        )
    )

    with patch_camera_fetch(make_jpeg_bytes()):
        rec = await coord.async_capture_snapshot(slot_key="2026-07-22:slot_new")
    assert rec is not None
    # bare-0000 was evicted from active run, yet shared_file stays on disk because run-000 uses it.
    assert all(e.entry_id != "bare-0000" for e in coord.stored_state.current_run_journal)
    assert shared_file.is_file()

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_scheduled_snapshot_failure_cooldown_uses_monotonic_clock(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Snapshot failure cooldown uses monotonic time so wall-clock jumps neither bypass nor stall."""
    setup = await _setup_multicam_tent(hass, tmp_path, freezer)
    entry = setup.entry
    coord = setup.coordinator
    now_utc = setup.now_utc
    valid_jpeg_a = setup.valid_jpeg_a
    lit_win = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=300.0,
        minutes_until_transition=780.0,
        in_pre_dark_purge=False,
    )
    targets = coord.build_effective_targets()
    cfg = ControllerConfig()
    env = ZoneEnvironment(zone=ZoneKind.GROWBOX, temperature_c=24.5, relative_humidity_pct=56.0)
    tick_res = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="test",
        active_priority=coord.data.result.active_priority,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=True,
    )

    with patch.object(coord, "camera_capture_block_key", return_value=None):
        # 1) Both cameras fail; stored timestamps are real monotonic floats.
        before_fail = time_mod.monotonic()
        with patch_camera_fetch(None):
            assert (
                await async_maybe_capture_scheduled_snapshot(
                    coord,
                    now_utc=now_utc,
                    local_dt=now_utc,
                    photo_win=lit_win,
                    targets=targets,
                    cfg=cfg,
                    growbox_env=env,
                    result=tick_res,
                )
                is False
            )
        after_fail = time_mod.monotonic()
        top_fail = coord.last_snapshot_failure_for_camera("camera.top")
        side_fail = coord.last_snapshot_failure_for_camera("image.side")
        assert top_fail is not None and before_fail <= top_fail <= after_fail
        assert side_fail is not None and before_fail <= side_fail <= after_fail

        # 2) Forward NTP wall-clock jump (+2h) while monotonic cooldown is active cannot bypass it.
        jumped_forward = now_utc + timedelta(hours=2)
        assert (
            has_due_scheduled_snapshot(
                coord,
                now_utc=jumped_forward,
                local_dt=jumped_forward,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                result=tick_res,
            )
            is False
        )
        with patch_camera_fetch(valid_jpeg_a) as mock_fetch_blocked:
            assert (
                await async_maybe_capture_scheduled_snapshot(
                    coord,
                    now_utc=jumped_forward,
                    local_dt=jumped_forward,
                    photo_win=lit_win,
                    targets=targets,
                    cfg=cfg,
                    growbox_env=env,
                    result=tick_res,
                )
                is False
            )
            assert mock_fetch_blocked.await_count == 0

        # 3) Backward NTP wall-clock jump (-1h) after monotonic cooldown elapses still retries cleanly.
        coord.set_snapshot_failure_for_camera(
            "camera.top",
            top_fail - SNAPSHOT_FAILURE_COOLDOWN_SECONDS - 1.0,
        )
        coord.set_snapshot_failure_for_camera(
            "image.side",
            side_fail - SNAPSHOT_FAILURE_COOLDOWN_SECONDS - 1.0,
        )
        jumped_backward = now_utc - timedelta(hours=1)
        assert (
            has_due_scheduled_snapshot(
                coord,
                now_utc=jumped_backward,
                local_dt=jumped_backward,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                result=tick_res,
            )
            is True
        )
        with patch_camera_fetch(valid_jpeg_a) as mock_fetch_retry:
            assert (
                await async_maybe_capture_scheduled_snapshot(
                    coord,
                    now_utc=jumped_backward,
                    local_dt=jumped_backward,
                    photo_win=lit_win,
                    targets=targets,
                    cfg=cfg,
                    growbox_env=env,
                    result=tick_res,
                )
                is True
            )
            assert mock_fetch_retry.await_count == 2
        assert coord.last_snapshot_failure_for_camera("camera.top") is None
        assert coord.last_snapshot_failure_for_camera("image.side") is None

    assert await hass.config_entries.async_unload(entry.entry_id)


def test_snapshot_slot_four_per_day_slugs_and_invalid_inputs() -> None:
    """Verify 4/day photoperiod & 24h slot windows, path slugs, and invalid input guards."""
    # _safe_path_slug falls back on blank or punctuation/emoji-only input, preserving literal "unknown".
    assert _safe_path_slug("   ", fallback="growbox") == "growbox"
    assert _safe_path_slug("🌿🔥!!!", fallback="growbox") == "growbox"
    assert _safe_path_slug("unknown", fallback="growbox") == "unknown"

    win_mid = PhotoperiodWindow(True, 360.0, 360.0, False)
    win_24h = PhotoperiodWindow(True, 1440.0, 1440.0, False)

    # Boolean cadences, non-finite numbers, negative windows, and malformed dates return None.
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=True,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_mid,
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_mid,
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=math.nan,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=PhotoperiodWindow(True, math.nan, 360.0, False),
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=PhotoperiodWindow(True, -5.0, 360.0, False),
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    for bad_date in ("", "not-a-date", "2026-1-5"):
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=1,
                active_phase=GrowthPhase.EARLY_VEG,
                photoperiod=win_mid,
                local_time=time(12, 0),
                local_date=bad_date,
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(),
                hours_on=12.0,
            )
            is None
        )
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=1,
                active_phase=GrowthPhase.SEEDLING,
                photoperiod=win_24h,
                local_time=time(12, 30),
                local_date=bad_date,
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(),
                hours_on=24.0,
            )
            is None
        )

    # Malformed cycle_start_date falls through cleanly to local_date.
    win_bad_cycle = PhotoperiodWindow(True, 360.0, 360.0, False, cycle_start_date="bad-date")
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=win_bad_cycle,
            local_time=time(12, 0),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        == "2026-12-10:solar_noon"
    )

    # 4/day in 24h continuous lighting covers all 4 six-hour windows and deduplicates.
    for clock_t, expected_slot in (
        (time(1, 0), "2026-12-10:slot_1"),
        (time(7, 0), "2026-12-10:slot_2"),
        (time(13, 0), "2026-12-10:slot_3"),
        (time(20, 0), "2026-12-10:slot_4"),
    ):
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=4,
                active_phase=GrowthPhase.SEEDLING,
                photoperiod=win_24h,
                local_time=clock_t,
                local_date="2026-12-10",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(),
                hours_on=24.0,
            )
            == expected_slot
        )
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=4,
                active_phase=GrowthPhase.SEEDLING,
                photoperiod=win_24h,
                local_time=clock_t,
                local_date="2026-12-10",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(expected_slot,),
                hours_on=24.0,
            )
            is None
        )

    # 4/day in photoperiod (12h = 720m): delays past sunrise ramp, distributes 4 slots, deduplicates.
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=4,
            active_phase=GrowthPhase.LATE_VEG,
            photoperiod=PhotoperiodWindow(True, 30.0, 690.0, False),
            local_time=time(6, 30),
            local_date="2026-12-10",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        is None
    )
    for elapsed_m, expected_slot in (
        (100.0, "2026-12-10:slot_1"),
        (300.0, "2026-12-10:slot_2"),
        (500.0, "2026-12-10:slot_3"),
        (650.0, "2026-12-10:slot_4"),
    ):
        win = PhotoperiodWindow(True, elapsed_m, 720.0 - elapsed_m, False)
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=4,
                active_phase=GrowthPhase.LATE_VEG,
                photoperiod=win,
                local_time=time(12, 0),
                local_date="2026-12-10",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(),
                hours_on=12.0,
            )
            == expected_slot
        )
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=4,
                active_phase=GrowthPhase.LATE_VEG,
                photoperiod=win,
                local_time=time(12, 0),
                local_date="2026-12-10",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(expected_slot,),
                hours_on=12.0,
            )
            is None
        )


def test_snapshot_encoding_i16_resize_pixel_limits_and_atomic_publish_fallback(
    tmp_path: Path,
) -> None:
    """Verify 16-bit scaling, max_width downscaling, pixel limits, publish fallback, & path guards."""
    # 16-bit grayscale PNG scales down to 8-bit mid-gray instead of clamping to pure white.
    buf16 = io.BytesIO()
    Image.new("I;16", (24, 16), 32768).save(buf16, format="PNG")
    jpg16 = encode_snapshot_jpeg(buf16.getvalue())
    with Image.open(io.BytesIO(jpg16)) as decoded16:
        assert decoded16.mode == "RGB"
        pixel = decoded16.getpixel((12, 8))
        assert isinstance(pixel, tuple)
        assert 100 <= pixel[0] <= 155

    # max_width downscales preserving aspect ratio and validates quality/max_width bounds.
    wide_png = make_jpeg_bytes(mode="RGB", size=(400, 200), color=(40, 120, 80), fmt="PNG")
    resized_jpg = encode_snapshot_jpeg(wide_png, quality=80, max_width=100)
    with Image.open(io.BytesIO(resized_jpg)) as decoded_resized:
        assert decoded_resized.size == (100, 50)

    for bad_quality in (0, 101, True):
        with pytest.raises(ValueError, match="JPEG quality"):
            encode_snapshot_jpeg(wide_png, quality=bad_quality)
    for bad_width in (0, -10, True):
        with pytest.raises(ValueError, match="max_width"):
            encode_snapshot_jpeg(wide_png, max_width=bad_width)

    # Pixel-area ceiling and Pillow DecompressionBombError fail closed with ValueError.
    with (
        patch(
            "custom_components.kraut_control.runs.snapshots.MAX_SNAPSHOT_IMAGE_PIXELS",
            100,
        ),
        pytest.raises(ValueError, match="maximum allowed pixel count"),
    ):
        encode_snapshot_jpeg(wide_png)

    with (
        patch(
            "custom_components.kraut_control.runs.snapshots.Image.open",
            side_effect=Image.DecompressionBombError("bomb"),
        ),
        pytest.raises(ValueError, match="maximum allowed pixel count"),
    ):
        encode_snapshot_jpeg(wide_png)

    # _publish_unique_temp_file falls back when os.link raises OSError and cleans up on replace fail.
    tmp_src = tmp_path / "stage.tmp"
    tmp_src.write_bytes(b"payload-1")
    target_ok = tmp_path / "published.jpg"
    with patch(
        "custom_components.kraut_control.runs.snapshots.os.link",
        side_effect=OSError("hardlink unsupported"),
    ):
        _publish_unique_temp_file(tmp_src, target_ok)
    assert target_ok.read_bytes() == b"payload-1"

    tmp_src_2 = tmp_path / "stage2.tmp"
    tmp_src_2.write_bytes(b"payload-2")
    target_fail = tmp_path / "failed.jpg"
    with (
        patch(
            "custom_components.kraut_control.runs.snapshots.os.link",
            side_effect=OSError("hardlink unsupported"),
        ),
        patch(
            "custom_components.kraut_control.runs.snapshots.os.replace",
            side_effect=OSError("replace failed"),
        ),
        pytest.raises(OSError, match="replace failed"),
    ):
        _publish_unique_temp_file(tmp_src_2, target_fail)
    assert not target_fail.exists()

    # _encode_and_write_unique_jpeg rejects unsafe base_name and exhausted collision attempts.
    export_dir = tmp_path / EXPORT_DIR_NAME
    for bad_base in ("", ".", "..", "a/b", "a\\b", "a\x00b", " padded "):
        with pytest.raises(ValueError, match="outside snapshots root"):
            _encode_and_write_unique_jpeg(wide_png, export_dir, "snapshots/t/run_001", bad_base)

    _encode_and_write_unique_jpeg(wide_png, export_dir, "snapshots/t/run_001", "dup")
    _encode_and_write_unique_jpeg(wide_png, export_dir, "snapshots/t/run_001", "dup")
    with (
        patch(
            "custom_components.kraut_control.runs.snapshots._MAX_UNIQUE_FILENAME_ATTEMPTS",
            2,
        ),
        pytest.raises(OSError, match="Exhausted unique snapshot filename attempts"),
    ):
        _encode_and_write_unique_jpeg(wide_png, export_dir, "snapshots/t/run_001", "dup")
    assert not list((export_dir / "snapshots/t/run_001").glob(".snap_*.tmp"))

    # build_timelapse_gif validates positive integer parameters.
    with pytest.raises(ValueError, match="max_width"):
        build_timelapse_gif(export_dir, [], "snapshots/t/run_001/tl.gif", max_width=0)
    with pytest.raises(ValueError, match="frame_duration_ms"):
        build_timelapse_gif(export_dir, [], "snapshots/t/run_001/tl.gif", frame_duration_ms=0)
    with pytest.raises(ValueError, match="max_frames"):
        build_timelapse_gif(export_dir, [], "snapshots/t/run_001/tl.gif", max_frames=1)

    # _resolve_verified_snapshot_target rejects malformed paths & symlinked directories.
    for bad_rel in (
        "",
        "snapshots/t/a\x00.jpg",
        "snapshots\\t\\a.jpg",
        "snapshots//a.jpg",
        "snapshots/./a.jpg",
        "snapshots/../a.jpg",
    ):
        assert _resolve_verified_snapshot_target(export_dir, bad_rel) is None

    sym_dir = export_dir / "snapshots" / "symdir"
    sym_dir.symlink_to(tmp_path, target_is_directory=True)
    assert _resolve_verified_snapshot_target(export_dir, "snapshots/symdir/a.jpg") is None

    # delete_snapshot_file_safe handles missing files and unlink OSError cleanly.
    assert delete_snapshot_file_safe(export_dir, "snapshots/t/run_001/does_not_exist.jpg") is False
    with patch.object(Path, "unlink", side_effect=OSError("permission denied")):
        assert delete_snapshot_file_safe(export_dir, "snapshots/t/run_001/dup.jpg") is False


async def test_timelapse_freshness_ensure_async_upload_and_media_projection_helpers(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify timelapse freshness/caching/timeouts, photo uploads, and media projection helpers."""
    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)

    rel_1 = "snapshots/fresh_tent/run_001/f1.jpg"
    rel_2 = "snapshots/fresh_tent/run_001/f2.jpg"
    tl_rel = "snapshots/fresh_tent/run_001/timelapse.gif"
    snap_dir = export_dir / "snapshots/fresh_tent/run_001"
    snap_dir.mkdir(parents=True)
    (export_dir / rel_1).write_bytes(make_jpeg_bytes(color=(30, 120, 40)))
    (export_dir / rel_2).write_bytes(make_jpeg_bytes(color=(80, 180, 60)))

    # Missing, empty, stale, and <2-frame timelapses are not fresh.
    assert is_timelapse_fresh(export_dir, tl_rel, [rel_1, rel_2]) is False
    (export_dir / tl_rel).write_bytes(b"")
    assert is_timelapse_fresh(export_dir, tl_rel, [rel_1, rel_2]) is False
    (export_dir / tl_rel).unlink()

    assert ensure_run_timelapse_sync(export_dir, [rel_1], tl_rel) == (None, False)
    assert ensure_run_timelapse_sync(export_dir, [rel_1, rel_2], tl_rel) == (tl_rel, True)
    # Set snapshot mtime older than GIF so freshness is deterministic across filesystems.
    os.utime(export_dir / rel_1, (1_700_000_000, 1_700_000_000))
    os.utime(export_dir / rel_2, (1_700_000_000, 1_700_000_000))
    os.utime(export_dir / tl_rel, (1_700_000_100, 1_700_000_100))
    assert is_timelapse_fresh(export_dir, tl_rel, [rel_1, rel_2]) is True
    assert is_timelapse_fresh(export_dir, tl_rel, [rel_1]) is False
    assert ensure_run_timelapse_sync(export_dir, [rel_1, rel_2], tl_rel) == (tl_rel, False)

    # Make snapshot newer than GIF -> stale -> async_ensure_run_timelapse rebuilds.
    os.utime(export_dir / rel_2, (1_700_000_200, 1_700_000_200))
    assert is_timelapse_fresh(export_dir, tl_rel, [rel_1, rel_2]) is False

    assert await async_ensure_run_timelapse(
        hass,
        growbox_name="Fresh Tent",
        run_id="run-001",
        snapshot_rel_paths=[rel_1],
    ) == (None, False)
    assert await async_ensure_run_timelapse(
        hass,
        growbox_name="Fresh Tent",
        run_id="run-001",
        snapshot_rel_paths=[rel_1, rel_2],
    ) == (tl_rel, True)
    with patch(
        "custom_components.kraut_control.runs.snapshots.asyncio.wait_for",
        new=AsyncMock(side_effect=TimeoutError),
    ):
        assert await async_ensure_run_timelapse(
            hass,
            growbox_name="Fresh Tent",
            run_id="run-001",
            snapshot_rel_paths=[rel_1, rel_2],
            timeout_seconds=0.5,
        ) == (None, False)
    with patch(
        "custom_components.kraut_control.runs.snapshots.ensure_run_timelapse_sync",
        side_effect=RuntimeError("executor failure"),
    ):
        assert await async_ensure_run_timelapse(
            hass,
            growbox_name="Fresh Tent",
            run_id="run-001",
            snapshot_rel_paths=[rel_1, rel_2],
        ) == (None, False)

    # async_save_uploaded_journal_photo handles empty, corrupt, and valid payloads.
    assert (
        await async_save_uploaded_journal_photo(
            hass,
            raw_bytes=b"",
            growbox_name="Fresh Tent",
            run_id="run-001",
            run_day=1,
            now_utc=now,
        )
        is None
    )
    assert (
        await async_save_uploaded_journal_photo(
            hass,
            raw_bytes=b"corrupt",
            growbox_name="Fresh Tent",
            run_id="run-001",
            run_day=1,
            now_utc=now,
        )
        is None
    )
    uploaded = await async_save_uploaded_journal_photo(
        hass,
        raw_bytes=make_jpeg_bytes(fmt="PNG"),
        growbox_name="Fresh Tent",
        run_id="run-001",
        run_day=2,
        now_utc=now,
    )
    assert uploaded is not None
    assert uploaded.source == "upload"
    assert uploaded.exclude_from_timelapse is True
    assert uploaded.slot_key == "journal_upload"
    assert uploaded.file_path.endswith("_upload.jpg")
    assert (export_dir / uploaded.file_path).is_file()

    # async_generate_run_timelapse (<2) and async_generate_run_timelapses_by_camera isolation.
    assert (
        await async_generate_run_timelapse(
            hass,
            growbox_name="Fresh Tent",
            run_id="run-001",
            snapshot_rel_paths=[rel_1],
        )
        is None
    )
    tl_map = await async_generate_run_timelapses_by_camera(
        hass,
        growbox_name="Fresh Tent",
        run_id="run-001",
        camera_groups=[
            ("camera.single", False, [rel_1]),
            ("camera.main", True, [rel_1, rel_2]),
        ],
    )
    assert tl_map == {"camera.main": tl_rel}

    # unique_run_media ranks canonical entry (starred > text > tags) and OR-s exclude flag.
    shared_entries = [
        RunJournalEntry(
            entry_id="bare",
            timestamp_utc=now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=rel_1,
                    captured_at=now,
                    camera_id="camera.hist",
                    camera_label=None,
                    exclude_from_timelapse=True,
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="starred-note",
            timestamp_utc=now + timedelta(minutes=1),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            content="Best canopy angle",
            starred=True,
            media=(
                JournalMedia(
                    file_path=rel_1,
                    captured_at=now,
                    camera_id="camera.hist",
                    camera_label="Historic Cam",
                    exclude_from_timelapse=False,
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="cam-2",
            timestamp_utc=now + timedelta(minutes=2),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=rel_2,
                    captured_at=now + timedelta(minutes=2),
                    camera_id="camera.hist",
                    camera_label="Historic Cam",
                ),
            ),
        ),
    ]
    projected = unique_run_media(shared_entries)
    assert [m.entry_id for m in projected] == ["starred-note", "cam-2"]
    assert projected[0].starred is True
    assert projected[0].exclude_from_timelapse is True

    # filter_timelapse_media deduplicates repeated paths and skips excluded/upload items.
    assert filter_timelapse_media([*projected, projected[1]]) == [rel_2]

    # group_media_by_camera supports precomputed_media and fills missing label from later frames.
    pre_media = [
        ProjectedRunMedia(
            entry_id="e1",
            file_path=rel_1,
            captured_at=now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            source="camera",
            camera_id="camera.hist",
            camera_label=None,
            slot_key=None,
            exclude_from_timelapse=False,
            starred=False,
            text="",
            tags=("snapshot",),
            canopy_temp_c=None,
            canopy_rh_pct=None,
            leaf_vpd_kpa=None,
        ),
        ProjectedRunMedia(
            entry_id="e2",
            file_path=rel_2,
            captured_at=now + timedelta(minutes=1),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            source="camera",
            camera_id="camera.hist",
            camera_label="Late Label",
            slot_key=None,
            exclude_from_timelapse=False,
            starred=False,
            text="",
            tags=("snapshot",),
            canopy_temp_c=None,
            canopy_rh_pct=None,
            leaf_vpd_kpa=None,
        ),
    ]
    buckets = group_media_by_camera([], precomputed_media=pre_media)
    assert len(buckets) == 1
    assert buckets[0].label == "Late Label"

    # group_snapshot_paths_by_camera skips non-camera sources and duplicates.
    cfg_cams = (
        ConfiguredCamera(
            entity_id="camera.main", label="Main", slug="camera_main", is_primary=True
        ),
    )
    assert group_snapshot_paths_by_camera(
        [
            {"file_path": rel_1, "camera_id": "camera.main", "source": "upload"},
            {"file_path": rel_2, "camera_id": "camera.main", "source": "camera"},
            {"file_path": rel_2, "camera_id": "camera.main", "source": "camera"},
        ],
        configured_cameras=cfg_cams,
    ) == [("camera.main", True, [rel_2])]

    # Empty candidate fast paths for unreferenced_* helpers.
    empty_state = StoredGrowboxState()
    assert unreferenced_media_paths([], []) == []
    assert unreferenced_state_media_paths([], empty_state) == []
    assert unreferenced_state_evicted_paths([], empty_state) == []


def test_archived_timelapse_resolution_and_pruning_helpers() -> None:
    """Verify archived primary/secondary timelapse ownership resolution and threshold pruning."""
    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    sec_only = (("camera.side", "snapshots/t/r1/timelapse_camera_side.gif"),)
    assert (
        _resolve_archived_primary_camera_id(sec_only, fallback_primary_cam_id="camera.side") is None
    )
    assert (
        _resolve_archived_primary_camera_id(sec_only, fallback_primary_cam_id="camera.top")
        == "camera.top"
    )

    tl_entries = (
        ("primary", "snapshots/t/r1/timelapse.gif"),
        ("camera.side", "snapshots/t/r1/timelapse_camera_side.gif"),
    )
    assert (
        find_persisted_archived_timelapse(
            tl_entries, effective_cam_id="camera.side", is_primary=False
        )
        == "snapshots/t/r1/timelapse_camera_side.gif"
    )
    assert (
        find_persisted_archived_timelapse(
            tl_entries, effective_cam_id="camera.top", is_primary=True
        )
        == "snapshots/t/r1/timelapse.gif"
    )
    assert (
        find_persisted_archived_timelapse(
            (("camera.old", "snapshots/t/r1/timelapse.gif"),),
            effective_cam_id="camera.new",
            is_primary=True,
        )
        == "snapshots/t/r1/timelapse.gif"
    )
    assert (
        find_persisted_archived_timelapse(
            tl_entries, effective_cam_id="camera.unknown", is_primary=False
        )
        is None
    )

    # Legacy camera_id=None resolves to primary timelapse; secondary camera never steals primary GIF.
    assert _resolve_archived_camera_role(
        snapshot_camera_id=None,
        fallback_primary_cam_id="camera.top",
        existing_tl_paths=tl_entries,
    ) == ("camera.top", True, "snapshots/t/r1/timelapse.gif", "camera.top")
    assert _resolve_archived_camera_role(
        snapshot_camera_id="camera.top",
        fallback_primary_cam_id="camera.top",
        existing_tl_paths=tl_entries,
    ) == ("camera.top", True, "snapshots/t/r1/timelapse.gif", "camera.top")
    assert _resolve_archived_camera_role(
        snapshot_camera_id="camera.extra",
        fallback_primary_cam_id="camera.top",
        existing_tl_paths=tl_entries,
    ) == ("camera.extra", False, None, "camera.top")

    # _remaining_timelapse_paths_for_camera with effective_cam_id=None selects unassigned legacy media.
    legacy_media = unique_run_media(
        [
            RunJournalEntry(
                entry_id="leg-1",
                timestamp_utc=now,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path="snapshots/t/r1/leg1.jpg",
                        captured_at=now,
                        camera_id=None,
                    ),
                ),
            ),
            RunJournalEntry(
                entry_id="named-1",
                timestamp_utc=now + timedelta(minutes=1),
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path="snapshots/t/r1/named1.jpg",
                        captured_at=now + timedelta(minutes=1),
                        camera_id="camera.side",
                    ),
                ),
            ),
        ],
        camera_only=True,
    )
    assert _remaining_timelapse_paths_for_camera(
        legacy_media, effective_cam_id=None, primary_cam_id=None
    ) == ["snapshots/t/r1/leg1.jpg"]

    # prune_archived_timelapses_below_threshold deduplicates repeated IDs and clears <2-frame keys.
    arch = LastRunSummary(
        finished_at=now,
        total_days=10,
        flower_days=0,
        total_energy_kwh=5.0,
        run_id="run-001",
        journal=(
            RunJournalEntry(
                entry_id="only-one",
                timestamp_utc=now,
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path="snapshots/t/r1/one.jpg",
                        captured_at=now,
                        camera_id="camera.side",
                    ),
                ),
            ),
        ),
        timelapse_paths=(
            ("camera.side", "snapshots/t/r1/timelapse_camera_side.gif"),
            ("camera.top", "snapshots/t/r1/timelapse.gif"),
        ),
    )
    pruned = prune_archived_timelapses_below_threshold(
        arch,
        affected_camera_ids=("camera.side", "camera.side"),
        primary_cam_id="camera.top",
    )
    assert dict(pruned.timelapse_paths) == {"camera.top": "snapshots/t/r1/timelapse.gif"}


async def test_scheduled_snapshot_mid_capture_dark_abort_and_persistence_rollback(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify mid-capture safety abort, store-save rollbacks, and backward-clock eviction cleanup."""
    setup = await _setup_multicam_tent(hass, tmp_path, freezer)
    entry = setup.entry
    coord = setup.coordinator
    export_dir = setup.export_dir
    now_utc = setup.now_utc
    valid_jpeg_a = setup.valid_jpeg_a
    lit_win = PhotoperiodWindow(True, 300.0, 780.0, False)
    targets = coord.build_effective_targets()
    cfg = ControllerConfig()
    env = ZoneEnvironment(zone=ZoneKind.GROWBOX, temperature_c=24.5, relative_humidity_pct=56.0)
    tick_res = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="test",
        active_priority=coord.data.result.active_priority,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(seconds=30),
        counters=PersistentCounters(),
        is_lights_on=True,
    )

    # 1) Entering STANDBY mid-capture after camera #1 aborts camera #2 immediately.
    fetched_ids: list[str] = []

    async def _fetch_then_standby(_hass: HomeAssistant, eid: str) -> bytes | None:
        fetched_ids.append(eid)
        coord.stored_state.operating_mode = OperatingMode.STANDBY
        return valid_jpeg_a

    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(side_effect=_fetch_then_standby),
    ):
        assert (
            await async_maybe_capture_scheduled_snapshot(
                coord,
                now_utc=now_utc,
                local_dt=now_utc,
                photo_win=lit_win,
                targets=targets,
                cfg=cfg,
                growbox_env=env,
                result=tick_res,
            )
            is True
        )
    assert fetched_ids == ["camera.top"]
    coord.stored_state.operating_mode = OperatingMode.AUTOPILOT

    # 2) Store save failure rolls back current_run_journal and deletes the orphan JPEG on disk.
    before_journal = list(coord.stored_state.current_run_journal)
    before_files = set((export_dir / "snapshots").rglob("*.jpg"))
    with (
        patch.object(coord, "camera_capture_block_key", return_value=None),
        patch_camera_fetch(valid_jpeg_a),
        patch.object(coord.store, "async_save", new=AsyncMock(side_effect=OSError("disk full"))),
        pytest.raises(OSError, match="disk full"),
    ):
        await async_capture_snapshot(coord, camera_entity_id="camera.top")
    assert coord.stored_state.current_run_journal == before_journal
    assert set((export_dir / "snapshots").rglob("*.jpg")) == before_files

    # 3) Entry immediately evicted by backward clock jump past cap is rolled back and unlinked.
    base_ts = now_utc - timedelta(days=5)
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id=f"fill-{idx:04d}",
            timestamp_utc=base_ts + timedelta(minutes=idx),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=f"snapshots/multicam_tent/run_001/fill_{idx:04d}.jpg",
                    captured_at=base_ts + timedelta(minutes=idx),
                    camera_id="camera.top",
                    slot_key=f"2026-07-10:slot_{idx}",
                ),
            ),
        )
        for idx in range(MAX_SNAPSHOTS_PER_RUN)
    ]
    orphan_rel = "snapshots/multicam_tent/run_001/backdated_orphan.jpg"
    orphan_file = export_dir / orphan_rel
    orphan_file.parent.mkdir(parents=True, exist_ok=True)
    orphan_file.write_bytes(valid_jpeg_a)
    backdated_entry = RunJournalEntry(
        entry_id="backdated-001",
        timestamp_utc=base_ts - timedelta(days=30),
        run_day=1,
        phase="early_veg",
        phase_day=1,
        tags=("snapshot",),
        media=(
            JournalMedia(
                file_path=orphan_rel,
                captured_at=base_ts - timedelta(days=30),
                camera_id="camera.top",
                slot_key="2026-06-10:slot_0",
            ),
        ),
    )
    committed = await async_commit_journal_entry_with_cleanup(
        coord,
        entry=backdated_entry,
        media_path=orphan_rel,
        expected_run_id=coord.stored_state.current_run_id,
        primary_id="camera.top",
    )
    assert committed is False
    assert not orphan_file.exists()
    assert all(e.entry_id != "backdated-001" for e in coord.stored_state.current_run_journal)

    # 4) Archived timelapse save failure rolls back run_history; sync deduplicates repeated IDs.
    arch_p1 = "snapshots/multicam_tent/run_000/a1.jpg"
    arch_p2 = "snapshots/multicam_tent/run_000/a2.jpg"
    arch_tl = "snapshots/multicam_tent/run_000/timelapse.gif"
    (export_dir / arch_p1).parent.mkdir(parents=True, exist_ok=True)
    (export_dir / arch_p1).write_bytes(make_jpeg_bytes(color=(30, 100, 50)))
    (export_dir / arch_p2).write_bytes(make_jpeg_bytes(color=(60, 160, 90)))
    (export_dir / arch_tl).write_bytes(b"GIF89a")
    arch_journal = (
        RunJournalEntry(
            entry_id="a1",
            timestamp_utc=now_utc - timedelta(days=2),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=arch_p1,
                    captured_at=now_utc - timedelta(days=2),
                    camera_id="camera.top",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="a2",
            timestamp_utc=now_utc - timedelta(days=1),
            run_day=2,
            phase="early_veg",
            phase_day=2,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path=arch_p2,
                    captured_at=now_utc - timedelta(days=1),
                    camera_id="camera.top",
                ),
            ),
        ),
    )
    original_arch = LastRunSummary(
        finished_at=now_utc - timedelta(hours=1),
        total_days=2,
        flower_days=0,
        total_energy_kwh=2.0,
        run_id="run-000",
        run_number=1,
        journal=arch_journal,
        timelapse_paths=(),
    )
    coord.stored_state.run_history.append(original_arch)

    with (
        patch.object(coord.store, "async_save", new=AsyncMock(side_effect=OSError("arch fail"))),
        pytest.raises(OSError, match="arch fail"),
    ):
        await _async_sync_one_camera_timelapse(
            coord,
            target_is_active=False,
            target_run_id="run-000",
            gb_name="MultiCam Tent",
            effective_cam_id="camera.top",
            is_primary=True,
            remaining_paths=[arch_p1, arch_p2],
            existing_tl_path=arch_tl,
        )
    assert coord.find_archived_run("run-000") == original_arch

    sync_res = await async_sync_affected_camera_timelapses(
        coord,
        target_is_active=False,
        target_run_id="run-000",
        affected_camera_ids=("camera.top", "camera.top"),
        remaining_journal=arch_journal,
        existing_archived_tl_paths=(("camera.top", arch_tl),),
    )
    assert sync_res == {"camera.top": arch_tl}

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_post_harvest_drying_timelapse_preserves_archived_cultivation_frames(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Post-harvest Drying shares run_id/timelapse.gif without overwriting or unlinking cultivation."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-08-01T12:00:00+00:00")

    hass.states.async_set("sensor.ph_t", "24.0")
    hass.states.async_set("sensor.ph_h", "55.0")
    hass.states.async_set("camera.ph_cam", "idle")

    entry = make_growbox_entry(
        name="PostHarvest Tent",
        temp_sensors=("sensor.ph_t",),
        humidity_sensors=("sensor.ph_h",),
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.ph_cam", "label": "Top"}],
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    coord = entry.runtime_data.coordinator

    # 1) Capture 3 distinct cultivation frames across 3 days.
    cult_colors = [(220, 40, 40), (40, 220, 40), (40, 40, 220)]
    for day_offset, color in enumerate(cult_colors):
        freezer.move_to(datetime(2026, 8, 1 + day_offset, 12, 0, tzinfo=UTC))
        with patch_camera_fetch(make_jpeg_bytes(size=(120, 90), color=color)):
            captured = await coord.async_capture_snapshot(allow_dark=True)
            assert captured is not None

    # 2) Finish cultivation into DRYING with save_export=True so archived timelapse.gif is built.
    freezer.move_to(datetime(2026, 8, 5, 12, 0, tzinfo=UTC))
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=True)
    tl_rel = "snapshots/postharvest_tent/run_001/timelapse.gif"
    tl_path = tmp_path / EXPORT_DIR_NAME / tl_rel
    assert tl_path.is_file()
    with Image.open(tl_path) as gif_before:
        assert getattr(gif_before, "n_frames", 0) == 3

    # 3) Capture 2 drying photos during post-harvest, then request timelapse.gif via snapshots_view.
    drying_entries = []
    for idx, color in enumerate(((220, 220, 40), (40, 220, 220)), start=1):
        freezer.move_to(datetime(2026, 8, 5 + idx, 12, 0, tzinfo=UTC))
        with patch_camera_fetch(make_jpeg_bytes(size=(120, 90), color=color)):
            dry_entry = await coord.async_capture_snapshot(allow_dark=True)
            assert dry_entry is not None
            drying_entries.append(dry_entry)

    view = KrautControlSnapshotView()
    req = SimpleNamespace(app={KEY_HASS: hass}, headers={})
    resp = await view.get(req, entry.entry_id, tl_rel)  # type: ignore[arg-type]
    assert resp.status == 200
    with Image.open(tl_path) as gif_merged:
        assert getattr(gif_merged, "n_frames", 0) == 5

    # 4) Delete one drying photo and exclude the remaining single drying photo:
    #    archived cultivation timelapse.gif must remain on disk (NOT unlinked!) with all 3 frames.
    await coord.async_delete_journal_entry(entry_id=drying_entries[1].entry_id)
    assert tl_path.is_file()
    with Image.open(tl_path) as gif_after_del:
        assert getattr(gif_after_del, "n_frames", 0) == 4

    await coord.async_update_journal_entry(
        entry_id=drying_entries[0].entry_id,
        exclude_from_timelapse=True,
    )
    assert tl_path.is_file()
    with Image.open(tl_path) as gif_after_excl:
        assert getattr(gif_after_excl, "n_frames", 0) == 3

    # Deleting the last drying photo leaves current_run_journal empty; timelapse.gif stays intact.
    await coord.async_delete_journal_entry(entry_id=drying_entries[0].entry_id)
    assert coord.stored_state.current_run_journal == []
    assert tl_path.is_file()
    with Image.open(tl_path) as gif_final:
        assert getattr(gif_final, "n_frames", 0) == 3

    assert await hass.config_entries.async_unload(entry.entry_id)
