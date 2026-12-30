"""Read-only hardware wiring summary builder for the Settings Hub."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Final, Literal

from homeassistant.config_entries import ConfigSubentry
from homeassistant.helpers import entity_registry as er

from ....bindings import DeviceBinding
from ....coercion import opt_str
from ....const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_EC_SENSOR,
    CONF_FIRE_DETECTORS,
    CONF_HUMIDITY_SENSORS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_PH_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from ....engine.models import SensorPlacement
from ....i18n import t_or, t_section
from ....identifiers import friendly_entity_name
from ....settings_catalog import INTEGRATION_SETTINGS_URL
from ...schemas import (
    SensorPlacementKind,
    SettingsHardwareWiringSummary,
    SettingsWiringAmbiguousGroup,
    SettingsWiringBindingItem,
    SettingsWiringSensorItem,
    SettingsWiringSubentryItem,
)
from .rows_live import EntryHubCtx, read_entity_id_list

__all__ = ["build_hardware_wiring_summary"]

_VALID_PLACEMENTS: Final[dict[str, SensorPlacementKind]] = {
    SensorPlacement.CANOPY.value: "canopy",
    SensorPlacement.UPPER.value: "upper",
    SensorPlacement.LOWER.value: "lower",
    SensorPlacement.MONITOR_ONLY.value: "monitor_only",
}

_SUBENTRY_NAME_KEYS: Final[dict[str, str]] = {
    SUBENTRY_TYPE_LUNG_ROOM: CONF_ROOM_NAME,
    SUBENTRY_TYPE_IRRIGATION_ZONE: CONF_ZONE_NAME,
    SUBENTRY_TYPE_CURING_CONTAINER: CONF_CONTAINER_NAME,
    SUBENTRY_TYPE_DEVICE_BINDING: CONF_BINDING_NAME,
    SUBENTRY_TYPE_PHASE_RECIPE: CONF_RECIPE_NAME,
}

_SUBENTRY_GROUP_LABEL_KEYS: Final[dict[str, str]] = {
    SUBENTRY_TYPE_LUNG_ROOM: "lung_room",
    SUBENTRY_TYPE_IRRIGATION_ZONE: "irrigation",
    SUBENTRY_TYPE_CURING_CONTAINER: "curing",
    SUBENTRY_TYPE_DEVICE_BINDING: "device_wiring",
}

_SUBENTRY_SINGLE_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_CLIMATE,
    CONF_IRRIGATION_ACTUATOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_BINDING_POWER_SENSOR,
)

_SUBENTRY_LIST_ENTITY_KEYS: Final[tuple[str, ...]] = (
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_WINDOW_SENSORS,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_SHADING_COVERS,
)


def _normalize_placements(raw_placements: object) -> dict[str, SensorPlacementKind]:
    """Normalize configured sensor placement map keyed by lowercase entity ID."""
    if not isinstance(raw_placements, Mapping):
        return {}
    out: dict[str, SensorPlacementKind] = {}
    for raw_eid, raw_val in raw_placements.items():
        eid = opt_str(raw_eid)
        val = opt_str(raw_val)
        if eid is None or val is None:
            continue
        placement = _VALID_PLACEMENTS.get(val.lower())
        if placement is not None:
            out[eid.lower()] = placement
    return out


def _collect_subentry_entity_ids(data: Mapping[str, object]) -> list[str]:
    """Extract deduplicated entity IDs referenced by one ConfigSubentry."""
    eids: list[str] = []
    seen: set[str] = set()

    def _add_all(raw_items: Iterable[str]) -> None:
        for eid in raw_items:
            norm = eid.lower()
            if norm not in seen:
                seen.add(norm)
                eids.append(eid)

    for key in _SUBENTRY_SINGLE_ENTITY_KEYS:
        if (eid := opt_str(data.get(key))) is not None:
            _add_all((eid,))
    for list_key in _SUBENTRY_LIST_ENTITY_KEYS:
        _add_all(read_entity_id_list(data.get(list_key)))
    return eids


def _subentry_type_label(ctx: EntryHubCtx, subentry_type: str) -> str:
    """Resolve a localized type label for one attached ConfigSubentry."""
    if (group_key := _SUBENTRY_GROUP_LABEL_KEYS.get(subentry_type)) is not None:
        return str(ctx.hub["groups"][group_key])
    if subentry_type == SUBENTRY_TYPE_PHASE_RECIPE:
        return str(ctx.hub["items"]["phase_recipe"]["label"])
    return subentry_type


def _subentry_title(sub: ConfigSubentry) -> str:
    """Resolve display title for one ConfigSubentry."""
    name_key = _SUBENTRY_NAME_KEYS.get(sub.subentry_type)
    if name_key is not None and (named := opt_str(sub.data.get(name_key))) is not None:
        return named
    return opt_str(sub.title) or sub.subentry_id


def _is_cross_device_binding(
    entity_reg: er.EntityRegistry,
    binding: DeviceBinding,
) -> bool:
    """Return True when a binding spans 2+ HA devices or mixes device-backed & standalone entities."""
    entity_ids = list(
        dict.fromkeys(
            eid.lower()
            for raw in (
                binding.control,
                binding.mode_select,
                binding.power_switch,
                binding.power_sensor,
            )
            if (eid := opt_str(raw)) is not None
        )
    )
    if len(entity_ids) < 2:
        return False
    device_ids: set[str] = set()
    has_standalone = False
    for eid in entity_ids:
        reg = entity_reg.async_get(eid)
        dev_id = reg.device_id if reg is not None else None
        if dev_id is None:
            has_standalone = True
        else:
            device_ids.add(dev_id)
    return len(device_ids) >= 2 or (len(device_ids) == 1 and has_standalone)


def build_hardware_wiring_summary(ctx: EntryHubCtx) -> SettingsHardwareWiringSummary:
    """Build a strictly read-only hardware wiring summary for one growbox."""
    entry = ctx.entry
    resolution = ctx.resolved_bindings()

    bindings: list[SettingsWiringBindingItem] = []
    for binding in resolution.bindings:
        role_val = binding.role.value
        item: SettingsWiringBindingItem = {
            "role": role_val,
            "role_label": t_or(ctx.lang, f"logbook.roles.{role_val}", role_val),
            "actuator_id": binding.actuator_id or binding.control,
            "control_entity_id": binding.control,
            "control_name": opt_str(binding.name)
            or friendly_entity_name(ctx.hass, binding.control),
            "power_sensor_shared": bool(binding.power_sensor_shared),
        }
        if binding.mode_select is not None:
            item["mode_select_entity_id"] = binding.mode_select
        if binding.power_switch is not None:
            item["power_switch_entity_id"] = binding.power_switch
        if binding.power_sensor is not None:
            item["power_sensor_entity_id"] = binding.power_sensor
        if _is_cross_device_binding(ctx.entity_reg, binding):
            item["cross_device"] = True
        bindings.append(item)

    placement_map = _normalize_placements(entry.options.get(CONF_SENSOR_PLACEMENTS))
    placement_labels: Mapping[str, str] = t_section(ctx.lang, "sensor_placements")
    sensors: list[SettingsWiringSensorItem] = []
    sensor_specs: tuple[tuple[str, Literal["temperature", "humidity"]], ...] = (
        (CONF_TEMP_SENSORS, "temperature"),
        (CONF_HUMIDITY_SENSORS, "humidity"),
    )
    for metric_key, metric_name in sensor_specs:
        for eid in read_entity_id_list(entry.data.get(metric_key)):
            placement: SensorPlacementKind = placement_map.get(eid.lower(), "canopy")
            sensors.append(
                {
                    "entity_id": eid,
                    "name": friendly_entity_name(ctx.hass, eid),
                    "metric": metric_name,
                    "placement": placement,
                    "placement_label": placement_labels.get(placement, placement),
                }
            )
    for eid in read_entity_id_list(entry.options.get(CONF_FIRE_DETECTORS)):
        sensors.append(
            {
                "entity_id": eid,
                "name": friendly_entity_name(ctx.hass, eid),
                "metric": "fire_detector",
                "placement": "monitor_only",
                "placement_label": "P0",
            }
        )

    subentries: list[SettingsWiringSubentryItem] = [
        {
            "subentry_id": sub.subentry_id,
            "subentry_type": sub.subentry_type,
            "subentry_type_label": _subentry_type_label(ctx, sub.subentry_type),
            "title": _subentry_title(sub),
            "entity_ids": _collect_subentry_entity_ids(sub.data),
        }
        for sub in sorted(
            entry.subentries.values(),
            key=lambda s: (s.subentry_type, s.subentry_id),
        )
    ]

    summary: SettingsHardwareWiringSummary = {
        "bindings": bindings,
        "sensors": sensors,
        "subentries": subentries,
        "ambiguous_group_count": len(resolution.ambiguous_groups),
        "deep_link": INTEGRATION_SETTINGS_URL,
    }
    if resolution.ambiguous_groups:
        ambiguous_items: list[SettingsWiringAmbiguousGroup] = [
            {
                "role": group.role.value,
                "role_label": t_or(
                    ctx.lang,
                    f"logbook.roles.{group.role.value}",
                    group.role.value,
                ),
                "entity_ids": list(group.entity_ids),
                "reason": group.reason,
            }
            for group in resolution.ambiguous_groups
        ]
        summary["ambiguous_groups"] = ambiguous_items
    return summary
