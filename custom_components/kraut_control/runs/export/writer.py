"""Atomic, symlink-safe file writer for KrautControl run exports."""

from __future__ import annotations

import json
import os
import tempfile
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path
from types import MappingProxyType
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ...coercion import ensure_utc
from ...const import (
    EXPORT_DIR_NAME,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
)
from ..export_schema import ExportPayload
from .markdown import format_export_markdown

__all__ = ["async_save_export_file"]

_FORMAT_EXTENSIONS: Final[Mapping[str, str]] = MappingProxyType(
    {
        EXPORT_FORMAT_JSON: "json",
        EXPORT_FORMAT_MARKDOWN: "md",
    }
)
_MAX_UNIQUE_FILENAME_ATTEMPTS: Final = 10_000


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


def _validate_filename_parts(base_name: str, ext: str) -> None:
    """Reject empty, whitespace-padded, or path-escaping filename components."""
    if (
        not base_name
        or base_name in (".", "..")
        or "/" in base_name
        or "\\" in base_name
        or "\x00" in base_name
        or base_name != base_name.strip()
        or Path(base_name).name != base_name
    ):
        msg = f"Refusing export write outside export directory: {base_name}"
        raise ValueError(msg)
    if not ext or not ext.isascii() or not ext.isalnum():
        msg = f"Refusing export write with invalid extension: {ext!r}"
        raise ValueError(msg)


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


async def async_save_export_file(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_label: str,
    export_format: str,
    payload: ExportPayload | Mapping[str, object],
    now_utc: datetime | None = None,
) -> str:
    """Write a run export safely under ``<config>/kraut_control_exports/``."""
    now = ensure_utc(now_utc) if now_utc is not None else dt_util.utcnow()
    normalized_format = export_format.strip().lower()
    ext = _FORMAT_EXTENSIONS.get(normalized_format, "json")
    gb_slug = _safe_path_slug(growbox_name, fallback="growbox")
    run_slug = _safe_path_slug(run_label, fallback="run")
    stamp = now.strftime("%Y%m%d_%H%M%S")
    base_name = f"{gb_slug}_{run_slug}_{stamp}"

    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    if normalized_format == EXPORT_FORMAT_MARKDOWN:
        serialized = format_export_markdown([payload])
    else:
        serialized = json.dumps(payload, indent=2, ensure_ascii=False, allow_nan=False) + "\n"

    written_path = await hass.async_add_executor_job(
        _write_unique_text_file,
        export_dir,
        base_name,
        ext,
        serialized,
    )
    return str(written_path)


def _write_unique_text_file(export_dir: Path, base_name: str, ext: str, content: str) -> Path:
    _validate_filename_parts(base_name, ext)
    if export_dir.is_symlink():
        msg = f"Refusing export write to symlink directory: {export_dir.name}"
        raise ValueError(msg)
    export_dir.mkdir(parents=True, exist_ok=True)
    base_dir = export_dir.resolve()
    tmp_path: Path | None = None
    try:
        # Stage in base_dir so publishing stays on the same filesystem without partial reads.
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            newline="\n",
            dir=base_dir,
            prefix=".export_",
            suffix=f".{ext}.tmp",
            delete=False,
        ) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(content)
            tmp.flush()

        for suffix in range(1, _MAX_UNIQUE_FILENAME_ATTEMPTS + 1):
            filename = f"{base_name}.{ext}" if suffix == 1 else f"{base_name}_{suffix}.{ext}"
            raw_candidate = base_dir / filename
            if raw_candidate.is_symlink():
                msg = f"Refusing export write to symlink: {filename}"
                raise ValueError(msg)
            try:
                _publish_unique_temp_file(tmp_path, raw_candidate)
            except FileExistsError:
                continue
            return raw_candidate
        msg = f"Exhausted unique export filename attempts for {base_name}.{ext}"
        raise OSError(msg)
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
