"""Shared helpers for KrautControl Cockpit widget payload builders."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...const import (
    CONF_HUMIDITY_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
)
from ...engine import ActuatorRole, LimitInfo, SensorSample
from ...engine.models import LimitedActuatorSummary
from ...identifiers import entity_unique_id, friendly_entity_name
from ...models import KrautControlConfigEntry
from ...telemetry import read_sensor_list
from ..dashboard.common import _loaded_entries as _loaded_entries
from ..dashboard.common import _resolve_entry_in_list as _resolve_entry_in_list


def _resolve_entry_for_widget(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> KrautControlConfigEntry | None:
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    entity_reg = er.async_get(hass) if entity_id else None
    return _resolve_entry_in_list(
        loaded,
        growbox=growbox,
        entity_id=entity_id,
        entity_reg=entity_reg,
    )


def _build_entry_entity_map(
    entity_reg: er.EntityRegistry,
    entry_id: str,
) -> dict[str, str]:
    return {
        item.unique_id: item.entity_id
        for item in er.async_entries_for_config_entry(entity_reg, entry_id)
        if item.disabled_by is None
    }


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    entity_map: Mapping[str, str] | None = None,
) -> str | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    resolved_map = (
        entity_map if entity_map is not None else _build_entry_entity_map(entity_reg, entry_id)
    )
    return resolved_map.get(uid)


def read_tent_climate_probes(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, Any],
    entry_options: Mapping[str, Any],
    now_utc: datetime,
) -> tuple[tuple[SensorSample, ...], tuple[SensorSample, ...]]:
    """Read configured tent temperature and humidity probe samples with resolved placements."""
    raw_placements = entry_options.get(CONF_SENSOR_PLACEMENTS)
    placements: Mapping[str, Any] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    temp_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
        sensor_placements=placements,
    )
    rh_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_HUMIDITY_SENSORS, ()),
        now_utc=now_utc,
        sensor_placements=placements,
    )
    return temp_samples, rh_samples


def _friendly_name(hass: HomeAssistant, entity_id: str) -> str:
    return friendly_entity_name(hass, entity_id)


def _format_hhmm(minutes_value: float) -> str:
    total = int(round(minutes_value)) % 1440
    return f"{total // 60:02d}:{total % 60:02d}"


_LIMIT_SETTING_KEYS: Mapping[tuple[ActuatorRole, str], str] = {
    (ActuatorRole.EXHAUST_FAN, "user_max"): "max_exhaust_speed",
    (ActuatorRole.EXHAUST_FAN, "user_min"): "min_exhaust_speed",
    (ActuatorRole.EXHAUST_FAN, "quiet_hours"): "quiet_max_fan_pct",
    (ActuatorRole.CIRCULATION_FAN, "user_max"): "max_circulation_speed",
    (ActuatorRole.CIRCULATION_FAN, "user_min"): "min_circulation_speed",
    (ActuatorRole.CIRCULATION_FAN, "quiet_hours"): "quiet_max_circulation_pct",
    (ActuatorRole.GROW_LIGHT, "light_max"): "max_light_intensity",
    (ActuatorRole.GROW_LIGHT, "light_min_dim"): "min_dim_percent",
    (ActuatorRole.ROOM_VENTILATION, "quiet_hours"): "lung_room_quiet_max_ventilation",
}

_LIMIT_ENTITY_KEY_FALLBACK: Mapping[str, str] = {
    # Tent quiet-hour caps have no standalone HA number entity; fall back to the schedule switch.
    "quiet_max_fan_pct": "quiet_hours_enabled",
    "quiet_max_circulation_pct": "quiet_hours_enabled",
}


def resolve_limit_setting_key(
    role: ActuatorRole,
    limit: LimitInfo | LimitedActuatorSummary,
    *,
    for_entity: bool = False,
) -> str | None:
    """Resolve the governing Settings Hub (or HA entity) key for an active ``LimitInfo``."""
    if role is ActuatorRole.ROOM_VENTILATION and limit.kind == "lung_room_cap":
        key: str | None = (
            "lung_room_min_ventilation"
            if limit.unconstrained_pct < limit.applied_pct
            else "lung_room_max_ventilation"
        )
    else:
        key = _LIMIT_SETTING_KEYS.get((role, limit.kind))
    if key is None:
        return None
    if for_entity:
        return _LIMIT_ENTITY_KEY_FALLBACK.get(key, key)
    return key


def _not_found_empty_message(
    growbox: str | None,
    dash_labels: Mapping[str, str],
) -> str:
    return (
        dash_labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
        if growbox and growbox.strip()
        else dash_labels["empty_md"]
    )
