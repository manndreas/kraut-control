"""Interactive Home Assistant Repair flows for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final

import probatio as vol
from homeassistant.components.repairs import ConfirmRepairFlow, RepairsFlow, RepairsFlowResult
from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigSubentry
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import Context, HomeAssistant, valid_entity_id
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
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
from ..coercion import dt_to_iso, opt_str
from ..const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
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
    CONF_SENSOR_CALIBRATIONS,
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
from ..i18n import normalize_language, t
from ..identifiers import entry_display_name, friendly_entity_name
from ..lung_room_siblings import iter_lung_room_siblings, lung_room_key
from ..models import KrautControlConfigEntry, KrautControlRuntimeData, async_get_domain_data
from ..runs.entry_runs import (
    async_acknowledge_fire_shutdown_for_entry,
    async_clear_irrigation_lockout,
    async_load_live_entry_state,
)
from .issues import (
    CONF_REMOVE_ENTITY,
    CONF_REPLACEMENT_ENTITY,
    ISSUE_FIRE_SHUTDOWN_PREFIX,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
)

__all__ = (
    "AcInfinityConflictRepairFlow",
    "FireShutdownRepairFlow",
    "IrrigationLockoutRepairFlow",
    "RebindMissingEntityRepairFlow",
    "async_create_fix_flow",
)

type _RepairIssueData = Mapping[str, str | int | float | None]

_GROWBOX_REQUIRED_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_TEMP_SENSORS,
    CONF_HUMIDITY_SENSORS,
)
_LUNG_ROOM_REQUIRED_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_HUMIDITY_SENSORS,
)
_BINDING_AUX_SLOT_KEYS: Final[tuple[str, ...]] = (
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_BINDING_POWER_SENSOR,
)
_BINDING_REPLACE_FIELDS: Final[tuple[str, ...]] = (
    "control",
    "mode_select",
    "power_switch",
    "power_sensor",
)
_BINDING_REMOVE_FIELDS: Final[tuple[str, ...]] = (
    "mode_select",
    "power_switch",
    "power_sensor",
)
_VALID_CAMERA_PREFIXES: Final[tuple[str, ...]] = ("camera.", "image.")
_SELECT_DOMAIN: Final = "select"
_SELECT_OPTION_SERVICE: Final = "select_option"
_DEFAULT_UIS_ON_OPTION: Final = "On"
_UIS_TAKEOVER_REASON_KEY: Final = "ac_infinity_mode_takeover"


def _resolve_entry(
    hass: HomeAssistant,
    raw_entry_id: object,
) -> KrautControlConfigEntry | None:
    """Resolve a KrautControl ConfigEntry from raw repair issue data."""
    entry_id = opt_str(raw_entry_id)
    if entry_id is None:
        return None
    entry = hass.config_entries.async_get_entry(entry_id)
    if entry is None or entry.domain != DOMAIN:
        return None
    return entry


def _loaded_runtime[T](entry: ConfigEntry[T]) -> KrautControlRuntimeData | None:
    """Return ``entry.runtime_data`` only when ``entry`` is loaded and not unloading."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime: object = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
        return None
    return runtime


def _str_matches_exact(raw: object, target: str) -> bool:
    """Return True when ``raw`` is a string matching ``target`` after trimming whitespace."""
    return isinstance(raw, str) and raw.strip() == target


def _camera_item_entity_id(item: object) -> str | None:
    """Return the canonical entity ID for a ``tent_cameras`` mapping or bare camera string."""
    if isinstance(item, Mapping):
        raw = opt_str(item.get("entity_id"))
        if raw is None:
            return None
        lowered = raw.lower()
        return lowered if raw.isascii() and valid_entity_id(lowered) else raw
    raw = opt_str(item)
    if raw is None or not raw.isascii():
        return None
    lowered = raw.lower()
    if lowered.startswith(_VALID_CAMERA_PREFIXES) and valid_entity_id(lowered):
        return lowered
    return None


def _matching_keys_in_mapping(mapping: Mapping[str, object], entity_id: str) -> list[str]:
    """Return config keys in ``mapping`` referencing ``entity_id``."""
    target = entity_id.strip()
    if not target:
        return []
    target_lower = target.lower()
    matched: list[str] = []
    for key, val in mapping.items():
        if key == CONF_TENT_CAMERAS and isinstance(val, (list, tuple)):
            if any(
                (cam_eid := _camera_item_entity_id(item)) is not None
                and cam_eid.lower() == target_lower
                for item in val
            ):
                matched.append(key)
        elif _str_matches_exact(val, target) or (
            isinstance(val, (list, tuple)) and any(_str_matches_exact(item, target) for item in val)
        ):
            matched.append(key)
    return matched


def _matching_binding_domains(
    data: Mapping[str, object],
    entity_id: str,
) -> list[tuple[str, ...]]:
    """Return allowed domain tuples for every canonical ``device_bindings`` slot referencing id."""
    target = entity_id.strip()
    if not target:
        return []
    matched: list[tuple[str, ...]] = []
    for binding in iter_stored_device_bindings(data):
        if binding.control == target:
            matched.append(BINDING_ROLE_CONTROL_DOMAINS[binding.role])
        if binding.mode_select == target:
            matched.append(ENTITY_BINDING_DOMAINS[CONF_BINDING_MODE_SELECT])
        if binding.power_switch == target:
            matched.append(ENTITY_BINDING_DOMAINS[CONF_BINDING_POWER_SWITCH])
        if binding.power_sensor == target:
            matched.append(ENTITY_BINDING_DOMAINS[CONF_BINDING_POWER_SENSOR])
    return matched


def _resolve_allowed_domains[T](entry: ConfigEntry[T], old_entity_id: str) -> list[str]:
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
            return list(dict.fromkeys(d for d in domain_tuples[0] if d in common))
    return [old_entity_id.strip().split(".", maxsplit=1)[0].lower()]


def _mapping_requires_entity_in_lists(
    mapping: Mapping[str, object],
    keys: tuple[str, ...],
    old_entity_id: str,
) -> bool:
    """Return True when removing ``old_entity_id`` would empty any required sensor list."""
    for req_list_key in keys:
        vals = mapping.get(req_list_key)
        if isinstance(vals, (list, tuple)):
            cleaned = {eid for item in vals if (eid := opt_str(item)) is not None}
            if old_entity_id in cleaned and len(cleaned) <= 1:
                return True
    return False


def _subentry_requires_entity(sub: ConfigSubentry, old_entity_id: str) -> bool:
    """Return True when ``sub`` cannot remain valid if ``old_entity_id`` is unbound."""
    if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
        return _mapping_requires_entity_in_lists(
            sub.data, _LUNG_ROOM_REQUIRED_SENSOR_KEYS, old_entity_id
        )
    if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
        if opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR)) == old_entity_id:
            return True
        return (
            sub.data.get(CONF_IRRIGATION_MODE) == IRRIGATION_MODE_MOISTURE_AUTOPILOT
            and opt_str(sub.data.get(CONF_SOIL_MOISTURE_SENSOR)) == old_entity_id
        )
    if sub.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER:
        return opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR)) == old_entity_id
    return False


def _sibling_lung_room_requires_entity(
    hass: HomeAssistant,
    entry_id: str,
    shared_room_keys: set[str],
    old_entity_id: str,
) -> bool:
    return any(
        _mapping_requires_entity_in_lists(
            other_sub.data, _LUNG_ROOM_REQUIRED_SENSOR_KEYS, old_entity_id
        )
        for _, other_sub in iter_lung_room_siblings(
            hass, exclude_entry_id=entry_id, room_keys=shared_room_keys
        )
    )


def _can_unbind_entity[T](
    entry: ConfigEntry[T],
    old_entity_id: str,
    *,
    hass: HomeAssistant | None = None,
) -> bool:
    """Return True if ``old_entity_id`` can be removed without breaking required fields."""
    target = old_entity_id.strip()
    if _mapping_requires_entity_in_lists(entry.data, _GROWBOX_REQUIRED_SENSOR_KEYS, target):
        return False

    shared_room_keys: set[str] = set()
    for sub in entry.subentries.values():
        if _subentry_requires_entity(sub, target):
            return False
        if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM and _matching_keys_in_mapping(
            sub.data, target
        ):
            shared_room_keys.add(lung_room_key(sub))

    # Lung-room unbinds mirror to sibling growboxes sharing the room, so block unbinding
    # if any sibling relies on old_entity_id as its sole remaining temp/humidity sensor.
    if hass is not None and shared_room_keys:
        return not _sibling_lung_room_requires_entity(
            hass, entry.entry_id, shared_room_keys, target
        )
    return True


def _mutate_entity_in_bindings(
    raw_bindings: Sequence[object],
    old_entity_id: str,
    new_entity_id: str | None,
) -> tuple[list[dict[str, str]], bool]:
    """Replace (or when ``new_entity_id`` is ``None``, remove) ``old_entity_id`` in bindings."""
    updated_bindings: list[dict[str, object]] = []
    changed = False
    fields = _BINDING_REPLACE_FIELDS if new_entity_id is not None else _BINDING_REMOVE_FIELDS
    for item in raw_bindings:
        if not isinstance(item, Mapping):
            continue
        if new_entity_id is None and opt_str(item.get("control")) == old_entity_id:
            changed = True
            continue
        rec: dict[str, object] = dict(item)
        for field in fields:
            if opt_str(rec.get(field)) == old_entity_id:
                if new_entity_id is None:
                    rec.pop(field, None)
                else:
                    rec[field] = new_entity_id
                changed = True
        updated_bindings.append(rec)
    if not changed:
        return [], False
    return normalize_stored_device_bindings(updated_bindings), True


def _mutate_entity_in_cameras(
    raw_cameras: Sequence[object],
    old_entity_id: str,
    new_entity_id: str | None,
) -> tuple[list[dict[str, str]], bool]:
    """Replace (or when ``new_entity_id`` is ``None``, remove) ``old_entity_id`` in cameras."""
    old_norm = old_entity_id.strip().lower()
    updated_cams: list[dict[str, str]] = []
    seen_cams: set[str] = set()
    changed = False
    for item in raw_cameras:
        cam_eid = _camera_item_entity_id(item)
        if cam_eid is None:
            continue
        if cam_eid.lower() == old_norm:
            changed = True
            if new_entity_id is None:
                continue
            target_eid = new_entity_id
        else:
            target_eid = cam_eid
        dedup_key = target_eid.lower()
        if dedup_key in seen_cams:
            continue
        seen_cams.add(dedup_key)
        cam_entry: dict[str, str] = {"entity_id": target_eid}
        if isinstance(item, Mapping) and (label := opt_str(item.get("label"))) is not None:
            cam_entry["label"] = label
        updated_cams.append(cam_entry)
    if not changed:
        return [], False
    return updated_cams, True


def _mutate_bindings_field(
    mapping: dict[str, object],
    val: Sequence[object],
    old_entity_id: str,
    new_entity_id: str | None,
) -> bool:
    """Mutate ``CONF_DEVICE_BINDINGS`` in place when ``old_entity_id`` is referenced."""
    updated_bindings, bindings_changed = _mutate_entity_in_bindings(
        val, old_entity_id, new_entity_id
    )
    if bindings_changed:
        mapping[CONF_DEVICE_BINDINGS] = updated_bindings
    return bindings_changed


def _mutate_cameras_field(
    mapping: dict[str, object],
    val: Sequence[object],
    old_entity_id: str,
    new_entity_id: str | None,
) -> bool:
    """Mutate ``CONF_TENT_CAMERAS`` in place and disable cadence when the last camera is removed."""
    updated_cams, cam_changed = _mutate_entity_in_cameras(val, old_entity_id, new_entity_id)
    if not cam_changed:
        return False
    if updated_cams:
        mapping[CONF_TENT_CAMERAS] = updated_cams
    else:
        mapping.pop(CONF_TENT_CAMERAS, None)
        mapping[CONF_CAMERA_SNAPSHOTS_PER_DAY] = 0
    return True


def _mutate_sensor_placements_field(
    mapping: dict[str, object],
    key: str,
    val: Mapping[object, object],
    old_entity_id: str,
    new_entity_id: str | None,
) -> bool:
    """Migrate or prune ``old_entity_id`` inside ``CONF_SENSOR_PLACEMENTS``."""
    if old_entity_id not in val:
        return False
    updated = dict(val)
    placement = updated.pop(old_entity_id)
    if new_entity_id is not None:
        # Carry the old probe's placement onto the replacement unless already assigned.
        updated.setdefault(new_entity_id, placement)
    if updated:
        mapping[key] = updated
    else:
        mapping.pop(key, None)
    return True


def _mutate_sensor_calibrations_field(
    mapping: dict[str, object],
    key: str,
    val: Mapping[object, object],
    old_entity_id: str,
) -> bool:
    """Prune ``old_entity_id`` from ``CONF_SENSOR_CALIBRATIONS`` without copying offsets."""
    old_lower = old_entity_id.lower()
    matching_keys = [
        raw_k for raw_k in val if isinstance(raw_k, str) and raw_k.strip().lower() == old_lower
    ]
    if not matching_keys:
        return False
    # Never carry a physical sensor's calibration offset onto replacement hardware.
    updated = {raw_k: raw_v for raw_k, raw_v in val.items() if raw_k not in matching_keys}
    if updated:
        mapping[key] = updated
    else:
        mapping.pop(key, None)
    return True


def _mutate_entity_in_list(
    mapping: dict[str, object],
    key: str,
    values: Sequence[object],
    old_entity_id: str,
    new_entity_id: str | None,
) -> bool:
    """Replace or remove ``old_entity_id`` inside a list/tuple config field."""
    if not any(_str_matches_exact(item, old_entity_id) for item in values):
        return False
    if new_entity_id is None:
        remaining = [item for item in values if not _str_matches_exact(item, old_entity_id)]
        if remaining:
            mapping[key] = remaining
        else:
            mapping.pop(key, None)
    else:
        replaced = [
            new_entity_id if _str_matches_exact(item, old_entity_id) else item for item in values
        ]
        mapping[key] = list(dict.fromkeys(replaced))
    return True


def _mutate_mapping_field(
    mapping: dict[str, object],
    key: str,
    val: object,
    old_entity_id: str,
    new_entity_id: str | None,
) -> bool:
    """Mutate a single ``mapping[key]`` field if it references ``old_entity_id``."""
    if key == CONF_DEVICE_BINDINGS and isinstance(val, (list, tuple)):
        return _mutate_bindings_field(mapping, val, old_entity_id, new_entity_id)
    if key == CONF_TENT_CAMERAS and isinstance(val, (list, tuple)):
        return _mutate_cameras_field(mapping, val, old_entity_id, new_entity_id)
    if key == CONF_SENSOR_PLACEMENTS and isinstance(val, Mapping):
        return _mutate_sensor_placements_field(mapping, key, val, old_entity_id, new_entity_id)
    if key == CONF_SENSOR_CALIBRATIONS and isinstance(val, Mapping):
        return _mutate_sensor_calibrations_field(mapping, key, val, old_entity_id)
    if _str_matches_exact(val, old_entity_id):
        if new_entity_id is None:
            mapping.pop(key, None)
        else:
            mapping[key] = new_entity_id
        return True
    if isinstance(val, (list, tuple)):
        return _mutate_entity_in_list(mapping, key, val, old_entity_id, new_entity_id)
    return False


def _mutate_entity_in_mapping(
    mapping: dict[str, object],
    old_entity_id: str,
    new_entity_id: str | None,
) -> bool:
    """Replace ``old_entity_id`` with ``new_entity_id``, or remove it when ``new_entity_id`` is None."""
    old_clean = old_entity_id.strip()
    if not old_clean:
        return False
    changed = False
    for key, val in list(mapping.items()):
        if _mutate_mapping_field(mapping, key, val, old_clean, new_entity_id):
            changed = True
    return changed


def _is_orphaned_device_binding(sub_data: Mapping[str, object]) -> bool:
    """Return True when a device_binding subentry lost its control or all name/auxiliary slots."""
    has_control = opt_str(sub_data.get(CONF_BINDING_CONTROL_ENTITY)) is not None
    has_slot = opt_str(sub_data.get(CONF_BINDING_NAME)) is not None or any(
        opt_str(sub_data.get(slot_key)) is not None for slot_key in _BINDING_AUX_SLOT_KEYS
    )
    return not has_control or not has_slot


def _build_rebind_schema(allowed_domains: Sequence[str], *, can_unbind: bool) -> vol.Schema:
    """Build the entity-replacement form schema for optional or required bindings."""
    domain_filter: str | list[str] = (
        allowed_domains[0] if len(allowed_domains) == 1 else list(allowed_domains)
    )
    selector_cfg = selector.EntitySelectorConfig(domain=domain_filter)
    if can_unbind:
        return vol.Schema(
            {
                vol.Optional(CONF_REPLACEMENT_ENTITY): selector.EntitySelector(selector_cfg),
                vol.Optional(CONF_REMOVE_ENTITY, default=False): selector.BooleanSelector(),
            }
        )
    return vol.Schema(
        {
            vol.Required(CONF_REPLACEMENT_ENTITY): selector.EntitySelector(selector_cfg),
        }
    )


class _KrautRepairsFlow(RepairsFlow):
    """Shared RepairsFlow base storing a defensive copy of repair issue data."""

    def __init__(self, data: _RepairIssueData | None) -> None:
        super().__init__()
        self._data: dict[str, str | int | float | None] = (
            dict(data) if isinstance(data, Mapping) else {}
        )


class RebindMissingEntityRepairFlow(_KrautRepairsFlow):
    """Interactive Repair flow rebinding or unbinding a renamed/removed source entity."""

    def _sync_shared_lung_room_entity_update[T](
        self,
        entry: ConfigEntry[T],
        room_key: str,
        *,
        old_entity_id: str,
        target_entity_id: str | None,
    ) -> None:
        for other_entry, other_sub in iter_lung_room_siblings(
            self.hass, exclude_entry_id=entry.entry_id, room_keys={room_key}
        ):
            other_data: dict[str, object] = dict(other_sub.data)
            if _mutate_entity_in_mapping(other_data, old_entity_id, target_entity_id):
                self.hass.config_entries.async_update_subentry(
                    other_entry,
                    other_sub,
                    data=other_data,
                )
                other_opts: dict[str, object] = dict(other_entry.options)
                raw_cals = other_opts.get(CONF_SENSOR_CALIBRATIONS)
                if isinstance(raw_cals, Mapping) and _mutate_sensor_calibrations_field(
                    other_opts,
                    CONF_SENSOR_CALIBRATIONS,
                    raw_cals,
                    old_entity_id,
                ):
                    self.hass.config_entries.async_update_entry(
                        other_entry,
                        options=other_opts,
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

    def _apply_entity_replacement_or_removal[T](
        self,
        entry: ConfigEntry[T],
        *,
        old_entity_id: str,
        target_entity_id: str | None,
    ) -> None:
        new_data: dict[str, object] = dict(entry.data)
        new_opts: dict[str, object] = dict(entry.options)
        data_changed = _mutate_entity_in_mapping(new_data, old_entity_id, target_entity_id)
        opts_changed = _mutate_entity_in_mapping(new_opts, old_entity_id, target_entity_id)
        if data_changed or opts_changed:
            self.hass.config_entries.async_update_entry(
                entry,
                data=new_data,
                options=new_opts,
            )
        for sub in list(entry.subentries.values()):
            sub_data: dict[str, object] = dict(sub.data)
            if not _mutate_entity_in_mapping(sub_data, old_entity_id, target_entity_id):
                continue
            if (
                target_entity_id is None
                and sub.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING
                and _is_orphaned_device_binding(sub_data)
            ):
                self.hass.config_entries.async_remove_subentry(entry, sub.subentry_id)
                continue
            self.hass.config_entries.async_update_subentry(entry, sub, data=sub_data)
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                self._sync_shared_lung_room_entity_update(
                    entry,
                    lung_room_key(sub),
                    old_entity_id=old_entity_id,
                    target_entity_id=target_entity_id,
                )

    def _validate_replacement_entity[T](
        self,
        entry: ConfigEntry[T],
        *,
        old_entity_id: str,
        raw_replacement: object,
        allowed_domains: Sequence[str],
    ) -> tuple[str | None, str | None]:
        """Validate replacement entity input, returning ``(entity_id, error_code)``."""
        new_entity_id = opt_str(raw_replacement)
        if new_entity_id is None:
            return None, "replacement_or_remove_required"
        if (
            not valid_entity_id(new_entity_id)
            or new_entity_id.lower() == old_entity_id.lower()
            or new_entity_id.split(".", maxsplit=1)[0] not in allowed_domains
        ):
            return None, "invalid_replacement_entity"
        if not check_rebind_actuator_uniqueness(
            self.hass,
            entry,
            old_entity_id=old_entity_id,
            new_entity_id=new_entity_id,
        ):
            return None, "actuator_already_assigned"
        return new_entity_id, None

    async def async_step_init(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> RepairsFlowResult:
        """Select replacement entity (or unbind optional entity) and update config in place."""
        entry = _resolve_entry(self.hass, self._data.get("entry_id"))
        old_entity_id = opt_str(self._data.get("missing_entity_id"))
        if entry is None or old_entity_id is None:
            return self.async_abort(reason="entry_not_found")

        allowed_domains = _resolve_allowed_domains(entry, old_entity_id)
        can_unbind = _can_unbind_entity(entry, old_entity_id, hass=self.hass)
        errors: dict[str, str] = {}

        if user_input is not None:
            if user_input.get(CONF_REMOVE_ENTITY) is True and can_unbind:
                self._apply_entity_replacement_or_removal(
                    entry,
                    old_entity_id=old_entity_id,
                    target_entity_id=None,
                )
                return self.async_create_entry(data={})

            new_entity_id, error_code = self._validate_replacement_entity(
                entry,
                old_entity_id=old_entity_id,
                raw_replacement=user_input.get(CONF_REPLACEMENT_ENTITY),
                allowed_domains=allowed_domains,
            )
            if error_code is not None:
                errors[CONF_REPLACEMENT_ENTITY] = error_code
            else:
                self._apply_entity_replacement_or_removal(
                    entry,
                    old_entity_id=old_entity_id,
                    target_entity_id=new_entity_id,
                )
                return self.async_create_entry(data={})

        return self.async_show_form(
            step_id="init",
            data_schema=_build_rebind_schema(allowed_domains, can_unbind=can_unbind),
            errors=errors,
            description_placeholders={"entity_id": old_entity_id},
        )


def _is_guarded_dark_period(runtime_data: KrautControlRuntimeData) -> bool:
    """Return True when the flowering dark-period light-leak guard currently blocks light-on."""
    return (
        runtime_data.coordinator.build_effective_targets().dark_period_light_leak_guard
        and not runtime_data.coordinator.is_currently_lights_on()
    )


def _subentry_matches_grow_light_mode[T](entry: ConfigEntry[T], mode_norm: str) -> bool:
    """Return True when a ``device_binding`` subentry wires ``mode_norm`` to a grow light."""
    grow_light_controls = {
        binding.control.lower()
        for binding in iter_stored_device_bindings(entry.data)
        if binding.role is ActuatorRole.GROW_LIGHT
    }
    if not grow_light_controls:
        return False
    for sub in entry.subentries.values():
        if sub.subentry_type != SUBENTRY_TYPE_DEVICE_BINDING:
            continue
        sub_ctrl = opt_str(sub.data.get(CONF_BINDING_CONTROL_ENTITY))
        sub_mode = opt_str(sub.data.get(CONF_BINDING_MODE_SELECT))
        if (
            sub_ctrl is not None
            and sub_mode is not None
            and sub_ctrl.lower() in grow_light_controls
            and sub_mode.lower() == mode_norm
        ):
            return True
    return False


def _is_grow_light_mode_entity[T](
    entry: ConfigEntry[T],
    runtime_data: KrautControlRuntimeData | None,
    data: Mapping[str, object],
    mode_entity_id: str,
) -> bool:
    """Return True when ``mode_entity_id`` controls a ``GROW_LIGHT`` actuator."""
    if (
        raw_role := opt_str(data.get("role"))
    ) is not None and raw_role.lower() == ActuatorRole.GROW_LIGHT.value:
        return True
    mode_norm = mode_entity_id.lower()
    if runtime_data is not None:
        for adapter in runtime_data.coordinator.adapters.values():
            adapter_mode = opt_str(adapter.mode_entity_id)
            if (
                adapter.role is ActuatorRole.GROW_LIGHT
                and adapter_mode is not None
                and adapter_mode.lower() == mode_norm
            ):
                return True
    if any(
        binding.role is ActuatorRole.GROW_LIGHT
        and binding.mode_select is not None
        and binding.mode_select.lower() == mode_norm
        for binding in iter_stored_device_bindings(entry.data)
    ):
        return True
    return _subentry_matches_grow_light_mode(entry, mode_norm)


def _resolve_select_option(
    hass: HomeAssistant,
    entity_id: str,
    match: str,
    *,
    default: str | None = None,
) -> str | None:
    """Match ``match`` case-insensitively among ``entity_id``'s select options."""
    target = match.strip().lower()
    state = hass.states.get(entity_id)
    if state is not None:
        raw_opts = state.attributes.get("options")
        if isinstance(raw_opts, (list, tuple)):
            for opt in raw_opts:
                if isinstance(opt, str) and opt.strip().lower() == target:
                    return opt
    return default


def _resolve_uis_target_option[T](
    hass: HomeAssistant,
    entry: ConfigEntry[T],
    runtime_data: KrautControlRuntimeData | None,
    data: Mapping[str, object],
    mode_entity_id: str,
) -> str | None:
    """Return target select option, or ``None`` when dark-period guard blocks takeover."""
    # Never switch a GROW_LIGHT UIS port to "On" during a guarded flowering dark period (or
    # while unloaded when dark state cannot be verified); switch to manual "Off" or refuse.
    if _is_grow_light_mode_entity(entry, runtime_data, data, mode_entity_id) and (
        runtime_data is None or _is_guarded_dark_period(runtime_data)
    ):
        return _resolve_select_option(hass, mode_entity_id, "off")
    return _resolve_select_option(hass, mode_entity_id, "on", default=_DEFAULT_UIS_ON_OPTION)


class AcInfinityConflictRepairFlow(_KrautRepairsFlow):
    """Switch an AC Infinity UIS port from internal Auto/VPD to manual HA control."""

    async def _async_apply_mode_takeover[T](
        self,
        entry: ConfigEntry[T],
        mode_entity_id: str,
    ) -> str | None:
        """Switch ``mode_entity_id`` to manual HA control, returning an error key on failure."""
        if (
            not mode_entity_id
            or not valid_entity_id(mode_entity_id)
            or not mode_entity_id.startswith(f"{_SELECT_DOMAIN}.")
            or not self.hass.services.has_service(_SELECT_DOMAIN, _SELECT_OPTION_SERVICE)
        ):
            return "mode_switch_failed"

        runtime_data = _loaded_runtime(entry)
        target_option = _resolve_uis_target_option(
            self.hass,
            entry,
            runtime_data,
            self._data,
            mode_entity_id,
        )
        if target_option is None:
            return "dark_period_light_blocked"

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
        async_fire_command_event(
            self.hass,
            name=entry_display_name(entry),
            reason_key=_UIS_TAKEOVER_REASON_KEY,
            target_entity_id=mode_entity_id,
            manual=True,
            context=ctx,
        )
        try:
            await self.hass.services.async_call(
                _SELECT_DOMAIN,
                _SELECT_OPTION_SERVICE,
                {ATTR_ENTITY_ID: mode_entity_id, "option": target_option},
                blocking=True,
                context=ctx,
            )
        except HomeAssistantError, TimeoutError:
            return "mode_switch_failed"

        if (active_runtime := _loaded_runtime(entry)) is not None:
            await active_runtime.coordinator.async_refresh()
        return None

    async def async_step_init(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> RepairsFlowResult:
        """Confirm switching the UIS port mode select to manual control."""
        entry = _resolve_entry(self.hass, self._data.get("entry_id"))
        if entry is None:
            return self.async_abort(reason="entry_not_found")

        raw_mode = opt_str(self._data.get("mode_entity_id"))
        mode_entity_id = raw_mode.lower() if raw_mode is not None else ""
        errors: dict[str, str] = {}
        if user_input is not None:
            error_key = await self._async_apply_mode_takeover(entry, mode_entity_id)
            if error_key is None:
                return self.async_create_entry(data={})
            errors["base"] = error_key

        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({}),
            errors=errors,
            description_placeholders={"entity_id": mode_entity_id},
        )


class IrrigationLockoutRepairFlow(_KrautRepairsFlow):
    """Clear a latched irrigation safety lockout directly from Home Assistant Repairs."""

    async def async_step_init(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> RepairsFlowResult:
        """Confirm physical inspection of the zone and clear the lockout."""
        entry = _resolve_entry(self.hass, self._data.get("entry_id"))
        zone_id = opt_str(self._data.get("zone_id"))
        if entry is None or zone_id is None:
            return self.async_abort(reason="entry_not_found")
        sub = entry.subentries.get(zone_id)
        if sub is None or sub.subentry_type != SUBENTRY_TYPE_IRRIGATION_ZONE:
            return self.async_abort(reason="entry_not_found")

        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                cleared = await async_clear_irrigation_lockout(self.hass, entry, zone_id)
            except ServiceValidationError:
                cleared = False
            if cleared:
                return self.async_create_entry(data={})
            errors["base"] = "lockout_condition_active"

        zone_name = opt_str(self._data.get("zone")) or opt_str(sub.title) or zone_id
        reason_label = opt_str(self._data.get("reason")) or ""
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({}),
            errors=errors,
            description_placeholders={"zone": zone_name, "reason": reason_label},
        )


class FireShutdownRepairFlow(_KrautRepairsFlow):
    """Inspect live fire detectors and manually acknowledge a latched P0 fire shutdown."""

    async def _async_build_placeholders(
        self,
        entry: KrautControlConfigEntry,
    ) -> dict[str, str]:
        from ..coordinator.run_actions import (
            inspect_entry_fire_shutdown_state,
            inspect_fire_shutdown_state,
        )

        runtime = _loaded_runtime(entry)
        if runtime is not None:
            inspection = inspect_fire_shutdown_state(runtime.coordinator)
        else:
            state = await async_load_live_entry_state(self.hass, entry)
            room_key: str | None = None
            for sub in entry.subentries.values():
                if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                    room_key = lung_room_key(sub)
                    break
            room_latch = async_get_domain_data(self.hass).lung_room.room_fire_latch(room_key)
            inspection = inspect_entry_fire_shutdown_state(
                self.hass,
                entry,
                stored_latch=state.fire_shutdown,
                room_latch=room_latch,
                room_key=room_key,
            )

        lang = normalize_language(
            opt_str(getattr(getattr(self.hass, "config", None), "language", None))
        )
        detectors = (
            ", ".join(
                friendly_entity_name(self.hass, eid) for eid in inspection.triggered_by_entities
            )
            if inspection.triggered_by_entities
            else (opt_str(self._data.get("detectors")) or "—")
        )
        triggered_at = (
            dt_to_iso(inspection.triggered_at_utc) or opt_str(self._data.get("triggered_at")) or "—"
        )
        if inspection.active_alarm_entities:
            active_names = ", ".join(
                friendly_entity_name(self.hass, eid) for eid in inspection.active_alarm_entities
            )
            status_note = t(lang, "repairs.fire_status_active_alarm", detectors=active_names)
        elif inspection.unavailable_trigger_entities:
            unavail_names = ", ".join(
                friendly_entity_name(self.hass, eid)
                for eid in inspection.unavailable_trigger_entities
            )
            status_note = t(
                lang, "repairs.fire_status_unavailable_warning", detectors=unavail_names
            )
        else:
            status_note = t(lang, "repairs.fire_status_ready")

        return {
            "growbox": entry_display_name(entry),
            "detectors": detectors,
            "triggered_at": triggered_at,
            "status_note": status_note,
        }

    async def async_step_init(
        self,
        user_input: Mapping[str, object] | None = None,
    ) -> RepairsFlowResult:
        """Confirm physical inspection of growbox and room and acknowledge fire shutdown."""
        entry = _resolve_entry(self.hass, self._data.get("entry_id"))
        if entry is None:
            return self.async_abort(reason="entry_not_found")

        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                await async_acknowledge_fire_shutdown_for_entry(
                    self.hass,
                    entry,
                    allow_unavailable=True,
                )
            except ServiceValidationError:
                errors["base"] = "fire_detector_still_active"
            else:
                return self.async_create_entry(data={})

        placeholders = await self._async_build_placeholders(entry)
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({}),
            errors=errors,
            description_placeholders=placeholders,
        )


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
    if issue_id.startswith(ISSUE_FIRE_SHUTDOWN_PREFIX):
        return FireShutdownRepairFlow(data)
    return ConfirmRepairFlow()
