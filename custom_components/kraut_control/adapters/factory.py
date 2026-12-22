"""Factory helpers constructing hardware adapters from config-entry bindings."""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any

from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ..bindings import (
    AmbiguousDeviceBinding,
    DeviceBinding,
    TentBindingsResolution,
)
from ..const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_MIN_DIM_PERCENT,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    DEFAULT_MIN_DIM_PERCENT,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine.models import ActuatorRole
from .base import DEFAULT_WRITE_GUARD, HardwareAdapter, WriteGuardConfig
from .composite import (
    UIS_CONFLICTING_MODES,
    AcInfinityUisAdapter,
    ModeGuardedAdapter,
    SwitchedPowerAdapter,
)
from .entities import (
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    NumberActuatorAdapter,
    SelectActuatorAdapter,
    SwitchActuatorAdapter,
    ValveActuatorAdapter,
)
from .override import ManualOverrideTracker
from .room_ventilation import RoomVentilationAdapter

if TYPE_CHECKING:
    from ..engine.arbiter import SharedLungRoomTargets


def create_entity_adapter(
    hass: HomeAssistant,
    *,
    entity_id: str,
    role: ActuatorRole,
    actuator_id: str | None = None,
    override_tracker: ManualOverrideTracker | None = None,
    power_sensor_entity_id: str | None = None,
    power_sensor_shared: bool = False,
    display_name: str | None = None,
    min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT,
    write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
) -> HardwareAdapter:
    """Instantiate the appropriate ``HardwareAdapter`` for an entity domain."""
    resolved_id = actuator_id or entity_id
    domain = entity_id.split(".", maxsplit=1)[0]
    common: dict[str, Any] = {
        "actuator_id": resolved_id,
        "role": role,
        "override_tracker": override_tracker,
        "power_sensor_entity_id": power_sensor_entity_id,
        "power_sensor_shared": power_sensor_shared,
        "display_name": display_name,
        "write_guard": write_guard,
    }

    if domain == "light":
        return LightActuatorAdapter(
            hass,
            entity_id=entity_id,
            min_dim_percent=min_dim_percent,
            **common,
        )
    if domain == "fan":
        return FanActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "switch":
        return SwitchActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "number":
        # min_dim_percent is the LED driver dropout floor, so apply it only to grow lights.
        dim_floor = min_dim_percent if role is ActuatorRole.GROW_LIGHT else 0.0
        return NumberActuatorAdapter(
            hass,
            entity_id=entity_id,
            min_dim_percent=dim_floor,
            **common,
        )
    if domain == "select":
        return SelectActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "humidifier":
        return HumidifierActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "climate":
        return ClimateActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "valve":
        return ValveActuatorAdapter(hass, entity_id=entity_id, **common)
    if domain == "cover":
        return CoverActuatorAdapter(hass, entity_id=entity_id, **common)

    msg = f"Unsupported entity domain '{domain}' for KrautControl actuator '{entity_id}'"
    raise ValueError(msg)


# AC Infinity entity IDs inherit the HA UI language at creation (EN/DE), so match both.
_SPEED_SUFFIXES = (
    "_on_power_level",
    "_on_power",
    "_power_level",
    "_einschaltstufe",
    "_leistungsstufe",
    "_stufe",
    "_speed",
    "_level",
)
_MODE_SUFFIXES = (
    "_active_mode",
    "_aktiver_modus",
    "_betriebsmodus",
    "_mode",
    "_modus",
)
_SWITCH_SUFFIXES = (
    "_power_switch",
    "_power",
    "_switch",
    "_relay",
    "_plug",
    "_outlet",
    "_steckdose",
    "_schalter",
)
_POWER_SUFFIXES = (
    "_current_power",
    "_active_power",
    "_power",
    "_leistung",
    "_wattage",
    "_watts",
    "_watt",
)
_PORT_TOKEN_RE = re.compile(r"(?:^|[_\-\s])port[_\-\s]*(\d+)(?:$|[_\-\s])", re.IGNORECASE)


def _strip_suffix(text: str, suffixes: tuple[str, ...]) -> str:
    lower = text.lower()
    for suffix in suffixes:
        if lower.endswith(suffix):
            return text[: len(text) - len(suffix)]
    return text


def _extract_port_number(*values: str | None) -> str | None:
    for val in values:
        if not val:
            continue
        if (match := _PORT_TOKEN_RE.search(val)) is not None:
            return match.group(1)
    return None


def _is_uis_mode_select_entry(hass: HomeAssistant, entry: er.RegistryEntry) -> bool:
    if entry.domain != "select":
        return False
    state = hass.states.get(entry.entity_id)
    raw_opts = state.attributes.get("options") if state is not None else None
    # Prefer live options inspection; fall back to platform/suffix heuristic during boot
    # before the select entity has published its options attribute.
    if isinstance(raw_opts, (list, tuple)) and raw_opts:
        norm_opts = {str(opt).strip().lower() for opt in raw_opts}
        return "on" in norm_opts and "off" in norm_opts and bool(norm_opts & UIS_CONFLICTING_MODES)
    return entry.platform == "ac_infinity" and entry.entity_id.lower().endswith(_MODE_SUFFIXES)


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


def _match_sibling_by_stem_or_port(
    source_entry: er.RegistryEntry,
    candidates: list[er.RegistryEntry],
    *,
    source_suffixes: tuple[str, ...],
    candidate_suffixes: tuple[str, ...],
) -> str | None:
    """Match a sibling entity on the same multi-port device via object_id, unique_id, or port."""
    source_obj = source_entry.entity_id.split(".", maxsplit=1)[1]
    prefix = _strip_suffix(source_obj, source_suffixes)
    matched = [
        cand.entity_id
        for cand in candidates
        if _strip_suffix(cand.entity_id.split(".", maxsplit=1)[1], candidate_suffixes) == prefix
        or cand.entity_id.split(".", maxsplit=1)[1].startswith(f"{prefix}_")
    ]
    if len(matched) == 1:
        return matched[0]

    source_uid = source_entry.unique_id or ""
    if source_uid:
        uid_stem = _strip_suffix(source_uid, source_suffixes)
        if uid_stem != source_uid:
            uid_matched = [
                cand.entity_id
                for cand in candidates
                if cand.unique_id and _strip_suffix(cand.unique_id, candidate_suffixes) == uid_stem
            ]
            if len(uid_matched) == 1:
                return uid_matched[0]

    source_port = _extract_port_number(source_entry.unique_id, source_entry.entity_id)
    if source_port is not None:
        port_matched = [
            cand.entity_id
            for cand in candidates
            if _extract_port_number(cand.unique_id, cand.entity_id) == source_port
        ]
        if len(port_matched) == 1:
            return port_matched[0]
    return None


def discover_uis_mode_select(hass: HomeAssistant, speed_entity_id: str) -> str | None:
    """Auto-discover a sibling UIS mode ``select.*`` entity on the same Home Assistant device."""
    if not speed_entity_id.startswith("number."):
        return None
    ent_reg = er.async_get(hass)
    reg_entry = ent_reg.async_get(speed_entity_id)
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

    # Only fall back to the sole candidate on single-port devices to avoid cross-wiring
    # ports on multi-port UIS controllers.
    if len(candidates) == 1 and number_siblings <= 1:
        return candidates[0].entity_id
    return None


def discover_device_power_sensor(hass: HomeAssistant, entity_id: str) -> str | None:
    """Auto-discover a matching enabled ``device_class=power`` sibling sensor on the same device."""
    ent_reg = er.async_get(hass)
    reg_entry = ent_reg.async_get(entity_id)
    if reg_entry is None or reg_entry.device_id is None:
        return None

    candidates: list[er.RegistryEntry] = []
    for sibling in er.async_entries_for_device(
        ent_reg,
        reg_entry.device_id,
        include_disabled_entities=False,
    ):
        if sibling.domain != "sensor" or sibling.entity_id == entity_id:
            continue
        dev_cls = sibling.device_class or sibling.original_device_class
        if dev_cls is None:
            state = hass.states.get(sibling.entity_id)
            dev_cls = state.attributes.get("device_class") if state is not None else None
        if dev_cls == SensorDeviceClass.POWER:
            candidates.append(sibling)

    if len(candidates) == 1:
        return candidates[0].entity_id
    if len(candidates) > 1:
        return _match_sibling_by_stem_or_port(
            reg_entry,
            candidates,
            source_suffixes=(*_SPEED_SUFFIXES, *_SWITCH_SUFFIXES),
            candidate_suffixes=_POWER_SUFFIXES,
        )
    return None


def build_adapter_from_binding(
    hass: HomeAssistant,
    binding: DeviceBinding,
    *,
    override_tracker: ManualOverrideTracker | None = None,
    write_guard: WriteGuardConfig = DEFAULT_WRITE_GUARD,
) -> HardwareAdapter:
    """Compose a ``HardwareAdapter`` from a declarative ``DeviceBinding``."""
    resolved_id = binding.actuator_id or binding.control
    mode_select = binding.mode_select if binding.mode_select != binding.control else None
    power_switch = (
        binding.power_switch
        if (
            binding.power_switch is not None
            and binding.power_switch != binding.control
            and not binding.control.startswith("switch.")
        )
        else None
    )
    inner_tracker = None if power_switch is not None else override_tracker
    inner_power = None if power_switch is not None else binding.power_sensor
    inner_power_shared = False if power_switch is not None else binding.power_sensor_shared
    inner_name = None if power_switch is not None else binding.name
    dim_floor = binding.min_dim_percent if binding.role is ActuatorRole.GROW_LIGHT else 0.0

    if binding.control.startswith("number.") and mode_select is not None:
        control_adapter: HardwareAdapter = AcInfinityUisAdapter(
            hass,
            actuator_id=resolved_id,
            role=binding.role,
            speed_number_entity_id=binding.control,
            mode_select_entity_id=mode_select,
            override_tracker=inner_tracker,
            power_sensor_entity_id=inner_power,
            power_sensor_shared=inner_power_shared,
            display_name=inner_name,
            min_dim_percent=dim_floor,
            write_guard=write_guard,
        )
    elif mode_select is not None:
        base_adapter = create_entity_adapter(
            hass,
            entity_id=binding.control,
            role=binding.role,
            actuator_id=resolved_id,
            override_tracker=None,
            min_dim_percent=dim_floor,
            write_guard=write_guard,
        )
        control_adapter = ModeGuardedAdapter(
            hass,
            actuator_id=resolved_id,
            role=binding.role,
            control_adapter=base_adapter,
            mode_select_entity_id=mode_select,
            override_tracker=inner_tracker,
            power_sensor_entity_id=inner_power,
            power_sensor_shared=inner_power_shared,
            display_name=inner_name,
            write_guard=write_guard,
        )
    else:
        control_adapter = create_entity_adapter(
            hass,
            entity_id=binding.control,
            role=binding.role,
            actuator_id=resolved_id,
            override_tracker=inner_tracker,
            power_sensor_entity_id=inner_power,
            power_sensor_shared=inner_power_shared,
            display_name=inner_name,
            min_dim_percent=dim_floor,
            write_guard=write_guard,
        )

    if power_switch is not None:
        return SwitchedPowerAdapter(
            hass,
            actuator_id=resolved_id,
            role=binding.role,
            power_switch_entity_id=power_switch,
            control_adapter=control_adapter,
            override_tracker=override_tracker,
            power_sensor_entity_id=binding.power_sensor,
            power_sensor_shared=binding.power_sensor_shared,
            display_name=binding.name,
            write_guard=write_guard,
        )
    return control_adapter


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
        control = _optional_str(sub.data.get(CONF_BINDING_CONTROL_ENTITY))
        if control is None:
            continue
        wiring[control] = _SubentryWiring(
            name=_optional_str(sub.data.get(CONF_BINDING_NAME)),
            mode_select=_optional_str(sub.data.get(CONF_BINDING_MODE_SELECT)),
            power_switch=_optional_str(sub.data.get(CONF_BINDING_POWER_SWITCH)),
            power_sensor=_optional_str(sub.data.get(CONF_BINDING_POWER_SENSOR)),
        )
    return wiring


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
    ent_reg: er.EntityRegistry,
    aux_id: str,
    control_ids: list[str],
    *,
    aux_suffixes: tuple[str, ...],
) -> str | None:
    aux_entry = ent_reg.async_get(aux_id)
    if aux_entry is None:
        return None
    control_entries = [
        entry for cid in control_ids if (entry := ent_reg.async_get(cid)) is not None
    ]
    if not control_entries:
        return None
    matched_controls = [
        ctrl.entity_id
        for ctrl in control_entries
        if _match_sibling_by_stem_or_port(
            ctrl,
            [aux_entry],
            source_suffixes=(*_SPEED_SUFFIXES, *_SWITCH_SUFFIXES),
            candidate_suffixes=aux_suffixes,
        )
        == aux_id
    ]
    return matched_controls[0] if len(matched_controls) == 1 else None


def _resolve_aux_assignments(
    aux_ids: list[str],
    primary_controls: list[str],
    matcher: Callable[[str], str | None],
) -> tuple[dict[str, list[str]], list[str]]:
    by_ctrl: dict[str, list[str]] = {cid: [] for cid in primary_controls}
    unmatched: list[str] = []
    for aux_id in aux_ids:
        owner = matcher(aux_id)
        if owner is not None:
            by_ctrl[owner].append(aux_id)
        elif len(primary_controls) == 1 and len(aux_ids) == 1:
            by_ctrl[primary_controls[0]].append(aux_id)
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
    ent_reg: er.EntityRegistry,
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
        reg_entry = ent_reg.async_get(eid)
        if reg_entry is not None and _is_uis_mode_select_entry(hass, reg_entry):
            mode_selects.append(eid)
        elif eid.startswith("switch."):
            power_switches.append(eid)
        else:
            primary_controls.append(eid)

    # Pure binary multi-outlet strips or multi-port primary controls stay independent.
    if not primary_controls or (not mode_selects and not power_switches):
        return [_GroupedEntitySlot(control=eid) for eid in group_ids], None

    def _match_uis_mode(ms: str) -> str | None:
        owners = [cid for cid in primary_controls if discover_uis_mode_select(hass, cid) == ms]
        return owners[0] if len(owners) == 1 else None

    def _match_power_switch(sw: str) -> str | None:
        return _match_auxiliary_to_controls(
            ent_reg, sw, primary_controls, aux_suffixes=_SWITCH_SUFFIXES
        )

    mode_by_ctrl, unmatched_modes = _resolve_aux_assignments(
        mode_selects, primary_controls, _match_uis_mode
    )
    switch_by_ctrl, unmatched_switches = _resolve_aux_assignments(
        power_switches, primary_controls, _match_power_switch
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
    active_ids = [eid for eid in entity_ids if eid not in prebound_aux_entities]
    by_device: dict[str, list[str]] = {}
    device_of: dict[str, str | None] = {}
    for eid in active_ids:
        reg_entry = ent_reg.async_get(eid)
        dev_id = reg_entry.device_id if reg_entry is not None else None
        device_of[eid] = dev_id
        if dev_id is not None:
            by_device.setdefault(dev_id, []).append(eid)

    slots: list[_GroupedEntitySlot] = []
    ambiguous: list[AmbiguousDeviceBinding] = []
    processed_devices: set[str] = set()

    for eid in active_ids:
        dev_id = device_of[eid]
        if dev_id is None or len(by_device[dev_id]) < 2:
            slots.append(_GroupedEntitySlot(control=eid))
            continue
        if dev_id in processed_devices:
            continue
        processed_devices.add(dev_id)
        dev_slots, dev_ambig = _group_same_device_entities(
            hass,
            ent_reg,
            device_id=dev_id,
            group_ids=by_device[dev_id],
            role=role,
        )
        slots.extend(dev_slots)
        if dev_ambig is not None:
            ambiguous.append(dev_ambig)
    return slots, ambiguous


def _discover_shared_power_ids(
    owner_power_pairs: Iterable[tuple[str, str | None]],
) -> set[str]:
    """Return power sensor entity IDs referenced by 2+ actuators (e.g. shared power strip)."""
    power_owners: dict[str, set[str]] = {}
    for owner_key, pid in owner_power_pairs:
        if pid is not None:
            power_owners.setdefault(pid, set()).add(owner_key)
    return {pid for pid, owners in power_owners.items() if len(owners) >= 2}


def _sanitize_aux_slots(
    control: str,
    *,
    mode_select: str | None,
    power_switch: str | None,
) -> tuple[str | None, str | None]:
    clean_mode = mode_select if (mode_select is not None and mode_select != control) else None
    clean_switch = (
        power_switch
        if (
            power_switch is not None
            and power_switch != control
            and not control.startswith("switch.")
        )
        else None
    )
    return clean_mode, clean_switch


def _build_draft_binding(
    hass: HomeAssistant,
    *,
    role: ActuatorRole,
    control: str,
    sub_wiring: Mapping[str, _SubentryWiring],
    inline_mode_select: str | None = None,
    inline_power_switch: str | None = None,
    inline_power_sensor: str | None = None,
    min_dim_percent: float = 0.0,
) -> DeviceBinding:
    sub = sub_wiring.get(control)
    raw_mode = (
        (sub.mode_select if sub is not None else None)
        or inline_mode_select
        or discover_uis_mode_select(hass, control)
    )
    raw_switch = (sub.power_switch if sub is not None else None) or inline_power_switch
    mode_select, power_switch = _sanitize_aux_slots(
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
        name=sub.name if sub is not None else None,
        mode_select=mode_select,
        power_switch=power_switch,
        power_sensor=power_sensor,
        min_dim_percent=min_dim_percent if role is ActuatorRole.GROW_LIGHT else 0.0,
    )


def _finalize_tent_bindings(
    drafts: list[DeviceBinding],
    *,
    ambiguous_groups: list[AmbiguousDeviceBinding],
) -> TentBindingsResolution:
    """Apply duplicate-control guard, shared-power detection, and stable actuator IDs."""
    consumed_aux: set[str] = set()
    for binding in drafts:
        if binding.mode_select is not None and binding.mode_select != binding.control:
            consumed_aux.add(binding.mode_select)
        if binding.power_switch is not None and binding.power_switch != binding.control:
            consumed_aux.add(binding.power_switch)

    filtered: list[DeviceBinding] = []
    suppressed: list[str] = []
    for binding in drafts:
        if binding.control in consumed_aux:
            suppressed.append(binding.control)
            continue
        filtered.append(binding)

    light_power = next(
        (b.power_sensor for b in filtered if b.role is ActuatorRole.GROW_LIGHT),
        None,
    )
    shared_power_ids = _discover_shared_power_ids((b.control, b.power_sensor) for b in filtered)

    final_bindings: list[DeviceBinding] = []
    used_ids: set[str] = set()
    for binding in filtered:
        power_sensor = binding.power_sensor
        # Drop exhaust power when it duplicates the light's sensor to avoid misattributing
        # lamp wattage to exhaust diagnostics.
        if (
            binding.role is ActuatorRole.EXHAUST_FAN
            and light_power is not None
            and power_sensor == light_power
        ):
            power_sensor = None

        if binding.role is ActuatorRole.IRRIGATION_VALVE:
            # Multiple zones can share one pump entity; keep first unless a later zone adds power.
            existing_idx = next(
                (i for i, prev in enumerate(final_bindings) if prev.actuator_id == binding.control),
                None,
            )
            if existing_idx is not None:
                if power_sensor is None:
                    continue
                final_bindings[existing_idx] = replace(
                    binding,
                    actuator_id=binding.control,
                    power_sensor=power_sensor,
                    power_sensor_shared=bool(power_sensor in shared_power_ids),
                )
                continue
            act_id = binding.control
        else:
            act_id = (
                binding.control
                if binding.control not in used_ids
                else f"{binding.role.value}:{binding.control}"
            )
        used_ids.add(act_id)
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
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    subentries: Iterable[ConfigSubentry] = (),
) -> TentBindingsResolution:
    """Resolve all configured growbox actuators into unified ``DeviceBinding`` objects."""
    subentry_list = tuple(subentries)
    sub_wiring = _extract_subentry_wiring(subentry_list)
    min_dim = float(options.get(CONF_MIN_DIM_PERCENT, DEFAULT_MIN_DIM_PERCENT))

    # Entities explicitly claimed as mode_select or power_switch by config or wiring subentries.
    prebound_aux: set[str] = set()
    for aux_key in (
        CONF_GROW_LIGHT_MODE_SELECT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_EXHAUST_MODE_SELECT,
        CONF_EXHAUST_POWER_SWITCH,
    ):
        if (aux_val := _optional_str(data.get(aux_key))) is not None:
            prebound_aux.add(aux_val)
    for w in sub_wiring.values():
        if w.mode_select is not None:
            prebound_aux.add(w.mode_select)
        if w.power_switch is not None:
            prebound_aux.add(w.power_switch)

    drafts: list[DeviceBinding] = []

    if (light_id := _optional_str(data.get(CONF_GROW_LIGHT))) is not None:
        drafts.append(
            _build_draft_binding(
                hass,
                role=ActuatorRole.GROW_LIGHT,
                control=light_id,
                sub_wiring=sub_wiring,
                inline_mode_select=_optional_str(data.get(CONF_GROW_LIGHT_MODE_SELECT)),
                inline_power_switch=_optional_str(data.get(CONF_GROW_LIGHT_POWER_SWITCH)),
                inline_power_sensor=_optional_str(options.get(CONF_POWER_SENSOR)),
                min_dim_percent=min_dim,
            )
        )

    if (exhaust_id := _optional_str(data.get(CONF_EXHAUST_FAN))) is not None:
        drafts.append(
            _build_draft_binding(
                hass,
                role=ActuatorRole.EXHAUST_FAN,
                control=exhaust_id,
                sub_wiring=sub_wiring,
                inline_mode_select=_optional_str(data.get(CONF_EXHAUST_MODE_SELECT)),
                inline_power_switch=_optional_str(data.get(CONF_EXHAUST_POWER_SWITCH)),
                inline_power_sensor=_optional_str(data.get(CONF_EXHAUST_POWER_SENSOR)),
            )
        )

    circ_ids = list(
        dict.fromkeys(
            fan_id.strip()
            for fan_id in data.get(CONF_CIRCULATION_FANS, ())
            if isinstance(fan_id, str) and fan_id.strip()
        )
    )
    circ_slots, ambiguous_groups = _group_list_role_entities(
        hass,
        circ_ids,
        role=ActuatorRole.CIRCULATION_FAN,
        prebound_aux_entities=prebound_aux,
    )
    for slot in circ_slots:
        drafts.append(
            _build_draft_binding(
                hass,
                role=ActuatorRole.CIRCULATION_FAN,
                control=slot.control,
                sub_wiring=sub_wiring,
                inline_mode_select=slot.mode_select,
                inline_power_switch=slot.power_switch,
            )
        )

    appliance_specs: tuple[tuple[str | None, ActuatorRole, str | None], ...] = (
        (
            _optional_str(data.get(CONF_HUMIDIFIER)),
            ActuatorRole.HUMIDIFIER,
            _optional_str(options.get(CONF_HUMIDIFIER_POWER_SENSOR)),
        ),
        (
            _optional_str(data.get(CONF_DEHUMIDIFIER)),
            ActuatorRole.DEHUMIDIFIER,
            _optional_str(options.get(CONF_DEHUMIDIFIER_POWER_SENSOR)),
        ),
        (_optional_str(data.get(CONF_HEATER)), ActuatorRole.HEATER, None),
        (_optional_str(data.get(CONF_COOLER)), ActuatorRole.COOLER, None),
    )
    for entity_id, role, inline_power in appliance_specs:
        if entity_id is not None:
            drafts.append(
                _build_draft_binding(
                    hass,
                    role=role,
                    control=entity_id,
                    sub_wiring=sub_wiring,
                    inline_power_sensor=inline_power,
                )
            )

    for sub in subentry_list:
        if sub.subentry_type != SUBENTRY_TYPE_IRRIGATION_ZONE:
            continue
        irr_act_id = _optional_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))
        if irr_act_id is None:
            continue
        drafts.append(
            _build_draft_binding(
                hass,
                role=ActuatorRole.IRRIGATION_VALVE,
                control=irr_act_id,
                sub_wiring=sub_wiring,
                inline_power_sensor=_optional_str(sub.data.get(CONF_PUMP_POWER_SENSOR)),
            )
        )

    return _finalize_tent_bindings(drafts, ambiguous_groups=ambiguous_groups)


def build_tent_adapters(
    hass: HomeAssistant,
    *,
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    override_tracker: ManualOverrideTracker,
    subentries: Iterable[ConfigSubentry] = (),
) -> dict[str, HardwareAdapter]:
    """Build all configured primary tent adapters for a growbox ConfigEntry."""
    resolution = resolve_tent_bindings(
        hass,
        data=data,
        options=options,
        subentries=subentries,
    )
    # Irrigation actuators execute crisp short pulses -> 0s rate-limit guard
    pulse_guard = WriteGuardConfig(min_command_interval_s=0.0)
    adapters: dict[str, HardwareAdapter] = {}
    for binding in resolution.bindings:
        act_id = binding.actuator_id or binding.control
        guard = (
            pulse_guard if binding.role is ActuatorRole.IRRIGATION_VALVE else DEFAULT_WRITE_GUARD
        )
        adapters[act_id] = build_adapter_from_binding(
            hass,
            binding,
            override_tracker=override_tracker,
            write_guard=guard,
        )
    return adapters


def _optional_str(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def build_room_adapters(
    hass: HomeAssistant,
    *,
    targets: SharedLungRoomTargets,
    extract_id: str | None,
    clim_id: str | None,
    clim_role: ActuatorRole,
    clim_dual_mode: bool,
    room_tracker: ManualOverrideTracker,
    existing_adapters: Mapping[str, HardwareAdapter],
    prev_vent: RoomVentilationAdapter | None,
) -> tuple[dict[str, HardwareAdapter], RoomVentilationAdapter | None]:
    """Build (or reuse unchanged) adapters for a shared Lung-Room.

    Adapters from ``existing_adapters`` are reused when role, power sensor and mode are
    unchanged, so rebuilds keep command history and pre-override snapshots.
    """
    vent_id = targets.ventilation_id
    dehum_id = targets.dehumidifier_id
    hum_id = targets.humidifier_id
    adapters: dict[str, HardwareAdapter] = {}

    room_power_map: dict[str, str | None] = {
        eid: discover_device_power_sensor(hass, eid)
        for eid in (vent_id, dehum_id, hum_id, clim_id)
        if eid is not None
    }
    # Flag power sensors shared by 2+ actuators (e.g., multi-outlet strip) to suppress false
    # single-actuator power-fault attributions.
    shared_room_powers = _discover_shared_power_ids(room_power_map.items())

    vent_adapter: RoomVentilationAdapter | None = None
    if vent_id is not None:
        vent_power = room_power_map.get(vent_id)
        vent_power_shared = bool(vent_power in shared_room_powers)
        if (
            prev_vent is not None
            and prev_vent.primary_entity_id == vent_id
            and prev_vent.extract_entity_id == extract_id
            and prev_vent.power_sensor_entity_id == vent_power
            and prev_vent.power_sensor_shared == vent_power_shared
        ):
            vent_adapter = prev_vent
            room_tracker.register_actuator(
                vent_adapter.actuator_id,
                vent_adapter.watched_entity_ids,
                convergence_check=vent_adapter.is_converged_with_last_command,
            )
        else:
            vent_adapter = RoomVentilationAdapter(
                hass,
                actuator_id=vent_id,
                role=ActuatorRole.ROOM_VENTILATION,
                primary_entity_id=vent_id,
                extract_fan_entity_id=extract_id,
                override_tracker=room_tracker,
                power_sensor_entity_id=vent_power,
                power_sensor_shared=vent_power_shared,
            )
            # Carry over pre-override snapshot so rebuilds still restore on release.
            if prev_vent is not None:
                vent_adapter.adopt_transient_snapshot(prev_vent)
        adapters[vent_id] = vent_adapter

    for entity_id, role in (
        (dehum_id, ActuatorRole.DEHUMIDIFIER),
        (hum_id, ActuatorRole.HUMIDIFIER),
        (clim_id, clim_role),
    ):
        if entity_id is not None and entity_id not in adapters:
            act_power = room_power_map.get(entity_id)
            reused = existing_adapters.get(entity_id)
            act_power_shared = bool(act_power in shared_room_powers)
            if (
                reused is not None
                and reused.role is role
                and reused.power_sensor_entity_id == act_power
                and reused.power_sensor_shared == act_power_shared
                and (
                    not isinstance(reused, ClimateActuatorAdapter)
                    or reused.is_dual_mode == clim_dual_mode
                )
            ):
                room_tracker.register_actuator(
                    reused.actuator_id,
                    reused.watched_entity_ids,
                    convergence_check=reused.is_converged_with_last_command,
                )
                adapters[entity_id] = reused
            elif entity_id == clim_id:
                adapters[entity_id] = ClimateActuatorAdapter(
                    hass,
                    actuator_id=entity_id,
                    role=role,
                    entity_id=entity_id,
                    dual_mode=clim_dual_mode,
                    override_tracker=room_tracker,
                    power_sensor_entity_id=act_power,
                    power_sensor_shared=act_power_shared,
                )
            else:
                adapters[entity_id] = create_entity_adapter(
                    hass,
                    entity_id=entity_id,
                    role=role,
                    override_tracker=room_tracker,
                    power_sensor_entity_id=act_power,
                    power_sensor_shared=act_power_shared,
                )
    for cov_id in targets.shading_cover_ids:
        if cov_id not in adapters:
            reused_cov = existing_adapters.get(cov_id)
            if reused_cov is not None and reused_cov.role is ActuatorRole.SHADING_COVER:
                room_tracker.register_actuator(
                    reused_cov.actuator_id,
                    reused_cov.watched_entity_ids,
                    convergence_check=reused_cov.is_converged_with_last_command,
                )
                adapters[cov_id] = reused_cov
            else:
                adapters[cov_id] = create_entity_adapter(
                    hass,
                    entity_id=cov_id,
                    role=ActuatorRole.SHADING_COVER,
                    override_tracker=room_tracker,
                )
    return adapters, vent_adapter
