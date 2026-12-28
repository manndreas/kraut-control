"""Redacted Diagnostics support for KrautControl config entries."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import fields, is_dataclass
from datetime import date, time
from enum import Enum
from pathlib import PurePath
from typing import Any, Final

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant

from .const import (
    CONF_BREEDER,
    CONF_CULTIVAR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SUBSTRATE_NOTE,
)
from .models import KrautControlConfigEntry, KrautControlRuntimeData

__all__ = [
    "TO_REDACT",
    "async_get_config_entry_diagnostics",
]

TO_REDACT: Final[frozenset[str]] = frozenset(
    {
        CONF_BREEDER,
        CONF_CULTIVAR,
        CONF_OUTDOOR_HUMIDITY_SENSOR,
        CONF_OUTDOOR_WEATHER_ENTITY,
        CONF_RUN_NAME,
        CONF_RUN_NOTES,
        CONF_SUBSTRATE_NOTE,
        "body",
        "export_path",
        "file_path",
        "focus",
        "latitude",
        "longitude",
        "snapshot_paths",
        "tags",
        "text",
        "timelapse_paths",
    }
)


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
    """Normalize ``mapping`` to JSON-safe structures and redact sensitive keys."""
    seen: set[int] = {id(mapping)}
    safe: dict[str, Any] = {_json_key(k): _convert(v, seen) for k, v in mapping.items()}
    return async_redact_data(safe, TO_REDACT)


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
            "irrigation_zones": {
                zone_id: rt for zone_id, rt in sorted(data.irrigation_zones.items())
            },
        }
    )


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> dict[str, Any]:
    """Return a redacted diagnostics bundle for a KrautControl growbox."""
    del hass
    # Preserve HA's canonical subentry order (matches existing diagnostics snapshots).
    subentries = [
        {
            "subentry_id": sub.subentry_id,
            "subentry_type": sub.subentry_type,
            "title": sub.title,
            "data": _redact_mapping(sub.data),
        }
        for sub in entry.subentries.values()
    ]

    payload: dict[str, Any] = {
        "entry": {
            "title": entry.title,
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
