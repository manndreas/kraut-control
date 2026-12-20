"""Interactive Repair flows and automated issue synchronization for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

import probatio as vol
from homeassistant.components.repairs import ConfirmRepairFlow, RepairsFlow, RepairsFlowResult
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_ENTITY_ID, CONF_NAME
from homeassistant.core import Context, HomeAssistant, valid_entity_id
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound, ServiceValidationError
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import selector

from .adapters import AcInfinityUisAdapter, SwitchedDimmerAdapter
from .const import (
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from .engine import ControllerStatus, IrrigationZonePersistentState, IrrigationZoneStatus
from .i18n import t
from .identifiers import (
    config_entry_unique_id,
    entry_display_name,
    friendly_entity_name,
    strip_actuator_role_prefix,
)
from .logbook import async_fire_command_event
from .store import KrautControlStore
from .telemetry import opt_str as _opt_str
from .telemetry import read_binary

if TYPE_CHECKING:
    from .coordinator import GrowboxCoordinatorData, KrautControlCoordinator

ISSUE_MISSING_ENTITY_PREFIX = "missing_entity_"
ISSUE_UIS_CONFLICT_PREFIX = "ac_infinity_mode_conflict_"
ISSUE_IRRIGATION_LOCKOUT_PREFIX = "irrigation_lockout_"
ISSUE_EMPTY_TANK_PREFIX = "empty_tank_"
ISSUE_ACTUATOR_POWER_FAULT_PREFIX = "actuator_power_fault_"

CONF_REPLACEMENT_ENTITY = "replacement_entity"
CONF_REMOVE_ENTITY = "remove_entity"

_KEY_ALLOWED_DOMAINS: dict[str, tuple[str, ...]] = {
    CONF_TEMP_SENSORS: ("sensor",),
    CONF_HUMIDITY_SENSORS: ("sensor",),
    CONF_EXHAUST_POWER_SENSOR: ("sensor",),
    CONF_IR_LEAF_TEMP_SENSOR: ("sensor",),
    CONF_TENT_DOOR_SENSOR: ("binary_sensor",),
    CONF_LEAK_SENSOR: ("binary_sensor",),
    CONF_PPFD_SENSOR: ("sensor",),
    CONF_CO2_SENSOR: ("sensor",),
    CONF_POWER_SENSOR: ("sensor",),
    CONF_HUMIDIFIER_POWER_SENSOR: ("sensor",),
    CONF_DEHUMIDIFIER_POWER_SENSOR: ("sensor",),
    CONF_OUTDOOR_WEATHER_ENTITY: ("weather", "sensor"),
    CONF_TENT_CAMERA: ("camera", "image"),
    CONF_GROW_LIGHT: ("light", "switch", "number", "select"),
    CONF_GROW_LIGHT_POWER_SWITCH: ("switch",),
    CONF_EXHAUST_FAN: ("fan", "switch", "number", "select"),
    CONF_EXHAUST_MODE_SELECT: ("select",),
    CONF_CIRCULATION_FANS: ("fan", "switch", "number", "select"),
    CONF_HUMIDIFIER: ("humidifier", "switch", "fan"),
    CONF_DEHUMIDIFIER: ("humidifier", "switch", "fan", "climate"),
    CONF_HEATER: ("climate", "switch"),
    CONF_COOLER: ("climate", "switch", "fan"),
    CONF_ROOM_TEMP_SENSORS: ("sensor",),
    CONF_ROOM_HUMIDITY_SENSORS: ("sensor",),
    CONF_WINDOW_SENSORS: ("binary_sensor",),
    CONF_ROOM_VENTILATION_ENTITY: ("select", "fan", "number"),
    CONF_ROOM_EXTRACT_FAN: ("fan",),
    CONF_ROOM_DEHUMIDIFIER: ("humidifier", "switch", "fan", "climate"),
    CONF_ROOM_HUMIDIFIER: ("humidifier", "switch", "fan"),
    CONF_ROOM_CLIMATE: ("climate",),
    CONF_SHADING_COVERS: ("cover",),
    CONF_IRRIGATION_ACTUATOR: ("switch", "valve"),
    CONF_SOIL_MOISTURE_SENSOR: ("sensor",),
    CONF_RESERVOIR_EMPTY_SENSOR: ("binary_sensor",),
    CONF_PUMP_POWER_SENSOR: ("sensor",),
    CONF_EC_SENSOR: ("sensor",),
    CONF_PH_SENSOR: ("sensor",),
    CONF_WATER_TEMP_SENSOR: ("sensor",),
    CONF_CONTAINER_HUMIDITY_SENSOR: ("sensor",),
    CONF_CONTAINER_TEMP_SENSOR: ("sensor",),
}


def collect_referenced_sensor_entities(entry: ConfigEntry[Any]) -> set[str]:
    """Collect all non-actuator source entity IDs referenced by ``entry`` and subentries."""
    refs: set[str] = set()
    for list_key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        for item in entry.data.get(list_key, ()):
            if isinstance(item, str) and item:
                refs.add(item)

    if isinstance(exh_pw := entry.data.get(CONF_EXHAUST_POWER_SENSOR), str) and exh_pw:
        refs.add(exh_pw)

    for opt_key in (
        CONF_IR_LEAF_TEMP_SENSOR,
        CONF_TENT_DOOR_SENSOR,
        CONF_LEAK_SENSOR,
        CONF_PPFD_SENSOR,
        CONF_CO2_SENSOR,
        CONF_POWER_SENSOR,
        CONF_HUMIDIFIER_POWER_SENSOR,
        CONF_DEHUMIDIFIER_POWER_SENSOR,
        CONF_OUTDOOR_WEATHER_ENTITY,
        CONF_TENT_CAMERA,
    ):
        val = entry.options.get(opt_key)
        if isinstance(val, str) and val:
            refs.add(val)

    for sub in entry.subentries.values():
        for list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS, CONF_WINDOW_SENSORS):
            for item in sub.data.get(list_key, ()):
                if isinstance(item, str) and item:
                    refs.add(item)
        for single_key in (
            CONF_SOIL_MOISTURE_SENSOR,
            CONF_RESERVOIR_EMPTY_SENSOR,
            CONF_PUMP_POWER_SENSOR,
            CONF_EC_SENSOR,
            CONF_PH_SENSOR,
            CONF_WATER_TEMP_SENSOR,
            CONF_CONTAINER_HUMIDITY_SENSOR,
            CONF_CONTAINER_TEMP_SENSOR,
        ):
            val = sub.data.get(single_key)
            if isinstance(val, str) and val:
                refs.add(val)

    return refs


def collect_referenced_actuator_entities(entry: ConfigEntry[Any]) -> set[str]:
    """Collect all configured actuator entity IDs referenced by ``entry`` and its subentries."""
    refs: set[str] = set()
    for single_key in (
        CONF_GROW_LIGHT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_EXHAUST_FAN,
        CONF_EXHAUST_MODE_SELECT,
        CONF_HUMIDIFIER,
        CONF_DEHUMIDIFIER,
        CONF_HEATER,
        CONF_COOLER,
    ):
        val = entry.data.get(single_key)
        if isinstance(val, str) and val:
            refs.add(val)

    for item in entry.data.get(CONF_CIRCULATION_FANS, ()):
        if isinstance(item, str) and item:
            refs.add(item)

    for sub in entry.subentries.values():
        for sub_key in (
            CONF_ROOM_VENTILATION_ENTITY,
            CONF_ROOM_EXTRACT_FAN,
            CONF_ROOM_DEHUMIDIFIER,
            CONF_ROOM_HUMIDIFIER,
            CONF_ROOM_CLIMATE,
            CONF_IRRIGATION_ACTUATOR,
        ):
            val = sub.data.get(sub_key)
            if isinstance(val, str) and val:
                refs.add(val)
        for cov in sub.data.get(CONF_SHADING_COVERS, ()):
            if isinstance(cov, str) and cov:
                refs.add(cov)

    return refs


def _belongs_to_entry(issue_id: str, entry_id: str) -> bool:
    if issue_id == f"{ISSUE_EMPTY_TANK_PREFIX}{entry_id}":
        return True
    return any(
        issue_id.startswith(f"{prefix}{entry_id}_")
        for prefix in (
            ISSUE_MISSING_ENTITY_PREFIX,
            ISSUE_UIS_CONFLICT_PREFIX,
            ISSUE_IRRIGATION_LOCKOUT_PREFIX,
            ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
        )
    )


def delete_entry_repair_issues(hass: HomeAssistant, entry_id: str) -> None:
    """Remove all Repair issues scoped to ``entry_id``."""
    issue_reg = ir.async_get(hass)
    stale_ids = [
        issue_id
        for (domain, issue_id) in list(issue_reg.issues)
        if domain == DOMAIN and _belongs_to_entry(issue_id, entry_id)
    ]
    for issue_id in stale_ids:
        ir.async_delete_issue(hass, DOMAIN, issue_id)


def _collect_power_fault_entities(
    coordinator: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> list[str]:
    entry = coordinator.entry
    power_fault_eids: list[str] = []
    for ev in data.result.safety_events:
        if ev.code == "grow_light_no_power":
            light_eid = str(entry.data.get(CONF_GROW_LIGHT, "")).strip()
            if light_eid and light_eid not in power_fault_eids:
                power_fault_eids.append(light_eid)
            continue
        base_code, _, target_id = ev.code.partition(":")
        resolved_target = strip_actuator_role_prefix(target_id) if target_id else ""
        if (
            base_code
            in (
                "exhaust_fan_failure",
                "circulation_fan_failure",
                "heater_no_power",
                "cooler_no_power",
            )
            and resolved_target
            and resolved_target not in power_fault_eids
        ):
            power_fault_eids.append(resolved_target)
    # Scope shared lung-room faults to the primary entry to avoid duplicate Repair alerts.
    if coordinator.is_primary_room_entry:
        for room_eid in data.room_power_fault_entities:
            resolved_room_eid = strip_actuator_role_prefix(room_eid)
            if resolved_room_eid not in power_fault_eids:
                power_fault_eids.append(resolved_room_eid)
    return power_fault_eids


def _sync_empty_tank_repair(
    hass: HomeAssistant,
    *,
    entry_id: str,
    growbox_name: str,
    data: GrowboxCoordinatorData,
    active_issue_ids: set[str],
) -> None:
    empty_tank_codes = {
        ev.code for ev in data.result.safety_events if ev.code.endswith("_tank_empty_or_idle")
    }
    if data.result.status is not ControllerStatus.FAULT_EMPTY_TANK and not empty_tank_codes:
        return
    tank_issue_id = f"{ISSUE_EMPTY_TANK_PREFIX}{entry_id}"
    active_issue_ids.add(tank_issue_id)
    has_hum = "humidifier_tank_empty_or_idle" in empty_tank_codes
    has_dehum = "dehumidifier_tank_empty_or_idle" in empty_tank_codes
    appliance_key = (
        "both"
        if (has_hum and has_dehum)
        else "humidifier"
        if has_hum
        else "dehumidifier"
        if has_dehum
        else "generic"
    )
    appliance_label = t(hass.config.language, f"repairs.empty_tank_appliances.{appliance_key}")
    ir.async_create_issue(
        hass,
        DOMAIN,
        tank_issue_id,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        translation_placeholders={
            "growbox": growbox_name,
            "appliance": appliance_label,
        },
        data={"entry_id": entry_id},
    )


def sync_coordinator_repairs(
    coordinator: KrautControlCoordinator,
    data: GrowboxCoordinatorData,
) -> None:
    """Create or auto-resolve Home Assistant Repair issues after a coordinator tick."""
    # Skip during HA boot while external integrations are still restoring entity states.
    if data.in_startup_grace:
        return

    hass = coordinator.hass
    entry = coordinator.entry
    growbox_name = entry_display_name(entry)
    active_issue_ids: set[str] = set()

    # 1) Missing / renamed source sensor or actuator entities
    referenced_all = collect_referenced_sensor_entities(
        entry
    ) | collect_referenced_actuator_entities(entry)
    for entity_id in sorted(referenced_all):
        if hass.states.get(entity_id) is None:
            issue_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{entry.entry_id}_{entity_id}"
            active_issue_ids.add(issue_id)
            ir.async_create_issue(
                hass,
                DOMAIN,
                issue_id,
                is_fixable=True,
                severity=ir.IssueSeverity.WARNING,
                translation_key="missing_source_entity",
                translation_placeholders={
                    "growbox": growbox_name,
                    "entity_id": entity_id,
                },
                data={
                    "entry_id": entry.entry_id,
                    "missing_entity_id": entity_id,
                },
            )

    # 2) AC Infinity UIS autonomous mode conflict (exhaust, circulation, or any UIS port)
    for act_id, adapter in coordinator.adapters.items():
        if (
            isinstance(adapter, (AcInfinityUisAdapter, SwitchedDimmerAdapter))
            and adapter.has_controller_mode_conflict()
        ):
            issue_id = f"{ISSUE_UIS_CONFLICT_PREFIX}{entry.entry_id}_{act_id}"
            active_issue_ids.add(issue_id)
            mode_entity = adapter.mode_entity_id or ""
            ir.async_create_issue(
                hass,
                DOMAIN,
                issue_id,
                is_fixable=True,
                severity=ir.IssueSeverity.WARNING,
                translation_key="ac_infinity_mode_conflict",
                translation_placeholders={
                    "growbox": growbox_name,
                    "entity_id": mode_entity or act_id,
                },
                data={
                    "entry_id": entry.entry_id,
                    "mode_entity_id": mode_entity,
                },
            )

    # 3) Empty humidifier / dehumidifier tank detection (auto-clears once refilled)
    _sync_empty_tank_repair(
        hass,
        entry_id=entry.entry_id,
        growbox_name=growbox_name,
        data=data,
        active_issue_ids=active_issue_ids,
    )

    # 4) Latched Irrigation Zone safety lockouts
    for zone_id, rt in data.irrigation_zones.items():
        if rt.result.state.locked_status is not None:
            lock_issue_id = f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}{entry.entry_id}_{zone_id}"
            active_issue_ids.add(lock_issue_id)
            raw_reason = rt.result.state.locked_status.value
            reason_label = _localize_lockout_reason(hass.config.language, raw_reason)
            ir.async_create_issue(
                hass,
                DOMAIN,
                lock_issue_id,
                is_fixable=True,
                severity=ir.IssueSeverity.ERROR,
                translation_key="irrigation_zone_lockout",
                translation_placeholders={
                    "growbox": growbox_name,
                    "zone": rt.config.name,
                    "reason": reason_label,
                },
                data={
                    "entry_id": entry.entry_id,
                    "zone_id": zone_id,
                    "zone": rt.config.name,
                    "reason": reason_label,
                },
            )

    # 4b) Actuator power-loss faults (auto-clears once normal power draw resumes)
    for act_eid in _collect_power_fault_entities(coordinator, data):
        pf_issue_id = f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry.entry_id}_{act_eid}"
        active_issue_ids.add(pf_issue_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            pf_issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="actuator_no_power",
            translation_placeholders={
                "growbox": growbox_name,
                "actuator": friendly_entity_name(hass, act_eid),
            },
            data={"entry_id": entry.entry_id, "entity_id": act_eid},
        )

    # 5) Auto-resolve cleared issues and sweep stale issues for rebound/deleted configs
    issue_reg = ir.async_get(hass)
    for domain, issue_id in list(issue_reg.issues):
        if (
            domain == DOMAIN
            and _belongs_to_entry(issue_id, entry.entry_id)
            and issue_id not in active_issue_ids
        ):
            ir.async_delete_issue(hass, DOMAIN, issue_id)


def _localize_lockout_reason(language: str | None, raw_reason: str) -> str:
    try:
        return t(language, f"repairs.lockout_reasons.{raw_reason}")
    except KeyError:
        return raw_reason


def _matching_keys_in_mapping(mapping: Mapping[str, Any], entity_id: str) -> list[str]:
    matched: list[str] = []
    for key, val in mapping.items():
        if val == entity_id or (isinstance(val, list) and entity_id in val):
            matched.append(key)
    return matched


def _resolve_allowed_domains(entry: ConfigEntry[Any], old_entity_id: str) -> list[str]:
    """Return all compatible HA domains across every field referencing ``old_entity_id``."""
    keys: list[str] = [
        *_matching_keys_in_mapping(entry.data, old_entity_id),
        *_matching_keys_in_mapping(entry.options, old_entity_id),
    ]
    for sub in entry.subentries.values():
        keys.extend(_matching_keys_in_mapping(sub.data, old_entity_id))

    matched_keys = [k for k in keys if k in _KEY_ALLOWED_DOMAINS]
    domain_sets = [set(_KEY_ALLOWED_DOMAINS[k]) for k in matched_keys]
    # Intersect domains across all fields referencing old_entity_id so one replacement fits
    # every binding; fall back to the old entity's own domain if fields have disjoint rules.
    if domain_sets:
        common = set.intersection(*domain_sets)
        if common:
            ordered = [d for d in _KEY_ALLOWED_DOMAINS[matched_keys[0]] if d in common]
            for extra in sorted(common):
                if extra not in ordered:
                    ordered.append(extra)
            return ordered
    return [old_entity_id.split(".", maxsplit=1)[0]]


def _lung_room_sub_requires_entity(sub: Any, old_entity_id: str) -> bool:
    for req_list_key in (CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS):
        vals = sub.data.get(req_list_key)
        if isinstance(vals, list) and old_entity_id in vals and len(vals) <= 1:
            return True
    return False


def _sibling_lung_room_requires_entity(
    hass: HomeAssistant,
    entry_id: str,
    shared_room_keys: set[str],
    old_entity_id: str,
) -> bool:
    for other_entry in hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == entry_id:
            continue
        for other_sub in other_entry.subentries.values():
            if other_sub.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
                continue
            other_key = config_entry_unique_id(
                str(other_sub.data.get(CONF_ROOM_NAME, other_sub.title))
            )
            if other_key in shared_room_keys and _lung_room_sub_requires_entity(
                other_sub, old_entity_id
            ):
                return True
    return False


def _can_unbind_entity(
    entry: ConfigEntry[Any],
    old_entity_id: str,
    *,
    hass: HomeAssistant | None = None,
) -> bool:
    """Return True if ``old_entity_id`` can be removed without breaking required fields."""
    for req_list_key in (CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS):
        vals = entry.data.get(req_list_key)
        if isinstance(vals, list) and old_entity_id in vals and len(vals) <= 1:
            return False

    shared_room_keys: set[str] = set()
    for sub in entry.subentries.values():
        if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
            if _lung_room_sub_requires_entity(sub, old_entity_id):
                return False
            if _matching_keys_in_mapping(sub.data, old_entity_id):
                shared_room_keys.add(
                    config_entry_unique_id(str(sub.data.get(CONF_ROOM_NAME, sub.title)))
                )
        elif sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            if sub.data.get(CONF_IRRIGATION_ACTUATOR) == old_entity_id:
                return False
            if (
                sub.data.get(CONF_IRRIGATION_MODE) == IRRIGATION_MODE_MOISTURE_AUTOPILOT
                and sub.data.get(CONF_SOIL_MOISTURE_SENSOR) == old_entity_id
            ):
                return False
        elif sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER:
            if sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR) == old_entity_id:
                return False

    # Lung-room unbinds mirror to sibling growboxes sharing the room, so block unbinding
    # if any sibling relies on old_entity_id as its sole remaining temp/humidity sensor.
    if hass is not None and shared_room_keys:
        return not _sibling_lung_room_requires_entity(
            hass, entry.entry_id, shared_room_keys, old_entity_id
        )
    return True


def _replace_entity_in_mapping(
    mapping: dict[str, Any],
    old_entity_id: str,
    new_entity_id: str,
) -> bool:
    changed = False
    for key, val in list(mapping.items()):
        if val == old_entity_id:
            mapping[key] = new_entity_id
            changed = True
        elif isinstance(val, list) and old_entity_id in val:
            replaced = [new_entity_id if item == old_entity_id else item for item in val]
            mapping[key] = list(dict.fromkeys(replaced))
            changed = True
    return changed


def _remove_entity_in_mapping(
    mapping: dict[str, Any],
    old_entity_id: str,
) -> bool:
    changed = False
    for key, val in list(mapping.items()):
        if val == old_entity_id:
            mapping.pop(key, None)
            changed = True
        elif isinstance(val, list) and old_entity_id in val:
            remaining = [item for item in val if item != old_entity_id]
            if remaining:
                mapping[key] = remaining
            else:
                mapping.pop(key, None)
            changed = True
    return changed


class RebindMissingEntityRepairFlow(RepairsFlow):
    """Interactive Repair flow rebinding or unbinding a renamed/removed source entity."""

    def __init__(self, data: dict[str, str | int | float | None] | None) -> None:
        super().__init__()
        self._data = data or {}

    def _sync_shared_lung_room_entity_update(
        self,
        entry: ConfigEntry[Any],
        room_key: str,
        *,
        old_entity_id: str,
        new_entity_id: str,
        remove_requested: bool,
    ) -> None:
        for other_entry in self.hass.config_entries.async_entries(DOMAIN):
            if other_entry.entry_id == entry.entry_id:
                continue
            for other_sub in list(other_entry.subentries.values()):
                if other_sub.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
                    continue
                other_key = config_entry_unique_id(
                    str(other_sub.data.get(CONF_ROOM_NAME, other_sub.title))
                )
                if other_key != room_key:
                    continue
                other_data = dict(other_sub.data)
                other_changed = (
                    _remove_entity_in_mapping(other_data, old_entity_id)
                    if remove_requested
                    else _replace_entity_in_mapping(other_data, old_entity_id, new_entity_id)
                )
                if other_changed:
                    self.hass.config_entries.async_update_subentry(
                        other_entry,
                        other_sub,
                        data=other_data,
                    )
                    sibling_refs = collect_referenced_sensor_entities(
                        other_entry
                    ) | collect_referenced_actuator_entities(other_entry)
                    if old_entity_id not in sibling_refs:
                        ir.async_delete_issue(
                            self.hass,
                            DOMAIN,
                            f"{ISSUE_MISSING_ENTITY_PREFIX}{other_entry.entry_id}_{old_entity_id}",
                        )

    def _apply_entity_replacement_or_removal(
        self,
        entry: ConfigEntry[Any],
        *,
        old_entity_id: str,
        new_entity_id: str,
        remove_requested: bool,
    ) -> None:
        new_data = dict(entry.data)
        new_opts = dict(entry.options)
        if remove_requested:
            data_changed = _remove_entity_in_mapping(new_data, old_entity_id)
            opts_changed = _remove_entity_in_mapping(new_opts, old_entity_id)
        else:
            data_changed = _replace_entity_in_mapping(new_data, old_entity_id, new_entity_id)
            opts_changed = _replace_entity_in_mapping(new_opts, old_entity_id, new_entity_id)
        if data_changed or opts_changed:
            self.hass.config_entries.async_update_entry(
                entry,
                data=new_data,
                options=new_opts,
            )
        for sub in list(entry.subentries.values()):
            sub_data = dict(sub.data)
            sub_changed = (
                _remove_entity_in_mapping(sub_data, old_entity_id)
                if remove_requested
                else _replace_entity_in_mapping(sub_data, old_entity_id, new_entity_id)
            )
            if sub_changed:
                self.hass.config_entries.async_update_subentry(entry, sub, data=sub_data)
                if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                    room_key = config_entry_unique_id(str(sub.data.get(CONF_ROOM_NAME, sub.title)))
                    self._sync_shared_lung_room_entity_update(
                        entry,
                        room_key,
                        old_entity_id=old_entity_id,
                        new_entity_id=new_entity_id,
                        remove_requested=remove_requested,
                    )

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> RepairsFlowResult:
        """Select replacement entity (or unbind optional entity) and update config in place."""
        entry_id = str(self._data.get("entry_id", ""))
        old_entity_id = str(self._data.get("missing_entity_id", ""))
        entry = self.hass.config_entries.async_get_entry(entry_id)
        if entry is None or not old_entity_id:
            return self.async_abort(reason="entry_not_found")

        allowed_domains = _resolve_allowed_domains(entry, old_entity_id)
        can_unbind = _can_unbind_entity(entry, old_entity_id, hass=self.hass)
        errors: dict[str, str] = {}

        if user_input is not None:
            remove_requested = bool(user_input.get(CONF_REMOVE_ENTITY, False)) and can_unbind
            raw_new = user_input.get(CONF_REPLACEMENT_ENTITY)
            new_entity_id = str(raw_new).strip() if isinstance(raw_new, str) else ""

            if not remove_requested and not new_entity_id:
                errors[CONF_REPLACEMENT_ENTITY] = "replacement_or_remove_required"
            elif not remove_requested and (
                not valid_entity_id(new_entity_id)
                or new_entity_id == old_entity_id
                or new_entity_id.split(".", maxsplit=1)[0] not in allowed_domains
            ):
                errors[CONF_REPLACEMENT_ENTITY] = "invalid_replacement_entity"
            else:
                self._apply_entity_replacement_or_removal(
                    entry,
                    old_entity_id=old_entity_id,
                    new_entity_id=new_entity_id,
                    remove_requested=remove_requested,
                )
                return self.async_create_entry(data={})

        selector_cfg = selector.EntitySelectorConfig(
            domain=allowed_domains[0] if len(allowed_domains) == 1 else allowed_domains
        )
        schema_fields: dict[Any, Any] = {}
        if can_unbind:
            schema_fields[vol.Optional(CONF_REPLACEMENT_ENTITY)] = selector.EntitySelector(
                selector_cfg
            )
            schema_fields[vol.Optional(CONF_REMOVE_ENTITY, default=False)] = (
                selector.BooleanSelector()
            )
        else:
            schema_fields[vol.Required(CONF_REPLACEMENT_ENTITY)] = selector.EntitySelector(
                selector_cfg
            )

        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(schema_fields),
            errors=errors,
            description_placeholders={"entity_id": old_entity_id},
        )


class AcInfinityConflictRepairFlow(RepairsFlow):
    """Switch an AC Infinity UIS port from internal Auto/VPD to manual HA control."""

    def __init__(self, data: dict[str, str | int | float | None] | None) -> None:
        super().__init__()
        self._data = data or {}

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> RepairsFlowResult:
        """Confirm switching the UIS port mode select to 'On'."""
        entry_id = str(self._data.get("entry_id", ""))
        mode_entity_id = str(self._data.get("mode_entity_id", ""))
        entry = self.hass.config_entries.async_get_entry(entry_id) if entry_id else None
        if entry is None:
            return self.async_abort(reason="entry_not_found")

        errors: dict[str, str] = {}
        if user_input is not None:
            runtime_data = getattr(entry, "runtime_data", None)
            if not mode_entity_id or not self.hass.services.has_service("select", "select_option"):
                errors["base"] = "mode_switch_failed"
            else:
                on_option = _resolve_select_on_option(self.hass, mode_entity_id)
                # Share one override-tracker Context across logbook and select_option so the
                # coordinator does not mistake this takeover for a manual user override.
                ctx = (
                    runtime_data.override_tracker.create_command_context(
                        (mode_entity_id,),
                        expected_state=on_option,
                    )
                    if runtime_data is not None
                    else Context()
                )
                entry_name = str(entry.data.get(CONF_NAME) or entry.title or "")
                async_fire_command_event(
                    self.hass,
                    name=entry_name or None,
                    reason_key="ac_infinity_mode_takeover",
                    target_entity_id=mode_entity_id,
                    manual=True,
                    context=ctx,
                )
                try:
                    await self.hass.services.async_call(
                        "select",
                        "select_option",
                        {ATTR_ENTITY_ID: mode_entity_id, "option": on_option},
                        blocking=True,
                        context=ctx,
                    )
                except HomeAssistantError, TimeoutError, ServiceNotFound:
                    errors["base"] = "mode_switch_failed"
            if not errors:
                if runtime_data is not None:
                    await runtime_data.coordinator.async_refresh()
                return self.async_create_entry(data={})

        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({}),
            errors=errors,
            description_placeholders={"entity_id": mode_entity_id},
        )


def _is_unloaded_lockout_condition_active(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    zone_id: str,
    locked_status: IrrigationZoneStatus | None,
) -> bool:
    """Return True if the live leak or empty-reservoir sensor is still active."""
    if locked_status is IrrigationZoneStatus.LOCKED_LEAK:
        leak_eid = _opt_str(entry.options.get(CONF_LEAK_SENSOR))
        return leak_eid is not None and read_binary(hass, leak_eid)
    if locked_status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR:
        sub = entry.subentries.get(zone_id)
        res_eid = _opt_str(sub.data.get(CONF_RESERVOIR_EMPTY_SENSOR)) if sub is not None else None
        return res_eid is not None and read_binary(hass, res_eid)
    return False


class IrrigationLockoutRepairFlow(RepairsFlow):
    """Clear a latched irrigation safety lockout directly from Home Assistant Repairs."""

    def __init__(self, data: dict[str, str | int | float | None] | None) -> None:
        super().__init__()
        self._data = data or {}

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> RepairsFlowResult:
        """Confirm physical inspection of the zone and clear the lockout."""
        entry_id = str(self._data.get("entry_id", ""))
        zone_id = str(self._data.get("zone_id", ""))
        entry = self.hass.config_entries.async_get_entry(entry_id)
        if entry is None or not zone_id:
            return self.async_abort(reason="entry_not_found")

        errors: dict[str, str] = {}
        if user_input is not None:
            runtime_data = getattr(entry, "runtime_data", None)
            if runtime_data is not None:
                try:
                    await runtime_data.coordinator.async_clear_zone_lockout(zone_id)
                except ServiceValidationError:
                    errors["base"] = "lockout_condition_active"
            else:
                # Entry is unloaded: still check live safety sensors before clearing persisted
                # state, and only zero daily_runtime_seconds when clearing LOCKED_DAILY_CAP.
                store = KrautControlStore(self.hass, entry.entry_id)
                state = await store.async_load()
                prev = state.irrigation_zones.get(zone_id, IrrigationZonePersistentState())
                if _is_unloaded_lockout_condition_active(
                    self.hass, entry, zone_id, prev.locked_status
                ):
                    errors["base"] = "lockout_condition_active"
                else:
                    reset_daily_cap = prev.locked_status is IrrigationZoneStatus.LOCKED_DAILY_CAP
                    state.irrigation_zones[zone_id] = IrrigationZonePersistentState(
                        daily_runtime_seconds=0.0
                        if reset_daily_cap
                        else prev.daily_runtime_seconds,
                        last_completed_watering_at=prev.last_completed_watering_at,
                    )
                    await store.async_save(state)
            if not errors:
                return self.async_create_entry(data={})

        sub = entry.subentries.get(zone_id)
        zone_name = str(self._data.get("zone") or (sub.title if sub is not None else zone_id))
        reason_label = str(self._data.get("reason") or "")
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({}),
            errors=errors,
            description_placeholders={"zone": zone_name, "reason": reason_label},
        )


def _resolve_select_on_option(hass: HomeAssistant, entity_id: str) -> str:
    """Match the select entity's 'On' option case-insensitively across integrations."""
    state = hass.states.get(entity_id)
    if state is not None:
        raw_opts = state.attributes.get("options")
        if isinstance(raw_opts, (list, tuple)):
            for opt in raw_opts:
                if str(opt).strip().lower() == "on":
                    return str(opt)
    return "On"


async def async_create_fix_flow(
    hass: HomeAssistant,
    issue_id: str,
    data: dict[str, str | int | float | None] | None,
) -> RepairsFlow:
    """Create the appropriate interactive RepairsFlow for ``issue_id``."""
    del hass
    if issue_id.startswith(ISSUE_MISSING_ENTITY_PREFIX):
        return RebindMissingEntityRepairFlow(data)
    if issue_id.startswith(ISSUE_UIS_CONFLICT_PREFIX):
        return AcInfinityConflictRepairFlow(data)
    if issue_id.startswith(ISSUE_IRRIGATION_LOCKOUT_PREFIX):
        return IrrigationLockoutRepairFlow(data)
    return ConfirmRepairFlow()
