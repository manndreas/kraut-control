"""JPEG snapshot encoding, HA camera fetching, uploads, and verified snapshot disk I/O."""

from __future__ import annotations

import asyncio
import io
import logging
import os
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.util import slugify
from PIL import Image, ImageOps

from ...cameras import camera_slug
from ...coercion import ensure_utc, is_strict_int
from ...const import (
    EXPORT_DIR_NAME,
    SNAPSHOT_JPEG_QUALITY,
    SNAPSHOTS_SUBDIR_NAME,
)
from ...persistence import JournalMedia
from ..media_paths import has_symlink_component

__all__ = [
    "CAMERA_FETCH_TIMEOUT_SECONDS",
    "MAX_CAMERA_SNAPSHOT_BYTES",
    "MAX_SNAPSHOT_IMAGE_PIXELS",
    "_DELETABLE_SNAPSHOT_SUFFIXES",
    "_GIF_TIMELAPSE_SUFFIXES",
    "_JPEG_SNAPSHOT_SUFFIXES",
    "_MAX_UNIQUE_FILENAME_ATTEMPTS",
    "_encode_and_write_unique_jpeg",
    "_open_rgb_image",
    "_publish_unique_temp_file",
    "_resolve_verified_snapshot_target",
    "_run_snapshots_rel_dir",
    "_safe_path_slug",
    "_snapshot_file_exists_safe",
    "async_capture_run_snapshot",
    "async_delete_snapshot_file",
    "async_fetch_camera_bytes",
    "async_save_uploaded_journal_photo",
    "async_snapshot_file_exists",
    "delete_snapshot_file_safe",
    "encode_snapshot_jpeg",
    "timelapse_rel_path_for_run",
]

_LOGGER: Final = logging.getLogger(__name__)

# Cap raw camera payload size and pixel area before PIL raster decode to prevent memory spikes.
MAX_CAMERA_SNAPSHOT_BYTES: Final = 20 * 1024 * 1024
MAX_SNAPSHOT_IMAGE_PIXELS: Final = 64_000_000
CAMERA_FETCH_TIMEOUT_SECONDS: Final[float] = 10.0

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
    if has_symlink_component(base_dir, pure):
        return None
    target = (base_dir / pure.as_posix()).resolve()
    if not target.is_relative_to(snapshots_root):
        return None
    return target


@contextmanager
def _open_rgb_image(src: io.BytesIO | Path) -> Iterator[Image.Image]:
    """Open an image, apply EXIF orientation, convert to RGB, and safely close distinct handles."""
    from . import MAX_SNAPSHOT_IMAGE_PIXELS as max_pixels

    try:
        opened = Image.open(src)
    except Image.DecompressionBombError as err:
        msg = "Image exceeds maximum allowed pixel count"
        raise ValueError(msg) from err
    with opened:
        w, h = opened.size
        if w <= 0 or h <= 0 or (w * h) > max_pixels:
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
    from . import _MAX_UNIQUE_FILENAME_ATTEMPTS as max_attempts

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

        for suffix in range(1, max_attempts + 1):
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
    from . import async_fetch_camera_bytes as fetch_camera_bytes

    raw_bytes = await fetch_camera_bytes(hass, camera_entity_id)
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


async def async_delete_snapshot_file(hass: HomeAssistant, rel_path: str) -> bool:
    """Delete a snapshot JPEG or timelapse GIF safely in the executor."""
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    return await hass.async_add_executor_job(delete_snapshot_file_safe, export_dir, rel_path)


async def async_snapshot_file_exists(hass: HomeAssistant, rel_path: str) -> bool:
    """Check whether a verified snapshot or timelapse exists on disk."""
    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
    return await hass.async_add_executor_job(_snapshot_file_exists_safe, export_dir, rel_path)
