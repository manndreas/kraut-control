"""Redacted Diagnostics support for KrautControl config entries."""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from dataclasses import fields, is_dataclass
from datetime import date, time
from enum import Enum
from pathlib import PurePath
from typing import Any, Final

from homeassistant.components.diagnostics import REDACTED, async_redact_data
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant

from .const import (
    CONF_BREEDER,
    CONF_CONTAINER_NAME,
    CONF_CULTIVAR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_RECIPE_NAME,
    CONF_ROOM_NAME,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SUBSTRATE_NOTE,
    CONF_ZONE_NAME,
)
from .models import KrautControlConfigEntry, KrautControlRuntimeData

__all__ = [
    "TO_REDACT",
    "async_get_config_entry_diagnostics",
    "scrub_sensitive_text",
]

TO_REDACT: Final[frozenset[str]] = frozenset(
    {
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
        CONF_SUBSTRATE_NOTE,
        CONF_ZONE_NAME,
        "access_token",
        "api_key",
        "authorization",
        "body",
        "camera_label",
        "export_path",
        "file_path",
        "focus",
        "label",
        "latitude",
        "longitude",
        "password",
        "secret",
        "snapshot_paths",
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
    return _redact_mapping(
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


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> dict[str, Any]:
    """Return a redacted diagnostics bundle for a KrautControl growbox."""
    del hass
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

    return payload
