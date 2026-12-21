"""Tests for camera JPEG snapshots, lights-on scheduling, and timelapse GIF reports."""

from __future__ import annotations

import io
import sys
import types
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import homeassistant.components as ha_components
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import ATTR_ENTITY_ID, CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ServiceValidationError
from PIL import Image
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    EXPORT_DIR_NAME,
    MAX_SNAPSHOTS_PER_RUN,
    SERVICE_CAPTURE_SNAPSHOT,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
)
from custom_components.kraut_control.engine.models import GrowthPhase
from custom_components.kraut_control.engine.photoperiod import (
    PhotoperiodWindow,
    evaluate_photoperiod_window,
)
from custom_components.kraut_control.persistence import (
    LastRunSummary,
    RunSnapshotRecord,
    StoredGrowboxState,
)
from custom_components.kraut_control.runs.snapshots import (
    async_capture_run_snapshot,
    async_fetch_camera_bytes,
    build_timelapse_gif,
    encode_snapshot_jpeg,
    select_due_snapshot_slot,
)


def _make_image_bytes(
    *,
    mode: str = "RGB",
    size: tuple[int, int] = (32, 24),
    color: tuple[int, ...] | int = (40, 180, 60),
    fmt: str = "PNG",
) -> bytes:
    img = Image.new(mode, size, color)
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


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
    rgba_png = _make_image_bytes(mode="RGBA", size=(800, 600), color=(20, 200, 40, 128), fmt="PNG")
    gray_png = _make_image_bytes(mode="L", size=(400, 300), color=180, fmt="PNG")
    rgb_webp = _make_image_bytes(mode="RGB", size=(200, 150), color=(90, 140, 200), fmt="WEBP")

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
    png_bytes = _make_image_bytes(mode="RGB", size=(40, 30), fmt="PNG")

    with patch(
        "homeassistant.components.image.async_get_image",
        new=AsyncMock(return_value=SimpleNamespace(content=png_bytes)),
    ):
        assert await async_fetch_camera_bytes(hass, "image.tent_snap") == png_bytes

    # ``from homeassistant.components import camera`` resolves via the package attribute when
    # another test already imported the real module, otherwise via sys.modules; the real module
    # may not even import in CI. Patch both so the fake wins in either order.
    fake_cam_mod = types.ModuleType("homeassistant.components.camera")
    fake_cam_mod.async_get_image = AsyncMock(  # type: ignore[attr-defined]
        return_value=SimpleNamespace(content=png_bytes)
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
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=png_bytes),
    ):
        same_ts = datetime(2026, 12, 10, 12, 0, 0, tzinfo=UTC)
        rec_a = await async_capture_run_snapshot(
            hass,
            camera_entity_id="camera.tent_cam",
            growbox_name="Tent",
            run_id="run-001",
            run_day=1,
            phase="early_veg",
            phase_day=1,
            now_utc=same_ts,
        )
        rec_b = await async_capture_run_snapshot(
            hass,
            camera_entity_id="camera.tent_cam",
            growbox_name="Tent",
            run_id="run-001",
            run_day=1,
            phase="early_veg",
            phase_day=1,
            now_utc=same_ts,
        )
        assert rec_a is not None and rec_b is not None
        assert rec_a.file_path != rec_b.file_path
        assert rec_b.file_path.endswith("_2.jpg")

    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=b"corrupt-bytes"),
    ):
        assert (
            await async_capture_run_snapshot(
                hass,
                camera_entity_id="camera.tent_cam",
                growbox_name="Tent",
                run_id="run-001",
                run_day=1,
                phase="early_veg",
                phase_day=1,
                now_utc=datetime(2026, 12, 10, 12, 0, tzinfo=UTC),
            )
            is None
        )


def test_store_snapshot_serialization_bounds_and_legacy_fallback() -> None:
    """Verify Store serialization round-trip, MAX_SNAPSHOTS_PER_RUN cap, and malformed records."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState()
    for idx in range(MAX_SNAPSHOTS_PER_RUN + 5):
        state.append_run_snapshot(
            RunSnapshotRecord(
                captured_at=now + timedelta(minutes=idx),
                file_path=f"snapshots/tent/run-001/day{idx:03d}.jpg",
                run_day=1,
                phase="early_veg",
                phase_day=1,
                slot_key=f"2026-12-10:slot_{idx}",
                canopy_temp_c=24.5,
                canopy_rh_pct=55.0,
                leaf_vpd_kpa=1.05,
            )
        )
    assert len(state.current_run_snapshots) == MAX_SNAPSHOTS_PER_RUN

    state.append_archived_run(
        LastRunSummary(
            finished_at=now,
            total_days=60,
            flower_days=40,
            total_energy_kwh=120.0,
            snapshots=(state.current_run_snapshots[-1],),
            timelapse_path="snapshots/tent/run-001/timelapse.gif",
        )
    )

    payload = state.to_dict()
    payload["current_run_snapshots"].append("invalid")
    payload["current_run_snapshots"].append({"file_path": "missing_timestamp.jpg"})
    payload["run_history"][0]["snapshots"].extend(
        [
            {"bad": True},
            *(payload["current_run_snapshots"][:MAX_SNAPSHOTS_PER_RUN]),
        ]
    )
    payload["current_run_snapshots"].append(payload["current_run_snapshots"][0])

    restored = StoredGrowboxState.from_dict(payload)
    assert len(restored.current_run_snapshots) == MAX_SNAPSHOTS_PER_RUN
    assert restored.last_run_summary is not None
    assert restored.last_run_summary.timelapse_path == "snapshots/tent/run-001/timelapse.gif"
    assert len(restored.run_history[0].snapshots) == MAX_SNAPSHOTS_PER_RUN


async def test_camera_snapshots_end_to_end_options_schedule_service_and_report(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Exercise OptionsFlow, scheduled lights-on capture, manual service, timelapse GIF & export."""
    hass.config.config_dir = str(tmp_path)
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-12-10T12:30:00+00:00")

    hass.states.async_set("sensor.cam_t", "24.5")
    hass.states.async_set("sensor.cam_h", "52.0")
    hass.states.async_set("light.cam_led", "on", {"brightness": 255})
    hass.states.async_set("camera.tent_cam", "idle")

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Photo Tent",
        unique_id="photo_tent",
        data={
            CONF_NAME: "Photo Tent",
            CONF_TEMP_SENSORS: ["sensor.cam_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.cam_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
            CONF_GROW_LIGHT: "light.cam_led",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_OPERATING_MODE: "advisor",
        },
        options={},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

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
    cam_form = await hass.config_entries.options.async_configure(
        init_res["flow_id"],
        {"next_step_id": "camera"},
    )
    assert cam_form.get("type") is FlowResultType.FORM
    png1 = _make_image_bytes(mode="RGB", size=(120, 90), color=(40, 170, 50), fmt="PNG")
    png2 = _make_image_bytes(mode="RGB", size=(120, 90), color=(70, 210, 90), fmt="PNG")

    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=png1),
    ) as mock_fetch:
        saved_opt = await hass.config_entries.options.async_configure(
            cam_form["flow_id"],
            {
                CONF_TENT_CAMERA: "camera.tent_cam",
                CONF_CAMERA_SNAPSHOTS_PER_DAY: "1",
                CONF_CAMERA_TIMELAPSE_GIF: True,
            },
        )
        await hass.async_block_till_done()
        assert saved_opt.get("type") is FlowResultType.CREATE_ENTRY
        assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 1
        assert entry.options[CONF_CAMERA_TIMELAPSE_GIF] is True

        coord = entry.runtime_data.coordinator
        assert len(coord.stored_state.current_run_snapshots) == 1
        first_snap = coord.stored_state.current_run_snapshots[0]
        assert first_snap.file_path.endswith(".jpg")
        assert first_snap.slot_key == "2026-12-10:solar_noon"
        assert (tmp_path / EXPORT_DIR_NAME / first_snap.file_path).is_file()

        # Subsequent tick on same day does not recapture the same slot
        await coord.async_refresh()
        assert mock_fetch.await_count == 1

    # 3) On-demand capture_snapshot adds a second JPEG frame
    freezer.move_to("2026-12-10T13:00:00+00:00")
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=png2),
    ):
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
    assert len(coord.stored_state.current_run_snapshots) == 2

    # 4) Failed camera fetch during service raises snapshot_capture_failed
    with (
        patch(
            "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
            new=AsyncMock(return_value=None),
        ),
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

    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=png2),
    ):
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
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=None),
    ) as offline_fetch:
        await coord.async_refresh()
        await coord.async_refresh()
        assert offline_fetch.await_count == 1

    # 7) Finish run with save_export=True archives snapshots & generates timelapse.gif in report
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
    assert len(archived.snapshots) == 3
    assert archived.timelapse_path is not None
    assert archived.timelapse_path.endswith("timelapse.gif")
    assert (tmp_path / EXPORT_DIR_NAME / archived.timelapse_path).is_file()
    assert archived.export_path is not None
    report_md = await hass.async_add_executor_job(Path(archived.export_path).read_text, "utf-8")
    assert "#### Timelapse" in report_md
    assert f"./{archived.timelapse_path}" in report_md
    assert "#### Grow Photos (3)" in report_md
    assert f"./{first_snap.file_path}" in report_md
    assert coord.stored_state.current_run_snapshots == []

    # 8) export_run_data returns snapshots + timelapse in Markdown and JSON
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
    assert "#### Timelapse" in str(md_resp["markdown"])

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
    run_payload = json_resp["growboxes"][0]["runs"][0]
    assert isinstance(run_payload, dict) and isinstance(run_payload["snapshots"], list)
    assert len(run_payload["snapshots"]) == 3
    assert run_payload["timelapse_path"] == "snapshots/photo_tent/run_001/timelapse.gif"

    # 9) Timelapse generation exception during auto-export logs warning without failing finish_run
    coord.stored_state.active_phase = GrowthPhase.EARLY_FLOWER
    coord.stored_state.current_run_snapshots = list(archived.snapshots)
    with patch(
        "custom_components.kraut_control.runs.lifecycle.async_generate_run_timelapse",
        new=AsyncMock(side_effect=OSError("gif failed")),
    ):
        await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=True)
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.export_path is not None


async def test_r8_snapshot_safety_standby_p0_atomic_writes_and_symlink_guards(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify R8-03 and R8-07 snapshot safety, size/symlink guards, and timelapse cleanup."""
    from custom_components.kraut_control.engine.models import (
        ControllerConfig,
        ControllerStatus,
        OperatingMode,
        PersistentCounters,
        TickResult,
        ZoneEnvironment,
        ZoneKind,
    )
    from custom_components.kraut_control.runs.snapshot_service import (
        _async_sync_timelapse_after_delete,
        async_capture_snapshot,
        async_maybe_capture_scheduled_snapshot,
    )
    from custom_components.kraut_control.runs.snapshots import (
        MAX_CAMERA_SNAPSHOT_BYTES,
        _encode_and_write_unique_jpeg,
        delete_snapshot_file_safe,
    )

    hass.config.config_dir = str(tmp_path)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    # R8-07 (a): Oversized and empty camera payloads rejected before Pillow decode
    with pytest.raises(ValueError, match="maximum allowed size"):
        encode_snapshot_jpeg(b"")
    with pytest.raises(ValueError, match="maximum allowed size"):
        encode_snapshot_jpeg(b"\xff\xd8\xff" + b"0" * MAX_CAMERA_SNAPSHOT_BYTES)

    # R8-07 (b): _encode_and_write_unique_jpeg rejects outside snapshots_root & handles collisions
    valid_png = _make_image_bytes(mode="RGBA", size=(24, 24), fmt="PNG")
    with pytest.raises(ValueError, match="outside snapshots root"):
        _encode_and_write_unique_jpeg(valid_png, export_dir, "escape", "day001")
    first_rel = _encode_and_write_unique_jpeg(valid_png, export_dir, "snapshots/t/run_001", "d1")
    second_rel = _encode_and_write_unique_jpeg(valid_png, export_dir, "snapshots/t/run_001", "d1")
    assert first_rel == "snapshots/t/run_001/d1.jpg"
    assert second_rel == "snapshots/t/run_001/d1_2.jpg"

    # R8-07 (c): build_timelapse_gif enforces snapshots_root, rejects symlinks, cleans tmp on error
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
    # R8-07 (d): delete_snapshot_file_safe rejects symlinks without deleting target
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

    # R8-03: Scheduled snapshots blocked in STANDBY, thermal_shutoff_latched & P0 emergencies
    hass.states.async_set("sensor.r8_cam_t", "24.0")
    hass.states.async_set("sensor.r8_cam_h", "55.0")
    hass.states.async_set("light.r8_cam_l", "on")
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="R8 Cam Tent",
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        data={
            CONF_NAME: "R8 Cam Tent",
            CONF_TEMP_SENSORS: ["sensor.r8_cam_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.r8_cam_h"],
            CONF_GROW_LIGHT: "light.r8_cam_l",
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: GrowthPhase.EARLY_VEG.value,
            CONF_PHASE_DAY: 1,
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_TENT_CAMERA: "camera.r8_cam",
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

    # B3: manual capture shares the scheduled guard (Standby / latched shutoff count as dark)
    from dataclasses import replace as dc_replace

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

    # R8-03 (b): Manual capture notifies listeners and cleans up if run changed mid-capture

    notified = 0

    def _on_update() -> None:
        nonlocal notified
        notified += 1

    unsub = coord.async_add_listener(_on_update)
    try:
        with (
            patch.object(coord, "camera_capture_block_key", return_value=None),
            patch(
                "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
                new=AsyncMock(return_value=valid_png),
            ),
        ):
            rec_ok = await async_capture_snapshot(coord)
        assert rec_ok is not None
        assert notified >= 1

        # Simulate run change during camera fetch -> discarded & deleted from disk
        async def _capture_during_run_change(
            *_args: object, **_kwargs: object
        ) -> RunSnapshotRecord:
            r = await async_capture_run_snapshot(
                hass,
                camera_entity_id="camera.r8_cam",
                growbox_name="R8 Cam Tent",
                run_id="run-001",
                run_day=1,
                phase=GrowthPhase.EARLY_VEG.value,
                phase_day=1,
                now_utc=now_utc + timedelta(seconds=5),
            )
            assert r is not None
            coord.stored_state.run_counter += 1
            return r

        with (
            patch.object(coord, "camera_capture_block_key", return_value=None),
            patch(
                "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
                new=AsyncMock(return_value=valid_png),
            ),
            patch(
                "custom_components.kraut_control.runs.snapshot_service.async_capture_run_snapshot",
                side_effect=_capture_during_run_change,
            ),
        ):
            rec_raced = await async_capture_snapshot(coord)
        assert rec_raced is None
    finally:
        unsub()

    # R8-07 (e): _async_sync_timelapse_after_delete removes old timelapse after growbox rename
    old_tl_rel = "snapshots/old_box/run_001/timelapse.gif"
    old_tl_file = export_dir / old_tl_rel
    old_tl_file.parent.mkdir(parents=True, exist_ok=True)
    old_tl_file.write_bytes(b"GIF89a")
    new_tl = await _async_sync_timelapse_after_delete(
        coord,
        target_is_active=True,
        target_run_id="run-001",
        gb_name="Renamed Box",
        remaining_paths=[first_rel, second_rel],
        existing_tl_path=old_tl_rel,
    )
    assert new_tl == "snapshots/renamed_box/run_001/timelapse.gif"
    assert (export_dir / new_tl).is_file()
    assert not old_tl_file.exists()
