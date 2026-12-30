"""Camera JPEG snapshot capture, lights-on scheduling, and timelapse GIF generation."""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import os
import tempfile
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from functools import partial
from pathlib import Path, PurePosixPath
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify
from PIL import Image, ImageOps

from ..cameras import ConfiguredCamera, camera_slug
from ..coercion import ensure_utc, is_finite_number, is_strict_int, iso_to_dt, opt_str
from ..const import (
    EXPORT_DIR_NAME,
    JOURNAL_TAG_SNAPSHOT,
    MAX_TIMELAPSE_FRAMES,
    SNAPSHOT_JPEG_QUALITY,
    SNAPSHOTS_SUBDIR_NAME,
    TIMELAPSE_FRAME_DURATION_MS,
    TIMELAPSE_MAX_FRAMES_PER_DAY,
    TIMELAPSE_MAX_GAP_DAYS,
    TIMELAPSE_MAX_WIDTH,
)
from ..engine.models import GrowthPhase
from ..engine.photoperiod import PhotoperiodWindow, time_to_minutes
from ..persistence import JournalMedia, RunJournalEntry, StoredGrowboxState

_LOGGER = logging.getLogger(__name__)

# 60ms tolerance prevents 3-decimal rounding in PhotoperiodWindow from rolling 00:00:00 back 1 day.
_CYCLE_DATE_ROUNDING_TOLERANCE_MINUTES: Final = 0.001
_MAX_UNIQUE_FILENAME_ATTEMPTS: Final = 10_000
_DELETABLE_SNAPSHOT_SUFFIXES: Final[frozenset[str]] = frozenset({".jpg", ".jpeg", ".gif"})
_JPEG_SNAPSHOT_SUFFIXES: Final[frozenset[str]] = frozenset({".jpg", ".jpeg"})
_GIF_TIMELAPSE_SUFFIXES: Final[frozenset[str]] = frozenset({".gif"})


def _safe_path_slug(value: str, *, fallback: str) -> str:
    """Return a non-empty HA slug for path segments, handling HA's ``"unknown"`` sentinel."""
    stripped = value.strip()
    if not stripped:
        return fallback
    normalized = slugify(stripped)
    # HA slugify() returns "unknown" when no slug characters exist (e.g. emoji/punctuation);
    # probe with a suffix so a literal "unknown" does not collapse to the fallback.
    if not normalized or (normalized == "unknown" and slugify(f"{stripped}_x") == "x"):
        return fallback
    return normalized


def _run_snapshots_rel_dir(growbox_name: str, run_id: str) -> str:
    """Return canonical ``snapshots/<growbox_slug>/<run_slug>`` relative folder path."""
    gb_slug = _safe_path_slug(growbox_name, fallback="growbox")
    run_slug = _safe_path_slug(run_id, fallback="run")
    return f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{run_slug}"


def _parse_iso_date(raw: str) -> date | None:
    """Parse a canonical ``YYYY-MM-DD`` calendar date string, or return ``None``."""
    stripped = raw.strip()
    if not stripped:
        return None
    try:
        parsed = date.fromisoformat(stripped)
    except ValueError:
        return None
    return parsed if parsed.isoformat() == stripped else None


def _resolve_cycle_slot_date(
    *,
    photoperiod: PhotoperiodWindow,
    local_time: time,
    local_date: str,
    local_dt: datetime | None,
) -> str | None:
    """Return the DST-safe local start date of the active lights-on cycle."""
    if photoperiod.cycle_start_date is not None:
        parsed_cycle = _parse_iso_date(photoperiod.cycle_start_date)
        if parsed_cycle is not None:
            return parsed_cycle.isoformat()
    # Subtract in UTC so overnight cycles crossing DST keep a single cycle start date.
    if local_dt is not None and local_dt.tzinfo is not None and local_dt.utcoffset() is not None:
        elapsed_m = max(
            0.0,
            photoperiod.minutes_into_period - _CYCLE_DATE_ROUNDING_TOLERANCE_MINUTES,
        )
        cycle_start_utc = local_dt.astimezone(UTC) - timedelta(minutes=elapsed_m)
        return cycle_start_utc.astimezone(local_dt.tzinfo).date().isoformat()
    parsed_local = _parse_iso_date(local_date)
    if parsed_local is None:
        return None
    if (
        time_to_minutes(local_time) + _CYCLE_DATE_ROUNDING_TOLERANCE_MINUTES
        < photoperiod.minutes_into_period
    ):
        return (parsed_local - timedelta(days=1)).isoformat()
    return parsed_local.isoformat()


def _select_24h_snapshot_slot(
    *,
    snapshots_per_day: int,
    local_time: time,
    local_date: str,
    captured: set[str],
) -> str | None:
    # 24h lighting has no sunrise/sunset anchor; use fixed local clock windows (noon/9h/6h).
    if not is_strict_int(snapshots_per_day) or snapshots_per_day <= 0:
        return None
    parsed_date = _parse_iso_date(local_date)
    if parsed_date is None:
        return None
    date_key = parsed_date.isoformat()
    cur_m = time_to_minutes(local_time)
    if snapshots_per_day == 1:
        key = f"{date_key}:solar_noon"
        return key if cur_m >= 720.0 and key not in captured else None
    if snapshots_per_day >= 4:
        windows_24: tuple[tuple[str, float, float], ...] = (
            ("slot_1", 0.0, 360.0),
            ("slot_2", 360.0, 720.0),
            ("slot_3", 720.0, 1080.0),
            ("slot_4", 1080.0, 1440.0),
        )
        for name, start_m, end_m in windows_24:
            key = f"{date_key}:{name}"
            if start_m <= cur_m < end_m and key not in captured:
                return key
        return None
    morning_key = f"{date_key}:morning"
    afternoon_key = f"{date_key}:afternoon"
    if 540.0 <= cur_m < 1080.0 and morning_key not in captured:
        return morning_key
    if cur_m >= 1080.0 and afternoon_key not in captured:
        return afternoon_key
    return None


def _select_two_slot_photoperiod_key(
    *,
    slot_date: str,
    elapsed_m: float,
    total_on_m: float,
    sunrise_ramp_minutes: float,
    captured: set[str],
) -> str | None:
    morning_start = max(min(sunrise_ramp_minutes, total_on_m * 0.25), total_on_m * 0.15)
    afternoon_start = max(morning_start + 30.0, total_on_m * 0.72)
    morning_key = f"{slot_date}:morning"
    afternoon_key = f"{slot_date}:afternoon"
    if morning_start <= elapsed_m < afternoon_start and morning_key not in captured:
        return morning_key
    if elapsed_m >= afternoon_start and afternoon_key not in captured:
        return afternoon_key
    return None


def _select_four_slot_photoperiod_key(
    *,
    slot_date: str,
    elapsed_m: float,
    total_on_m: float,
    margin_end_m: float,
    sunrise_ramp_minutes: float,
    captured: set[str],
) -> str | None:
    # Delay the first slot past sunrise ramp-up so frames capture full lighting intensity.
    safe_ramp = (
        float(sunrise_ramp_minutes)
        if is_finite_number(sunrise_ramp_minutes) and sunrise_ramp_minutes > 0.0
        else 0.0
    )
    first_start = max(
        min(safe_ramp, total_on_m * 0.2),
        total_on_m * 0.12,
    )
    end_anchor = max(first_start + 30.0, min(total_on_m - margin_end_m, total_on_m * 0.88))
    step = max(10.0, (end_anchor - first_start) / 3.0)
    s2 = first_start + step
    s3 = first_start + 2.0 * step
    s4 = end_anchor
    windows_photo: tuple[tuple[str, float, float | None], ...] = (
        ("slot_1", first_start, s2),
        ("slot_2", s2, s3),
        ("slot_3", s3, s4),
        ("slot_4", s4, None),
    )
    for name, start_m, opt_end_m in windows_photo:
        key = f"{slot_date}:{name}"
        in_window = elapsed_m >= start_m and (opt_end_m is None or elapsed_m < opt_end_m)
        if in_window and key not in captured:
            return key
    return None


def select_due_snapshot_slot(
    *,
    snapshots_per_day: int,
    active_phase: GrowthPhase,
    photoperiod: PhotoperiodWindow,
    local_time: time,
    local_date: str,
    sunrise_ramp_minutes: float,
    captured_slot_keys: Iterable[str],
    hours_on: float,
    local_dt: datetime | None = None,
) -> str | None:
    """Return a due ``YYYY-MM-DD:<slot>`` key during lights-on, or ``None`` if none is due."""
    # Skip invalid cadence (including bool), curing (closed dark jars/bags), and dark periods.
    if (
        not is_strict_int(snapshots_per_day)
        or snapshots_per_day <= 0
        or active_phase is GrowthPhase.CURING
        or not photoperiod.is_lights_on
        or not is_finite_number(hours_on)
        or hours_on <= 0.0
    ):
        return None

    captured = set(captured_slot_keys)
    if hours_on >= 24.0:
        return _select_24h_snapshot_slot(
            snapshots_per_day=snapshots_per_day,
            local_time=local_time,
            local_date=local_date,
            captured=captured,
        )

    if (
        not is_finite_number(photoperiod.minutes_into_period)
        or not is_finite_number(photoperiod.minutes_until_transition)
        or photoperiod.minutes_into_period < 0.0
        or photoperiod.minutes_until_transition < 0.0
    ):
        return None

    total_on_m = photoperiod.minutes_into_period + photoperiod.minutes_until_transition
    if total_on_m <= 0.0:
        return None
    elapsed_m = photoperiod.minutes_into_period
    # Stop scheduling near lights-off so slow camera fetches cannot straddle the dark period.
    margin_end_m = min(15.0, total_on_m * 0.15)
    if photoperiod.minutes_until_transition < margin_end_m:
        return None

    slot_date = _resolve_cycle_slot_date(
        photoperiod=photoperiod,
        local_time=local_time,
        local_date=local_date,
        local_dt=local_dt,
    )
    if slot_date is None:
        return None
    if snapshots_per_day == 1:
        key = f"{slot_date}:solar_noon"
        return key if elapsed_m >= total_on_m * 0.5 and key not in captured else None

    safe_ramp_m = (
        float(sunrise_ramp_minutes)
        if is_finite_number(sunrise_ramp_minutes) and sunrise_ramp_minutes > 0.0
        else 0.0
    )
    if snapshots_per_day >= 4:
        return _select_four_slot_photoperiod_key(
            slot_date=slot_date,
            elapsed_m=elapsed_m,
            total_on_m=total_on_m,
            margin_end_m=margin_end_m,
            sunrise_ramp_minutes=safe_ramp_m,
            captured=captured,
        )

    return _select_two_slot_photoperiod_key(
        slot_date=slot_date,
        elapsed_m=elapsed_m,
        total_on_m=total_on_m,
        sunrise_ramp_minutes=safe_ramp_m,
        captured=captured,
    )


# Cap raw camera payload size and pixel area before PIL raster decode to prevent memory spikes.
MAX_CAMERA_SNAPSHOT_BYTES: Final = 20 * 1024 * 1024
MAX_SNAPSHOT_IMAGE_PIXELS: Final = 64_000_000


@contextmanager
def _open_rgb_image(src: io.BytesIO | Path) -> Iterator[Image.Image]:
    """Open an image, apply EXIF orientation, convert to RGB, and safely close distinct handles."""
    try:
        opened = Image.open(src)
    except Image.DecompressionBombError as err:
        msg = "Image exceeds maximum allowed pixel count"
        raise ValueError(msg) from err
    with opened:
        w, h = opened.size
        if w <= 0 or h <= 0 or (w * h) > MAX_SNAPSHOT_IMAGE_PIXELS:
            msg = f"Image dimensions {w}x{h} exceed maximum allowed pixel count"
            raise ValueError(msg)
        # Transpose in place to avoid duplicating the full raster buffer when no EXIF rotation applies.
        ImageOps.exif_transpose(opened, in_place=True)
        rgb: Image.Image | None = None
        try:
            rgb = _to_rgb_image(opened)
            yield rgb
        finally:
            if rgb is not None and rgb is not opened:
                rgb.close()


def encode_snapshot_jpeg(
    raw_bytes: bytes,
    *,
    quality: int = SNAPSHOT_JPEG_QUALITY,
    max_width: int | None = None,
) -> bytes:
    """Normalize arbitrary camera/image bytes into an EXIF-oriented RGB JPEG."""
    if not raw_bytes or len(raw_bytes) > MAX_CAMERA_SNAPSHOT_BYTES:
        msg = "Camera snapshot payload exceeds maximum allowed size"
        raise ValueError(msg)
    if not is_strict_int(quality) or not 1 <= quality <= 100:
        msg = "JPEG quality must be an integer between 1 and 100"
        raise ValueError(msg)
    if max_width is not None and (not is_strict_int(max_width) or max_width <= 0):
        msg = "max_width must be a positive integer"
        raise ValueError(msg)
    with _open_rgb_image(io.BytesIO(raw_bytes)) as rgb:
        resized: Image.Image | None = None
        try:
            if max_width is not None and rgb.size[0] > max_width:
                w, h = rgb.size
                scale = max_width / float(w)
                resized = rgb.resize(
                    (max_width, max(1, round(h * scale))),
                    Image.Resampling.LANCZOS,
                )
                target = resized
            else:
                target = rgb
            out = io.BytesIO()
            target.save(out, format="JPEG", quality=quality, optimize=True)
            return out.getvalue()
        finally:
            if resized is not None:
                resized.close()


def _to_rgb_image(img: Image.Image) -> Image.Image:
    if img.mode == "RGB" and not img.has_transparency_data:
        return img
    if img.mode.startswith("I;16"):
        # Pillow's direct I;16 -> RGB clamps values >= 255 to white; scale 16-bit down to 8-bit.
        as_int = img.convert("I")
        try:
            as_l = as_int.point(lambda p: p * (1.0 / 256.0), mode="L")
            try:
                return as_l.convert("RGB")
            finally:
                as_l.close()
        finally:
            as_int.close()
    if img.has_transparency_data:
        rgba = img.convert("RGBA")
        try:
            background = Image.new("RGB", rgba.size, (0, 0, 0))
            background.paste(rgba, mask=rgba.getchannel("A"))
            return background
        finally:
            rgba.close()
    return img.convert("RGB")


def _publish_unique_temp_file(tmp_path: Path, target_path: Path) -> None:
    """Publish ``tmp_path`` at ``target_path`` without overwriting an existing file.

    Uses ``os.link`` for atomic exclusive creation on POSIX/NTFS filesystems, falling back
    to exclusive reserve + ``os.replace`` on mounts that reject hard links (e.g. FAT32/CIFS).
    """
    try:
        os.link(tmp_path, target_path)
    except FileExistsError:
        raise
    except OSError:
        with target_path.open("xb"):
            pass
        try:
            os.replace(tmp_path, target_path)
        except BaseException:
            target_path.unlink(missing_ok=True)
            raise


def _encode_and_write_unique_jpeg(
    raw_bytes: bytes,
    export_dir: Path,
    rel_dir: str,
    base_name: str,
) -> str:
    jpeg_bytes = encode_snapshot_jpeg(raw_bytes)
    if (
        not base_name
        or base_name in (".", "..")
        or "/" in base_name
        or "\\" in base_name
        or "\x00" in base_name
        or base_name != base_name.strip()
    ):
        msg = f"Refusing snapshot write outside snapshots root: {rel_dir}/{base_name}.jpg"
        raise ValueError(msg)

    first_rel = f"{rel_dir}/{base_name}.jpg"
    first_target = _resolve_verified_snapshot_target(
        export_dir,
        first_rel,
        allowed_suffixes=_JPEG_SNAPSHOT_SUFFIXES,
    )
    if first_target is None:
        msg = f"Refusing snapshot write outside snapshots root: {first_rel}"
        raise ValueError(msg)

    target_dir = first_target.parent
    target_dir.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        # Stage in target_dir so publishing is atomic on the same filesystem with no partial reads.
        with tempfile.NamedTemporaryFile(
            dir=target_dir,
            prefix=".snap_",
            suffix=".jpg.tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(jpeg_bytes)

        for suffix in range(1, _MAX_UNIQUE_FILENAME_ATTEMPTS + 1):
            if suffix == 1:
                rel_path = first_rel
                target_path: Path | None = first_target
            else:
                rel_path = f"{rel_dir}/{base_name}_{suffix}.jpg"
                target_path = _resolve_verified_snapshot_target(
                    export_dir,
                    rel_path,
                    allowed_suffixes=_JPEG_SNAPSHOT_SUFFIXES,
                )
            if target_path is None:
                msg = f"Refusing snapshot write outside snapshots root: {rel_path}"
                raise ValueError(msg)
            try:
                _publish_unique_temp_file(tmp_path, target_path)
                return rel_path
            except FileExistsError:
                continue
        msg = f"Exhausted unique snapshot filename attempts for {first_rel}"
        raise OSError(msg)
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)


TIMELAPSE_BUILD_TIMEOUT_SECONDS: Final[float] = 30.0
_TIMELAPSE_CACHE_COMMENT_PREFIX: Final[bytes] = b"kc-tl:v2:"
_MIN_GIF_FRAME_DURATION_MS: Final[int] = 20
_MAX_GIF_FRAME_DURATION_MS: Final[int] = 655_350
_GIF_TICK_MS: Final[int] = 10


@dataclass(frozen=True, slots=True)
class TimelapseFrameInput:
    """One candidate timelapse snapshot with optional capture timestamp and run day."""

    rel_path: str
    captured_at: datetime | None = None
    run_day: int | None = None


@dataclass(frozen=True, slots=True)
class PlannedTimelapseFrame:
    """One planned timelapse GIF frame paired with its display duration in milliseconds."""

    rel_path: str
    duration_ms: int


type TimelapseInput = str | TimelapseFrameInput


@dataclass(frozen=True, slots=True)
class _IndexedFrame:
    orig_idx: int
    item: TimelapseFrameInput
    day_index: int
    sort_ts: float | None


@dataclass(frozen=True, slots=True)
class _DayBucket:
    day_index: int
    items: tuple[_IndexedFrame, ...]


def _normalize_timelapse_input(raw: TimelapseInput) -> TimelapseFrameInput:
    """Normalize a bare relative path or structured input into ``TimelapseFrameInput``."""
    if isinstance(raw, TimelapseFrameInput):
        return TimelapseFrameInput(
            rel_path=raw.rel_path.strip(),
            captured_at=raw.captured_at,
            run_day=raw.run_day,
        )
    return TimelapseFrameInput(rel_path=raw.strip())


def _select_uniform_indices(total: int, count: int) -> list[int]:
    """Select ``count`` distinct ascending indices uniformly across ``range(total)``."""
    if count >= total:
        return list(range(total))
    if count == 1:
        return [total // 2]
    step = (total - 1) / float(count - 1)
    indices = [round(i * step) for i in range(count)]
    indices[0] = 0
    indices[-1] = total - 1
    return indices


def _select_along_axis(values: Sequence[float], count: int) -> list[int]:
    """Select ``count`` distinct indices evenly spaced along monotonic ``values``."""
    total = len(values)
    first_val = values[0]
    last_val = values[-1]
    if last_val <= first_val:
        return _select_uniform_indices(total, count)
    if count == 1:
        target = (first_val + last_val) / 2.0
        return [min(range(total), key=lambda idx: (abs(values[idx] - target), idx))]
    selected: set[int] = {0, total - 1}
    available = list(range(1, total - 1))
    for slot in range(1, count - 1):
        target = first_val + (last_val - first_val) * (slot / float(count - 1))
        best_idx = min(available, key=lambda idx: (abs(values[idx] - target), idx))
        selected.add(best_idx)
        available.remove(best_idx)
    return sorted(selected)


def _thin_day_frames(items: Sequence[_IndexedFrame], quota: int) -> list[_IndexedFrame]:
    """Select ``quota`` representative frames from one day's chronological shots."""
    if quota >= len(items):
        return list(items)
    timestamps: list[float] = []
    for entry in items:
        if entry.sort_ts is None:
            indices = _select_uniform_indices(len(items), quota)
            return [items[idx] for idx in indices]
        timestamps.append(entry.sort_ts)
    indices = _select_along_axis(timestamps, quota)
    return [items[idx] for idx in indices]


def _allocate_day_quotas(
    buckets: Sequence[_DayBucket],
    *,
    max_frames: int,
) -> list[int]:
    """Distribute ``max_frames`` across ``buckets`` (>= 1/day) via deterministic water-filling."""
    quotas = [1] * len(buckets)
    remaining = max_frames - len(buckets)
    level = 2
    while remaining > 0:
        eligible = [idx for idx, bucket in enumerate(buckets) if len(bucket.items) >= level]
        if remaining >= len(eligible):
            for idx in eligible:
                quotas[idx] = level
            remaining -= len(eligible)
        else:
            for pos in _select_uniform_indices(len(eligible), remaining):
                quotas[eligible[pos]] = level
            remaining = 0
        level += 1
    return quotas


def _split_day_durations_ms(frame_count: int, day_ms: int, *, span_days: int) -> list[int]:
    """Split ``day_ms`` across ``frame_count`` shots in 10 ms ticks, adding gap hold to last."""
    base = max(
        _MIN_GIF_FRAME_DURATION_MS,
        (day_ms // _GIF_TICK_MS // frame_count) * _GIF_TICK_MS,
    )
    durations = [min(_MAX_GIF_FRAME_DURATION_MS, base)] * frame_count
    remainder = max(0, day_ms - base * frame_count)
    durations[-1] = min(
        _MAX_GIF_FRAME_DURATION_MS,
        durations[-1] + remainder + (span_days - 1) * day_ms,
    )
    return durations


def _plan_timelapse_entries(
    frames: Sequence[TimelapseFrameInput],
    *,
    day_duration_ms: int = TIMELAPSE_FRAME_DURATION_MS,
    max_frames: int = MAX_TIMELAPSE_FRAMES,
    max_frames_per_day: int = TIMELAPSE_MAX_FRAMES_PER_DAY,
    max_gap_days: int = TIMELAPSE_MAX_GAP_DAYS,
    local_tz: tzinfo | None = None,
) -> list[tuple[TimelapseFrameInput, int]]:
    """Compute time-faithful ``(input, duration_ms)`` pairs bounded by ``max_frames``."""
    if not is_strict_int(day_duration_ms) or day_duration_ms <= 0:
        msg = "day_duration_ms must be a positive integer"
        raise ValueError(msg)
    if not is_strict_int(max_frames) or max_frames < 2:
        msg = "max_frames must be an integer >= 2"
        raise ValueError(msg)
    if not is_strict_int(max_frames_per_day) or max_frames_per_day <= 0:
        msg = "max_frames_per_day must be a positive integer"
        raise ValueError(msg)
    if not is_strict_int(max_gap_days) or max_gap_days <= 0:
        msg = "max_gap_days must be a positive integer"
        raise ValueError(msg)

    if len(frames) < 2:
        return []

    # Require a homogeneous day axis (all captured_at OR all positive run_day >= 1); otherwise
    # fall back cleanly to uniform index thinning so Gregorian ordinals never mix with run_day.
    use_captured_at = all(frame.captured_at is not None for frame in frames)
    use_run_day = not use_captured_at and all(
        is_strict_int(frame.run_day) and frame.run_day >= 1 for frame in frames
    )
    if not use_captured_at and not use_run_day:
        indices = _select_uniform_indices(len(frames), min(len(frames), max_frames))
        clamped_fallback_ms = min(_MAX_GIF_FRAME_DURATION_MS, day_duration_ms)
        return [(frames[idx], clamped_fallback_ms) for idx in indices]

    tz = local_tz or UTC
    grouped: dict[int, list[_IndexedFrame]] = {}
    for orig_idx, frame in enumerate(frames):
        if use_captured_at:
            assert frame.captured_at is not None
            utc_dt = ensure_utc(frame.captured_at)
            day_index = utc_dt.astimezone(tz).date().toordinal()
            sort_ts: float | None = utc_dt.timestamp()
        else:
            day_index = int(frame.run_day)  # type: ignore[arg-type]
            sort_ts = None
        grouped.setdefault(day_index, []).append(
            _IndexedFrame(orig_idx=orig_idx, item=frame, day_index=day_index, sort_ts=sort_ts)
        )

    buckets: list[_DayBucket] = []
    for day_index in sorted(grouped):
        day_entries = sorted(
            grouped[day_index],
            key=lambda entry: (
                entry.sort_ts is None,
                entry.sort_ts if entry.sort_ts is not None else 0.0,
                entry.orig_idx,
            ),
        )
        buckets.append(_DayBucket(day_index=day_index, items=tuple(day_entries)))

    day_ms = min(
        _MAX_GIF_FRAME_DURATION_MS,
        max(
            _MIN_GIF_FRAME_DURATION_MS,
            round(day_duration_ms / _GIF_TICK_MS) * _GIF_TICK_MS,
        ),
    )

    # Single-day edge case: preserve at least 2 frames so the GIF remains animated.
    if len(buckets) == 1:
        single_items = buckets[0].items
        quota = min(len(single_items), max(2, min(max_frames, max_frames_per_day)))
        kept = _thin_day_frames(single_items, quota)
        durations = _split_day_durations_ms(len(kept), day_ms, span_days=1)
        return [(entry.item, dur) for entry, dur in zip(kept, durations, strict=True)]

    kept_days: list[tuple[int, list[_IndexedFrame]]]
    if len(buckets) > max_frames:
        selected_day_indices = _select_along_axis(
            [float(bucket.day_index) for bucket in buckets],
            max_frames,
        )
        kept_days = [
            (buckets[pos].day_index, _thin_day_frames(buckets[pos].items, 1))
            for pos in selected_day_indices
        ]
    else:
        capped_total = sum(min(len(b.items), max_frames_per_day) for b in buckets)
        if capped_total > max_frames:
            quotas = _allocate_day_quotas(buckets, max_frames=max_frames)
        else:
            quotas = [min(len(b.items), max_frames_per_day) for b in buckets]
        kept_days = [
            (bucket.day_index, _thin_day_frames(bucket.items, quota))
            for bucket, quota in zip(buckets, quotas, strict=True)
        ]

    planned: list[tuple[TimelapseFrameInput, int]] = []
    last_day_pos = len(kept_days) - 1
    for pos, (day_index, day_frames) in enumerate(kept_days):
        if pos < last_day_pos:
            day_delta = max(1, kept_days[pos + 1][0] - day_index)
            span_days = min(day_delta, max_gap_days)
        else:
            span_days = 1
        durations = _split_day_durations_ms(len(day_frames), day_ms, span_days=span_days)
        planned.extend((entry.item, dur) for entry, dur in zip(day_frames, durations, strict=True))
    return planned


def plan_timelapse_frames(
    frames: Sequence[TimelapseFrameInput],
    *,
    day_duration_ms: int = TIMELAPSE_FRAME_DURATION_MS,
    max_frames: int = MAX_TIMELAPSE_FRAMES,
    max_frames_per_day: int = TIMELAPSE_MAX_FRAMES_PER_DAY,
    max_gap_days: int = TIMELAPSE_MAX_GAP_DAYS,
    local_tz: tzinfo | None = None,
) -> list[PlannedTimelapseFrame]:
    """Plan deterministic time-faithful timelapse frames and per-frame GIF durations."""
    return [
        PlannedTimelapseFrame(rel_path=item.rel_path, duration_ms=duration_ms)
        for item, duration_ms in _plan_timelapse_entries(
            frames,
            day_duration_ms=day_duration_ms,
            max_frames=max_frames,
            max_frames_per_day=max_frames_per_day,
            max_gap_days=max_gap_days,
            local_tz=local_tz,
        )
    ]


def _timelapse_cache_comment(
    planned_frames: Sequence[PlannedTimelapseFrame],
    *,
    max_width: int,
    max_frames: int,
) -> bytes:
    """Compute a compact GIF89a comment fingerprint over planned frames and dimensions."""
    digest = hashlib.sha256()
    digest.update(f"w={max_width};m={max_frames};".encode())
    for frame in planned_frames:
        digest.update(f"{frame.rel_path}\x1f{frame.duration_ms}\x1e".encode())
    return _TIMELAPSE_CACHE_COMMENT_PREFIX + digest.hexdigest()[:16].encode("ascii")


def _load_timelapse_frame(
    src: Path,
    *,
    target_size: tuple[int, int] | None,
    max_width: int,
) -> tuple[Image.Image, tuple[int, int]]:
    with _open_rgb_image(src) as rgb:
        resolved_size = target_size
        if resolved_size is None:
            w, h = rgb.size
            if w > max_width:
                scale = max_width / float(w)
                resolved_size = (max_width, max(1, round(h * scale)))
            else:
                resolved_size = (w, h)
        fitted = (
            rgb
            if rgb.size == resolved_size
            else ImageOps.fit(rgb, resolved_size, method=Image.Resampling.LANCZOS)
        )
        try:
            return fitted.convert("P", palette=Image.Palette.ADAPTIVE), resolved_size
        finally:
            if fitted is not rgb:
                fitted.close()


def _frames_visually_equal(first: Image.Image, second: Image.Image) -> bool:
    """Return True when Pillow's GIF encoder would coalesce ``second`` into ``first``."""
    if first.size != second.size:
        return False
    first_pal = bytes(first.palette.palette) if first.palette else b""
    second_pal = bytes(second.palette.palette) if second.palette else b""
    if first.mode == second.mode and first_pal == second_pal:
        return first.tobytes() == second.tobytes()
    first_rgba = first.convert("RGBA")
    try:
        second_rgba = second.convert("RGBA")
        try:
            return first_rgba.tobytes() == second_rgba.tobytes()
        finally:
            second_rgba.close()
    finally:
        first_rgba.close()


def _coalesce_clamped_gif_frames(
    frames: Sequence[Image.Image],
    frame_durations_ms: int | Sequence[int],
) -> tuple[list[Image.Image], list[int]]:
    """Clamp durations to GIF89a uint16 bounds and coalesce consecutive identical frames safely."""
    raw_durations = (
        [frame_durations_ms] * len(frames)
        if isinstance(frame_durations_ms, int)
        else list(frame_durations_ms)
    )
    clamped = [min(_MAX_GIF_FRAME_DURATION_MS, max(0, int(dur))) for dur in raw_durations]
    coalesced_frames: list[Image.Image] = []
    coalesced_durations: list[int] = []
    for frame, dur in zip(frames, clamped, strict=True):
        if coalesced_frames and _frames_visually_equal(coalesced_frames[-1], frame):
            coalesced_durations[-1] = min(
                _MAX_GIF_FRAME_DURATION_MS,
                coalesced_durations[-1] + dur,
            )
        else:
            coalesced_frames.append(frame)
            coalesced_durations.append(dur)
    return coalesced_frames, coalesced_durations


def _save_gif_atomically(
    target_path: Path,
    frames: Sequence[Image.Image],
    *,
    frame_durations_ms: int | Sequence[int],
    comment: bytes | None = None,
) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    # Stage in target_path.parent so os.replace is an atomic same-filesystem rename.
    with tempfile.NamedTemporaryFile(
        dir=target_path.parent,
        prefix=".timelapse_",
        suffix=".gif.tmp",
        delete=False,
    ) as tmp:
        tmp_path = Path(tmp.name)
    try:
        coalesced_frames, coalesced_durations = _coalesce_clamped_gif_frames(
            frames,
            frame_durations_ms,
        )
        duration: int | list[int] = (
            coalesced_durations[0] if len(coalesced_durations) == 1 else coalesced_durations
        )
        save_kwargs: dict[str, Any] = {
            "format": "GIF",
            "save_all": True,
            "append_images": list(coalesced_frames[1:]),
            "duration": duration,
            "loop": 0,
            "optimize": True,
        }
        if comment is not None:
            save_kwargs["comment"] = comment
        coalesced_frames[0].save(tmp_path, **save_kwargs)
        os.replace(tmp_path, target_path)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


def _validate_timelapse_build_params(
    *,
    max_width: int,
    frame_duration_ms: int,
    max_frames: int,
    max_frames_per_day: int,
    max_gap_days: int,
) -> None:
    """Validate positive integer parameters for ``build_timelapse_gif``."""
    if not is_strict_int(max_width) or max_width <= 0:
        msg = "max_width must be a positive integer"
        raise ValueError(msg)
    if not is_strict_int(frame_duration_ms) or frame_duration_ms <= 0:
        msg = "frame_duration_ms must be a positive integer"
        raise ValueError(msg)
    if not is_strict_int(max_frames) or max_frames < 2:
        msg = "max_frames must be an integer >= 2"
        raise ValueError(msg)
    if not is_strict_int(max_frames_per_day) or max_frames_per_day <= 0:
        msg = "max_frames_per_day must be a positive integer"
        raise ValueError(msg)
    if not is_strict_int(max_gap_days) or max_gap_days <= 0:
        msg = "max_gap_days must be a positive integer"
        raise ValueError(msg)


def build_timelapse_gif(
    export_dir: Path,
    snapshot_rel_paths: Sequence[TimelapseInput],
    output_rel_path: str,
    *,
    max_width: int = TIMELAPSE_MAX_WIDTH,
    frame_duration_ms: int = TIMELAPSE_FRAME_DURATION_MS,
    max_frames: int = MAX_TIMELAPSE_FRAMES,
    max_frames_per_day: int = TIMELAPSE_MAX_FRAMES_PER_DAY,
    max_gap_days: int = TIMELAPSE_MAX_GAP_DAYS,
    local_tz: tzinfo | None = None,
) -> str | None:
    """Build an animated timelapse GIF from ``>= 2`` chronological JPEG snapshots."""
    _validate_timelapse_build_params(
        max_width=max_width,
        frame_duration_ms=frame_duration_ms,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
        max_gap_days=max_gap_days,
    )

    target_path = _resolve_verified_snapshot_target(
        export_dir,
        output_rel_path,
        allowed_suffixes=_GIF_TIMELAPSE_SUFFIXES,
    )
    if target_path is None or target_path.is_dir():
        _LOGGER.warning("Refusing timelapse output path outside snapshots dir: %s", output_rel_path)
        return None

    verified_inputs: list[TimelapseFrameInput] = []
    path_by_rel: dict[str, Path] = {}
    for raw_item in snapshot_rel_paths:
        normalized = _normalize_timelapse_input(raw_item)
        src = _resolve_verified_snapshot_target(export_dir, normalized.rel_path)
        if src is None or not src.is_file():
            continue
        verified_inputs.append(normalized)
        path_by_rel[normalized.rel_path] = src

    if len(verified_inputs) < 2:
        return None

    planned_entries = _plan_timelapse_entries(
        verified_inputs,
        day_duration_ms=frame_duration_ms,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
        max_gap_days=max_gap_days,
        local_tz=local_tz,
    )
    pre_decode_plan = [
        PlannedTimelapseFrame(rel_path=item.rel_path, duration_ms=dur)
        for item, dur in planned_entries
    ]
    cache_comment = _timelapse_cache_comment(
        pre_decode_plan,
        max_width=max_width,
        max_frames=max_frames,
    )

    frames: list[Image.Image] = []
    frame_by_input_id: dict[int, Image.Image] = {}
    surviving_inputs: list[TimelapseFrameInput] = []
    surviving_durations: list[int] = []
    skipped_any = False
    target_size: tuple[int, int] | None = None

    try:
        for item, dur in planned_entries:
            src = path_by_rel[item.rel_path]
            try:
                frame, target_size = _load_timelapse_frame(
                    src,
                    target_size=target_size,
                    max_width=max_width,
                )
                frames.append(frame)
                frame_by_input_id[id(item)] = frame
                surviving_inputs.append(item)
                surviving_durations.append(dur)
            except Exception as err:  # noqa: BLE001 - skip corrupt frame so GIF still builds
                skipped_any = True
                _LOGGER.debug("Skipping unreadable snapshot %s for timelapse: %s", src, err)

        if len(frames) < 2:
            return None

        if skipped_any:
            replanned_entries = _plan_timelapse_entries(
                surviving_inputs,
                day_duration_ms=frame_duration_ms,
                max_frames=max_frames,
                max_frames_per_day=max_frames_per_day,
                max_gap_days=max_gap_days,
                local_tz=local_tz,
            )
            output_frames = [frame_by_input_id[id(item)] for item, _dur in replanned_entries]
            final_durations = [dur for _item, dur in replanned_entries]
        else:
            output_frames = frames
            final_durations = surviving_durations

        if len(output_frames) < 2:
            return None

        _save_gif_atomically(
            target_path,
            output_frames,
            frame_durations_ms=final_durations,
            comment=cache_comment,
        )
        return output_rel_path.strip()
    finally:
        for frame in frames:
            frame.close()


CAMERA_FETCH_TIMEOUT_SECONDS: Final[float] = 10.0


async def async_fetch_camera_bytes(hass: HomeAssistant, entity_id: str) -> bytes | None:
    """Fetch raw image bytes from a Home Assistant ``camera.*`` or ``image.*`` entity."""
    try:
        if entity_id.startswith("image."):
            from homeassistant.components import image as image_comp

            img = await asyncio.wait_for(
                image_comp.async_get_image(hass, entity_id),
                timeout=CAMERA_FETCH_TIMEOUT_SECONDS,
            )
            return bytes(img.content) if img is not None and img.content else None
        if entity_id.startswith("camera."):
            from homeassistant.components import camera as camera_comp

            cam_img = await asyncio.wait_for(
                camera_comp.async_get_image(hass, entity_id),
                timeout=CAMERA_FETCH_TIMEOUT_SECONDS,
            )
            return bytes(cam_img.content) if cam_img is not None and cam_img.content else None
    except Exception as err:  # noqa: BLE001 - camera integrations raise arbitrary fetch errors
        _LOGGER.warning("Failed to fetch snapshot from %s: %s", entity_id, err)
        return None
    return None


async def _async_write_run_jpeg(
    hass: HomeAssistant,
    *,
    raw_bytes: bytes,
    growbox_name: str,
    run_id: str,
    run_day: int,
    now_utc: datetime,
    filename_suffix: str,
    log_label: str,
) -> str | None:
    """Encode ``raw_bytes`` to JPEG and write it uniquely into the run's snapshot folder."""
    safe_day = run_day if is_strict_int(run_day) and run_day >= 1 else 1
    stamp = ensure_utc(now_utc).strftime("%Y%m%d_%H%M%S")
    base_name = f"day{safe_day:03d}_{stamp}{filename_suffix}"
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    rel_dir = _run_snapshots_rel_dir(growbox_name, run_id)
    try:
        return await hass.async_add_executor_job(
            _encode_and_write_unique_jpeg,
            raw_bytes,
            export_dir,
            rel_dir,
            base_name,
        )
    except Exception as err:  # noqa: BLE001 - image decode or disk I/O must degrade cleanly
        _LOGGER.warning("Failed to encode/save %s: %s", log_label, err)
        return None


async def async_capture_run_snapshot(
    hass: HomeAssistant,
    *,
    camera_entity_id: str,
    growbox_name: str,
    run_id: str,
    run_day: int,
    now_utc: datetime,
    slot_key: str | None = None,
    camera_label: str | None = None,
    include_camera_slug_in_filename: bool = False,
    exclude_from_timelapse: bool = False,
) -> JournalMedia | None:
    """Capture a JPEG snapshot from ``camera_entity_id`` and save it under exports."""
    raw_bytes = await async_fetch_camera_bytes(hass, camera_entity_id)
    if not raw_bytes:
        return None

    rel_path = await _async_write_run_jpeg(
        hass,
        raw_bytes=raw_bytes,
        growbox_name=growbox_name,
        run_id=run_id,
        run_day=run_day,
        now_utc=now_utc,
        filename_suffix=f"_{camera_slug(camera_entity_id)}"
        if include_camera_slug_in_filename
        else "",
        log_label=f"JPEG snapshot from {camera_entity_id}",
    )
    if rel_path is None:
        return None

    return JournalMedia(
        file_path=rel_path,
        captured_at=now_utc,
        source="camera",
        camera_id=camera_entity_id,
        camera_label=camera_label,
        slot_key=slot_key,
        exclude_from_timelapse=exclude_from_timelapse,
    )


async def async_save_uploaded_journal_photo(
    hass: HomeAssistant,
    *,
    raw_bytes: bytes,
    growbox_name: str,
    run_id: str,
    run_day: int,
    now_utc: datetime,
) -> JournalMedia | None:
    """Persist an opt-in user-uploaded photo as an EXIF-normalized JPEG in the run snapshot folder."""
    if not raw_bytes:
        return None
    rel_path = await _async_write_run_jpeg(
        hass,
        raw_bytes=raw_bytes,
        growbox_name=growbox_name,
        run_id=run_id,
        run_day=run_day,
        now_utc=now_utc,
        filename_suffix="_upload",
        log_label="uploaded journal photo",
    )
    if rel_path is None:
        return None

    return JournalMedia(
        file_path=rel_path,
        captured_at=now_utc,
        source="upload",
        camera_id=None,
        camera_label=None,
        slot_key="journal_upload",
        # Close-up user uploads (leaves/trichomes) must not disrupt fixed-angle tent timelapses.
        exclude_from_timelapse=True,
    )


async def async_generate_run_timelapse(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    snapshot_rel_paths: Sequence[TimelapseInput],
    output_rel_path: str | None = None,
) -> str | None:
    """Generate (or refresh) a run's timelapse GIF in the executor and return its relative path."""
    if len(snapshot_rel_paths) < 2:
        return None
    output_rel = output_rel_path or timelapse_rel_path_for_run(growbox_name, run_id)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    local_tz = dt_util.get_default_time_zone()
    return await hass.async_add_executor_job(
        partial(
            build_timelapse_gif,
            export_dir,
            tuple(snapshot_rel_paths),
            output_rel,
            local_tz=local_tz,
        )
    )


async def async_generate_run_timelapses_by_camera(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    camera_groups: Sequence[tuple[str | None, bool, Sequence[TimelapseInput]]],
    existing_map: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Generate per-camera timelapse GIFs for all camera groups with >= 2 eligible paths."""
    tl_map: dict[str, str] = dict(existing_map or {})
    for cam_id, is_primary, rel_paths in camera_groups:
        if len(rel_paths) < 2:
            continue
        out_rel = timelapse_rel_path_for_run(
            growbox_name,
            run_id,
            camera_id=cam_id,
            is_primary=is_primary,
        )
        try:
            timelapse_rel = await async_generate_run_timelapse(
                hass,
                growbox_name=growbox_name,
                run_id=run_id,
                snapshot_rel_paths=rel_paths,
                output_rel_path=out_rel,
            )
        except Exception as err:  # noqa: BLE001 - isolate per-camera timelapse failures
            _LOGGER.warning("Timelapse GIF generation failed for %s: %s", run_id, err)
            timelapse_rel = None
        if timelapse_rel is not None:
            tl_map[cam_id or "primary"] = timelapse_rel
    return tl_map


def is_timelapse_fresh(
    export_dir: Path,
    output_rel_path: str,
    snapshot_rel_paths: Sequence[TimelapseInput],
    *,
    frame_duration_ms: int = TIMELAPSE_FRAME_DURATION_MS,
    max_frames: int = MAX_TIMELAPSE_FRAMES,
    max_frames_per_day: int = TIMELAPSE_MAX_FRAMES_PER_DAY,
    max_gap_days: int = TIMELAPSE_MAX_GAP_DAYS,
    max_width: int = TIMELAPSE_MAX_WIDTH,
    local_tz: tzinfo | None = None,
) -> bool:
    """Return True when ``output_rel_path`` exists, is fresh, and matches the planned cache key."""
    target = _resolve_verified_snapshot_target(
        export_dir,
        output_rel_path,
        allowed_suffixes=_GIF_TIMELAPSE_SUFFIXES,
    )
    if target is None or not target.is_file():
        return False
    try:
        tl_stat = target.stat()
    except OSError:
        return False
    if tl_stat.st_size <= 0:
        return False
    tl_mtime_ns = tl_stat.st_mtime_ns

    has_structured = any(isinstance(item, TimelapseFrameInput) for item in snapshot_rel_paths)
    verified_inputs: list[TimelapseFrameInput] = []
    newest_snap_ns = -1
    for raw_item in snapshot_rel_paths:
        normalized = _normalize_timelapse_input(raw_item)
        src = _resolve_verified_snapshot_target(export_dir, normalized.rel_path)
        if src is None or not src.is_file():
            continue
        try:
            snap_ns = src.stat().st_mtime_ns
        except OSError:
            continue
        verified_inputs.append(normalized)
        if snap_ns > newest_snap_ns:
            newest_snap_ns = snap_ns

    if len(verified_inputs) < 2 or tl_mtime_ns < newest_snap_ns:
        return False

    if not has_structured:
        return True

    planned = plan_timelapse_frames(
        verified_inputs,
        day_duration_ms=frame_duration_ms,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
        max_gap_days=max_gap_days,
        local_tz=local_tz,
    )
    expected_comment = _timelapse_cache_comment(
        planned,
        max_width=max_width,
        max_frames=max_frames,
    )
    try:
        with Image.open(target) as gif:
            raw_comment = gif.info.get("comment")
    except OSError:
        return False
    return bool(raw_comment == expected_comment)


def ensure_run_timelapse_sync(
    export_dir: Path,
    snapshot_rel_paths: Sequence[TimelapseInput],
    output_rel_path: str,
    *,
    max_width: int = TIMELAPSE_MAX_WIDTH,
    frame_duration_ms: int = TIMELAPSE_FRAME_DURATION_MS,
    max_frames: int = MAX_TIMELAPSE_FRAMES,
    max_frames_per_day: int = TIMELAPSE_MAX_FRAMES_PER_DAY,
    max_gap_days: int = TIMELAPSE_MAX_GAP_DAYS,
    local_tz: tzinfo | None = None,
) -> tuple[str | None, bool]:
    """Return ``(rel_path, rebuilt)``, reusing a fresh cached GIF or rebuilding when missing/stale."""
    if len(snapshot_rel_paths) < 2:
        return None, False
    if is_timelapse_fresh(
        export_dir,
        output_rel_path,
        snapshot_rel_paths,
        frame_duration_ms=frame_duration_ms,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
        max_gap_days=max_gap_days,
        max_width=max_width,
        local_tz=local_tz,
    ):
        return output_rel_path.strip(), False
    built = build_timelapse_gif(
        export_dir,
        snapshot_rel_paths,
        output_rel_path,
        max_width=max_width,
        frame_duration_ms=frame_duration_ms,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
        max_gap_days=max_gap_days,
        local_tz=local_tz,
    )
    return built, built is not None


async def async_ensure_run_timelapse(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    snapshot_rel_paths: Sequence[TimelapseInput],
    output_rel_path: str | None = None,
    timeout_seconds: float = TIMELAPSE_BUILD_TIMEOUT_SECONDS,
) -> tuple[str | None, bool]:
    """Ensure a fresh timelapse GIF exists on disk, bounded by an executor timeout."""
    if len(snapshot_rel_paths) < 2:
        return None, False
    output_rel = output_rel_path or timelapse_rel_path_for_run(growbox_name, run_id)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    local_tz = dt_util.get_default_time_zone()
    safe_timeout = (
        float(timeout_seconds)
        if is_finite_number(timeout_seconds) and timeout_seconds > 0.0
        else TIMELAPSE_BUILD_TIMEOUT_SECONDS
    )
    try:
        return await asyncio.wait_for(
            hass.async_add_executor_job(
                partial(
                    ensure_run_timelapse_sync,
                    export_dir,
                    tuple(snapshot_rel_paths),
                    output_rel,
                    local_tz=local_tz,
                )
            ),
            timeout=safe_timeout,
        )
    except TimeoutError:
        _LOGGER.warning(
            "Timed out generating timelapse GIF for %s after %.1fs", run_id, safe_timeout
        )
        return None, False
    except Exception as err:  # noqa: BLE001 - on-demand timelapse is best-effort only
        _LOGGER.warning("On-demand timelapse GIF generation failed for %s: %s", run_id, err)
        return None, False


@dataclass(frozen=True, slots=True)
class ProjectedRunMedia:
    """Flattened view of one media attachment paired with its owning journal entry's context."""

    entry_id: str
    file_path: str
    captured_at: datetime
    run_day: int
    phase: str
    phase_day: int
    source: str
    camera_id: str | None
    camera_label: str | None
    slot_key: str | None
    exclude_from_timelapse: bool
    starred: bool
    text: str
    tags: tuple[str, ...]
    canopy_temp_c: float | None
    canopy_rh_pct: float | None
    leaf_vpd_kpa: float | None


@dataclass(frozen=True, slots=True)
class CameraMediaBucket:
    """Chronological camera media grouped for one camera (configured or historical)."""

    camera_id: str | None
    label: str | None
    slug: str
    is_primary: bool
    media: tuple[ProjectedRunMedia, ...]


def iter_run_media(
    journal: Sequence[RunJournalEntry],
) -> list[ProjectedRunMedia]:
    """Return every ``ProjectedRunMedia`` item across ``journal`` in chronological entry order."""
    items: list[ProjectedRunMedia] = []
    for entry in journal:
        for m in entry.media:
            items.append(
                ProjectedRunMedia(
                    entry_id=entry.entry_id,
                    file_path=m.file_path,
                    captured_at=m.captured_at,
                    run_day=entry.run_day,
                    phase=entry.phase,
                    phase_day=entry.phase_day,
                    source=m.source,
                    camera_id=m.camera_id,
                    camera_label=m.camera_label,
                    slot_key=m.slot_key,
                    exclude_from_timelapse=m.exclude_from_timelapse,
                    starred=entry.starred,
                    text=entry.title or entry.content,
                    tags=entry.tags,
                    canopy_temp_c=entry.canopy_temp_c,
                    canopy_rh_pct=entry.canopy_rh_pct,
                    leaf_vpd_kpa=entry.leaf_vpd_kpa,
                )
            )
    return items


def _canonical_media_rank(item: ProjectedRunMedia) -> tuple[bool, bool, bool]:
    """Preference key for choosing one canonical owning entry for a shared ``file_path``.

    Prefer a starred entry, then an entry with caption text (title or content), then an entry
    with custom/non-bare-snapshot tags. Ties keep the earliest entry in journal order.
    """
    has_custom_tags = bool(item.tags) and item.tags != (JOURNAL_TAG_SNAPSHOT,)
    return (item.starred, bool(item.text.strip()), has_custom_tags)


def unique_run_media(
    journal: Sequence[RunJournalEntry],
    *,
    camera_only: bool = False,
) -> list[ProjectedRunMedia]:
    """Return deduplicated (by ``file_path``) chronological media projected from ``journal``.

    When multiple journal entries reference the same ``file_path``, all entry-scoped
    fields (``entry_id``, ``starred``, ``text``, ``tags``, ``run_day``, ``phase``,
    ``phase_day``, climate) are sourced consistently from a single canonical entry.
    ``exclude_from_timelapse`` is OR-ed across references as defense-in-depth.
    """
    by_path: dict[str, ProjectedRunMedia] = {}
    excluded_paths: set[str] = set()
    for item in iter_run_media(journal):
        if camera_only and item.source != "camera":
            continue
        if item.exclude_from_timelapse:
            excluded_paths.add(item.file_path)
        existing = by_path.get(item.file_path)
        if existing is None or _canonical_media_rank(item) > _canonical_media_rank(existing):
            by_path[item.file_path] = item

    resolved: list[ProjectedRunMedia] = []
    for path, item in by_path.items():
        if path in excluded_paths and not item.exclude_from_timelapse:
            resolved.append(replace(item, exclude_from_timelapse=True))
        else:
            resolved.append(item)
    return sorted(resolved, key=lambda m: (ensure_utc(m.captured_at), m.file_path))


def filter_timelapse_frames(
    media_items: Sequence[ProjectedRunMedia],
    *,
    camera_id: str | None = None,
    primary_camera_id: str | None = None,
) -> list[TimelapseFrameInput]:
    """Return non-excluded camera timelapse frame inputs (optionally filtered per camera)."""
    excluded = {
        rec.file_path for rec in media_items if rec.exclude_from_timelapse and rec.file_path
    }
    frames: list[TimelapseFrameInput] = []
    seen: set[str] = set()
    for rec in media_items:
        if rec.source != "camera" or not rec.file_path or rec.file_path in excluded:
            continue
        if rec.file_path in seen:
            continue
        if camera_id is not None:
            matches = rec.camera_id == camera_id or (
                camera_id == primary_camera_id and rec.camera_id is None
            )
            if not matches:
                continue
        seen.add(rec.file_path)
        frames.append(
            TimelapseFrameInput(
                rel_path=rec.file_path,
                captured_at=rec.captured_at,
                run_day=rec.run_day,
            )
        )
    return frames


def filter_timelapse_media(
    media_items: Sequence[ProjectedRunMedia],
    *,
    camera_id: str | None = None,
    primary_camera_id: str | None = None,
) -> list[str]:
    """Return non-excluded camera media paths for timelapse generation (optionally per camera)."""
    return [
        frame.rel_path
        for frame in filter_timelapse_frames(
            media_items,
            camera_id=camera_id,
            primary_camera_id=primary_camera_id,
        )
    ]


def _iter_ordered_camera_groups[ItemT](
    grouped: dict[str | None, list[ItemT]],
    *,
    configured_cameras: Sequence[ConfiguredCamera],
    include_empty_configured: bool,
) -> Iterator[tuple[str | None, bool, str, list[ItemT]]]:
    """Yield ``(camera_id, is_primary, slug, items)`` with configured cameras first."""
    seen_primary = False
    for cam in configured_cameras:
        items = grouped.pop(cam.entity_id, [])
        if include_empty_configured or items:
            yield cam.entity_id, cam.is_primary, cam.slug, items
        if cam.is_primary:
            seen_primary = True
    for key, items in grouped.items():
        if not items:
            continue
        is_primary = not seen_primary
        seen_primary = True
        yield key, is_primary, (camera_slug(key) if key is not None else "primary"), items


def group_media_by_camera(
    journal: Sequence[RunJournalEntry],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
    precomputed_media: Sequence[ProjectedRunMedia] | None = None,
) -> list[CameraMediaBucket]:
    """Group camera-sourced media deterministically by camera, keeping primary first.

    Legacy snapshots without ``camera_id`` fold into the primary configured camera
    (or form a standalone primary bucket when no cameras are configured).
    """
    primary_cam = configured_cameras[0] if configured_cameras else None
    grouped: dict[str | None, list[ProjectedRunMedia]] = {}
    labels_by_id: dict[str | None, str | None] = {}

    for cam in configured_cameras:
        grouped[cam.entity_id] = []
        labels_by_id[cam.entity_id] = cam.label

    camera_media = (
        (rec for rec in precomputed_media if rec.source == "camera")
        if precomputed_media is not None
        else unique_run_media(journal, camera_only=True)
    )
    for rec in camera_media:
        key = rec.camera_id
        if key is None and primary_cam is not None:
            key = primary_cam.entity_id
        if key not in grouped:
            grouped[key] = []
            labels_by_id[key] = rec.camera_label
        elif labels_by_id.get(key) is None and rec.camera_label is not None:
            labels_by_id[key] = rec.camera_label
        grouped[key].append(rec)

    return [
        CameraMediaBucket(
            camera_id=cam_id,
            label=labels_by_id.get(cam_id),
            slug=slug,
            is_primary=is_primary,
            media=tuple(recs),
        )
        for cam_id, is_primary, slug, recs in _iter_ordered_camera_groups(
            grouped,
            configured_cameras=configured_cameras,
            include_empty_configured=True,
        )
    ]


def group_snapshot_frames_by_camera(
    snaps: Sequence[Mapping[str, object]],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str | None, bool, list[TimelapseFrameInput]]]:
    """Group non-excluded exported camera snapshots as frame inputs per camera (primary first)."""
    primary_id = configured_cameras[0].entity_id if configured_cameras else None
    excluded_paths = {
        fp
        for snap in snaps
        if snap.get("exclude_from_timelapse") and (fp := opt_str(snap.get("file_path"))) is not None
    }
    grouped: dict[str | None, list[TimelapseFrameInput]] = {
        cam.entity_id: [] for cam in configured_cameras
    }
    seen: set[str] = set()
    for snap in snaps:
        raw_source = snap.get("source")
        if raw_source is not None and raw_source != "camera":
            continue
        fp = opt_str(snap.get("file_path"))
        if fp is None or fp in excluded_paths or fp in seen:
            continue
        seen.add(fp)
        cam_key = opt_str(snap.get("camera_id")) or primary_id
        raw_cap = snap.get("captured_at")
        captured_at = ensure_utc(raw_cap) if isinstance(raw_cap, datetime) else iso_to_dt(raw_cap)
        raw_day = snap.get("run_day")
        run_day = int(raw_day) if is_strict_int(raw_day) and raw_day >= 1 else None
        grouped.setdefault(cam_key, []).append(
            TimelapseFrameInput(rel_path=fp, captured_at=captured_at, run_day=run_day)
        )

    return [
        (cam_id, is_primary, frames)
        for cam_id, is_primary, _slug, frames in _iter_ordered_camera_groups(
            grouped,
            configured_cameras=configured_cameras,
            include_empty_configured=False,
        )
    ]


def group_snapshot_paths_by_camera(
    snaps: Sequence[Mapping[str, object]],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str | None, bool, list[str]]]:
    """Group non-excluded exported camera snapshot paths per camera (primary camera first)."""
    return [
        (cam_id, is_primary, [frame.rel_path for frame in frames])
        for cam_id, is_primary, frames in group_snapshot_frames_by_camera(
            snaps,
            configured_cameras=configured_cameras,
        )
    ]


def timelapse_rel_path_for_run(
    growbox_name: str,
    run_id: str,
    *,
    camera_id: str | None = None,
    is_primary: bool = True,
) -> str:
    """Return canonical relative export path for a run's timelapse GIF (per camera)."""
    rel_dir = _run_snapshots_rel_dir(growbox_name, run_id)
    if is_primary or camera_id is None:
        return f"{rel_dir}/timelapse.gif"
    return f"{rel_dir}/timelapse_{camera_slug(camera_id)}.gif"


def _has_symlink_component(root: Path, rel: PurePosixPath) -> bool:
    """Return True if any path segment under ``root`` along ``rel`` is a symlink."""
    current = root
    for part in rel.parts:
        current = current / part
        if current.is_symlink():
            return True
    return False


def _resolve_verified_snapshot_target(
    export_dir: Path,
    rel_path: str,
    *,
    allowed_suffixes: frozenset[str] = _DELETABLE_SNAPSHOT_SUFFIXES,
) -> Path | None:
    # Defense-in-depth containment: restrict media I/O to non-symlink paths inside snapshots root.
    if not rel_path or "\x00" in rel_path or "\\" in rel_path:
        return None
    stripped = rel_path.strip()
    if any(part in ("", ".", "..") for part in stripped.split("/")):
        return None
    pure = PurePosixPath(stripped)
    if pure.suffix.lower() not in allowed_suffixes:
        return None
    base_dir = export_dir.resolve()
    snapshots_root = base_dir / SNAPSHOTS_SUBDIR_NAME
    if _has_symlink_component(base_dir, pure):
        return None
    target = (base_dir / pure.as_posix()).resolve()
    if not target.is_relative_to(snapshots_root):
        return None
    return target


def delete_snapshot_file_safe(export_dir: Path, rel_path: str) -> bool:
    """Safely delete a JPEG/GIF strictly inside ``export_dir/snapshots``."""
    target = _resolve_verified_snapshot_target(export_dir, rel_path)
    if target is None or not target.is_file():
        return False
    try:
        target.unlink()
    except OSError as err:
        _LOGGER.warning("Failed to delete snapshot file %s: %s", target, err)
        return False
    return True


def _snapshot_file_exists_safe(export_dir: Path, rel_path: str) -> bool:
    target = _resolve_verified_snapshot_target(export_dir, rel_path)
    return target is not None and target.is_file()


def unreferenced_media_paths(
    candidate_paths: Sequence[str],
    remaining_journal: Sequence[RunJournalEntry],
) -> list[str]:
    """Return file paths from ``candidate_paths`` not referenced by any remaining journal entry."""
    if not candidate_paths:
        return []
    referenced = {m.file_path for entry in remaining_journal for m in entry.media}
    result: list[str] = []
    seen: set[str] = set()
    for path in candidate_paths:
        if path and path not in referenced and path not in seen:
            seen.add(path)
            result.append(path)
    return result


def unreferenced_state_media_paths(
    candidate_paths: Sequence[str],
    state: StoredGrowboxState,
) -> list[str]:
    """Return paths from ``candidate_paths`` unreferenced across active and all archived runs."""
    if not candidate_paths:
        return []
    remaining: list[RunJournalEntry] = list(state.current_run_journal)
    for archived in state.run_history:
        remaining.extend(archived.journal)
    return unreferenced_media_paths(candidate_paths, remaining)


def unreferenced_state_evicted_paths(
    evicted: Sequence[RunJournalEntry],
    state: StoredGrowboxState,
) -> list[str]:
    """Return paths from ``evicted`` unreferenced across the active run and all archived runs."""
    if not evicted:
        return []
    candidates = [m.file_path for entry in evicted for m in entry.media]
    return unreferenced_state_media_paths(candidates, state)


async def async_delete_snapshot_file(hass: HomeAssistant, rel_path: str) -> bool:
    """Delete a snapshot JPEG or timelapse GIF safely in the executor."""
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    return await hass.async_add_executor_job(delete_snapshot_file_safe, export_dir, rel_path)


async def async_snapshot_file_exists(hass: HomeAssistant, rel_path: str) -> bool:
    """Check whether a verified snapshot or timelapse exists on disk."""
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    return await hass.async_add_executor_job(_snapshot_file_exists_safe, export_dir, rel_path)
