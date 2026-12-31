"""Time-faithful timelapse frame planning, freshness checks, and animated GIF generation."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import tempfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, tzinfo
from functools import partial
from pathlib import Path
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from PIL import Image, ImageOps

from ...coercion import ensure_utc, is_finite_number, is_strict_int
from ...const import (
    EXPORT_DIR_NAME,
    MAX_TIMELAPSE_FRAMES,
    TIMELAPSE_FRAME_DURATION_MS,
    TIMELAPSE_MAX_FRAMES_PER_DAY,
    TIMELAPSE_MAX_GAP_DAYS,
    TIMELAPSE_MAX_WIDTH,
)
from .io import (
    _GIF_TIMELAPSE_SUFFIXES,
    _open_rgb_image,
    _resolve_verified_snapshot_target,
    timelapse_rel_path_for_run,
)

__all__ = [
    "TIMELAPSE_BUILD_TIMEOUT_SECONDS",
    "PlannedTimelapseFrame",
    "TimelapseFrameInput",
    "TimelapseInput",
    "_save_gif_atomically",
    "async_ensure_run_timelapse",
    "async_generate_run_timelapse",
    "async_generate_run_timelapses_by_camera",
    "build_timelapse_gif",
    "ensure_run_timelapse_sync",
    "is_timelapse_fresh",
    "plan_timelapse_frames",
]

_LOGGER: Final = logging.getLogger(__name__)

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


def _validate_timelapse_plan_params(
    *,
    day_duration_ms: int,
    max_frames: int,
    max_frames_per_day: int,
    max_gap_days: int,
    duration_name: str = "day_duration_ms",
) -> None:
    """Validate positive integer parameters for timelapse planning and generation."""
    if not is_strict_int(day_duration_ms) or day_duration_ms <= 0:
        msg = f"{duration_name} must be a positive integer"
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


def _group_frames_by_day(
    frames: Sequence[TimelapseFrameInput],
    *,
    use_captured_at: bool,
    local_tz: tzinfo | None,
) -> list[_DayBucket]:
    """Group homogeneous ``frames`` into sorted per-day buckets."""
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
    return buckets


def _select_kept_day_frames(
    buckets: Sequence[_DayBucket],
    *,
    max_frames: int,
    max_frames_per_day: int,
) -> list[tuple[int, list[_IndexedFrame]]]:
    """Select representative frames per day within ``max_frames`` and ``max_frames_per_day``."""
    if len(buckets) > max_frames:
        selected_day_indices = _select_along_axis(
            [float(bucket.day_index) for bucket in buckets],
            max_frames,
        )
        return [
            (buckets[pos].day_index, _thin_day_frames(buckets[pos].items, 1))
            for pos in selected_day_indices
        ]
    capped_total = sum(min(len(b.items), max_frames_per_day) for b in buckets)
    if capped_total > max_frames:
        quotas = _allocate_day_quotas(buckets, max_frames=max_frames)
    else:
        quotas = [min(len(b.items), max_frames_per_day) for b in buckets]
    return [
        (bucket.day_index, _thin_day_frames(bucket.items, quota))
        for bucket, quota in zip(buckets, quotas, strict=True)
    ]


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
    _validate_timelapse_plan_params(
        day_duration_ms=day_duration_ms,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
        max_gap_days=max_gap_days,
    )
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

    buckets = _group_frames_by_day(frames, use_captured_at=use_captured_at, local_tz=local_tz)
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

    kept_days = _select_kept_day_frames(
        buckets,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
    )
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
    _validate_timelapse_plan_params(
        day_duration_ms=frame_duration_ms,
        max_frames=max_frames,
        max_frames_per_day=max_frames_per_day,
        max_gap_days=max_gap_days,
        duration_name="frame_duration_ms",
    )


def _verify_snapshot_inputs(
    export_dir: Path,
    snapshot_rel_paths: Sequence[TimelapseInput],
) -> tuple[list[TimelapseFrameInput], dict[str, Path]]:
    """Normalize and filter candidate snapshot inputs to existing verified files."""
    verified_inputs: list[TimelapseFrameInput] = []
    path_by_rel: dict[str, Path] = {}
    for raw_item in snapshot_rel_paths:
        normalized = _normalize_timelapse_input(raw_item)
        src = _resolve_verified_snapshot_target(export_dir, normalized.rel_path)
        if src is None or not src.is_file():
            continue
        verified_inputs.append(normalized)
        path_by_rel[normalized.rel_path] = src
    return verified_inputs, path_by_rel


def _decode_planned_frames(
    frames: list[Image.Image],
    planned_entries: Sequence[tuple[TimelapseFrameInput, int]],
    path_by_rel: Mapping[str, Path],
    *,
    max_width: int,
) -> tuple[dict[int, Image.Image], list[TimelapseFrameInput], list[int], bool]:
    """Decode planned snapshots into ``frames``, skipping corrupt images cleanly."""
    frame_by_input_id: dict[int, Image.Image] = {}
    surviving_inputs: list[TimelapseFrameInput] = []
    surviving_durations: list[int] = []
    skipped_any = False
    target_size: tuple[int, int] | None = None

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

    return frame_by_input_id, surviving_inputs, surviving_durations, skipped_any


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

    verified_inputs, path_by_rel = _verify_snapshot_inputs(export_dir, snapshot_rel_paths)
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
    try:
        (
            frame_by_input_id,
            surviving_inputs,
            surviving_durations,
            skipped_any,
        ) = _decode_planned_frames(frames, planned_entries, path_by_rel, max_width=max_width)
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


async def async_generate_run_timelapse(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    snapshot_rel_paths: Sequence[TimelapseInput],
    output_rel_path: str | None = None,
) -> str | None:
    """Generate (or refresh) a run's timelapse GIF in the executor and return its relative path."""
    from . import build_timelapse_gif as build_gif

    if len(snapshot_rel_paths) < 2:
        return None
    output_rel = output_rel_path or timelapse_rel_path_for_run(growbox_name, run_id)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    local_tz = dt_util.get_default_time_zone()
    return await hass.async_add_executor_job(
        partial(
            build_gif,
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
    from . import async_generate_run_timelapse as generate_timelapse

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
            timelapse_rel = await generate_timelapse(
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
    from . import build_timelapse_gif as build_gif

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
    built = build_gif(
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
    from . import ensure_run_timelapse_sync as ensure_sync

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
                    ensure_sync,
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
