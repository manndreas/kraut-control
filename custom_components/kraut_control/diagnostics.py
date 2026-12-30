"""Redacted Diagnostics support for KrautControl config entries."""

from __future__ import annotations

import math
import os
import re
import stat
from collections.abc import Mapping
from dataclasses import fields, is_dataclass
from datetime import date, time
from enum import Enum
from pathlib import Path, PurePath, PurePosixPath
from typing import Any, Final

from homeassistant.components.diagnostics import REDACTED, async_redact_data
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from .const import (
    CONF_BINDING_NAME,
    CONF_BREEDER,
    CONF_CONTAINER_NAME,
    CONF_CULTIVAR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_RECIPE_NAME,
    CONF_ROOM_NAME,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SOURCE_MOTHER_ENTRY_ID,
    CONF_SOURCE_MOTHER_LABEL,
    CONF_SOURCE_MOTHER_RUN_ID,
    CONF_SUBSTRATE_NOTE,
    CONF_ZONE_NAME,
    EXPORT_DIR_NAME,
    EXPORT_STORAGE_WARNING_BYTES,
    SNAPSHOTS_SUBDIR_NAME,
)
from .frontend.snapshots_view import _has_symlink_component, _normalize_relative_path
from .models import KrautControlConfigEntry, KrautControlRuntimeData
from .persistence import StoredGrowboxState

__all__ = [
    "TO_REDACT",
    "async_get_config_entry_diagnostics",
    "scrub_sensitive_text",
]

TO_REDACT: Final[frozenset[str]] = frozenset(
    {
        CONF_BINDING_NAME,
        CONF_BREEDER,
        CONF_CONTAINER_NAME,
        CONF_CULTIVAR,
        CONF_NAME,
        CONF_OUTDOOR_HUMIDITY_SENSOR,
        CONF_OUTDOOR_WEATHER_ENTITY,
        CONF_RECIPE_NAME,
        CONF_ROOM_NAME,
        CONF_RUN_NAME,
        CONF_RUN_NOTES,
        CONF_SOURCE_MOTHER_ENTRY_ID,
        CONF_SOURCE_MOTHER_LABEL,
        CONF_SOURCE_MOTHER_RUN_ID,
        CONF_SUBSTRATE_NOTE,
        CONF_ZONE_NAME,
        "access_token",
        "api_key",
        "authorization",
        "body",
        "camera_label",
        "content",
        "export_path",
        "file_path",
        "focus",
        "label",
        "latitude",
        "longitude",
        "password",
        "room_key",
        "secret",
        "snapshot_paths",
        "source_entity_id",
        "tags",
        "text",
        "timelapse_paths",
        "title",
        "token",
    }
)

# Value-level patterns scrubbed from surviving string values so URLs, tokens, API keys,
# host paths, and email addresses never leak through untrusted or free-form strings.
_SENSITIVE_VALUE_PATTERNS: Final[tuple[re.Pattern[str], ...]] = (
    # URLs with embedded credentials (e.g. https://user:pass@host) and RTSP/RTMP camera URLs.
    re.compile(r"\b(?:rtsp|rtsps|rtmp|rtmps)://[^\s'\"<>]+", re.IGNORECASE),
    re.compile(r"\b[a-z][a-z0-9+.-]*://[^\s/@'\"<>]+:[^\s@'\"<>]*@[^\s'\"<>]+", re.IGNORECASE),
    # HTTP(S) Bearer/Basic tokens and common API key / PAT / JWT prefixes.
    re.compile(r"\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}", re.IGNORECASE),
    re.compile(r"\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b"),
    re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
    # Email addresses.
    re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
    # Absolute host filesystem paths (POSIX /config, /home, /Users, /root, /tmp and Windows).
    re.compile(r"(?<![A-Za-z0-9_.-])/(?:config|home|Users|root|tmp)/[^\s,;'\"<>)\]}]+"),
    re.compile(r"\b[A-Za-z]:\\[^\s,;'\"<>)\]}]+"),
)


def scrub_sensitive_text(text: str) -> str:
    """Scrub embedded credentials, stream URLs, API tokens, emails, and host paths from text."""
    if not text or text == REDACTED:
        return text
    cleaned = text
    for pattern in _SENSITIVE_VALUE_PATTERNS:
        cleaned = pattern.sub(REDACTED, cleaned)
    return cleaned


def _scrub_values(value: Any) -> Any:
    """Recursively apply value-level secret scrubbing across already JSON-safe structures."""
    if isinstance(value, str):
        return scrub_sensitive_text(value)
    if isinstance(value, dict):
        return {k: _scrub_values(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub_values(item) for item in value]
    return value


def _json_key(key: Any) -> str:
    """Convert a mapping key into a stable JSON object key."""
    return str(key.value) if isinstance(key, Enum) else str(key)


def _sort_key(item: Any) -> tuple[str, str]:
    """Return a deterministic sort key for set/frozenset items across JSON types."""
    return (type(item).__name__, str(item))


def _convert_container(value: Any, seen: set[int]) -> Any:
    """Convert a dataclass, mapping, sequence, or set without ``copy.deepcopy``."""
    obj_id = id(value)
    if obj_id in seen:
        return "<cycle>"
    seen.add(obj_id)
    try:
        # Walk dataclass fields directly instead of dataclasses.asdict() because asdict()
        # deep-copies non-dataclass fields and crashes on MappingProxyType.
        if is_dataclass(value) and not isinstance(value, type):
            return {f.name: _convert(getattr(value, f.name), seen) for f in fields(value)}
        if isinstance(value, Mapping):
            return {_json_key(k): _convert(v, seen) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [_convert(v, seen) for v in value]
        if isinstance(value, (set, frozenset)):
            return sorted((_convert(v, seen) for v in value), key=_sort_key)
    finally:
        seen.discard(obj_id)
    return f"<{type(value).__name__}>"


def _convert(value: Any, seen: set[int]) -> Any:
    """Recursively convert arbitrary values into JSON-safe primitives."""
    if isinstance(value, Enum):
        return _convert(value.value, seen)
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return None if not math.isfinite(value) else value + 0.0
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, PurePath):
        return str(value)
    if isinstance(value, (bytes, bytearray)):
        return f"<bytes:{len(value)}>"
    return _convert_container(value, seen)


def _json_safe(value: Any) -> Any:
    """Recursively convert dataclasses, enums, mappings, dates, paths, sets, and floats."""
    return _convert(value, set())


def _redact_mapping(mapping: Mapping[str, Any]) -> dict[str, Any]:
    """Normalize ``mapping`` to JSON-safe structures, redact sensitive keys, and scrub values."""
    seen: set[int] = {id(mapping)}
    safe: dict[str, Any] = {_json_key(k): _convert(v, seen) for k, v in mapping.items()}
    redacted: dict[str, Any] = async_redact_data(safe, TO_REDACT)
    return {k: _scrub_values(v) for k, v in redacted.items()}


def _loaded_runtime_data(entry: KrautControlConfigEntry) -> KrautControlRuntimeData | None:
    """Return ``entry.runtime_data`` only while ``entry`` is actively loaded."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime_data: object = getattr(entry, "runtime_data", None)
    if (
        not isinstance(runtime_data, KrautControlRuntimeData)
        or runtime_data.coordinator.is_unloading
    ):
        return None
    return runtime_data


def _build_runtime_payload(runtime_data: KrautControlRuntimeData) -> dict[str, Any] | None:
    """Build the redacted runtime diagnostics section when coordinator data is available."""
    data = runtime_data.coordinator.data
    if data is None:
        return None
    payload = _redact_mapping(
        {
            "stored_state": runtime_data.state.to_dict(),
            "in_startup_grace": data.in_startup_grace,
            "sensor_degraded": data.sensor_degraded,
            "snapshot": data.snapshot,
            "result": data.result,
            "room_arbitration": data.room_arbitration,
            "irrigation_zones": dict(sorted(data.irrigation_zones.items())),
        }
    )
    outdoor_forecast = payload["snapshot"].get("outdoor_forecast")
    if isinstance(outdoor_forecast, dict) and outdoor_forecast.get("entity_id") is not None:
        outdoor_forecast["entity_id"] = REDACTED
    return payload


def _collect_persisted_media_paths(state: StoredGrowboxState) -> frozenset[str]:
    """Return unique normalized persisted photo & archived timelapse paths for one growbox."""
    paths: set[str] = set()

    def _add(raw_path: str) -> None:
        if (norm := _normalize_relative_path(raw_path)) is not None:
            paths.add(norm)

    for j_entry in state.current_run_journal:
        for media in j_entry.media:
            _add(media.file_path)

    for run in state.run_history:
        for j_entry in run.journal:
            for media in j_entry.media:
                _add(media.file_path)
        for _cam_id, tl_rel in run.timelapse_paths:
            _add(tl_rel)

    return frozenset(paths)


def _is_regular_snapshot_file(
    base_dir: Path,
    snapshots_root: Path,
    normalized_rel: str,
) -> bool:
    """Return True when ``normalized_rel`` is a regular file strictly inside ``snapshots_root``."""
    pure = PurePosixPath(normalized_rel)
    try:
        if _has_symlink_component(base_dir, pure):
            return False
        target = (base_dir / pure.as_posix()).resolve()
        if not target.is_relative_to(snapshots_root):
            return False
        st = target.stat(follow_symlinks=False)
    except OSError:
        return False
    return stat.S_ISREG(st.st_mode)


def _scan_export_dir_tree(export_dir: Path) -> tuple[bool, int, int, int, int]:
    """Walk ``export_dir`` without following symlinks and tally regular file sizes and counts."""
    try:
        root_st = export_dir.stat(follow_symlinks=False)
    except OSError:
        return False, 0, 0, 0, 0
    if not stat.S_ISDIR(root_st.st_mode):
        return False, 0, 0, 0, 0

    total_bytes = 0
    total_files = 0
    snapshots_bytes = 0
    snapshots_files = 0
    stack: list[tuple[Path, bool, bool]] = [(export_dir, True, False)]

    while stack:
        current_dir, is_root, in_snapshots = stack.pop()
        try:
            with os.scandir(current_dir) as it:
                entries = list(it)
        except OSError:
            continue

        for item in entries:
            try:
                st = item.stat(follow_symlinks=False)
            except OSError:
                continue
            # With follow_symlinks=False, symlinks (S_IFLNK) and special files (FIFOs/sockets)
            # are neither S_ISDIR nor S_ISREG and are skipped without traversal.
            if stat.S_ISDIR(st.st_mode):
                child_in_snapshots = in_snapshots or (
                    is_root and item.name == SNAPSHOTS_SUBDIR_NAME
                )
                stack.append((Path(item.path), False, child_in_snapshots))
            elif stat.S_ISREG(st.st_mode):
                size = max(0, st.st_size)
                total_bytes += size
                total_files += 1
                if in_snapshots:
                    snapshots_bytes += size
                    snapshots_files += 1

    return True, total_bytes, total_files, snapshots_bytes, snapshots_files


def _audit_export_storage(
    export_dir: Path,
    referenced_media: frozenset[str] | None,
) -> dict[str, Any]:
    """Measure non-PII export storage usage and missing referenced media counts off the loop."""
    (
        export_dir_exists,
        total_bytes,
        total_files,
        snapshots_bytes,
        snapshots_files,
    ) = _scan_export_dir_tree(export_dir)

    summary: dict[str, Any] = {
        "export_dir_exists": export_dir_exists,
        "export_total_bytes": total_bytes,
        "export_total_mb": round(total_bytes / (1024 * 1024), 2),
        "export_file_count": total_files,
        "snapshots_bytes": snapshots_bytes,
        "snapshots_file_count": snapshots_files,
        "large_export_warning": total_bytes >= EXPORT_STORAGE_WARNING_BYTES,
        "large_export_warning_threshold_mb": EXPORT_STORAGE_WARNING_BYTES // (1024 * 1024),
    }

    if referenced_media is not None:
        if not export_dir_exists:
            missing_count = len(referenced_media)
        else:
            base_dir = export_dir.resolve()
            # Keep snapshots_root un-resolved so a symlinked snapshots/ root cannot escape.
            snapshots_root = base_dir / SNAPSHOTS_SUBDIR_NAME
            missing_count = sum(
                1
                for rel in referenced_media
                if not _is_regular_snapshot_file(base_dir, snapshots_root, rel)
            )
        summary["referenced_media_count"] = len(referenced_media)
        summary["missing_media_count"] = missing_count

    return summary


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> dict[str, Any]:
    """Return a redacted diagnostics bundle for a KrautControl growbox."""
    # Preserve HA's canonical subentry order while redacting user-chosen entry/subentry titles.
    subentries = [
        {
            "subentry_id": sub.subentry_id,
            "subentry_type": sub.subentry_type,
            "title": REDACTED if sub.title else "",
            "data": _redact_mapping(sub.data),
        }
        for sub in entry.subentries.values()
    ]

    payload: dict[str, Any] = {
        "entry": {
            "title": REDACTED if entry.title else "",
            "version": entry.version,
            "minor_version": entry.minor_version,
            "data": _redact_mapping(entry.data),
            "options": _redact_mapping(entry.options),
            "subentries": subentries,
        },
    }

    runtime_data = _loaded_runtime_data(entry)
    if runtime_data is not None and (runtime := _build_runtime_payload(runtime_data)) is not None:
        payload["runtime"] = runtime

    config_obj: object = getattr(hass, "config", None)
    if callable(getattr(config_obj, "path", None)) and callable(
        getattr(hass, "async_add_executor_job", None)
    ):
        export_dir = Path(hass.config.path(EXPORT_DIR_NAME))
        referenced_media = (
            _collect_persisted_media_paths(runtime_data.state) if runtime_data is not None else None
        )
        payload["storage"] = await hass.async_add_executor_job(
            _audit_export_storage,
            export_dir,
            referenced_media,
        )

    return payload
