"""Unit tests for camera snapshot capture, scheduling, media projection, and timelapse GIFs."""

from __future__ import annotations

import errno
import io
import math
import os
import sys
import types
from datetime import UTC, datetime, time, timedelta, timezone, tzinfo
from pathlib import Path
from types import SimpleNamespace
from typing import Literal
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import homeassistant.components as ha_components
import pytest
from homeassistant.core import HomeAssistant
from PIL import Image, UnidentifiedImageError

from custom_components.kraut_control.cameras import ConfiguredCamera
from custom_components.kraut_control.const import EXPORT_DIR_NAME
from custom_components.kraut_control.engine.models import GrowthPhase
from custom_components.kraut_control.engine.photoperiod import (
    PhotoperiodWindow,
    evaluate_photoperiod_window,
)
from custom_components.kraut_control.persistence import (
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    StoredGrowboxState,
)
from custom_components.kraut_control.runs import snapshots as snap_mod
from custom_components.kraut_control.runs.snapshots import (
    MAX_CAMERA_SNAPSHOT_BYTES,
    ProjectedRunMedia,
    async_capture_run_snapshot,
    async_delete_snapshot_file,
    async_ensure_run_timelapse,
    async_fetch_camera_bytes,
    async_generate_run_timelapse,
    async_generate_run_timelapses_by_camera,
    async_save_uploaded_journal_photo,
    async_snapshot_file_exists,
    build_timelapse_gif,
    delete_snapshot_file_safe,
    encode_snapshot_jpeg,
    ensure_run_timelapse_sync,
    filter_timelapse_media,
    group_media_by_camera,
    group_snapshot_paths_by_camera,
    is_timelapse_fresh,
    iter_run_media,
    select_due_snapshot_slot,
    timelapse_rel_path_for_run,
    unique_run_media,
    unreferenced_media_paths,
    unreferenced_state_evicted_paths,
    unreferenced_state_media_paths,
)

from ._helpers import make_jpeg_bytes


class _NullOffsetTz(tzinfo):
    """Timezone stub returning None from utcoffset() to test naive-like datetime handling."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return "NULL"


def _make_entry(
    *,
    entry_id: str,
    ts: datetime,
    file_path: str,
    source: Literal["camera", "upload"] = "camera",
    camera_id: str | None = "camera.top",
    camera_label: str | None = None,
    slot_key: str | None = None,
    exclude_from_timelapse: bool = False,
    starred: bool = False,
    text: str = "",
    tags: tuple[str, ...] = ("snapshot",),
) -> RunJournalEntry:
    return RunJournalEntry(
        entry_id=entry_id,
        timestamp_utc=ts,
        run_day=5,
        phase="early_veg",
        phase_day=3,
        tags=tags,
        content=text,
        starred=starred,
        canopy_temp_c=24.0,
        canopy_rh_pct=55.0,
        leaf_vpd_kpa=1.1,
        media=(
            JournalMedia(
                file_path=file_path,
                captured_at=ts,
                source=source,
                camera_id=camera_id,
                camera_label=camera_label,
                slot_key=slot_key,
                exclude_from_timelapse=exclude_from_timelapse,
            ),
        ),
    )


def test_slug_sentinel_probe_and_timelapse_rel_path() -> None:
    """HA slugify's 'unknown' sentinel collapses symbol-only names to fallbacks, not literal 'unknown'."""
    assert snap_mod._safe_path_slug("", fallback="growbox") == "growbox"
    assert snap_mod._safe_path_slug("   ", fallback="growbox") == "growbox"
    assert snap_mod._safe_path_slug("🌱🔥", fallback="growbox") == "growbox"
    assert snap_mod._safe_path_slug("!!!", fallback="run") == "run"
    assert snap_mod._safe_path_slug("___", fallback="run") == "run"
    assert snap_mod._safe_path_slug("..", fallback="run") == "run"
    assert snap_mod._safe_path_slug("unknown", fallback="growbox") == "unknown"
    assert snap_mod._safe_path_slug("Unknown", fallback="run") == "unknown"
    assert snap_mod._safe_path_slug("Tent #1", fallback="growbox") == "tent_1"

    assert timelapse_rel_path_for_run("🌱🔥", "!!!") == "snapshots/growbox/run/timelapse.gif"
    assert (
        timelapse_rel_path_for_run("Unknown", "unknown")
        == "snapshots/unknown/unknown/timelapse.gif"
    )
    assert (
        timelapse_rel_path_for_run(
            "Main Tent",
            "run-002",
            camera_id="image.side_view",
            is_primary=False,
        )
        == "snapshots/main_tent/run_002/timelapse_image_side_view.gif"
    )
    assert (
        timelapse_rel_path_for_run(
            "Main Tent",
            "run-002",
            camera_id=None,
            is_primary=False,
        )
        == "snapshots/main_tent/run_002/timelapse.gif"
    )


def test_select_due_snapshot_slot_validation_and_bounds() -> None:
    """Scheduling rejects bool/non-positive cadence, non-finite inputs, and invalid dates."""
    win_mid = PhotoperiodWindow(True, 360.0, 360.0, False)

    for bad_cadence in (0, -1, True, False):
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=bad_cadence,
                active_phase=GrowthPhase.EARLY_VEG,
                photoperiod=win_mid,
                local_time=time(12, 0),
                local_date="2026-06-15",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(),
                hours_on=12.0,
            )
            is None
        )
        assert (
            snap_mod._select_24h_snapshot_slot(
                snapshots_per_day=bad_cadence,
                local_time=time(12, 0),
                local_date="2026-06-15",
                captured=set(),
            )
            is None
        )

    for bad_hours in (0.0, -4.0, math.nan, math.inf, -math.inf):
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=1,
                active_phase=GrowthPhase.EARLY_VEG,
                photoperiod=win_mid,
                local_time=time(12, 0),
                local_date="2026-06-15",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(),
                hours_on=bad_hours,
            )
            is None
        )

    for bad_window in (
        PhotoperiodWindow(True, math.nan, 360.0, False),
        PhotoperiodWindow(True, 360.0, math.inf, False),
        PhotoperiodWindow(True, -10.0, 360.0, False),
        PhotoperiodWindow(True, 360.0, -5.0, False),
        PhotoperiodWindow(True, 0.0, 0.0, False),
        PhotoperiodWindow(False, 100.0, 620.0, False),
    ):
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=2,
                active_phase=GrowthPhase.LATE_VEG,
                photoperiod=bad_window,
                local_time=time(12, 0),
                local_date="2026-06-15",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=(),
                hours_on=12.0,
            )
            is None
        )

    for bad_date in ("", "   ", "not-a-date", "2026-02-30", "20260615", "2026-W25-1"):
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=1,
                active_phase=GrowthPhase.SEEDLING,
                photoperiod=PhotoperiodWindow(True, 1440.0, 1440.0, False),
                local_time=time(13, 0),
                local_date=bad_date,
                sunrise_ramp_minutes=0.0,
                captured_slot_keys=(),
                hours_on=24.0,
            )
            is None
        )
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
                local_dt=None,
            )
            is None
        )


def test_select_due_snapshot_slot_four_slots_24h_and_dst_edge_cases() -> None:
    """Exercise 1/2/4-slot windows (24h and photoperiod), DST transitions, naive dt, and midnight rounding."""
    win_24h = PhotoperiodWindow(True, 1440.0, 1440.0, False)
    # 24h 1/day and 2/day windows
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(11, 59),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(12, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        == "2026-06-15:solar_noon"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(6, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        is None
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(10, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        == "2026-06-15:morning"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(18, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        == "2026-06-15:afternoon"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=2,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(18, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=("2026-06-15:afternoon",),
            hours_on=24.0,
        )
        is None
    )

    # Photoperiod margin-end cutoff, 1/day, 2/day, and explicit valid cycle_start_date
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=1,
            active_phase=GrowthPhase.EARLY_VEG,
            photoperiod=PhotoperiodWindow(True, 710.0, 10.0, True),
            local_time=time(17, 50),
            local_date="2026-06-15",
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
            photoperiod=PhotoperiodWindow(True, 360.0, 360.0, False, cycle_start_date="2026-06-14"),
            local_time=time(12, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=20.0,
            captured_slot_keys=(),
            hours_on=12.0,
        )
        == "2026-06-14:solar_noon"
    )
    for elapsed, captured, expected in (
        (60.0, (), None),
        (180.0, (), "2026-06-15:morning"),
        (560.0, (), "2026-06-15:afternoon"),
        (560.0, ("2026-06-15:afternoon",), None),
    ):
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=2,
                active_phase=GrowthPhase.LATE_VEG,
                photoperiod=PhotoperiodWindow(True, elapsed, 720.0 - elapsed, False),
                local_time=time(12, 0),
                local_date="2026-06-15",
                sunrise_ramp_minutes=20.0,
                captured_slot_keys=captured,
                hours_on=12.0,
            )
            == expected
        )

    assert (
        select_due_snapshot_slot(
            snapshots_per_day=4,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(2, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=(),
            hours_on=24.0,
        )
        == "2026-06-15:slot_1"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=4,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(8, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=("2026-06-15:slot_1",),
            hours_on=24.0,
        )
        == "2026-06-15:slot_2"
    )
    assert (
        select_due_snapshot_slot(
            snapshots_per_day=4,
            active_phase=GrowthPhase.SEEDLING,
            photoperiod=win_24h,
            local_time=time(20, 0),
            local_date="2026-06-15",
            sunrise_ramp_minutes=0.0,
            captured_slot_keys=("2026-06-15:slot_4",),
            hours_on=24.0,
        )
        is None
    )

    # 4-slot photoperiod with non-finite ramp falls back safely to 0.0 ramp
    for elapsed, expected_slot in (
        (30.0, None),
        (100.0, "2026-06-15:slot_1"),
        (300.0, "2026-06-15:slot_2"),
        (480.0, "2026-06-15:slot_3"),
        (650.0, "2026-06-15:slot_4"),
    ):
        win = PhotoperiodWindow(True, elapsed, 720.0 - elapsed, False)
        assert (
            select_due_snapshot_slot(
                snapshots_per_day=4,
                active_phase=GrowthPhase.EARLY_FLOWER,
                photoperiod=win,
                local_time=time(12, 0),
                local_date="2026-06-15",
                sunrise_ramp_minutes=math.nan,
                captured_slot_keys=(),
                hours_on=12.0,
            )
            == expected_slot
        )

    # Invalid cycle_start_date falls through to aware local_dt; naive and null-offset tz fall back to local_date
    berlin = ZoneInfo("Europe/Berlin")
    dt_spring = datetime(2026, 3, 29, 6, 30, tzinfo=berlin)
    win_bad_cycle = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=570.0,
        minutes_until_transition=150.0,
        in_pre_dark_purge=False,
        cycle_start_date="bad-date",
    )
    assert (
        snap_mod._resolve_cycle_slot_date(
            photoperiod=win_bad_cycle,
            local_time=dt_spring.time(),
            local_date="2026-03-29",
            local_dt=dt_spring,
        )
        == "2026-03-28"
    )
    assert (
        snap_mod._resolve_cycle_slot_date(
            photoperiod=PhotoperiodWindow(True, 100.0, 620.0, False),
            local_time=time(10, 0),
            local_date="2026-06-15",
            local_dt=datetime(2026, 6, 15, 10, 0),  # naive
        )
        == "2026-06-15"
    )
    assert (
        snap_mod._resolve_cycle_slot_date(
            photoperiod=PhotoperiodWindow(True, 100.0, 620.0, False),
            local_time=time(10, 0),
            local_date="2026-06-15",
            local_dt=datetime(2026, 6, 15, 10, 0, tzinfo=_NullOffsetTz()),
        )
        == "2026-06-15"
    )

    # Midnight (00:00:00) lights-on with 3-decimal elapsed rounding overshoot keeps same-day date
    dt_midnight_cycle = datetime(2026, 6, 15, 6, 0, 0, 100_000, tzinfo=berlin)
    win_midnight_rounded = PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=360.002,
        minutes_until_transition=359.998,
        in_pre_dark_purge=False,
    )
    assert (
        snap_mod._resolve_cycle_slot_date(
            photoperiod=win_midnight_rounded,
            local_time=dt_midnight_cycle.time(),
            local_date="2026-06-15",
            local_dt=dt_midnight_cycle,
        )
        == "2026-06-15"
    )
    assert (
        snap_mod._resolve_cycle_slot_date(
            photoperiod=win_midnight_rounded,
            local_time=dt_midnight_cycle.time(),
            local_date="2026-06-15",
            local_dt=None,
        )
        == "2026-06-15"
    )

    # Overnight lights-on at 23:59:59 evaluated at 00:00:00 resolves to the previous day
    dt_after_midnight = datetime(2026, 6, 16, 0, 0, 0, tzinfo=berlin)
    win_prev_sec = evaluate_photoperiod_window(
        dt_after_midnight.time(),
        lights_on_time=time(23, 59, 59),
        hours_on=12.0,
        local_dt=None,
    )
    assert (
        snap_mod._resolve_cycle_slot_date(
            photoperiod=win_prev_sec,
            local_time=dt_after_midnight.time(),
            local_date="2026-06-16",
            local_dt=None,
        )
        == "2026-06-15"
    )


def test_encode_snapshot_jpeg_modes_exif_resize_and_bomb_limits() -> None:
    """Verify EXIF transpose, 16-bit scaling, transparency compositing, resizing, and guards."""
    # 1) EXIF orientation=6 rotates 40x20 -> 20x40 and strips EXIF from saved JPEG
    src_rgb = Image.new("RGB", (40, 20), (30, 160, 70))
    exif = src_rgb.getexif()
    exif[274] = 6  # Rotate 90 CW
    exif[305] = "Secret Phone Software"
    exif_buf = io.BytesIO()
    src_rgb.save(exif_buf, format="JPEG", exif=exif)
    out_exif = encode_snapshot_jpeg(exif_buf.getvalue())
    with Image.open(io.BytesIO(out_exif)) as decoded:
        assert decoded.format == "JPEG"
        assert decoded.mode == "RGB"
        assert decoded.size == (20, 40)
        assert len(decoded.getexif()) == 0

    # 2) 16-bit grayscale PNG scales 32768 -> ~128 mid-gray instead of clamping to white (255)
    im16 = Image.new("I;16", (16, 16), 32768)
    buf16 = io.BytesIO()
    im16.save(buf16, format="PNG")
    out16 = encode_snapshot_jpeg(buf16.getvalue(), quality=95)
    with Image.open(io.BytesIO(out16)) as dec16:
        assert dec16.mode == "RGB"
        r, g, b = dec16.getpixel((8, 8))  # type: ignore[misc]
        assert 120 <= r <= 136 and r == g == b

    # 3) Palette PNG with tRNS transparency composites onto solid black instead of leaking palette color
    pal_im = Image.new("P", (16, 16), 0)
    pal_im.putpalette([255, 0, 255, 0, 255, 0] + [0] * (254 * 3))
    buf_pal = io.BytesIO()
    pal_im.save(buf_pal, format="PNG", transparency=0)
    out_pal = encode_snapshot_jpeg(buf_pal.getvalue(), quality=95)
    with Image.open(io.BytesIO(out_pal)) as dec_pal:
        r, g, b = dec_pal.getpixel((8, 8))  # type: ignore[misc]
        assert (r, g, b) == (0, 0, 0)

    # 4) CMYK, LA, and RGBA images convert cleanly to RGB JPEG
    for mode, color, fmt in (
        ("CMYK", (0, 255, 255, 0), "JPEG"),
        ("LA", (180, 128), "PNG"),
        ("RGBA", (80, 180, 120, 128), "PNG"),
    ):
        raw = make_jpeg_bytes(mode=mode, size=(32, 24), color=color, fmt=fmt)
        out = encode_snapshot_jpeg(raw)
        with Image.open(io.BytesIO(out)) as dec:
            assert dec.mode == "RGB"
            assert dec.size == (32, 24)

    # 5) max_width downscales wider images and leaves narrower images untouched
    wide = make_jpeg_bytes(mode="RGB", size=(400, 200), fmt="PNG")
    downscaled = encode_snapshot_jpeg(wide, max_width=100)
    with Image.open(io.BytesIO(downscaled)) as dec_small:
        assert dec_small.size == (100, 50)
    untouched = encode_snapshot_jpeg(wide, max_width=800)
    with Image.open(io.BytesIO(untouched)) as dec_same:
        assert dec_same.size == (400, 200)

    # 6) Validation errors: size, quality, max_width, corrupt/truncated bytes, decompression bombs
    with pytest.raises(ValueError, match="maximum allowed size"):
        encode_snapshot_jpeg(b"")
    with pytest.raises(ValueError, match="maximum allowed size"):
        encode_snapshot_jpeg(b"x" * (MAX_CAMERA_SNAPSHOT_BYTES + 1))

    valid_png = make_jpeg_bytes(mode="RGB", size=(20, 20), fmt="PNG")
    for bad_q in (0, 101, -5, True):
        with pytest.raises(ValueError, match="quality"):
            encode_snapshot_jpeg(valid_png, quality=bad_q)
    for bad_w in (0, -10, True):
        with pytest.raises(ValueError, match="max_width"):
            encode_snapshot_jpeg(valid_png, max_width=bad_w)

    with pytest.raises(UnidentifiedImageError):
        encode_snapshot_jpeg(b"not-an-image")
    with pytest.raises((OSError, SyntaxError, ValueError)):
        encode_snapshot_jpeg(valid_png[: len(valid_png) // 2])

    with (
        patch.object(snap_mod, "MAX_SNAPSHOT_IMAGE_PIXELS", 100),
        pytest.raises(ValueError, match="maximum allowed pixel count"),
    ):
        encode_snapshot_jpeg(valid_png)

    with (
        patch.object(Image, "open", side_effect=Image.DecompressionBombError("too big")),
        pytest.raises(ValueError, match="maximum allowed pixel count"),
    ):
        encode_snapshot_jpeg(valid_png)


def test_path_containment_symlinks_and_atomic_jpeg_writes(tmp_path: Path) -> None:
    """Verify strict snapshots-root containment, symlink blocking, fallback publish, and cleanup."""
    export_dir = tmp_path / EXPORT_DIR_NAME
    snaps_root = export_dir / "snapshots"
    run_dir = snaps_root / "tent" / "run_001"
    run_dir.mkdir(parents=True)
    outside = tmp_path / "outside.jpg"
    outside.write_bytes(make_jpeg_bytes(fmt="JPEG"))

    # Invalid relative paths rejected across containment checks
    for bad_rel in (
        "",
        "   ",
        "snapshots/tent/run_001/a.jpg\x00.png",
        "snapshots\\tent\\run_001\\a.jpg",
        "/etc/passwd.jpg",
        "snapshots/../outside.jpg",
        "snapshots/./tent/run_001/a.jpg",
        "snapshots//tent/run_001/a.jpg",
        "snapshots/tent/run_001/a.jpg/",
        "snapshots/tent/run_001/a.png",
        "snapshots/tent/run_001/no_ext",
        "other_dir/a.jpg",
        "snapshots.jpg",
        "C:snapshots/tent/a.jpg",
    ):
        assert snap_mod._resolve_verified_snapshot_target(export_dir, bad_rel) is None
        assert delete_snapshot_file_safe(export_dir, bad_rel) is False
        assert snap_mod._snapshot_file_exists_safe(export_dir, bad_rel) is False

    # Symlink leaf (valid and broken), intermediate directory symlink, and symlinked snapshots root
    leaf_sym = run_dir / "leaf_sym.jpg"
    leaf_sym.symlink_to(outside)
    broken_sym = run_dir / "broken_sym.jpg"
    broken_sym.symlink_to(tmp_path / "missing_target.jpg")
    dir_sym = snaps_root / "evil_tent"
    dir_sym.symlink_to(tmp_path)

    for sym_rel in (
        "snapshots/tent/run_001/leaf_sym.jpg",
        "snapshots/tent/run_001/broken_sym.jpg",
        "snapshots/evil_tent/outside.jpg",
    ):
        assert snap_mod._resolve_verified_snapshot_target(export_dir, sym_rel) is None
        assert delete_snapshot_file_safe(export_dir, sym_rel) is False

    # Symlinked snapshots root itself cannot bypass containment
    sym_export = tmp_path / "sym_export"
    sym_export.mkdir()
    (sym_export / "snapshots").symlink_to(tmp_path)
    assert snap_mod._resolve_verified_snapshot_target(sym_export, "snapshots/outside.jpg") is None

    # Directory masquerading as .jpg is not treated as a file or deleted
    fake_dir = run_dir / "dir_as_file.jpg"
    fake_dir.mkdir()
    assert (
        snap_mod._snapshot_file_exists_safe(export_dir, "snapshots/tent/run_001/dir_as_file.jpg")
        is False
    )
    assert delete_snapshot_file_safe(export_dir, "snapshots/tent/run_001/dir_as_file.jpg") is False
    assert fake_dir.is_dir()

    # _encode_and_write_unique_jpeg rejects bad rel_dir/base_name and symlink collision target
    valid_png = make_jpeg_bytes(mode="RGB", size=(24, 24), fmt="PNG")
    with pytest.raises(ValueError, match="outside snapshots root"):
        snap_mod._encode_and_write_unique_jpeg(valid_png, export_dir, "escape", "shot")
    for bad_base in ("", ".", "..", "a/b", "a\\b", "a\x00b", " lead "):
        with pytest.raises(ValueError, match="outside snapshots root"):
            snap_mod._encode_and_write_unique_jpeg(
                valid_png, export_dir, "snapshots/tent/run_001", bad_base
            )
    # NamedTemporaryFile failure before tmp_path assignment exits cleanly
    with (
        patch("tempfile.NamedTemporaryFile", side_effect=OSError("no tmp space")),
        pytest.raises(OSError, match="no tmp space"),
    ):
        snap_mod._encode_and_write_unique_jpeg(
            valid_png, export_dir, "snapshots/tent/run_001", "shot"
        )

    rel_1 = snap_mod._encode_and_write_unique_jpeg(
        valid_png, export_dir, "snapshots/tent/run_001", "shot"
    )
    assert rel_1 == "snapshots/tent/run_001/shot.jpg"
    assert snap_mod._snapshot_file_exists_safe(export_dir, rel_1) is True

    # Symlink at suffix _2 blocks write and leaves zero temp files behind
    (run_dir / "shot_2.jpg").symlink_to(outside)
    with pytest.raises(ValueError, match="outside snapshots root"):
        snap_mod._encode_and_write_unique_jpeg(
            valid_png, export_dir, "snapshots/tent/run_001", "shot"
        )
    assert not list(run_dir.glob(".snap_*.tmp"))
    (run_dir / "shot_2.jpg").unlink()

    # Non-hardlink filesystem fallback (os.link -> ENOTSUP) publishes via xb + os.replace
    with patch.object(
        os,
        "link",
        side_effect=OSError(errno.ENOTSUP, "hard links unsupported"),
    ):
        rel_2 = snap_mod._encode_and_write_unique_jpeg(
            valid_png, export_dir, "snapshots/tent/run_001", "shot"
        )
    assert rel_2 == "snapshots/tent/run_001/shot_2.jpg"
    assert (export_dir / rel_2).is_file()
    assert not list(run_dir.glob(".snap_*.tmp"))

    # Fallback cleans up placeholder and temp file if os.replace fails
    with (
        patch.object(
            os,
            "link",
            side_effect=OSError(errno.ENOTSUP, "hard links unsupported"),
        ),
        patch.object(os, "replace", side_effect=OSError("replace failed")),
        pytest.raises(OSError, match="replace failed"),
    ):
        snap_mod._encode_and_write_unique_jpeg(
            valid_png, export_dir, "snapshots/tent/run_001", "shot"
        )
    assert not (run_dir / "shot_3.jpg").exists()
    assert not list(run_dir.glob(".snap_*.tmp"))

    # Exhausting unique filename attempts raises OSError and cleans up temp file
    with (
        patch.object(snap_mod, "_MAX_UNIQUE_FILENAME_ATTEMPTS", 2),
        pytest.raises(OSError, match="Exhausted unique snapshot filename attempts"),
    ):
        snap_mod._encode_and_write_unique_jpeg(
            valid_png, export_dir, "snapshots/tent/run_001", "shot"
        )
    assert not list(run_dir.glob(".snap_*.tmp"))

    # delete_snapshot_file_safe logs and returns False on unlink OSError, then deletes cleanly
    with patch.object(Path, "unlink", side_effect=OSError("perm denied")):
        assert delete_snapshot_file_safe(export_dir, rel_1) is False
    assert delete_snapshot_file_safe(export_dir, rel_1) is True
    assert not (export_dir / rel_1).exists()


def test_build_timelapse_gif_and_freshness_edge_cases(tmp_path: Path) -> None:
    """Verify GIF parameter validation, pre-downsample filtering, freshness checks, and cleanup."""
    export_dir = tmp_path / EXPORT_DIR_NAME
    run_dir = export_dir / "snapshots" / "tent" / "run_001"
    run_dir.mkdir(parents=True)

    f1 = "snapshots/tent/run_001/f1.jpg"
    f2 = "snapshots/tent/run_001/f2.jpg"
    f3 = "snapshots/tent/run_001/f3.jpg"
    corrupt = "snapshots/tent/run_001/corrupt.jpg"
    (export_dir / f1).write_bytes(make_jpeg_bytes(size=(300, 150), color=(200, 40, 40)))
    (export_dir / f2).write_bytes(make_jpeg_bytes(size=(150, 150), color=(40, 200, 40)))
    (export_dir / f3).write_bytes(make_jpeg_bytes(size=(300, 150), color=(40, 40, 200)))
    (export_dir / corrupt).write_bytes(b"corrupt")

    tl_rel = "snapshots/tent/run_001/timelapse.gif"

    # Parameter validation
    for bad_w in (0, -1, True):
        with pytest.raises(ValueError, match="max_width"):
            build_timelapse_gif(export_dir, [f1, f2], tl_rel, max_width=bad_w)
    for bad_d in (0, -10, True):
        with pytest.raises(ValueError, match="frame_duration_ms"):
            build_timelapse_gif(export_dir, [f1, f2], tl_rel, frame_duration_ms=bad_d)
    for bad_m in (1, 0, -2, True):
        with pytest.raises(ValueError, match="max_frames"):
            build_timelapse_gif(export_dir, [f1, f2], tl_rel, max_frames=bad_m)

    # Non-.gif output and directory-as-output rejected
    assert build_timelapse_gif(export_dir, [f1, f2], "snapshots/tent/run_001/not_a_gif.jpg") is None
    dir_gif = run_dir / "dir_output.gif"
    dir_gif.mkdir()
    assert (
        build_timelapse_gif(export_dir, [f1, f2], "snapshots/tent/run_001/dir_output.gif") is None
    )

    # Missing/invalid paths are filtered BEFORE downsampling to max_frames
    many_missing = [f"snapshots/tent/run_001/miss_{i}.jpg" for i in range(10)]
    built = build_timelapse_gif(
        export_dir,
        [*many_missing, f1, f2, f3],
        tl_rel,
        max_width=120,
        frame_duration_ms=250,
        max_frames=2,
    )
    assert built == tl_rel
    with Image.open(export_dir / tl_rel) as gif:
        assert gif.format == "GIF"
        assert gif.size == (120, 60)
        assert getattr(gif, "n_frames", 0) == 2
        assert gif.info.get("duration") == 250

    # Fewer than 2 existing valid source files short-circuits before Pillow decode
    assert (
        build_timelapse_gif(
            export_dir,
            [f1, "snapshots/tent/run_001/missing.jpg"],
            "snapshots/tent/run_001/too_few.gif",
        )
        is None
    )

    # Atomic GIF save cleans up temp file when save fails
    with (
        patch("PIL.Image.Image.save", side_effect=OSError("disk full")),
        pytest.raises(OSError, match="disk full"),
    ):
        build_timelapse_gif(export_dir, [f1, f2], "snapshots/tent/run_001/fail.gif")
    assert not list(run_dir.glob(".timelapse_*.tmp"))
    assert not (run_dir / "fail.gif").exists()

    # Only 1 decodable frame + corrupt returns None
    assert (
        build_timelapse_gif(export_dir, [f1, corrupt], "snapshots/tent/run_001/one_good.gif")
        is None
    )

    # Freshness checks: non-.gif, 0-byte GIF, stat errors, missing snapshots, stale, fresh
    assert is_timelapse_fresh(export_dir, "snapshots/tent/run_001/f1.jpg", [f1, f2]) is False
    assert ensure_run_timelapse_sync(export_dir, [f1], tl_rel) == (None, False)

    zero_gif = "snapshots/tent/run_001/empty.gif"
    (export_dir / zero_gif).write_bytes(b"")
    assert is_timelapse_fresh(export_dir, zero_gif, [f1, f2]) is False

    # Make f2 strictly older than f1 and GIF newer than both -> exercises older-snapshot branch
    base_ns = (export_dir / f3).stat().st_mtime_ns
    os.utime(export_dir / f1, ns=(base_ns + 2_000_000_000, base_ns + 2_000_000_000))
    os.utime(export_dir / f2, ns=(base_ns + 1_000_000_000, base_ns + 1_000_000_000))
    os.utime(export_dir / tl_rel, ns=(base_ns + 5_000_000_000, base_ns + 5_000_000_000))
    assert (
        is_timelapse_fresh(export_dir, tl_rel, [f1, "snapshots/tent/run_001/missing.jpg", f2])
        is True
    )
    assert ensure_run_timelapse_sync(export_dir, [f1, f2], tl_rel) == (tl_rel, False)

    # Touch f2 newer than GIF -> stale -> rebuilds
    newer_ns = base_ns + 10_000_000_000
    os.utime(export_dir / f2, ns=(newer_ns, newer_ns))
    assert is_timelapse_fresh(export_dir, tl_rel, [f1, f2]) is False
    assert ensure_run_timelapse_sync(export_dir, [f1, f2], tl_rel) == (tl_rel, True)

    # stat() OSError on target or source degrades gracefully
    real_stat = Path.stat

    def _fail_gif_stat(self: Path, *args: object, **kwargs: object) -> os.stat_result:
        if self.name == "timelapse.gif":
            raise OSError("stat denied")
        return real_stat(self, *args, **kwargs)  # type: ignore[arg-type]

    with patch.object(Path, "stat", _fail_gif_stat):
        assert is_timelapse_fresh(export_dir, tl_rel, [f1, f2]) is False

    def _fail_f1_stat(self: Path, *args: object, **kwargs: object) -> os.stat_result:
        if self.name == "f1.jpg":
            raise OSError("stat denied")
        return real_stat(self, *args, **kwargs)  # type: ignore[arg-type]

    with patch.object(Path, "stat", _fail_f1_stat):
        assert is_timelapse_fresh(export_dir, tl_rel, [f1, f2]) is False


async def test_async_fetch_capture_upload_timelapse_and_file_helpers(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify executor offloading, camera/image fetch, uploads, per-camera timelapses, and cleanup."""
    hass.config.config_dir = str(tmp_path)
    png_bytes = make_jpeg_bytes(mode="RGB", size=(64, 48), fmt="PNG")
    # Non-UTC aware datetime normalizes filename stamp to UTC
    berlin = timezone(timedelta(hours=2))
    local_dt = datetime(2026, 7, 15, 14, 30, 0, tzinfo=berlin)

    # Empty / None / failing / unsupported-domain image fetches return None cleanly
    with patch(
        "homeassistant.components.image.async_get_image",
        new=AsyncMock(return_value=None),
    ):
        assert await async_fetch_camera_bytes(hass, "image.empty_cam") is None

    with patch(
        "homeassistant.components.image.async_get_image",
        new=AsyncMock(side_effect=TimeoutError("timed out")),
    ):
        assert await async_fetch_camera_bytes(hass, "image.slow_cam") is None

    assert await async_fetch_camera_bytes(hass, "sensor.not_a_camera") is None

    fake_cam_mod = types.ModuleType("homeassistant.components.camera")
    fake_cam_mod.async_get_image = AsyncMock(  # type: ignore[attr-defined]
        return_value=SimpleNamespace(content=b"")
    )
    with (
        patch.dict(sys.modules, {"homeassistant.components.camera": fake_cam_mod}),
        patch.object(ha_components, "camera", fake_cam_mod, create=True),
    ):
        assert await async_fetch_camera_bytes(hass, "camera.empty_cam") is None

    # Capture with emoji growbox/run names, non-UTC timestamp, bool run_day, and camera slug suffix
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=png_bytes),
    ):
        cap = await async_capture_run_snapshot(
            hass,
            camera_entity_id="camera.side_cam",
            growbox_name="🌱🔥",
            run_id="!!!",
            run_day=True,  # bool rejected -> defaults to day001
            now_utc=local_dt,
            slot_key="manual",
            camera_label="Side",
            include_camera_slug_in_filename=True,
        )
    assert cap is not None
    assert cap.file_path == "snapshots/growbox/run/day001_20260715_123000_camera_side_cam.jpg"
    assert await async_snapshot_file_exists(hass, cap.file_path) is True

    # Failed capture when fetch returns None or corrupt image fails JPEG encode
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=None),
    ):
        assert (
            await async_capture_run_snapshot(
                hass,
                camera_entity_id="camera.side_cam",
                growbox_name="Tent",
                run_id="run-001",
                run_day=2,
                now_utc=local_dt,
            )
            is None
        )
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=b"corrupt-camera-payload"),
    ):
        assert (
            await async_capture_run_snapshot(
                hass,
                camera_entity_id="camera.side_cam",
                growbox_name="Tent",
                run_id="run-001",
                run_day=2,
                now_utc=local_dt,
            )
            is None
        )

    # Uploaded journal photo: empty, corrupt, and valid
    assert (
        await async_save_uploaded_journal_photo(
            hass,
            raw_bytes=b"",
            growbox_name="Tent",
            run_id="run-001",
            run_day=2,
            now_utc=local_dt,
        )
        is None
    )
    assert (
        await async_save_uploaded_journal_photo(
            hass,
            raw_bytes=b"corrupt",
            growbox_name="Tent",
            run_id="run-001",
            run_day=2,
            now_utc=local_dt,
        )
        is None
    )
    up = await async_save_uploaded_journal_photo(
        hass,
        raw_bytes=png_bytes,
        growbox_name="Tent",
        run_id="run-001",
        run_day=2,
        now_utc=local_dt,
    )
    assert up is not None
    assert up.source == "upload"
    assert up.exclude_from_timelapse is True
    assert up.slot_key == "journal_upload"
    assert up.file_path.endswith("_upload.jpg")

    # Capture a second frame for timelapse tests
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_fetch_camera_bytes",
        new=AsyncMock(return_value=png_bytes),
    ):
        cap2 = await async_capture_run_snapshot(
            hass,
            camera_entity_id="camera.side_cam",
            growbox_name="🌱🔥",
            run_id="!!!",
            run_day=2,
            now_utc=local_dt + timedelta(hours=1),
            include_camera_slug_in_filename=True,
        )
    assert cap2 is not None

    assert (
        await async_generate_run_timelapse(
            hass,
            growbox_name="🌱🔥",
            run_id="!!!",
            snapshot_rel_paths=[cap.file_path],
        )
        is None
    )

    tl_map = await async_generate_run_timelapses_by_camera(
        hass,
        growbox_name="🌱🔥",
        run_id="!!!",
        camera_groups=[
            ("camera.single", False, [cap.file_path]),
            (None, True, [cap.file_path, cap2.file_path]),
            ("camera.side_cam", False, [cap.file_path, cap2.file_path]),
        ],
    )
    assert tl_map == {
        "primary": "snapshots/growbox/run/timelapse.gif",
        "camera.side_cam": "snapshots/growbox/run/timelapse_camera_side_cam.gif",
    }

    # async_generate_run_timelapses_by_camera isolates exceptions and skips None outputs
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_generate_run_timelapse",
        new=AsyncMock(side_effect=[OSError("disk error"), None]),
    ):
        tl_err_map = await async_generate_run_timelapses_by_camera(
            hass,
            growbox_name="🌱🔥",
            run_id="!!!",
            camera_groups=[
                ("camera.fail", True, [cap.file_path, cap2.file_path]),
                ("camera.none", False, [cap.file_path, cap2.file_path]),
            ],
            existing_map={"camera.keep": "snapshots/growbox/run/keep.gif"},
        )
    assert tl_err_map == {"camera.keep": "snapshots/growbox/run/keep.gif"}

    # async_ensure_run_timelapse handles <2 paths, invalid timeout_seconds, TimeoutError, and errors
    assert await async_ensure_run_timelapse(
        hass,
        growbox_name="🌱🔥",
        run_id="!!!",
        snapshot_rel_paths=[cap.file_path],
    ) == (None, False)
    ensured_rel, rebuilt = await async_ensure_run_timelapse(
        hass,
        growbox_name="🌱🔥",
        run_id="!!!",
        snapshot_rel_paths=[cap.file_path, cap2.file_path],
        timeout_seconds=math.nan,
    )
    assert ensured_rel == "snapshots/growbox/run/timelapse.gif"
    assert rebuilt is False

    with patch(
        "custom_components.kraut_control.runs.snapshots.asyncio.wait_for",
        side_effect=TimeoutError,
    ):
        assert await async_ensure_run_timelapse(
            hass,
            growbox_name="🌱🔥",
            run_id="!!!",
            snapshot_rel_paths=[cap.file_path, cap2.file_path],
            timeout_seconds=1.5,
        ) == (None, False)

    with patch(
        "custom_components.kraut_control.runs.snapshots.asyncio.wait_for",
        side_effect=RuntimeError("executor failed"),
    ):
        assert await async_ensure_run_timelapse(
            hass,
            growbox_name="🌱🔥",
            run_id="!!!",
            snapshot_rel_paths=[cap.file_path, cap2.file_path],
        ) == (None, False)

    # async_delete_snapshot_file removes verified file
    assert await async_delete_snapshot_file(hass, cap.file_path) is True
    assert await async_snapshot_file_exists(hass, cap.file_path) is False


def test_media_projection_dedup_filtering_grouping_and_eviction() -> None:
    """Verify media dedup ranking, exclude OR-ing, camera grouping, and cross-run eviction."""
    t1 = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    t2_naive = datetime(2026, 6, 11, 12, 0)  # naive timestamp sorted safely against UTC-aware
    t3 = datetime(2026, 6, 12, 12, 0, tzinfo=UTC)

    e_bare = _make_entry(
        entry_id="bare",
        ts=t1,
        file_path="snapshots/t/r/shared.jpg",
        camera_id="camera.top",
        camera_label=None,
        text="   ",  # whitespace-only does not outrank real caption
        tags=("snapshot",),
    )
    e_note = _make_entry(
        entry_id="note",
        ts=t1,
        file_path="snapshots/t/r/shared.jpg",
        camera_id="camera.top",
        camera_label="Top Label",
        text="Canopy note",
        tags=("training",),
        exclude_from_timelapse=True,
    )
    e_star = _make_entry(
        entry_id="star",
        ts=t1,
        file_path="snapshots/t/r/shared.jpg",
        camera_id="camera.top",
        starred=True,
        text="",
        exclude_from_timelapse=False,
    )
    e_naive = _make_entry(
        entry_id="naive",
        ts=t2_naive,
        file_path="snapshots/t/r/day2.jpg",
        camera_id=None,
        camera_label="Legacy Top",
    )
    e_upload = _make_entry(
        entry_id="upload",
        ts=t3,
        file_path="snapshots/t/r/up.jpg",
        source="upload",
        camera_id=None,
        exclude_from_timelapse=True,
    )

    all_raw = iter_run_media([e_bare, e_note, e_star, e_naive, e_upload])
    assert len(all_raw) == 5

    # unique_run_media picks starred owner regardless of order, ORs exclude_from_timelapse, sorts mixed naive/aware
    dedup_all = unique_run_media([e_star, e_bare, e_note, e_naive, e_upload])
    assert [m.file_path for m in dedup_all] == [
        "snapshots/t/r/shared.jpg",
        "snapshots/t/r/day2.jpg",
        "snapshots/t/r/up.jpg",
    ]
    assert dedup_all[0].entry_id == "star"
    assert dedup_all[0].starred is True
    assert dedup_all[0].exclude_from_timelapse is True

    # Also verify upward rank replacement (bare -> note -> star)
    dedup_promoted = unique_run_media([e_bare, e_note, e_star])
    assert dedup_promoted[0].entry_id == "star"
    assert dedup_promoted[0].exclude_from_timelapse is True

    dedup_cam = unique_run_media([e_bare, e_note, e_star, e_naive, e_upload], camera_only=True)
    assert all(m.source == "camera" for m in dedup_cam)
    assert len(dedup_cam) == 2

    # filter_timelapse_media ORs exclude_from_timelapse even on un-deduplicated inputs & deduplicates
    non_excl_dup = ProjectedRunMedia(
        entry_id="a",
        file_path="snapshots/t/r/dup.jpg",
        captured_at=t1,
        run_day=1,
        phase="early_veg",
        phase_day=1,
        source="camera",
        camera_id="camera.top",
        camera_label=None,
        slot_key=None,
        exclude_from_timelapse=False,
        starred=False,
        text="",
        tags=(),
        canopy_temp_c=None,
        canopy_rh_pct=None,
        leaf_vpd_kpa=None,
    )
    assert filter_timelapse_media([*all_raw, non_excl_dup, non_excl_dup]) == [
        "snapshots/t/r/day2.jpg",
        "snapshots/t/r/dup.jpg",
    ]
    assert filter_timelapse_media(
        [
            *all_raw,
            non_excl_dup,
            non_excl_dup,
        ],
        camera_id="camera.top",
        primary_camera_id="camera.top",
    ) == ["snapshots/t/r/day2.jpg", "snapshots/t/r/dup.jpg"]
    assert (
        filter_timelapse_media(
            all_raw,
            camera_id="camera.other",
            primary_camera_id="camera.top",
        )
        == []
    )

    # group_media_by_camera backfills missing label from later record and honors precomputed_media
    cams = (
        ConfiguredCamera("camera.top", None, "camera_top", True),
        ConfiguredCamera("camera.side", "Side", "camera_side", False),
    )
    hist_entry = _make_entry(
        entry_id="hist",
        ts=t3,
        file_path="snapshots/t/r/hist.jpg",
        camera_id="camera.old",
        camera_label="Old Cam",
    )
    buckets = group_media_by_camera(
        [],
        configured_cameras=cams,
        precomputed_media=iter_run_media([e_bare, e_naive, e_upload, hist_entry]),
    )
    assert [(b.camera_id, b.label, b.is_primary, len(b.media)) for b in buckets] == [
        ("camera.top", "Legacy Top", True, 2),
        ("camera.side", "Side", False, 0),
        ("camera.old", "Old Cam", False, 1),
    ]

    # _iter_ordered_camera_groups skips empty leftover non-configured buckets
    ordered = list(
        snap_mod._iter_ordered_camera_groups(
            {"camera.top": ["a.jpg"], "camera.empty_leftover": [], "camera.hist": ["h.jpg"]},
            configured_cameras=(ConfiguredCamera("camera.top", "Top", "camera_top", True),),
            include_empty_configured=False,
        )
    )
    assert [(cid, prim, items) for cid, prim, _slug, items in ordered] == [
        ("camera.top", True, ["a.jpg"]),
        ("camera.hist", False, ["h.jpg"]),
    ]

    # group_snapshot_paths_by_camera filters uploads/excluded/blank paths and deduplicates
    grouped_snaps = group_snapshot_paths_by_camera(
        [
            {"file_path": "snapshots/t/r/a.jpg", "camera_id": "camera.top"},
            {"file_path": "snapshots/t/r/a.jpg", "camera_id": "camera.top"},
            {"file_path": "snapshots/t/r/ex.jpg", "camera_id": "camera.top"},
            {
                "file_path": "snapshots/t/r/ex.jpg",
                "camera_id": "camera.top",
                "exclude_from_timelapse": True,
            },
            {"file_path": "snapshots/t/r/u.jpg", "source": "upload"},
            {"file_path": "   ", "camera_id": "camera.top"},
            {"file_path": "snapshots/t/r/legacy.jpg", "camera_id": "   "},
            {"file_path": "snapshots/t/r/hist.jpg", "camera_id": "camera.hist"},
        ],
        configured_cameras=cams,
    )
    assert grouped_snaps == [
        ("camera.top", True, ["snapshots/t/r/a.jpg", "snapshots/t/r/legacy.jpg"]),
        ("camera.hist", False, ["snapshots/t/r/hist.jpg"]),
    ]

    # unreferenced_* helpers handle empty candidates, duplicates, active + archived refs
    assert unreferenced_media_paths([], [e_bare]) == []
    assert unreferenced_state_media_paths([], StoredGrowboxState()) == []
    assert unreferenced_state_evicted_paths([], StoredGrowboxState()) == []

    state = StoredGrowboxState(
        current_run_journal=[e_bare],
        run_history=[
            LastRunSummary(
                finished_at=t3,
                total_days=10,
                flower_days=0,
                total_energy_kwh=5.0,
                journal=(e_naive,),
            )
        ],
    )
    assert unreferenced_state_media_paths(
        [
            "",
            "snapshots/t/r/shared.jpg",
            "snapshots/t/r/day2.jpg",
            "snapshots/t/r/orphan.jpg",
            "snapshots/t/r/orphan.jpg",
        ],
        state,
    ) == ["snapshots/t/r/orphan.jpg"]
    assert unreferenced_state_evicted_paths([e_bare, e_naive, e_upload], state) == [
        "snapshots/t/r/up.jpg"
    ]
