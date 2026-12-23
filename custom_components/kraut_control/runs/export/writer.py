"""Atomic, symlink-safe file writer for KrautControl run exports."""

from __future__ import annotations

import json
import os
import tempfile
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from ...const import (
    EXPORT_DIR_NAME,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
)
from ..export_schema import ExportPayload
from .markdown import format_export_markdown

_FORMAT_EXTENSIONS: Final[dict[str, str]] = {
    EXPORT_FORMAT_JSON: "json",
    EXPORT_FORMAT_MARKDOWN: "md",
}


async def async_save_export_file(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    run_label: str,
    export_format: str,
    payload: ExportPayload | Mapping[str, Any],
    now_utc: datetime | None = None,
) -> str:
    """Write a run export safely under ``<config>/kraut_control_exports/``."""
    now = now_utc or dt_util.utcnow()
    ext = _FORMAT_EXTENSIONS.get(export_format, "json")
    gb_slug = slugify(growbox_name) or "growbox"
    run_slug = slugify(run_label) or "run"
    stamp = now.strftime("%Y%m%d_%H%M%S")
    base_name = f"{gb_slug}_{run_slug}_{stamp}"

    export_dir = Path(hass.config.path(EXPORT_DIR_NAME))

    if export_format == EXPORT_FORMAT_MARKDOWN:
        serialized = format_export_markdown([payload])
    else:
        serialized = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"

    written_path = await hass.async_add_executor_job(
        _write_unique_text_file,
        export_dir,
        base_name,
        ext,
        serialized,
    )
    return str(written_path)


def _write_unique_text_file(export_dir: Path, base_name: str, ext: str, content: str) -> Path:
    export_dir.mkdir(parents=True, exist_ok=True)
    base_dir = export_dir.resolve()
    suffix = 1
    while True:
        filename = f"{base_name}.{ext}" if suffix == 1 else f"{base_name}_{suffix}.{ext}"
        raw_candidate = base_dir / filename
        if raw_candidate.is_symlink():
            msg = f"Refusing export write to symlink: {filename}"
            raise ValueError(msg)
        candidate = raw_candidate.resolve()
        if not candidate.is_relative_to(base_dir) or raw_candidate.parent != base_dir:
            msg = f"Refusing export write outside export directory: {filename}"
            raise ValueError(msg)
        if raw_candidate.exists():
            suffix += 1
            continue
        # Stage in base_dir so os.replace is an atomic same-filesystem rename.
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=base_dir,
            prefix=".export_",
            suffix=f".{ext}.tmp",
            delete=False,
        ) as tmp:
            tmp.write(content)
            tmp.flush()
            tmp_path = Path(tmp.name)
        try:
            os.replace(tmp_path, raw_candidate)
        except BaseException:
            tmp_path.unlink(missing_ok=True)
            raise
        return candidate
