"""Interactive Home Assistant Repair flows for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import probatio as vol
from homeassistant.components.repairs import ConfirmRepairFlow, RepairsFlow, RepairsFlowResult
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import Context, HomeAssistant, valid_entity_id
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import selector

from ..activity_log import async_fire_command_event
from ..binding_uniqueness import check_rebind_actuator_uniqueness
from ..bindings import (
    BINDING_ROLE_CONTROL_DOMAINS,
    ENTITY_BINDING_DOMAINS,
    collect_referenced_actuator_entities,
    collect_referenced_sensor_entities,
    iter_stored_device_bindings,
    normalize_stored_device_bindings,
)
from ..const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_HUMIDITY_SENSORS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from ..engine import ActuatorRole
from ..identifiers import entry_display_name
from ..lung_room_siblings import iter_lung_room_siblings, lung_room_key
from ..runs.entry_runs import async_clear_irrigation_lockout
from .issues import (
    CONF_REMOVE_ENTITY,
    CONF_REPLACEMENT_ENTITY,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
)


def _matching_keys_in_mapping(mapping: Mapping[str, Any], entity_id: str) -> list[str]:
    matched: list[str] = []
    for key, val in mapping.items():
        if val == entity_id or (isinstance(val, list) and entity_id in val):
            matched.append(key)
        elif key == CONF_TENT_CAMERAS and isinstance(val, list):
            if any(
                isinstance(item, Mapping) and item.get("entity_id") == entity_id for item in val
            ):
                matched.append(key)
    return matched


def _matching_binding_domains(data: Mapping[str, Any], entity_id: str) -> list[tuple[str, ...]]:
    """Return allowed domain tuples for every canonical ``device_bindings`` slot referencing id."""
    if not isinstance(data.get(CONF_DEVICE_BINDINGS), (list, tuple)):
        return []
    matched: list[tuple[str, ...]] = []
    for binding in iter_stored_device_bindings(data):
        if binding.control == entity_id:
            matched.append(BINDING_ROLE_CONTROL_DOMAINS[binding.role])
        if binding.mode_select == entity_id:
            matched.append(ENTITY_BINDING_DOMAINS[CONF_BINDING_MODE_SELECT])
        if binding.power_switch == entity_id:
            matched.append(ENTITY_BINDING_DOMAINS[CONF_BINDING_POWER_SWITCH])
        if binding.power_sensor == entity_id:
            matched.append(ENTITY_BINDING_DOMAINS[CONF_BINDING_POWER_SENSOR])
    return matched


def _resolve_allowed_domains(entry: ConfigEntry[Any], old_entity_id: str) -> list[str]:
    """Return all compatible HA domains across every field referencing ``old_entity_id``."""
    keys: list[str] = [
        *_matching_keys_in_mapping(entry.data, old_entity_id),
        *_matching_keys_in_mapping(entry.options, old_entity_id),
    ]
    for sub in entry.subentries.values():
        keys.extend(_matching_keys_in_mapping(sub.data, old_entity_id))

    domain_tuples: list[tuple[str, ...]] = [
        *(ENTITY_BINDING_DOMAINS[k] for k in keys if k in ENTITY_BINDING_DOMAINS),
        *_matching_binding_domains(entry.data, old_entity_id),
    ]
    # Intersect domains across all fields referencing old_entity_id so one replacement fits
    # every binding; fall back to the old entity's own domain if fields have disjoint rules.
    if domain_tuples:
        common = set.intersection(*(set(tup) for tup in domain_tuples))
        if common:
            ordered = [d for d in domain_tuples[0] if d in common]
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
    return any(
        _lung_room_sub_requires_entity(other_sub, old_entity_id)
        for _, other_sub in iter_lung_room_siblings(
            hass, exclude_entry_id=entry_id, room_keys=shared_room_keys
        )
    )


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
                shared_room_keys.add(lung_room_key(sub))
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


def _replace_entity_in_bindings(
    raw_bindings: list[Any],
    old_entity_id: str,
    new_entity_id: str,
) -> tuple[list[dict[str, str]], bool]:
    updated_bindings: list[dict[str, Any]] = []
    changed = False
    for item in raw_bindings:
        if not isinstance(item, Mapping):
            continue
        rec = dict(item)
        for field in ("control", "mode_select", "power_switch", "power_sensor"):
            if rec.get(field) == old_entity_id:
                rec[field] = new_entity_id
                changed = True
        updated_bindings.append(rec)
    if not changed:
        return [], False
    return normalize_stored_device_bindings(updated_bindings), True


def _remove_entity_in_bindings(
    raw_bindings: list[Any],
    old_entity_id: str,
) -> tuple[list[dict[str, str]], bool]:
    remaining_bindings: list[dict[str, Any]] = []
    changed = False
    for item in raw_bindings:
        if not isinstance(item, Mapping):
            continue
        if item.get("control") == old_entity_id:
            changed = True
            continue
        rec = dict(item)
        for field in ("mode_select", "power_switch", "power_sensor"):
            if rec.get(field) == old_entity_id:
                rec.pop(field, None)
                changed = True
        remaining_bindings.append(rec)
    if not changed:
        return [], False
    return normalize_stored_device_bindings(remaining_bindings), True


def _replace_entity_in_cameras(
    raw_cameras: list[Any],
    old_entity_id: str,
    new_entity_id: str,
) -> tuple[list[dict[str, str]], bool]:
    updated_cams: list[dict[str, str]] = []
    seen_cams: set[str] = set()
    changed = False
    for item in raw_cameras:
        if not isinstance(item, Mapping):
            continue
        raw_eid = item.get("entity_id")
        if not isinstance(raw_eid, str) or not raw_eid:
            continue
        target_eid = new_entity_id if raw_eid == old_entity_id else raw_eid
        if raw_eid == old_entity_id:
            changed = True
        if target_eid in seen_cams:
            continue
        seen_cams.add(target_eid)
        cam_entry: dict[str, str] = {"entity_id": target_eid}
        if isinstance(item.get("label"), str) and item["label"].strip():
            cam_entry["label"] = item["label"].strip()
        updated_cams.append(cam_entry)
    return updated_cams, changed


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
        elif key == CONF_DEVICE_BINDINGS and isinstance(val, list):
            updated_bindings, bindings_changed = _replace_entity_in_bindings(
                val, old_entity_id, new_entity_id
            )
            if bindings_changed:
                mapping[CONF_DEVICE_BINDINGS] = updated_bindings
                changed = True
        elif key == CONF_TENT_CAMERAS and isinstance(val, list):
            updated_cams, cam_changed = _replace_entity_in_cameras(
                val, old_entity_id, new_entity_id
            )
            if cam_changed:
                mapping[CONF_TENT_CAMERAS] = updated_cams
                changed = True
        elif key == CONF_SENSOR_PLACEMENTS and isinstance(val, Mapping) and old_entity_id in val:
            # Carry the old probe's placement onto the replacement unless already assigned.
            updated = dict(val)
            placement = updated.pop(old_entity_id)
            updated.setdefault(new_entity_id, placement)
            mapping[key] = updated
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
        elif key == CONF_DEVICE_BINDINGS and isinstance(val, list):
            remaining_bindings, bindings_changed = _remove_entity_in_bindings(val, old_entity_id)
            if bindings_changed:
                mapping[CONF_DEVICE_BINDINGS] = remaining_bindings
                changed = True
        elif key == CONF_TENT_CAMERAS and isinstance(val, list):
            remaining_cams = [
                dict(item)
                for item in val
                if isinstance(item, Mapping) and item.get("entity_id") != old_entity_id
            ]
            if len(remaining_cams) != len(val):
                if remaining_cams:
                    mapping[CONF_TENT_CAMERAS] = remaining_cams
                else:
                    mapping.pop(CONF_TENT_CAMERAS, None)
                    mapping[CONF_CAMERA_SNAPSHOTS_PER_DAY] = 0
                changed = True
        elif key == CONF_SENSOR_PLACEMENTS and isinstance(val, Mapping) and old_entity_id in val:
            updated = dict(val)
            updated.pop(old_entity_id, None)
            if updated:
                mapping[key] = updated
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
        for other_entry, other_sub in iter_lung_room_siblings(
            self.hass, exclude_entry_id=entry.entry_id, room_keys={room_key}
        ):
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
                if remove_requested and sub.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING:
                    has_control = bool(str(sub_data.get(CONF_BINDING_CONTROL_ENTITY) or "").strip())
                    has_aux = any(
                        bool(str(sub_data.get(slot_key) or "").strip())
                        for slot_key in (
                            CONF_BINDING_MODE_SELECT,
                            CONF_BINDING_POWER_SWITCH,
                            CONF_BINDING_POWER_SENSOR,
                        )
                    )
                    if not has_control or not has_aux:
                        self.hass.config_entries.async_remove_subentry(entry, sub.subentry_id)
                        continue
                self.hass.config_entries.async_update_subentry(entry, sub, data=sub_data)
                if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                    room_key = lung_room_key(sub)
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
            elif not remove_requested and not check_rebind_actuator_uniqueness(
                self.hass,
                entry,
                old_entity_id=old_entity_id,
                new_entity_id=new_entity_id,
            ):
                errors[CONF_REPLACEMENT_ENTITY] = "actuator_already_assigned"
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
                target_option: str | None = _resolve_select_on_option(self.hass, mode_entity_id)
                # Invariant #4: never switch a GROW_LIGHT UIS port to "On" during a guarded
                # flowering dark period (or while unloaded when dark state cannot be verified);
                # switch to manual "Off" when offered or refuse takeover.
                if _is_grow_light_mode_entity(entry, self._data, mode_entity_id) and (
                    runtime_data is None
                    or (
                        runtime_data.coordinator.build_effective_targets().dark_period_light_leak_guard
                        and not runtime_data.coordinator.is_currently_lights_on()
                    )
                ):
                    target_option = _resolve_select_off_option(self.hass, mode_entity_id)
                    if target_option is None:
                        errors["base"] = "dark_period_light_blocked"

                if not errors and target_option is not None:
                    # Share one override-tracker Context across logbook and select_option so the
                    # coordinator does not mistake this takeover for a manual user override.
                    ctx = (
                        runtime_data.override_tracker.create_command_context(
                            (mode_entity_id,),
                            expected_state=target_option,
                        )
                        if runtime_data is not None
                        else Context()
                    )
                    entry_name = entry_display_name(entry)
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
                            {ATTR_ENTITY_ID: mode_entity_id, "option": target_option},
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
            if not await async_clear_irrigation_lockout(self.hass, entry, zone_id):
                errors["base"] = "lockout_condition_active"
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


def _is_grow_light_mode_entity(
    entry: ConfigEntry[Any],
    data: Mapping[str, Any],
    mode_entity_id: str,
) -> bool:
    """Return True when ``mode_entity_id`` controls a ``GROW_LIGHT`` actuator."""
    if data.get("role") == ActuatorRole.GROW_LIGHT.value:
        return True
    runtime_data = getattr(entry, "runtime_data", None)
    if runtime_data is not None:
        for adapter in runtime_data.coordinator.adapters.values():
            if adapter.role is ActuatorRole.GROW_LIGHT and adapter.mode_entity_id == mode_entity_id:
                return True
    return any(
        binding.role is ActuatorRole.GROW_LIGHT and binding.mode_select == mode_entity_id
        for binding in iter_stored_device_bindings(entry.data)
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


def _resolve_select_off_option(hass: HomeAssistant, entity_id: str) -> str | None:
    """Match an explicit 'Off' option on ``entity_id`` or return ``None`` if unavailable."""
    state = hass.states.get(entity_id)
    if state is not None:
        raw_opts = state.attributes.get("options")
        if isinstance(raw_opts, (list, tuple)):
            for opt in raw_opts:
                if str(opt).strip().lower() == "off":
                    return str(opt)
    return None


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
