"""Camera JPEG snapshot capture, lights-on scheduling, and timelapse GIF generation."""

from __future__ import annotations

import asyncio
import io
import logging
import os
import tempfile
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path, PurePosixPath
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import slugify
from PIL import Image, ImageOps

from ..cameras import ConfiguredCamera, camera_slug
from ..const import (
    EXPORT_DIR_NAME,
    JOURNAL_TAG_SNAPSHOT,
    SNAPSHOT_JPEG_QUALITY,
    SNAPSHOTS_SUBDIR_NAME,
    TIMELAPSE_FRAME_DURATION_MS,
    TIMELAPSE_MAX_WIDTH,
)
from ..engine.models import GrowthPhase
from ..engine.photoperiod import PhotoperiodWindow, time_to_minutes
from ..persistence import JournalMedia, RunJournalEntry, StoredGrowboxState

_LOGGER = logging.getLogger(__name__)


def _resolve_cycle_slot_date(
    *,
    photoperiod: PhotoperiodWindow,
    local_time: time,
    local_date: str,
    local_dt: datetime | None,
) -> str:
    """Return the DST-safe local start date of the active lights-on cycle."""
    if photoperiod.cycle_start_date is not None:
        return photoperiod.cycle_start_date
    # Subtract in UTC so overnight cycles crossing DST keep a single cycle start date.
    if local_dt is not None and local_dt.tzinfo is not None and local_dt.utcoffset() is not None:
        cycle_start_utc = local_dt.astimezone(UTC) - timedelta(
            minutes=photoperiod.minutes_into_period
        )
        return cycle_start_utc.astimezone(local_dt.tzinfo).date().isoformat()
    if time_to_minutes(local_time) < photoperiod.minutes_into_period:
        return (date.fromisoformat(local_date) - timedelta(days=1)).isoformat()
    return local_date


def _select_24h_snapshot_slot(
    *,
    snapshots_per_day: int,
    local_time: time,
    local_date: str,
    captured: set[str],
) -> str | None:
    # 24h lighting has no sunrise/sunset anchor; use fixed local clock windows (noon/9h/6h).
    cur_m = time_to_minutes(local_time)
    if snapshots_per_day == 1:
        key = f"{local_date}:solar_noon"
        return key if cur_m >= 720.0 and key not in captured else None
    if snapshots_per_day >= 4:
        windows_24: tuple[tuple[str, float, float], ...] = (
            ("slot_1", 0.0, 360.0),
            ("slot_2", 360.0, 720.0),
            ("slot_3", 720.0, 1080.0),
            ("slot_4", 1080.0, 1440.0),
        )
        for name, start_m, end_m in windows_24:
            key = f"{local_date}:{name}"
            if start_m <= cur_m < end_m and key not in captured:
                return key
        return None
    morning_key = f"{local_date}:morning"
    afternoon_key = f"{local_date}:afternoon"
    if 540.0 <= cur_m < 1080.0 and morning_key not in captured:
        return morning_key
    if cur_m >= 1080.0 and afternoon_key not in captured:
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
    first_start = max(
        min(max(0.0, sunrise_ramp_minutes), total_on_m * 0.2),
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
    # Skip curing (closed dark jars/bags) and dark periods.
    if snapshots_per_day <= 0 or active_phase is GrowthPhase.CURING or not photoperiod.is_lights_on:
        return None

    captured = set(captured_slot_keys)
    if hours_on >= 24.0:
        return _select_24h_snapshot_slot(
            snapshots_per_day=snapshots_per_day,
            local_time=local_time,
            local_date=local_date,
            captured=captured,
        )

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
    if snapshots_per_day == 1:
        key = f"{slot_date}:solar_noon"
        return key if elapsed_m >= total_on_m * 0.5 and key not in captured else None

    if snapshots_per_day >= 4:
        return _select_four_slot_photoperiod_key(
            slot_date=slot_date,
            elapsed_m=elapsed_m,
            total_on_m=total_on_m,
            margin_end_m=margin_end_m,
            sunrise_ramp_minutes=sunrise_ramp_minutes,
            captured=captured,
        )

    morning_start = max(min(max(0.0, sunrise_ramp_minutes), total_on_m * 0.25), total_on_m * 0.15)
    afternoon_start = max(morning_start + 30.0, total_on_m * 0.72)
    morning_key = f"{slot_date}:morning"
    afternoon_key = f"{slot_date}:afternoon"
    if morning_start <= elapsed_m < afternoon_start and morning_key not in captured:
        return morning_key
    if elapsed_m >= afternoon_start and afternoon_key not in captured:
        return afternoon_key
    return None


# Cap raw camera payload size before PIL decode to prevent memory spikes.
MAX_CAMERA_SNAPSHOT_BYTES: Final = 20 * 1024 * 1024


@contextmanager
def _open_rgb_image(src: io.BytesIO | Path) -> Iterator[Image.Image]:
    """Open an image, apply EXIF orientation, convert to RGB, and safely close distinct handles."""
    with Image.open(src) as opened:
        oriented = ImageOps.exif_transpose(opened)
        rgb: Image.Image | None = None
        try:
            rgb = _to_rgb_image(oriented)
            yield rgb
        finally:
            # Close only distinct derived images; exif_transpose/_to_rgb_image may return self.
            if rgb is not None and rgb is not oriented and rgb is not opened:
                rgb.close()
            if oriented is not opened:
                oriented.close()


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
    if img.mode == "RGB":
        return img
    if "A" in img.getbands():
        rgba = img.convert("RGBA")
        try:
            background = Image.new("RGB", rgba.size, (0, 0, 0))
            background.paste(rgba, mask=rgba.getchannel("A"))
            return background
        finally:
            rgba.close()
    return img.convert("RGB")


def _encode_and_write_unique_jpeg(
    raw_bytes: bytes,
    export_dir: Path,
    rel_dir: str,
    base_name: str,
) -> str:
    jpeg_bytes = encode_snapshot_jpeg(raw_bytes)
    base_dir = export_dir.resolve()
    snapshots_root = (base_dir / SNAPSHOTS_SUBDIR_NAME).resolve()
    suffix = 1
    while True:
        rel_path = (
            f"{rel_dir}/{base_name}.jpg" if suffix == 1 else f"{rel_dir}/{base_name}_{suffix}.jpg"
        )
        raw_target = base_dir / rel_path
        target_path = raw_target.resolve()
        # Block symlink/traversal escapes and use exclusive create ("xb") to avoid races.
        if raw_target.is_symlink() or not target_path.is_relative_to(snapshots_root):
            msg = f"Refusing snapshot write outside snapshots root: {rel_path}"
            raise ValueError(msg)
        target_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            with target_path.open("xb") as fh:
                fh.write(jpeg_bytes)
            return rel_path
        except FileExistsError:
            suffix += 1


MAX_TIMELAPSE_FRAMES: int = 120
TIMELAPSE_BUILD_TIMEOUT_SECONDS: Final[float] = 30.0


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


def _save_gif_atomically(
    target_path: Path,
    frames: Sequence[Image.Image],
    *,
    frame_duration_ms: int,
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
        frames[0].save(
            tmp_path,
            format="GIF",
            save_all=True,
            append_images=list(frames[1:]),
            duration=frame_duration_ms,
            loop=0,
            optimize=True,
        )
        os.replace(tmp_path, target_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def build_timelapse_gif(
    export_dir: Path,
    snapshot_rel_paths: Sequence[str],
    output_rel_path: str,
    *,
    max_width: int = TIMELAPSE_MAX_WIDTH,
    frame_duration_ms: int = TIMELAPSE_FRAME_DURATION_MS,
    max_frames: int = MAX_TIMELAPSE_FRAMES,
) -> str | None:
    """Build an animated timelapse GIF from ``>= 2`` chronological JPEG snapshots."""
    target_path = _resolve_verified_snapshot_target(export_dir, output_rel_path)
    if target_path is None:
        _LOGGER.warning("Refusing timelapse output path outside snapshots dir: %s", output_rel_path)
        return None

    selected_paths: Sequence[str] = snapshot_rel_paths
    # Uniformly downsample long runs while keeping both first and last chronological frames.
    if max_frames >= 2 and len(snapshot_rel_paths) > max_frames:
        step = (len(snapshot_rel_paths) - 1) / float(max_frames - 1)
        selected_paths = [snapshot_rel_paths[round(i * step)] for i in range(max_frames)]

    frames: list[Image.Image] = []
    target_size: tuple[int, int] | None = None

    try:
        for rel in selected_paths:
            src = _resolve_verified_snapshot_target(export_dir, rel)
            if src is None or not src.is_file():
                continue
            try:
                frame, target_size = _load_timelapse_frame(
                    src,
                    target_size=target_size,
                    max_width=max_width,
                )
                frames.append(frame)
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Skipping unreadable snapshot %s for timelapse: %s", src, err)

        if len(frames) < 2:
            return None

        _save_gif_atomically(
            target_path,
            frames,
            frame_duration_ms=frame_duration_ms,
        )
        return output_rel_path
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
            return bytes(img.content) if img.content else None
        if entity_id.startswith("camera."):
            from homeassistant.components import camera as camera_comp

            cam_img = await asyncio.wait_for(
                camera_comp.async_get_image(hass, entity_id),
                timeout=CAMERA_FETCH_TIMEOUT_SECONDS,
            )
            return bytes(cam_img.content) if cam_img.content else None
    except Exception as err:  # noqa: BLE001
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
    gb_slug = slugify(growbox_name) or "growbox"
    run_slug = slugify(run_id) or "run"
    stamp = now_utc.strftime("%Y%m%d_%H%M%S")
    base_name = f"day{max(1, run_day):03d}_{stamp}{filename_suffix}"
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    rel_dir = f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{run_slug}"
    try:
        return await hass.async_add_executor_job(
            _encode_and_write_unique_jpeg,
            raw_bytes,
            export_dir,
            rel_dir,
            base_name,
        )
    except Exception as err:  # noqa: BLE001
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
    snapshot_rel_paths: Sequence[str],
    output_rel_path: str | None = None,
) -> str | None:
    """Generate (or refresh) a run's timelapse GIF in the executor and return its relative path."""
    if len(snapshot_rel_paths) < 2:
        return None
    output_rel = output_rel_path or timelapse_rel_path_for_run(growbox_name, run_id)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    return await hass.async_add_executor_job(
        build_timelapse_gif,
        export_dir,
        tuple(snapshot_rel_paths),
        output_rel,
    )


async def async_generate_run_timelapses_by_camera(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    camera_groups: Sequence[tuple[str | None, bool, Sequence[str]]],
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
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Timelapse GIF generation failed for %s: %s", run_id, err)
            timelapse_rel = None
        if timelapse_rel is not None:
            tl_map[cam_id or "primary"] = timelapse_rel
    return tl_map


def is_timelapse_fresh(
    export_dir: Path,
    output_rel_path: str,
    snapshot_rel_paths: Sequence[str],
) -> bool:
    """Return True when ``output_rel_path`` exists and is at least as new as every snapshot."""
    target = _resolve_verified_snapshot_target(export_dir, output_rel_path)
    if target is None or not target.is_file():
        return False
    try:
        tl_mtime_ns = target.stat().st_mtime_ns
    except OSError:
        return False

    valid_snaps = 0
    newest_snap_ns = -1
    for rel in snapshot_rel_paths:
        src = _resolve_verified_snapshot_target(export_dir, rel)
        if src is None or not src.is_file():
            continue
        try:
            snap_ns = src.stat().st_mtime_ns
        except OSError:
            continue
        valid_snaps += 1
        if snap_ns > newest_snap_ns:
            newest_snap_ns = snap_ns

    return valid_snaps >= 2 and tl_mtime_ns >= newest_snap_ns


def ensure_run_timelapse_sync(
    export_dir: Path,
    snapshot_rel_paths: Sequence[str],
    output_rel_path: str,
    *,
    max_width: int = TIMELAPSE_MAX_WIDTH,
    frame_duration_ms: int = TIMELAPSE_FRAME_DURATION_MS,
    max_frames: int = MAX_TIMELAPSE_FRAMES,
) -> tuple[str | None, bool]:
    """Return ``(rel_path, rebuilt)``, reusing a fresh cached GIF or rebuilding when missing/stale."""
    if len(snapshot_rel_paths) < 2:
        return None, False
    if is_timelapse_fresh(export_dir, output_rel_path, snapshot_rel_paths):
        return output_rel_path, False
    built = build_timelapse_gif(
        export_dir,
        snapshot_rel_paths,
        output_rel_path,
        max_width=max_width,
        frame_duration_ms=frame_duration_ms,
        max_frames=max_frames,
    )
    return built, built is not None


async def async_ensure_run_timelapse(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_id: str,
    snapshot_rel_paths: Sequence[str],
    output_rel_path: str | None = None,
    timeout_seconds: float = TIMELAPSE_BUILD_TIMEOUT_SECONDS,
) -> tuple[str | None, bool]:
    """Ensure a fresh timelapse GIF exists on disk, bounded by an executor timeout."""
    if len(snapshot_rel_paths) < 2:
        return None, False
    output_rel = output_rel_path or timelapse_rel_path_for_run(growbox_name, run_id)
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    try:
        return await asyncio.wait_for(
            hass.async_add_executor_job(
                ensure_run_timelapse_sync,
                export_dir,
                tuple(snapshot_rel_paths),
                output_rel,
            ),
            timeout=timeout_seconds,
        )
    except TimeoutError:
        _LOGGER.warning(
            "Timed out generating timelapse GIF for %s after %.1fs", run_id, timeout_seconds
        )
        return None, False
    except Exception as err:  # noqa: BLE001
        _LOGGER.warning("On-demand timelapse GIF generation failed for %s: %s", run_id, err)
        return None, False


_DELETABLE_SNAPSHOT_SUFFIXES = frozenset({".jpg", ".jpeg", ".gif"})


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
                    text=entry.text,
                    tags=entry.tags,
                    canopy_temp_c=entry.canopy_temp_c,
                    canopy_rh_pct=entry.canopy_rh_pct,
                    leaf_vpd_kpa=entry.leaf_vpd_kpa,
                )
            )
    return items


def _canonical_media_rank(item: ProjectedRunMedia) -> tuple[bool, bool, bool]:
    """Preference key for choosing one canonical owning entry for a shared ``file_path``.

    Prefer a starred entry, then an entry with caption text, then an entry with
    custom/non-bare-snapshot tags. Ties keep the earliest entry in journal order.
    """
    has_custom_tags = bool(item.tags) and item.tags != (JOURNAL_TAG_SNAPSHOT,)
    return (item.starred, bool(item.text), has_custom_tags)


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
    return sorted(resolved, key=lambda m: (m.captured_at, m.file_path))


def filter_timelapse_media(
    media_items: Sequence[ProjectedRunMedia],
    *,
    camera_id: str | None = None,
    primary_camera_id: str | None = None,
) -> list[str]:
    """Return non-excluded camera media paths for timelapse generation (optionally per camera)."""
    paths: list[str] = []
    seen: set[str] = set()
    for rec in media_items:
        if rec.source != "camera" or rec.exclude_from_timelapse or not rec.file_path:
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
        paths.append(rec.file_path)
    return paths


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


def group_snapshot_paths_by_camera(
    snaps: Sequence[Mapping[str, Any]],
    *,
    configured_cameras: Sequence[ConfiguredCamera] = (),
) -> list[tuple[str | None, bool, list[str]]]:
    """Group non-excluded exported camera snapshot paths per camera (primary camera first)."""
    primary_id = configured_cameras[0].entity_id if configured_cameras else None
    grouped: dict[str | None, list[str]] = {cam.entity_id: [] for cam in configured_cameras}
    for snap in snaps:
        if snap.get("exclude_from_timelapse"):
            continue
        raw_source = snap.get("source")
        if raw_source is not None and raw_source != "camera":
            continue
        fp = snap.get("file_path")
        if not isinstance(fp, str) or not fp:
            continue
        raw_cam = snap.get("camera_id")
        cam_key = raw_cam if isinstance(raw_cam, str) and raw_cam else primary_id
        grouped.setdefault(cam_key, []).append(fp)

    return [
        (cam_id, is_primary, paths)
        for cam_id, is_primary, _slug, paths in _iter_ordered_camera_groups(
            grouped,
            configured_cameras=configured_cameras,
            include_empty_configured=False,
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
    gb_slug = slugify(growbox_name) or "growbox"
    run_slug = slugify(run_id) or "run"
    if is_primary or camera_id is None:
        return f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{run_slug}/timelapse.gif"
    return f"{SNAPSHOTS_SUBDIR_NAME}/{gb_slug}/{run_slug}/timelapse_{camera_slug(camera_id)}.gif"


def _resolve_verified_snapshot_target(export_dir: Path, rel_path: str) -> Path | None:
    # Defense-in-depth containment: restrict deletions/checks to non-symlink media in root.
    if not rel_path or "\x00" in rel_path or "\\" in rel_path:
        return None
    stripped = rel_path.strip()
    if not stripped or stripped.startswith("/"):
        return None
    pure = PurePosixPath(stripped)
    if any(part in ("", ".", "..") for part in pure.parts):
        return None
    if pure.suffix.lower() not in _DELETABLE_SNAPSHOT_SUFFIXES:
        return None
    base_dir = export_dir.resolve()
    snapshots_root = (base_dir / SNAPSHOTS_SUBDIR_NAME).resolve()
    raw_target = base_dir / pure.as_posix()
    if raw_target.is_symlink():
        return None
    target = raw_target.resolve()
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
