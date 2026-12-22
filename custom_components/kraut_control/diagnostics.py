"""Redacted Diagnostics support for KrautControl config entries."""

from __future__ import annotations

import math
from dataclasses import asdict
from datetime import datetime, time
from enum import Enum
from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.core import HomeAssistant

from .const import CONF_OUTDOOR_HUMIDITY_SENSOR, CONF_OUTDOOR_WEATHER_ENTITY
from .models import KrautControlConfigEntry, KrautControlRuntimeData

TO_REDACT: set[str] = {
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    "body",
    "breeder",
    "cultivar",
    "export_path",
    "file_path",
    "latitude",
    "longitude",
    "note",
    "notes",
    "run_name",
    "snapshot_path",
    "snapshot_paths",
    "substrate_note",
    "text",
    "timelapse_path",
    "timelapse_paths",
}


def _json_safe(value: Any) -> Any:
    """Recursively convert enums, times, sets, and non-finite floats for JSON export."""
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (datetime, time)):
        return value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    if isinstance(value, (set, frozenset)):
        return sorted((_json_safe(v) for v in value), key=str)
    return value


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> dict[str, Any]:
    """Return a redacted diagnostics bundle for a KrautControl growbox."""
    del hass
    # Guard against unloaded or failed entries where runtime_data is unset.
    runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)

    subentries = [
        {
            "subentry_id": sub.subentry_id,
            "subentry_type": sub.subentry_type,
            "title": sub.title,
            "data": async_redact_data(dict(sub.data), TO_REDACT),
        }
        for sub in entry.subentries.values()
    ]

    payload: dict[str, Any] = {
        "entry": {
            "title": entry.title,
            "version": entry.version,
            "minor_version": entry.minor_version,
            "data": async_redact_data(dict(entry.data), TO_REDACT),
            "options": async_redact_data(dict(entry.options), TO_REDACT),
            "subentries": subentries,
        },
    }

    if runtime_data is not None and runtime_data.coordinator.data is not None:
        coord = runtime_data.coordinator
        data = coord.data
        payload["runtime"] = async_redact_data(
            {
                "stored_state": _json_safe(runtime_data.state.to_dict()),
                "in_startup_grace": data.in_startup_grace,
                "sensor_degraded": data.sensor_degraded,
                "snapshot": _json_safe(asdict(data.snapshot)),
                "result": _json_safe(asdict(data.result)),
                "room_arbitration": (
                    _json_safe(asdict(data.room_arbitration))
                    if data.room_arbitration is not None
                    else None
                ),
                "irrigation_zones": {
                    zone_id: _json_safe(asdict(rt))
                    for zone_id, rt in sorted(data.irrigation_zones.items())
                },
            },
            TO_REDACT,
        )

    return payload
