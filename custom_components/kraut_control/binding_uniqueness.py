"""Cross-entry and intra-entry actuator uniqueness validation for KrautControl."""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

from homeassistant.config_entries import ConfigEntry

from .bindings import iter_stored_device_bindings
from .coercion import opt_str
from .const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    DOMAIN,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from .engine.models import ActuatorRole

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant

type ActuatorSlotKind = Literal[
    "control",
    "mode_select",
    "power_switch",
    "tent_heater",
    "tent_cooler",
    "room_climate",
    "room_dehumidifier",
]


@dataclass(frozen=True, slots=True)
class ActuatorSlot:
    """Single actuator entity assignment with ownership metadata for uniqueness checks."""

    field_key: str
    entity_id: str
    owner_control: str | None = None
    slot_kind: ActuatorSlotKind = "control"


def _norm_eid(value: Any) -> str | None:
    cleaned = opt_str(value)
    return cleaned.lower() if cleaned is not None else None


def _slots_compatible(a: ActuatorSlot, b: ActuatorSlot) -> bool:
    """Return True when two slots claiming the same entity ID are an intentional shared binding."""
    # Reversible split-AC / heat-pump dual-use: one climate entity acting as both heater & cooler.
    if (
        a.entity_id.startswith("climate.")
        and a.owner_control is not None
        and a.owner_control == b.owner_control
        and {a.slot_kind, b.slot_kind} == {"tent_heater", "tent_cooler"}
    ):
        return True
    # Split-AC dual-use: one lung-room climate entity acting as both climate and dehumidifier.
    if (
        a.owner_control is not None
        and a.owner_control == b.owner_control
        and {a.slot_kind, b.slot_kind} == {"room_climate", "room_dehumidifier"}
    ):
        return True
    # Tent aux slot mirroring the same control's Device Wiring subentry aux slot.
    return (
        a.slot_kind in ("mode_select", "power_switch")
        and a.slot_kind == b.slot_kind
        and a.owner_control is not None
        and a.owner_control == b.owner_control
    )


def validate_actuator_uniqueness(
    candidates: Sequence[ActuatorSlot],
    existing: Sequence[ActuatorSlot] = (),
    *,
    section_fields: Collection[str] = (),
    error_code: str = "actuator_already_assigned",
) -> dict[str, str]:
    """Return a form-errors dict for any candidate actuator slot colliding with another slot."""
    errors: dict[str, str] = {}
    seen: list[ActuatorSlot] = list(existing)
    for cand in candidates:
        if any(
            prior.entity_id == cand.entity_id and not _slots_compatible(prior, cand)
            for prior in seen
        ):
            target_key = "base" if cand.field_key in section_fields else cand.field_key
            errors.setdefault(target_key, error_code)
        seen.append(cand)
    return errors


def tent_form_actuator_slots(
    draft: Mapping[str, Any],
    *,
    keys: Collection[str] | None = None,
) -> list[ActuatorSlot]:
    """Extract normalized actuator slots from a 3-step ConfigFlow draft mapping."""
    slots: list[ActuatorSlot] = []
    gl_ctrl = _norm_eid(draft.get(CONF_GROW_LIGHT))
    ex_ctrl = _norm_eid(draft.get(CONF_EXHAUST_FAN))
    single_specs: tuple[tuple[str, str | None, ActuatorSlotKind], ...] = (
        (CONF_GROW_LIGHT, gl_ctrl, "control"),
        (CONF_GROW_LIGHT_MODE_SELECT, gl_ctrl, "mode_select"),
        (CONF_GROW_LIGHT_POWER_SWITCH, gl_ctrl, "power_switch"),
        (CONF_EXHAUST_FAN, ex_ctrl, "control"),
        (CONF_EXHAUST_MODE_SELECT, ex_ctrl, "mode_select"),
        (CONF_EXHAUST_POWER_SWITCH, ex_ctrl, "power_switch"),
        (CONF_HUMIDIFIER, None, "control"),
        (CONF_DEHUMIDIFIER, None, "control"),
        (CONF_HEATER, None, "tent_heater"),
        (CONF_COOLER, None, "tent_cooler"),
    )
    for key, owner, kind in single_specs:
        if keys is not None and key not in keys:
            continue
        if (eid := _norm_eid(draft.get(key))) is not None:
            resolved_owner = (
                eid
                if (kind in ("control", "tent_heater", "tent_cooler") and owner is None)
                else owner
            )
            slots.append(
                ActuatorSlot(
                    field_key=key,
                    entity_id=eid,
                    owner_control=resolved_owner,
                    slot_kind=kind,
                )
            )
    if keys is None or CONF_CIRCULATION_FANS in keys:
        raw_circ = draft.get(CONF_CIRCULATION_FANS)
        if isinstance(raw_circ, (list, tuple)):
            seen_circ: set[str] = set()
            for item in raw_circ:
                if (fan_eid := _norm_eid(item)) is not None and fan_eid not in seen_circ:
                    seen_circ.add(fan_eid)
                    slots.append(
                        ActuatorSlot(
                            field_key=CONF_CIRCULATION_FANS,
                            entity_id=fan_eid,
                            owner_control=fan_eid,
                            slot_kind="control",
                        )
                    )
    return slots


def lung_room_actuator_slots(
    data: Mapping[str, Any],
    *,
    room_scope: str = "lung_room",
) -> list[ActuatorSlot]:
    """Extract normalized actuator slots from a Lung Room data mapping."""
    slots: list[ActuatorSlot] = []
    single_specs: tuple[tuple[str, ActuatorSlotKind], ...] = (
        (CONF_ROOM_VENTILATION_ENTITY, "control"),
        (CONF_ROOM_EXTRACT_FAN, "control"),
        (CONF_ROOM_DEHUMIDIFIER, "room_dehumidifier"),
        (CONF_ROOM_HUMIDIFIER, "control"),
        (CONF_ROOM_CLIMATE, "room_climate"),
    )
    for key, kind in single_specs:
        if (eid := _norm_eid(data.get(key))) is not None:
            slots.append(
                ActuatorSlot(
                    field_key=key,
                    entity_id=eid,
                    owner_control=room_scope,
                    slot_kind=kind,
                )
            )
    raw_covers = data.get(CONF_SHADING_COVERS)
    if isinstance(raw_covers, (list, tuple)):
        seen_covers: set[str] = set()
        for item in raw_covers:
            if (cov_eid := _norm_eid(item)) is not None and cov_eid not in seen_covers:
                seen_covers.add(cov_eid)
                slots.append(
                    ActuatorSlot(
                        field_key=CONF_SHADING_COVERS,
                        entity_id=cov_eid,
                        owner_control=room_scope,
                        slot_kind="control",
                    )
                )
    return slots


def collect_entry_actuator_slots(
    entry: ConfigEntry[Any],
    *,
    include_tent: bool = True,
    include_irrigation: bool = True,
    include_lung_room: bool = True,
    include_device_bindings: bool = True,
    exclude_subentry_id: str | None = None,
) -> list[ActuatorSlot]:
    """Collect normalized actuator slots across ``entry`` and selected subentry types."""
    slots: list[ActuatorSlot] = []
    if include_tent:
        for binding in iter_stored_device_bindings(entry.data):
            ctrl = binding.control.strip().lower()
            ctrl_kind: ActuatorSlotKind = (
                "tent_heater"
                if binding.role is ActuatorRole.HEATER
                else ("tent_cooler" if binding.role is ActuatorRole.COOLER else "control")
            )
            slots.append(
                ActuatorSlot(
                    field_key=binding.role.value,
                    entity_id=ctrl,
                    owner_control=ctrl,
                    slot_kind=ctrl_kind,
                )
            )
            if (mode := _norm_eid(binding.mode_select)) is not None:
                slots.append(
                    ActuatorSlot(
                        field_key=CONF_BINDING_MODE_SELECT,
                        entity_id=mode,
                        owner_control=ctrl,
                        slot_kind="mode_select",
                    )
                )
            if (sw := _norm_eid(binding.power_switch)) is not None:
                slots.append(
                    ActuatorSlot(
                        field_key=CONF_BINDING_POWER_SWITCH,
                        entity_id=sw,
                        owner_control=ctrl,
                        slot_kind="power_switch",
                    )
                )

    for sub in entry.subentries.values():
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        if include_irrigation and sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE:
            if (irr_eid := _norm_eid(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None:
                slots.append(
                    ActuatorSlot(
                        field_key=CONF_IRRIGATION_ACTUATOR,
                        entity_id=irr_eid,
                        slot_kind="control",
                    )
                )
        elif include_lung_room and sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
            slots.extend(
                lung_room_actuator_slots(sub.data, room_scope=f"lung_room:{sub.subentry_id}")
            )
        elif include_device_bindings and sub.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING:
            ctrl_opt = _norm_eid(sub.data.get(CONF_BINDING_CONTROL_ENTITY))
            if (mode := _norm_eid(sub.data.get(CONF_BINDING_MODE_SELECT))) is not None:
                slots.append(
                    ActuatorSlot(
                        field_key=CONF_BINDING_MODE_SELECT,
                        entity_id=mode,
                        owner_control=ctrl_opt,
                        slot_kind="mode_select",
                    )
                )
            if (sw := _norm_eid(sub.data.get(CONF_BINDING_POWER_SWITCH))) is not None:
                slots.append(
                    ActuatorSlot(
                        field_key=CONF_BINDING_POWER_SWITCH,
                        entity_id=sw,
                        owner_control=ctrl_opt,
                        slot_kind="power_switch",
                    )
                )

    return slots


def check_rebind_actuator_uniqueness(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    old_entity_id: str,
    new_entity_id: str,
) -> bool:
    """Return True if replacing ``old_entity_id`` with ``new_entity_id`` keeps actuators unique."""
    old_norm = _norm_eid(old_entity_id)
    new_norm = _norm_eid(new_entity_id)
    if old_norm is None or new_norm is None:
        return True

    rebound: list[ActuatorSlot] = []
    unchanged: list[ActuatorSlot] = []
    for slot in collect_entry_actuator_slots(entry):
        next_owner = new_norm if slot.owner_control == old_norm else slot.owner_control
        if slot.entity_id == old_norm:
            rebound.append(
                ActuatorSlot(
                    field_key=slot.field_key,
                    entity_id=new_norm,
                    owner_control=next_owner,
                    slot_kind=slot.slot_kind,
                )
            )
        else:
            unchanged.append(
                ActuatorSlot(
                    field_key=slot.field_key,
                    entity_id=slot.entity_id,
                    owner_control=next_owner,
                    slot_kind=slot.slot_kind,
                )
            )

    if not rebound:
        return True

    rebinds_irrigation = any(slot.field_key == CONF_IRRIGATION_ACTUATOR for slot in rebound)
    for other_entry in hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == entry.entry_id:
            continue
        if rebinds_irrigation:
            unchanged.extend(collect_entry_actuator_slots(other_entry))
        else:
            unchanged.extend(
                collect_entry_actuator_slots(
                    other_entry,
                    include_tent=False,
                    include_lung_room=False,
                    include_device_bindings=False,
                )
            )

    return not validate_actuator_uniqueness(rebound, unchanged)
