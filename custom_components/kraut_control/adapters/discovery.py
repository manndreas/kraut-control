"""Home Assistant entity-registry discovery and same-device actuator grouping."""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, replace
from typing import Final

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ..bindings import (
    AmbiguousDeviceBinding,
    DeviceBinding,
    TentBindingsResolution,
    iter_stored_device_bindings,
    role_option_power_sensor,
    sanitize_aux_slots,
)
from ..coercion import clamp_finite_float, opt_str, safe_float
from ..const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_IRRIGATION_ACTUATOR,
    CONF_MIN_DIM_PERCENT,
    CONF_PUMP_POWER_SENSOR,
    DEFAULT_MIN_DIM_PERCENT,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine.models import ActuatorRole
from .composite import UIS_CONFLICTING_MODES

__all__ = [
    "discover_device_power_sensor",
    "discover_shared_power_ids",
    "discover_uis_mode_select",
    "resolve_tent_bindings",
]

# AC Infinity and smart-plug entity IDs inherit the HA UI language at creation (EN/DE), so
# match both languages. Tuples stay longest-first so compound suffixes are not shadowed by tails.
_SPEED_SUFFIXES: Final[tuple[str, ...]] = (
    "_geschwindigkeit",
    "_on_power_level",
    "_einschaltstufe",
    "_leistungsstufe",
    "_power_level",
    "_fan_speed",
    "_drehzahl",
    "_on_power",
    "_on_level",
    "_stufe",
    "_speed",
    "_level",
)
_MODE_SUFFIXES: Final[tuple[str, ...]] = (
    "_controller_mode",
    "_betriebsmodus",
    "_aktiver_modus",
    "_active_mode",
    "_fan_mode",
    "_at_type",
    "_modus",
    "_mode",
)
_SWITCH_SUFFIXES: Final[tuple[str, ...]] = (
    "_power_switch",
    "_steckdose",
    "_schalter",
    "_relais",
    "_outlet",
    "_switch",
    "_power",
    "_relay",
    "_plug",
)
_POWER_SUFFIXES: Final[tuple[str, ...]] = (
    "_leistungsaufnahme",
    "_aktuelle_leistung",
    "_current_power",
    "_active_power",
    "_wirkleistung",
    "_leistung",
    "_wattage",
    "_power",
    "_watts",
    "_watt",
)
_CONTROL_SOURCE_SUFFIXES: Final[tuple[str, ...]] = tuple(
    sorted(
        {*_SPEED_SUFFIXES, *_SWITCH_SUFFIXES},
        key=lambda suffix: (-len(suffix), suffix),
    )
)
_PORT_TOKEN_RE: Final = re.compile(
    r"(?<![a-z0-9])(?:port|anschluss|kanal|channel|ausgang|outlet|steckdose|socket)"
    r"[_\-\s:]*(\d+)(?![a-z0-9])",
    re.IGNORECASE,
)
# Keep aligned with entity_state.power_watts_from_state (W, kW, mW, MW).
_SUPPORTED_POWER_UNITS: Final[frozenset[str]] = frozenset(("w", "kw", "mw"))


def _normalize_entity_id(entity_id: str) -> str | None:
    """Return a trimmed lowercase entity ID when ``entity_id`` has ``domain.object_id`` shape."""
    eid = opt_str(entity_id)
    if eid is None:
        return None
    domain, sep, obj = eid.partition(".")
    if not sep or not domain or not obj:
        return None
    return eid.lower()


def _lookup_registry_entry(
    ent_reg: er.EntityRegistry,
    entity_id: str,
) -> er.RegistryEntry | None:
    norm_id = _normalize_entity_id(entity_id)
    return ent_reg.async_get(norm_id) if norm_id is not None else None


def _strip_suffix(text: str, suffixes: tuple[str, ...]) -> str:
    lower = text.lower()
    for suffix in suffixes:
        if lower.endswith(suffix):
            return lower[: len(lower) - len(suffix)]
    return lower


def _extract_port_number(*values: str | None) -> int | None:
    """Extract an unambiguous integer port/channel index from the first matching identifier."""
    for val in values:
        if not val:
            continue
        ports = {int(match.group(1)) for match in _PORT_TOKEN_RE.finditer(val)}
        if len(ports) == 1:
            return next(iter(ports))
        if len(ports) > 1:
            return None
    return None


def _has_conflicting_port(left: er.RegistryEntry, right: er.RegistryEntry) -> bool:
    """Return True when both entries carry explicit, differing port/channel numbers."""
    left_port = _extract_port_number(left.unique_id, left.entity_id)
    if left_port is None:
        return False
    right_port = _extract_port_number(right.unique_id, right.entity_id)
    return right_port is not None and left_port != right_port


def _normalized_select_options(raw_opts: object) -> set[str]:
    """Extract non-blank lowercased option labels from a select options collection."""
    if not isinstance(raw_opts, (list, tuple, set, frozenset)):
        return set()
    return {
        stripped.lower() for opt in raw_opts if isinstance(opt, str) and (stripped := opt.strip())
    }


def _is_uis_mode_select_entry(hass: HomeAssistant, entry: er.RegistryEntry) -> bool:
    if entry.domain != "select":
        return False
    state = hass.states.get(entry.entity_id)
    opts = _normalized_select_options(
        state.attributes.get("options") if state is not None else None
    )
    if not opts and isinstance(entry.capabilities, Mapping):
        # Fall back to persisted registry capabilities before live state publishes options on boot.
        opts = _normalized_select_options(entry.capabilities.get("options"))
    if opts:
        return "on" in opts and "off" in opts and bool(opts & UIS_CONFLICTING_MODES)
    return (entry.platform or "").lower() == "ac_infinity" and entry.entity_id.lower().endswith(
        _MODE_SUFFIXES
    )


def _collect_uis_mode_candidates(
    hass: HomeAssistant,
    ent_reg: er.EntityRegistry,
    device_id: str,
) -> tuple[list[er.RegistryEntry], int]:
    candidates: list[er.RegistryEntry] = []
    number_siblings = 0
    for sibling in er.async_entries_for_device(
        ent_reg,
        device_id,
        include_disabled_entities=False,
    ):
        if sibling.domain == "number":
            number_siblings += 1
            continue
        if _is_uis_mode_select_entry(hass, sibling):
            candidates.append(sibling)
    return candidates, number_siblings


def _match_by_object_id_stem(
    source_entry: er.RegistryEntry,
    candidates: list[er.RegistryEntry],
    *,
    source_suffixes: tuple[str, ...],
    candidate_suffixes: tuple[str, ...],
) -> str | None:
    source_obj = source_entry.entity_id.partition(".")[2]
    prefix = _strip_suffix(source_obj, source_suffixes)
    exact_matched = [
        cand.entity_id
        for cand in candidates
        if _strip_suffix(cand.entity_id.partition(".")[2], candidate_suffixes) == prefix
    ]
    if len(exact_matched) == 1:
        return exact_matched[0]
    # Only fall back to loose "<prefix>_" matching when no exact stem match exists so
    # e.g. "strip" + "strip_power" is not shadowed by a sibling "strip_2_power".
    if not exact_matched:
        prefix_matched = [
            cand.entity_id
            for cand in candidates
            if cand.entity_id.partition(".")[2].lower().startswith(f"{prefix}_")
        ]
        if len(prefix_matched) == 1:
            return prefix_matched[0]
    return None


def _match_by_unique_id_stem(
    source_entry: er.RegistryEntry,
    candidates: list[er.RegistryEntry],
    *,
    source_suffixes: tuple[str, ...],
    candidate_suffixes: tuple[str, ...],
) -> str | None:
    source_uid = source_entry.unique_id or ""
    if not source_uid:
        return None
    uid_stem = _strip_suffix(source_uid, source_suffixes)
    if not uid_stem or uid_stem == source_uid.lower():
        return None
    uid_matched = [
        cand.entity_id
        for cand in candidates
        if cand.unique_id and _strip_suffix(cand.unique_id, candidate_suffixes) == uid_stem
    ]
    return uid_matched[0] if len(uid_matched) == 1 else None


def _match_sibling_by_stem_or_port(
    source_entry: er.RegistryEntry,
    candidates: list[er.RegistryEntry],
    *,
    source_suffixes: tuple[str, ...],
    candidate_suffixes: tuple[str, ...],
) -> str | None:
    """Match a sibling entity on the same multi-port device via object_id, unique_id, or port."""
    compatible = [cand for cand in candidates if not _has_conflicting_port(source_entry, cand)]
    if not compatible:
        return None

    matched = _match_by_object_id_stem(
        source_entry,
        compatible,
        source_suffixes=source_suffixes,
        candidate_suffixes=candidate_suffixes,
    )
    if matched is not None:
        return matched

    uid_matched = _match_by_unique_id_stem(
        source_entry,
        compatible,
        source_suffixes=source_suffixes,
        candidate_suffixes=candidate_suffixes,
    )
    if uid_matched is not None:
        return uid_matched

    source_port = _extract_port_number(source_entry.unique_id, source_entry.entity_id)
    if source_port is not None:
        port_matched = [
            cand.entity_id
            for cand in compatible
            if _extract_port_number(cand.unique_id, cand.entity_id) == source_port
        ]
        if len(port_matched) == 1:
            return port_matched[0]
    return None


def discover_uis_mode_select(hass: HomeAssistant, speed_entity_id: str) -> str | None:
    """Auto-discover a sibling UIS mode ``select.*`` entity on the same Home Assistant device."""
    norm_id = _normalize_entity_id(speed_entity_id)
    if norm_id is None or not norm_id.startswith("number."):
        return None
    ent_reg = er.async_get(hass)
    reg_entry = ent_reg.async_get(norm_id)
    if reg_entry is None or reg_entry.device_id is None:
        return None

    candidates, number_siblings = _collect_uis_mode_candidates(hass, ent_reg, reg_entry.device_id)
    if not candidates:
        return None

    matched = _match_sibling_by_stem_or_port(
        reg_entry,
        candidates,
        source_suffixes=_SPEED_SUFFIXES,
        candidate_suffixes=_MODE_SUFFIXES,
    )
    if matched is not None:
        return matched

    # Only fall back to the sole candidate on single-port devices without conflicting port
    # tokens so disabled siblings on multi-port hubs never cross-wire ports.
    if (
        len(candidates) == 1
        and number_siblings <= 1
        and not _has_conflicting_port(reg_entry, candidates[0])
    ):
        return candidates[0].entity_id
    return None


def _sibling_power_sensor_rank(hass: HomeAssistant, sibling: er.RegistryEntry) -> int:
    """Rank a sibling sensor as ``2`` (explicit power class), ``1`` (watt unit only), or ``0``."""
    state = hass.states.get(sibling.entity_id)
    raw_dev_cls = sibling.device_class or sibling.original_device_class
    if raw_dev_cls is None and state is not None:
        raw_dev_cls = state.attributes.get("device_class")
    dev_cls = opt_str(raw_dev_cls)

    unit = (
        opt_str(state.attributes.get("unit_of_measurement")) if state is not None else None
    ) or opt_str(sibling.unit_of_measurement)
    unit_supported = unit is not None and unit.lower() in _SUPPORTED_POWER_UNITS

    if dev_cls is not None:
        if dev_cls.lower() != SensorDeviceClass.POWER.value:
            return 0
        # Reject non-Watt power units (e.g. BTU/h, GW, VA) that power_watts_from_state
        # cannot normalize to Watts.
        return 2 if (unit is None or unit_supported) else 0
    return 1 if unit_supported else 0


def discover_device_power_sensor(hass: HomeAssistant, entity_id: str) -> str | None:
    """Auto-discover a matching enabled power sibling sensor on the same device."""
    ent_reg = er.async_get(hass)
    reg_entry = _lookup_registry_entry(ent_reg, entity_id)
    if reg_entry is None or reg_entry.device_id is None:
        return None

    explicit_candidates: list[er.RegistryEntry] = []
    unit_candidates: list[er.RegistryEntry] = []
    for sibling in er.async_entries_for_device(
        ent_reg,
        reg_entry.device_id,
        include_disabled_entities=False,
    ):
        if sibling.domain != "sensor" or sibling.entity_id == reg_entry.entity_id:
            continue
        rank = _sibling_power_sensor_rank(hass, sibling)
        if rank == 2:
            explicit_candidates.append(sibling)
        elif rank == 1:
            unit_candidates.append(sibling)

    candidates = explicit_candidates or unit_candidates
    if len(candidates) == 1:
        sole = candidates[0]
        return None if _has_conflicting_port(reg_entry, sole) else sole.entity_id
    if len(candidates) > 1:
        return _match_sibling_by_stem_or_port(
            reg_entry,
            candidates,
            source_suffixes=_CONTROL_SOURCE_SUFFIXES,
            candidate_suffixes=_POWER_SUFFIXES,
        )
    return None


def discover_shared_power_ids(
    owner_power_pairs: Iterable[tuple[str, str | None]],
) -> set[str]:
    """Return power sensor entity IDs referenced by 2+ actuators (e.g. shared power strip)."""
    owners_by_power: dict[str, set[str]] = {}
    raw_by_power: dict[str, set[str]] = {}
    for owner_key, pid in owner_power_pairs:
        clean_owner = opt_str(owner_key)
        clean_pid = opt_str(pid)
        if clean_owner is None or clean_pid is None:
            continue
        norm_pid = clean_pid.lower()
        owners_by_power.setdefault(norm_pid, set()).add(clean_owner.lower())
        raw_by_power.setdefault(norm_pid, set()).add(clean_pid)
    shared: set[str] = set()
    for norm_pid, owners in owners_by_power.items():
        if len(owners) >= 2:
            shared.add(norm_pid)
            shared.update(raw_by_power[norm_pid])
    return shared


@dataclass(frozen=True, slots=True)
class _SubentryWiring:
    name: str | None
    mode_select: str | None
    power_switch: str | None
    power_sensor: str | None


@dataclass(frozen=True, slots=True)
class _GroupedEntitySlot:
    control: str
    mode_select: str | None = None
    power_switch: str | None = None


def _extract_subentry_wiring(subentries: Iterable[ConfigSubentry]) -> dict[str, _SubentryWiring]:
    wiring: dict[str, _SubentryWiring] = {}
    for sub in subentries:
        if sub.subentry_type != SUBENTRY_TYPE_DEVICE_BINDING:
            continue
        control = opt_str(sub.data.get(CONF_BINDING_CONTROL_ENTITY))
        if control is None:
            continue
        mode_select, power_switch = sanitize_aux_slots(
            control,
            mode_select=opt_str(sub.data.get(CONF_BINDING_MODE_SELECT)),
            power_switch=opt_str(sub.data.get(CONF_BINDING_POWER_SWITCH)),
        )
        wiring[control.lower()] = _SubentryWiring(
            name=opt_str(sub.data.get(CONF_BINDING_NAME)),
            mode_select=mode_select,
            power_switch=power_switch,
            power_sensor=opt_str(sub.data.get(CONF_BINDING_POWER_SENSOR)),
        )
    return wiring


def _extract_irrigation_controls(
    subentries: Iterable[ConfigSubentry],
) -> list[tuple[str, str | None]]:
    controls: list[tuple[str, str | None]] = []
    for sub in subentries:
        if sub.subentry_type != SUBENTRY_TYPE_IRRIGATION_ZONE:
            continue
        irr_act_id = opt_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))
        if irr_act_id is None:
            continue
        controls.append((irr_act_id, opt_str(sub.data.get(CONF_PUMP_POWER_SENSOR))))
    return controls


def _discover_binding_power_sensor(
    hass: HomeAssistant,
    *,
    control: str,
    power_switch: str | None,
) -> str | None:
    """Prefer the upstream relay's power sensor over the control's when paired."""
    if power_switch is not None:
        relay_power = discover_device_power_sensor(hass, power_switch)
        if relay_power is not None:
            return relay_power
    return discover_device_power_sensor(hass, control)


def _match_auxiliary_to_controls(
    entries_by_id: Mapping[str, er.RegistryEntry],
    aux_id: str,
    control_ids: list[str],
    *,
    aux_suffixes: tuple[str, ...],
) -> str | None:
    aux_entry = entries_by_id[aux_id]
    matched_controls = [
        cid
        for cid in control_ids
        if _match_sibling_by_stem_or_port(
            entries_by_id[cid],
            [aux_entry],
            source_suffixes=_CONTROL_SOURCE_SUFFIXES,
            candidate_suffixes=aux_suffixes,
        )
        == aux_entry.entity_id
    ]
    return matched_controls[0] if len(matched_controls) == 1 else None


def _match_uis_mode_to_controls(
    hass: HomeAssistant,
    entries_by_id: Mapping[str, er.RegistryEntry],
    mode_select_id: str,
    *,
    primary_controls: list[str],
    number_controls: list[str],
    mode_select_count: int,
) -> str | None:
    """Match a same-device UIS mode select, preferring ``number.*`` speed controls first."""
    if number_controls:
        matched = _match_auxiliary_to_controls(
            entries_by_id, mode_select_id, number_controls, aux_suffixes=_MODE_SUFFIXES
        )
        if matched is not None:
            return matched
        if len(number_controls) == 1 and mode_select_count == 1:
            discovered = discover_uis_mode_select(hass, number_controls[0])
            if discovered is not None and discovered.lower() == mode_select_id.lower():
                return number_controls[0]
    if len(number_controls) < len(primary_controls):
        return _match_auxiliary_to_controls(
            entries_by_id, mode_select_id, primary_controls, aux_suffixes=_MODE_SUFFIXES
        )
    return None


def _resolve_aux_assignments(
    entries_by_id: Mapping[str, er.RegistryEntry],
    aux_ids: list[str],
    primary_controls: list[str],
    matcher: Callable[[str], str | None],
) -> tuple[dict[str, list[str]], list[str]]:
    by_ctrl: dict[str, list[str]] = {cid: [] for cid in primary_controls}
    unmatched: list[str] = []
    single_ctrl = primary_controls[0] if len(primary_controls) == 1 else None
    for aux_id in aux_ids:
        owner = matcher(aux_id)
        if owner is not None:
            by_ctrl[owner].append(aux_id)
        elif single_ctrl is not None and len(aux_ids) == 1:
            if _has_conflicting_port(entries_by_id[single_ctrl], entries_by_id[aux_id]):
                unmatched.append(aux_id)
            else:
                by_ctrl[single_ctrl].append(aux_id)
        else:
            unmatched.append(aux_id)
    return by_ctrl, unmatched


def _pick_unique_slot(candidates: list[str], unmatched: list[str]) -> tuple[str | None, bool]:
    if len(candidates) > 1:
        unmatched.extend(candidates)
        return None, True
    return (candidates[0] if candidates else None), False


def _group_same_device_entities(
    hass: HomeAssistant,
    entries_by_id: Mapping[str, er.RegistryEntry],
    *,
    device_id: str,
    group_ids: list[str],
    role: ActuatorRole,
) -> tuple[list[_GroupedEntitySlot], AmbiguousDeviceBinding | None]:
    """Auto-group entities selected for ``role`` on one HA device into physical slots."""
    primary_controls: list[str] = []
    mode_selects: list[str] = []
    power_switches: list[str] = []

    for eid in group_ids:
        if _is_uis_mode_select_entry(hass, entries_by_id[eid]):
            mode_selects.append(eid)
        elif eid.lower().startswith("switch."):
            power_switches.append(eid)
        else:
            primary_controls.append(eid)

    # Pure binary multi-outlet strips or multi-port primary controls stay independent.
    if not primary_controls or (not mode_selects and not power_switches):
        return [_GroupedEntitySlot(control=eid) for eid in group_ids], None

    number_controls = [cid for cid in primary_controls if cid.lower().startswith("number.")]

    mode_by_ctrl, unmatched_modes = _resolve_aux_assignments(
        entries_by_id,
        mode_selects,
        primary_controls,
        lambda ms: _match_uis_mode_to_controls(
            hass,
            entries_by_id,
            ms,
            primary_controls=primary_controls,
            number_controls=number_controls,
            mode_select_count=len(mode_selects),
        ),
    )
    switch_by_ctrl, unmatched_switches = _resolve_aux_assignments(
        entries_by_id,
        power_switches,
        primary_controls,
        lambda sw: _match_auxiliary_to_controls(
            entries_by_id, sw, primary_controls, aux_suffixes=_SWITCH_SUFFIXES
        ),
    )
    unmatched_aux = [*unmatched_modes, *unmatched_switches]

    slots: list[_GroupedEntitySlot] = []
    ambiguous = bool(unmatched_aux)
    for cid in primary_controls:
        chosen_mode, mode_collided = _pick_unique_slot(mode_by_ctrl[cid], unmatched_aux)
        chosen_switch, switch_collided = _pick_unique_slot(switch_by_ctrl[cid], unmatched_aux)
        ambiguous = ambiguous or mode_collided or switch_collided
        slots.append(
            _GroupedEntitySlot(control=cid, mode_select=chosen_mode, power_switch=chosen_switch)
        )

    slots.extend(_GroupedEntitySlot(control=aux_id) for aux_id in unmatched_aux)
    if not ambiguous:
        return slots, None
    return (
        slots,
        AmbiguousDeviceBinding(
            role=role,
            device_id=device_id,
            entity_ids=tuple(group_ids),
            reason="multiple_controls" if len(primary_controls) > 1 else "ambiguous_auxiliaries",
        ),
    )


def _group_list_role_entities(
    hass: HomeAssistant,
    entity_ids: list[str],
    *,
    role: ActuatorRole,
    prebound_aux_entities: set[str],
) -> tuple[list[_GroupedEntitySlot], list[AmbiguousDeviceBinding]]:
    """Group multi-select list entities (e.g. circulation fans) by shared HA device."""
    ent_reg = er.async_get(hass)
    # Exclude entities already explicitly consumed as mode_select / power_switch so an explicit
    # device_binding subentry immediately resolves same-device ambiguity.
    active_ids = [eid for eid in entity_ids if eid.lower() not in prebound_aux_entities]
    entries_by_id: dict[str, er.RegistryEntry] = {}
    device_of: dict[str, str] = {}
    by_device: dict[str, list[str]] = {}
    for eid in active_ids:
        reg_entry = _lookup_registry_entry(ent_reg, eid)
        if reg_entry is not None and reg_entry.device_id is not None:
            entries_by_id[eid] = reg_entry
            device_of[eid] = reg_entry.device_id
            by_device.setdefault(reg_entry.device_id, []).append(eid)

    slots: list[_GroupedEntitySlot] = []
    ambiguous: list[AmbiguousDeviceBinding] = []
    processed_devices: set[str] = set()

    for eid in active_ids:
        dev_id = device_of.get(eid)
        if dev_id is None or len(by_device[dev_id]) < 2:
            slots.append(_GroupedEntitySlot(control=eid))
            continue
        if dev_id in processed_devices:
            continue
        processed_devices.add(dev_id)
        dev_slots, dev_ambig = _group_same_device_entities(
            hass,
            entries_by_id,
            device_id=dev_id,
            group_ids=by_device[dev_id],
            role=role,
        )
        slots.extend(dev_slots)
        if dev_ambig is not None:
            ambiguous.append(dev_ambig)
    return slots, ambiguous


def _build_draft_binding(
    hass: HomeAssistant,
    *,
    role: ActuatorRole,
    control: str,
    sub_wiring: Mapping[str, _SubentryWiring],
    inline_name: str | None = None,
    inline_mode_select: str | None = None,
    inline_power_switch: str | None = None,
    inline_power_sensor: str | None = None,
    min_dim_percent: float = 0.0,
) -> DeviceBinding:
    sub = sub_wiring.get(control.lower())
    raw_mode = (
        (sub.mode_select if sub is not None else None)
        or inline_mode_select
        or discover_uis_mode_select(hass, control)
    )
    raw_switch = (sub.power_switch if sub is not None else None) or inline_power_switch
    mode_select, power_switch = sanitize_aux_slots(
        control,
        mode_select=raw_mode,
        power_switch=raw_switch,
    )
    power_sensor = (
        (sub.power_sensor if sub is not None else None)
        or inline_power_sensor
        or _discover_binding_power_sensor(hass, control=control, power_switch=power_switch)
    )
    return DeviceBinding(
        role=role,
        control=control,
        name=(sub.name if sub is not None and sub.name is not None else inline_name),
        mode_select=mode_select,
        power_switch=power_switch,
        power_sensor=power_sensor,
        min_dim_percent=min_dim_percent if role is ActuatorRole.GROW_LIGHT else 0.0,
    )


def _collect_aux_ids(
    items: Iterable[DeviceBinding | _SubentryWiring],
    *,
    exclude_self_control: bool = False,
) -> set[str]:
    """Collect normalized ``mode_select`` and ``power_switch`` entity IDs from bindings/wiring."""
    aux: set[str] = set()
    for item in items:
        ctrl = (
            item.control.lower()
            if (exclude_self_control and isinstance(item, DeviceBinding))
            else None
        )
        if item.mode_select is not None and (mode_key := item.mode_select.lower()) != ctrl:
            aux.add(mode_key)
        if item.power_switch is not None and (switch_key := item.power_switch.lower()) != ctrl:
            aux.add(switch_key)
    return aux


def _merge_duplicate_irrigation_binding(
    final_bindings: list[DeviceBinding],
    binding: DeviceBinding,
    *,
    power_sensor: str | None,
    shared_power_ids: set[str],
) -> bool:
    """Deduplicate multi-zone bindings sharing one pump, upgrading ``power_sensor`` if absent."""
    control_key = binding.control.lower()
    existing_idx = next(
        (
            i
            for i, prev in enumerate(final_bindings)
            if prev.role is ActuatorRole.IRRIGATION_VALVE and prev.control.lower() == control_key
        ),
        None,
    )
    if existing_idx is None:
        return False
    existing = final_bindings[existing_idx]
    if existing.power_sensor is None and power_sensor is not None:
        final_bindings[existing_idx] = replace(
            existing,
            power_sensor=power_sensor,
            power_sensor_shared=bool(power_sensor in shared_power_ids),
        )
    return True


def _finalize_tent_bindings(
    drafts: list[DeviceBinding],
    *,
    ambiguous_groups: list[AmbiguousDeviceBinding],
) -> TentBindingsResolution:
    """Apply duplicate-control guard, shared-power detection, and stable actuator IDs."""
    consumed_aux = _collect_aux_ids(drafts, exclude_self_control=True)

    filtered: list[DeviceBinding] = []
    suppressed: list[str] = []
    for binding in drafts:
        if binding.control.lower() in consumed_aux:
            suppressed.append(binding.control)
            continue
        filtered.append(binding)

    light_power = next(
        (b.power_sensor for b in filtered if b.role is ActuatorRole.GROW_LIGHT),
        None,
    )
    light_power_key = light_power.lower() if light_power is not None else None
    # Compute shared power before dropping exhaust's duplicate sensor so a light and exhaust
    # sharing one power strip still mark the light's sensor shared (preventing false dark-period
    # ghost-light alarms while the exhaust runs at night).
    shared_power_ids = discover_shared_power_ids((b.control, b.power_sensor) for b in filtered)

    final_bindings: list[DeviceBinding] = []
    used_ids_lower: set[str] = set()
    for binding in filtered:
        power_sensor = binding.power_sensor
        # Drop exhaust power when it duplicates the light's sensor to avoid misattributing
        # lamp wattage to exhaust diagnostics.
        if (
            binding.role is ActuatorRole.EXHAUST_FAN
            and light_power_key is not None
            and power_sensor is not None
            and power_sensor.lower() == light_power_key
        ):
            power_sensor = None

        if binding.role is ActuatorRole.IRRIGATION_VALVE and _merge_duplicate_irrigation_binding(
            final_bindings,
            binding,
            power_sensor=power_sensor,
            shared_power_ids=shared_power_ids,
        ):
            continue

        control_key = binding.control.lower()
        act_id = (
            binding.control
            if control_key not in used_ids_lower
            else f"{binding.role.value}:{binding.control}"
        )
        used_ids_lower.add(act_id.lower())
        final_bindings.append(
            replace(
                binding,
                actuator_id=act_id,
                power_sensor=power_sensor,
                power_sensor_shared=bool(power_sensor in shared_power_ids),
            )
        )

    return TentBindingsResolution(
        bindings=tuple(final_bindings),
        ambiguous_groups=tuple(ambiguous_groups),
        suppressed_duplicate_controls=tuple(dict.fromkeys(suppressed)),
    )


def resolve_tent_bindings(
    hass: HomeAssistant,
    *,
    data: Mapping[str, object],
    options: Mapping[str, object],
    subentries: Iterable[ConfigSubentry] = (),
) -> TentBindingsResolution:
    """Resolve all configured growbox actuators into unified ``DeviceBinding`` objects."""
    subentry_list = tuple(subentries)
    sub_wiring = _extract_subentry_wiring(subentry_list)
    min_dim = clamp_finite_float(
        safe_float(options.get(CONF_MIN_DIM_PERCENT), DEFAULT_MIN_DIM_PERCENT),
        minimum=0.0,
        maximum=100.0,
    )
    stored_bindings = iter_stored_device_bindings(data)
    irr_controls = _extract_irrigation_controls(subentry_list)
    configured_controls = {b.control.lower() for b in stored_bindings} | {
        ctrl.lower() for ctrl, _ in irr_controls
    }
    active_sub_wiring = [
        wiring for ctrl_key, wiring in sub_wiring.items() if ctrl_key in configured_controls
    ]

    # Entities explicitly claimed as mode_select or power_switch by active bindings or subentries.
    prebound_aux = _collect_aux_ids((*stored_bindings, *active_sub_wiring))

    drafts: list[DeviceBinding] = []
    plain_circ_by_ctrl: dict[str, DeviceBinding] = {}
    plain_circ_ids: list[str] = []

    for stored in stored_bindings:
        if stored.role is ActuatorRole.CIRCULATION_FAN:
            if stored.mode_select is None and stored.power_switch is None:
                plain_circ_by_ctrl[stored.control] = stored
                plain_circ_ids.append(stored.control)
                continue
            drafts.append(
                _build_draft_binding(
                    hass,
                    role=stored.role,
                    control=stored.control,
                    sub_wiring=sub_wiring,
                    inline_name=stored.name,
                    inline_mode_select=stored.mode_select,
                    inline_power_switch=stored.power_switch,
                    inline_power_sensor=stored.power_sensor,
                )
            )
            continue

        inline_power = stored.power_sensor or role_option_power_sensor(stored.role, options)
        drafts.append(
            _build_draft_binding(
                hass,
                role=stored.role,
                control=stored.control,
                sub_wiring=sub_wiring,
                inline_name=stored.name,
                inline_mode_select=stored.mode_select,
                inline_power_switch=stored.power_switch,
                inline_power_sensor=inline_power,
                min_dim_percent=min_dim if stored.role is ActuatorRole.GROW_LIGHT else 0.0,
            )
        )

    circ_slots, ambiguous_groups = _group_list_role_entities(
        hass,
        plain_circ_ids,
        role=ActuatorRole.CIRCULATION_FAN,
        prebound_aux_entities=prebound_aux,
    )
    for slot in circ_slots:
        plain_meta = plain_circ_by_ctrl[slot.control]
        drafts.append(
            _build_draft_binding(
                hass,
                role=ActuatorRole.CIRCULATION_FAN,
                control=slot.control,
                sub_wiring=sub_wiring,
                inline_name=plain_meta.name,
                inline_mode_select=slot.mode_select,
                inline_power_switch=slot.power_switch,
                inline_power_sensor=plain_meta.power_sensor,
            )
        )

    for irr_act_id, pump_power in irr_controls:
        drafts.append(
            _build_draft_binding(
                hass,
                role=ActuatorRole.IRRIGATION_VALVE,
                control=irr_act_id,
                sub_wiring=sub_wiring,
                inline_power_sensor=pump_power,
            )
        )

    return _finalize_tent_bindings(drafts, ambiguous_groups=ambiguous_groups)
