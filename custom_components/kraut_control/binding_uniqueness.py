"""Cross-entry and intra-entry actuator uniqueness validation for KrautControl."""

from __future__ import annotations

from collections.abc import Collection, Iterator, Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Final, Literal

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
from .lung_room_siblings import iter_lung_room_siblings, lung_room_key

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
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

_CLIMATE_DUAL_USE_SLOT_PAIRS: Final[frozenset[frozenset[ActuatorSlotKind]]] = frozenset(
    {
        frozenset({"tent_heater", "tent_cooler"}),
        frozenset({"room_climate", "room_dehumidifier"}),
    }
)
_AUX_SLOT_KINDS: Final[frozenset[ActuatorSlotKind]] = frozenset({"mode_select", "power_switch"})

_TENT_SINGLE_SLOT_SPECS: Final[tuple[tuple[str, str | None, ActuatorSlotKind], ...]] = (
    (CONF_GROW_LIGHT, None, "control"),
    (CONF_GROW_LIGHT_MODE_SELECT, CONF_GROW_LIGHT, "mode_select"),
    (CONF_GROW_LIGHT_POWER_SWITCH, CONF_GROW_LIGHT, "power_switch"),
    (CONF_EXHAUST_FAN, None, "control"),
    (CONF_EXHAUST_MODE_SELECT, CONF_EXHAUST_FAN, "mode_select"),
    (CONF_EXHAUST_POWER_SWITCH, CONF_EXHAUST_FAN, "power_switch"),
    (CONF_HUMIDIFIER, None, "control"),
    (CONF_DEHUMIDIFIER, None, "control"),
    (CONF_HEATER, None, "tent_heater"),
    (CONF_COOLER, None, "tent_cooler"),
)

_LUNG_ROOM_SINGLE_SLOT_SPECS: Final[tuple[tuple[str, ActuatorSlotKind], ...]] = (
    (CONF_ROOM_VENTILATION_ENTITY, "control"),
    (CONF_ROOM_EXTRACT_FAN, "control"),
    (CONF_ROOM_DEHUMIDIFIER, "room_dehumidifier"),
    (CONF_ROOM_HUMIDIFIER, "control"),
    (CONF_ROOM_CLIMATE, "room_climate"),
)

_ROLE_SLOT_KIND: Final[Mapping[ActuatorRole, ActuatorSlotKind]] = MappingProxyType(
    {
        ActuatorRole.HEATER: "tent_heater",
        ActuatorRole.COOLER: "tent_cooler",
    }
)


@dataclass(frozen=True, slots=True)
class ActuatorSlot:
    """Single actuator entity assignment with ownership metadata for uniqueness checks."""

    field_key: str
    entity_id: str
    owner_control: str | None = None
    slot_kind: ActuatorSlotKind = "control"

    def __post_init__(self) -> None:
        # Normalize entity IDs on construction so direct callers cannot bypass case-folding.
        object.__setattr__(self, "entity_id", self.entity_id.strip().lower())


def _norm_eid(value: object) -> str | None:
    cleaned = opt_str(value)
    return cleaned.lower() if cleaned is not None else None


def _iter_unique_eids(raw: object) -> Iterator[str]:
    """Yield deduplicated, normalized entity IDs from a list/tuple config field."""
    if not isinstance(raw, (list, tuple)):
        return
    seen: set[str] = set()
    for item in raw:
        if (eid := _norm_eid(item)) is not None and eid not in seen:
            seen.add(eid)
            yield eid


def _append_aux_slots(
    slots: list[ActuatorSlot],
    *,
    owner_control: str | None,
    mode_select: object,
    power_switch: object,
) -> None:
    """Append normalized mode-select and power-switch auxiliary slots for ``owner_control``."""
    if (mode := _norm_eid(mode_select)) is not None:
        slots.append(
            ActuatorSlot(
                field_key=CONF_BINDING_MODE_SELECT,
                entity_id=mode,
                owner_control=owner_control,
                slot_kind="mode_select",
            )
        )
    if (sw := _norm_eid(power_switch)) is not None:
        slots.append(
            ActuatorSlot(
                field_key=CONF_BINDING_POWER_SWITCH,
                entity_id=sw,
                owner_control=owner_control,
                slot_kind="power_switch",
            )
        )


def _slots_compatible(a: ActuatorSlot, b: ActuatorSlot) -> bool:
    """Return True when two slots claiming the same entity ID are an intentional shared binding."""
    if a.owner_control is None or a.owner_control != b.owner_control:
        return False
    # Dual-use split-AC / heat-pump: one climate.* entity serving heater+cooler or climate+dry.
    if (
        a.entity_id.startswith("climate.")
        and frozenset((a.slot_kind, b.slot_kind)) in _CLIMATE_DUAL_USE_SLOT_PAIRS
    ):
        return True
    # Tent aux slot mirroring the same control's Device Wiring subentry aux slot.
    return a.slot_kind in _AUX_SLOT_KINDS and a.slot_kind == b.slot_kind


def validate_actuator_uniqueness(
    candidates: Sequence[ActuatorSlot],
    existing: Sequence[ActuatorSlot] = (),
    *,
    section_fields: Collection[str] = (),
    error_code: str = "actuator_already_assigned",
) -> dict[str, str]:
    """Return a form-errors dict for any candidate actuator slot colliding with another slot."""
    errors: dict[str, str] = {}
    seen_by_entity: dict[str, list[ActuatorSlot]] = {}
    for slot in existing:
        seen_by_entity.setdefault(slot.entity_id, []).append(slot)
    for cand in candidates:
        priors = seen_by_entity.setdefault(cand.entity_id, [])
        if any(not _slots_compatible(prior, cand) for prior in priors):
            target_key = "base" if cand.field_key in section_fields else cand.field_key
            errors.setdefault(target_key, error_code)
        priors.append(cand)
    return errors


def tent_form_actuator_slots(
    draft: Mapping[str, object],
    *,
    keys: Collection[str] | None = None,
) -> list[ActuatorSlot]:
    """Extract normalized actuator slots from a 3-step ConfigFlow draft mapping."""
    slots: list[ActuatorSlot] = []
    for key, owner_key, kind in _TENT_SINGLE_SLOT_SPECS:
        if keys is not None and key not in keys:
            continue
        if (eid := _norm_eid(draft.get(key))) is not None:
            resolved_owner = _norm_eid(draft.get(owner_key)) if owner_key is not None else eid
            slots.append(
                ActuatorSlot(
                    field_key=key,
                    entity_id=eid,
                    owner_control=resolved_owner,
                    slot_kind=kind,
                )
            )
    if keys is None or CONF_CIRCULATION_FANS in keys:
        for fan_eid in _iter_unique_eids(draft.get(CONF_CIRCULATION_FANS)):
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
    data: Mapping[str, object],
    *,
    room_scope: str = "lung_room",
) -> list[ActuatorSlot]:
    """Extract normalized actuator slots from a Lung Room data mapping."""
    slots: list[ActuatorSlot] = []
    for key, kind in _LUNG_ROOM_SINGLE_SLOT_SPECS:
        if (eid := _norm_eid(data.get(key))) is not None:
            slots.append(
                ActuatorSlot(
                    field_key=key,
                    entity_id=eid,
                    owner_control=room_scope,
                    slot_kind=kind,
                )
            )
    for cov_eid in _iter_unique_eids(data.get(CONF_SHADING_COVERS)):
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
            slots.append(
                ActuatorSlot(
                    field_key=binding.role.value,
                    entity_id=ctrl,
                    owner_control=ctrl,
                    slot_kind=_ROLE_SLOT_KIND.get(binding.role, "control"),
                )
            )
            _append_aux_slots(
                slots,
                owner_control=ctrl,
                mode_select=binding.mode_select,
                power_switch=binding.power_switch,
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
            _append_aux_slots(
                slots,
                owner_control=_norm_eid(sub.data.get(CONF_BINDING_CONTROL_ENTITY)),
                mode_select=sub.data.get(CONF_BINDING_MODE_SELECT),
                power_switch=sub.data.get(CONF_BINDING_POWER_SWITCH),
            )

    return slots


def absorbable_circulation_fan_controls(
    entry: ConfigEntry[Any],
    *,
    owner_control: str,
    exclude_subentry_id: str | None = None,
) -> frozenset[str]:
    """Return normalized standalone ``CIRCULATION_FAN`` controls eligible to fold into ``owner_control``.

    A stored ``CIRCULATION_FAN`` binding qualifies only when it is not ``owner_control``,
    has no inline auxiliary slots of its own, and is not claimed as ``control_entity`` by
    another ``device_binding`` subentry on ``entry``.
    """
    norm_owner = owner_control.strip().lower()
    claimed_subentry_controls: set[str] = set()
    for sub in entry.subentries.values():
        if exclude_subentry_id is not None and sub.subentry_id == exclude_subentry_id:
            continue
        if sub.subentry_type != SUBENTRY_TYPE_DEVICE_BINDING:
            continue
        if (sub_ctrl := _norm_eid(sub.data.get(CONF_BINDING_CONTROL_ENTITY))) is not None:
            claimed_subentry_controls.add(sub_ctrl)

    absorbable: set[str] = set()
    for binding in iter_stored_device_bindings(entry.data):
        if binding.role is not ActuatorRole.CIRCULATION_FAN:
            continue
        norm_ctrl = binding.control.strip().lower()
        if norm_ctrl == norm_owner or norm_ctrl in claimed_subentry_controls:
            continue
        if (
            binding.mode_select is None
            and binding.power_switch is None
            and binding.power_sensor is None
        ):
            absorbable.add(norm_ctrl)
    return frozenset(absorbable)


def _partition_rebound_slots(
    slots: Sequence[ActuatorSlot],
    *,
    old_norm: str,
    new_norm: str,
) -> tuple[list[ActuatorSlot], list[ActuatorSlot]]:
    """Split ``slots`` into entries rebound from ``old_norm`` to ``new_norm`` and unchanged ones."""
    rebound: list[ActuatorSlot] = []
    unchanged: list[ActuatorSlot] = []
    for slot in slots:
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
    return rebound, unchanged


def _shared_lung_room_rebind_conflicts(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    old_norm: str,
    new_norm: str,
) -> bool:
    """Return True if syncing a Lung-Room rebind to sibling growboxes creates a conflict."""
    rebound_room_keys = {
        lung_room_key(sub)
        for sub in entry.subentries.values()
        if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
        and any(slot.entity_id == old_norm for slot in lung_room_actuator_slots(sub.data))
    }
    if not rebound_room_keys:
        return False

    for other_entry, other_sub in iter_lung_room_siblings(
        hass,
        exclude_entry_id=entry.entry_id,
        room_keys=rebound_room_keys,
    ):
        other_room_slots = lung_room_actuator_slots(
            other_sub.data,
            room_scope=f"lung_room:{other_sub.subentry_id}",
        )
        sibling_rebound, sibling_unchanged = _partition_rebound_slots(
            other_room_slots,
            old_norm=old_norm,
            new_norm=new_norm,
        )
        if not sibling_rebound:
            continue
        sibling_unchanged.extend(
            collect_entry_actuator_slots(
                other_entry,
                exclude_subentry_id=other_sub.subentry_id,
            )
        )
        if validate_actuator_uniqueness(sibling_rebound, sibling_unchanged):
            return True
    return False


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

    rebound, unchanged = _partition_rebound_slots(
        collect_entry_actuator_slots(entry),
        old_norm=old_norm,
        new_norm=new_norm,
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

    if validate_actuator_uniqueness(rebound, unchanged):
        return False

    return not _shared_lung_room_rebind_conflicts(
        hass,
        entry,
        old_norm=old_norm,
        new_norm=new_norm,
    )
