"""Declarative entity-binding rules, form-draft conversion, and entity collectors.

Allowed entity domains per config key live here once; repairs, flows and telemetry read them.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Final, Literal

from homeassistant.config_entries import ConfigEntry

from .cameras import resolve_configured_cameras
from .coercion import opt_str
from .const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_FIRE_DETECTORS,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from .engine.models import ActuatorRole


@dataclass(frozen=True, slots=True)
class DeviceBinding:
    """Declarative binding of one physical actuator to its Home Assistant entities."""

    role: ActuatorRole
    control: str
    actuator_id: str | None = None
    name: str | None = None
    mode_select: str | None = None
    power_switch: str | None = None
    power_sensor: str | None = None
    power_sensor_shared: bool = False
    min_dim_percent: float = 0.0


@dataclass(frozen=True, slots=True)
class AmbiguousDeviceBinding:
    """Same-device entities that could not be unambiguously auto-grouped by slot."""

    role: ActuatorRole
    device_id: str
    entity_ids: tuple[str, ...]
    reason: Literal["multiple_controls", "ambiguous_auxiliaries"]


@dataclass(frozen=True, slots=True)
class TentBindingsResolution:
    """Resolved physical tent bindings plus any grouping ambiguities and suppressed duplicates."""

    bindings: tuple[DeviceBinding, ...]
    ambiguous_groups: tuple[AmbiguousDeviceBinding, ...] = ()
    suppressed_duplicate_controls: tuple[str, ...] = ()


TENT_BINDING_ROLES: Final[tuple[ActuatorRole, ...]] = (
    ActuatorRole.GROW_LIGHT,
    ActuatorRole.EXHAUST_FAN,
    ActuatorRole.CIRCULATION_FAN,
    ActuatorRole.HUMIDIFIER,
    ActuatorRole.DEHUMIDIFIER,
    ActuatorRole.HEATER,
    ActuatorRole.COOLER,
)

_TENT_BINDING_ROLE_BY_VALUE: Final[Mapping[str, ActuatorRole]] = MappingProxyType(
    {role.value: role for role in TENT_BINDING_ROLES}
)

_MULTI_INSTANCE_TENT_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.CIRCULATION_FAN}
)


@dataclass(frozen=True, slots=True)
class _SingleRoleFormSpec:
    """Mapping from a single-instance tent role to its flat ConfigFlow draft keys."""

    role: ActuatorRole
    control_key: str
    mode_select_key: str | None = None
    power_switch_key: str | None = None
    power_sensor_key: str | None = None


_SINGLE_ROLE_FORM_SPECS: Final[tuple[_SingleRoleFormSpec, ...]] = (
    _SingleRoleFormSpec(
        role=ActuatorRole.GROW_LIGHT,
        control_key=CONF_GROW_LIGHT,
        mode_select_key=CONF_GROW_LIGHT_MODE_SELECT,
        power_switch_key=CONF_GROW_LIGHT_POWER_SWITCH,
    ),
    _SingleRoleFormSpec(
        role=ActuatorRole.EXHAUST_FAN,
        control_key=CONF_EXHAUST_FAN,
        mode_select_key=CONF_EXHAUST_MODE_SELECT,
        power_switch_key=CONF_EXHAUST_POWER_SWITCH,
        power_sensor_key=CONF_EXHAUST_POWER_SENSOR,
    ),
    _SingleRoleFormSpec(role=ActuatorRole.HUMIDIFIER, control_key=CONF_HUMIDIFIER),
    _SingleRoleFormSpec(role=ActuatorRole.DEHUMIDIFIER, control_key=CONF_DEHUMIDIFIER),
    _SingleRoleFormSpec(role=ActuatorRole.HEATER, control_key=CONF_HEATER),
    _SingleRoleFormSpec(role=ActuatorRole.COOLER, control_key=CONF_COOLER),
)

_SINGLE_ROLE_FORM_SPEC_BY_ROLE: Final[Mapping[ActuatorRole, _SingleRoleFormSpec]] = (
    MappingProxyType({spec.role: spec for spec in _SINGLE_ROLE_FORM_SPECS})
)

TENT_FORM_ACTUATOR_KEYS: Final[tuple[str, ...]] = (
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_CIRCULATION_FANS,
    CONF_HUMIDIFIER,
    CONF_DEHUMIDIFIER,
    CONF_HEATER,
    CONF_COOLER,
)

_ROLE_OPTION_POWER_KEY: Final[Mapping[ActuatorRole, str]] = MappingProxyType(
    {
        ActuatorRole.GROW_LIGHT: CONF_POWER_SENSOR,
    }
)


ENTITY_BINDING_DOMAINS: Final[Mapping[str, tuple[str, ...]]] = MappingProxyType(
    {
        CONF_TEMP_SENSORS: ("sensor",),
        CONF_HUMIDITY_SENSORS: ("sensor",),
        CONF_EXHAUST_POWER_SENSOR: ("sensor",),
        CONF_IR_LEAF_TEMP_SENSOR: ("sensor",),
        CONF_TENT_DOOR_SENSOR: ("binary_sensor",),
        CONF_LEAK_SENSOR: ("binary_sensor",),
        CONF_FIRE_DETECTORS: ("binary_sensor",),
        CONF_PPFD_SENSOR: ("sensor",),
        CONF_CO2_SENSOR: ("sensor",),
        CONF_POWER_SENSOR: ("sensor",),
        CONF_OUTDOOR_WEATHER_ENTITY: ("weather", "sensor"),
        CONF_OUTDOOR_HUMIDITY_SENSOR: ("sensor",),
        CONF_TENT_CAMERAS: ("camera", "image"),
        CONF_GROW_LIGHT: ("light", "switch", "number", "select"),
        CONF_GROW_LIGHT_MODE_SELECT: ("select",),
        CONF_GROW_LIGHT_POWER_SWITCH: ("switch",),
        CONF_EXHAUST_FAN: ("fan", "switch", "number", "select"),
        CONF_EXHAUST_MODE_SELECT: ("select",),
        CONF_EXHAUST_POWER_SWITCH: ("switch",),
        CONF_CIRCULATION_FANS: ("fan", "switch", "number", "select"),
        CONF_HUMIDIFIER: ("humidifier", "switch", "fan"),
        CONF_DEHUMIDIFIER: ("humidifier", "switch", "fan", "climate"),
        CONF_HEATER: ("climate", "switch"),
        CONF_COOLER: ("climate", "switch", "fan"),
        CONF_BINDING_CONTROL_ENTITY: (
            "light",
            "fan",
            "switch",
            "number",
            "select",
            "humidifier",
            "climate",
            "valve",
        ),
        CONF_BINDING_MODE_SELECT: ("select",),
        CONF_BINDING_POWER_SWITCH: ("switch",),
        # CONF_BINDING_POWER_SENSOR shares the "power_sensor" key with CONF_POWER_SENSOR above.
        CONF_ROOM_TEMP_SENSORS: ("sensor",),
        CONF_ROOM_HUMIDITY_SENSORS: ("sensor",),
        CONF_ROOM_FIRE_DETECTORS: ("binary_sensor",),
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
)

BINDING_ROLE_CONTROL_DOMAINS: Final[Mapping[ActuatorRole, tuple[str, ...]]] = MappingProxyType(
    {
        ActuatorRole.GROW_LIGHT: ENTITY_BINDING_DOMAINS[CONF_GROW_LIGHT],
        ActuatorRole.EXHAUST_FAN: ENTITY_BINDING_DOMAINS[CONF_EXHAUST_FAN],
        ActuatorRole.CIRCULATION_FAN: ENTITY_BINDING_DOMAINS[CONF_CIRCULATION_FANS],
        ActuatorRole.HUMIDIFIER: ENTITY_BINDING_DOMAINS[CONF_HUMIDIFIER],
        ActuatorRole.DEHUMIDIFIER: ENTITY_BINDING_DOMAINS[CONF_DEHUMIDIFIER],
        ActuatorRole.HEATER: ENTITY_BINDING_DOMAINS[CONF_HEATER],
        ActuatorRole.COOLER: ENTITY_BINDING_DOMAINS[CONF_COOLER],
    }
)


def sanitize_aux_slots(
    control: str,
    *,
    mode_select: str | None,
    power_switch: str | None,
) -> tuple[str | None, str | None]:
    """Drop self-referencing auxiliary slots and redundant switches on switch controls."""
    control_norm = control.strip().lower()
    raw_mode = opt_str(mode_select)
    clean_mode = raw_mode if (raw_mode is not None and raw_mode.lower() != control_norm) else None
    raw_switch = opt_str(power_switch)
    clean_switch = (
        raw_switch
        if (
            raw_switch is not None
            and raw_switch.lower() != control_norm
            and not control_norm.startswith("switch.")
        )
        else None
    )
    return clean_mode, clean_switch


def _sanitize_binding_fields(
    *,
    role: ActuatorRole,
    control: str,
    name: str | None = None,
    mode_select: str | None = None,
    power_switch: str | None = None,
    power_sensor: str | None = None,
) -> DeviceBinding:
    clean_mode, clean_switch = sanitize_aux_slots(
        control,
        mode_select=mode_select,
        power_switch=power_switch,
    )
    return DeviceBinding(
        role=role,
        control=control,
        name=name,
        mode_select=clean_mode,
        power_switch=clean_switch,
        power_sensor=power_sensor,
    )


def serialize_device_binding(binding: DeviceBinding) -> dict[str, str]:
    """Serialize a ``DeviceBinding`` into a compact JSON-ready config-entry record."""
    clean = _sanitize_binding_fields(
        role=binding.role,
        control=binding.control.strip(),
        name=opt_str(binding.name),
        mode_select=opt_str(binding.mode_select),
        power_switch=opt_str(binding.power_switch),
        power_sensor=opt_str(binding.power_sensor),
    )
    record: dict[str, str] = {
        "role": clean.role.value,
        "control": clean.control,
    }
    if clean.name is not None:
        record["name"] = clean.name
    if clean.mode_select is not None:
        record["mode_select"] = clean.mode_select
    if clean.power_switch is not None:
        record["power_switch"] = clean.power_switch
    if clean.power_sensor is not None:
        record["power_sensor"] = clean.power_sensor
    return record


def _bindings_from_form_draft(data: Mapping[str, object]) -> list[DeviceBinding]:
    bindings: list[DeviceBinding] = []
    for role in TENT_BINDING_ROLES:
        if role is ActuatorRole.CIRCULATION_FAN:
            raw_circ = data.get(CONF_CIRCULATION_FANS)
            if isinstance(raw_circ, (list, tuple)):
                seen_circ: set[str] = set()
                for item in raw_circ:
                    fan_id = opt_str(item)
                    if fan_id is None or (fan_key := fan_id.lower()) in seen_circ:
                        continue
                    seen_circ.add(fan_key)
                    bindings.append(
                        DeviceBinding(role=ActuatorRole.CIRCULATION_FAN, control=fan_id)
                    )
            continue

        spec = _SINGLE_ROLE_FORM_SPEC_BY_ROLE[role]
        if (control := opt_str(data.get(spec.control_key))) is None:
            continue
        bindings.append(
            _sanitize_binding_fields(
                role=role,
                control=control,
                mode_select=(
                    opt_str(data.get(spec.mode_select_key))
                    if spec.mode_select_key is not None
                    else None
                ),
                power_switch=(
                    opt_str(data.get(spec.power_switch_key))
                    if spec.power_switch_key is not None
                    else None
                ),
                power_sensor=(
                    opt_str(data.get(spec.power_sensor_key))
                    if spec.power_sensor_key is not None
                    else None
                ),
            )
        )
    return bindings


def _parse_stored_binding_list(raw_bindings: Sequence[object]) -> list[DeviceBinding]:
    parsed: list[DeviceBinding] = []
    seen_single_roles: set[ActuatorRole] = set()
    seen_multi_controls: dict[ActuatorRole, set[str]] = {}

    for item in raw_bindings:
        if not isinstance(item, Mapping):
            continue
        raw_role = opt_str(item.get("role"))
        control = opt_str(item.get("control"))
        if raw_role is None or control is None:
            continue
        role = _TENT_BINDING_ROLE_BY_VALUE.get(raw_role)
        if role is None:
            continue
        if role in _MULTI_INSTANCE_TENT_ROLES:
            seen_for_role = seen_multi_controls.setdefault(role, set())
            control_key = control.lower()
            if control_key in seen_for_role:
                continue
            seen_for_role.add(control_key)
        else:
            if role in seen_single_roles:
                continue
            seen_single_roles.add(role)
        parsed.append(
            _sanitize_binding_fields(
                role=role,
                control=control,
                name=opt_str(item.get("name")),
                mode_select=opt_str(item.get("mode_select")),
                power_switch=opt_str(item.get("power_switch")),
                power_sensor=opt_str(item.get("power_sensor")),
            )
        )
    return parsed


def normalize_stored_device_bindings(raw_bindings: object) -> list[dict[str, str]]:
    """Normalize stored ``device_bindings`` records into canonical JSON-ready dicts."""
    if not isinstance(raw_bindings, (list, tuple)):
        return []
    return [
        serialize_device_binding(binding) for binding in _parse_stored_binding_list(raw_bindings)
    ]


def iter_stored_device_bindings(data: Mapping[str, object]) -> tuple[DeviceBinding, ...]:
    """Return configured tent ``DeviceBinding`` objects from canonical entry data."""
    raw = data.get(CONF_DEVICE_BINDINGS)
    if isinstance(raw, (list, tuple)):
        return tuple(_parse_stored_binding_list(raw))
    return ()


def get_role_binding(data: Mapping[str, object], role: ActuatorRole) -> DeviceBinding | None:
    """Return the first stored tent binding matching ``role``, or ``None``."""
    for binding in iter_stored_device_bindings(data):
        if binding.role is role:
            return binding
    return None


def get_role_controls(data: Mapping[str, object], role: ActuatorRole) -> tuple[str, ...]:
    """Return all configured control entity IDs for ``role`` in order."""
    return tuple(b.control for b in iter_stored_device_bindings(data) if b.role is role)


def get_role_control(data: Mapping[str, object], role: ActuatorRole) -> str | None:
    """Return the primary control entity ID for ``role``, or ``None``."""
    binding = get_role_binding(data, role)
    return binding.control if binding is not None else None


def role_option_power_sensor(
    role: ActuatorRole,
    options: Mapping[str, object] | None,
) -> str | None:
    """Return the option-level fallback power sensor for ``role``, if any."""
    if options is not None and (opt_key := _ROLE_OPTION_POWER_KEY.get(role)) is not None:
        return opt_str(options.get(opt_key))
    return None


def get_role_power_sensor(
    data: Mapping[str, object],
    role: ActuatorRole,
    options: Mapping[str, object] | None = None,
) -> str | None:
    """Return the configured power sensor for ``role`` across stored bindings and options."""
    binding = get_role_binding(data, role)
    if binding is not None and binding.power_sensor is not None:
        return binding.power_sensor
    return role_option_power_sensor(role, options)


def has_role_binding(data: Mapping[str, object], role: ActuatorRole) -> bool:
    """Return True when at least one tent actuator is bound for ``role``."""
    return get_role_binding(data, role) is not None


def stored_bindings_to_form_defaults(data: Mapping[str, object]) -> dict[str, str | list[str]]:
    """Project canonical bindings onto the 3-step ConfigFlow flat form keys."""
    defaults: dict[str, str | list[str]] = {}
    circ_ids: list[str] = []

    for binding in iter_stored_device_bindings(data):
        if binding.role is ActuatorRole.CIRCULATION_FAN:
            circ_ids.append(binding.control)
            continue
        spec = _SINGLE_ROLE_FORM_SPEC_BY_ROLE[binding.role]
        defaults[spec.control_key] = binding.control
        if spec.mode_select_key is not None and binding.mode_select is not None:
            defaults[spec.mode_select_key] = binding.mode_select
        if spec.power_switch_key is not None and binding.power_switch is not None:
            defaults[spec.power_switch_key] = binding.power_switch
        if spec.power_sensor_key is not None and binding.power_sensor is not None:
            defaults[spec.power_sensor_key] = binding.power_sensor

    if circ_ids:
        defaults[CONF_CIRCULATION_FANS] = circ_ids
    return defaults


def form_draft_to_stored_bindings(
    draft: Mapping[str, object],
    *,
    existing_bindings: object = None,
) -> list[dict[str, str]]:
    """Build canonical ``device_bindings`` from the 3-step ConfigFlow draft.

    Preserves non-form binding metadata (custom ``name`` on all roles, plus ``mode_select``,
    ``power_switch``, or ``power_sensor`` on roles whose auxiliary fields are not edited in
    ConfigFlow Steps 2-3) whenever the same ``(role, control)`` remains configured.
    """
    existing_by_key: dict[tuple[ActuatorRole, str], DeviceBinding] = {}
    if isinstance(existing_bindings, (list, tuple)):
        for prev in _parse_stored_binding_list(existing_bindings):
            existing_by_key[(prev.role, prev.control.lower())] = prev

    fresh = _bindings_from_form_draft(draft)
    merged: list[dict[str, str]] = []
    for item in fresh:
        existing = existing_by_key.get((item.role, item.control.lower()))
        if existing is None:
            merged.append(serialize_device_binding(item))
            continue
        # Only overwrite auxiliary fields whose keys are explicitly managed by ConfigFlow Steps 2-3.
        spec = _SINGLE_ROLE_FORM_SPEC_BY_ROLE.get(item.role)
        merged.append(
            serialize_device_binding(
                DeviceBinding(
                    role=item.role,
                    control=item.control,
                    name=existing.name,
                    mode_select=(
                        item.mode_select
                        if (spec is not None and spec.mode_select_key is not None)
                        else existing.mode_select
                    ),
                    power_switch=(
                        item.power_switch
                        if (spec is not None and spec.power_switch_key is not None)
                        else existing.power_switch
                    ),
                    power_sensor=(
                        item.power_sensor
                        if (spec is not None and spec.power_sensor_key is not None)
                        else existing.power_sensor
                    ),
                )
            )
        )
    return merged


_CONTROL_CRITICAL_OPTION_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_TENT_DOOR_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_CO2_SENSOR,
    CONF_POWER_SENSOR,
)
_CONTROL_CRITICAL_OPTION_LIST_SENSOR_KEYS: Final[tuple[str, ...]] = (CONF_FIRE_DETECTORS,)
_OPTIONAL_OPTION_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
)
_CONTROL_CRITICAL_SUBENTRY_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_PH_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_BINDING_POWER_SENSOR,
)
_OPTIONAL_SUBENTRY_SENSOR_KEYS: Final[tuple[str, ...]] = (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
)


def _add_mapping_entity_refs(
    refs: set[str],
    mapping: Mapping[str, object],
    *,
    single_keys: tuple[str, ...] = (),
    list_keys: tuple[str, ...] = (),
) -> None:
    for key in single_keys:
        if (eid := opt_str(mapping.get(key))) is not None:
            refs.add(eid)
    for list_key in list_keys:
        raw_list = mapping.get(list_key)
        if not isinstance(raw_list, (list, tuple)):
            continue
        for item in raw_list:
            if (eid := opt_str(item)) is not None:
                refs.add(eid)


def collect_referenced_sensor_entities(
    entry: ConfigEntry[Any],
    *,
    include_optional_auxiliary: bool = True,
) -> set[str]:
    """Collect non-actuator source entity IDs referenced by ``entry`` and subentries.

    When ``include_optional_auxiliary`` is ``False``, comfort/advisory entities that do not
    govern growbox climate control (cameras, outdoor weather/humidity, and external curing
    jar probes) are omitted so transient outages do not raise a growbox ``device_fault``.
    """
    refs: set[str] = set()
    _add_mapping_entity_refs(
        refs,
        entry.data,
        list_keys=(CONF_TEMP_SENSORS, CONF_HUMIDITY_SENSORS),
    )
    refs.update(
        binding.power_sensor
        for binding in iter_stored_device_bindings(entry.data)
        if binding.power_sensor is not None
    )

    opt_keys = (
        (*_CONTROL_CRITICAL_OPTION_SENSOR_KEYS, *_OPTIONAL_OPTION_SENSOR_KEYS)
        if include_optional_auxiliary
        else _CONTROL_CRITICAL_OPTION_SENSOR_KEYS
    )
    _add_mapping_entity_refs(
        refs,
        entry.options,
        single_keys=opt_keys,
        list_keys=_CONTROL_CRITICAL_OPTION_LIST_SENSOR_KEYS,
    )
    if include_optional_auxiliary:
        refs.update(cam.entity_id for cam in resolve_configured_cameras(entry.options))

    sub_single_keys = (
        (*_CONTROL_CRITICAL_SUBENTRY_SENSOR_KEYS, *_OPTIONAL_SUBENTRY_SENSOR_KEYS)
        if include_optional_auxiliary
        else _CONTROL_CRITICAL_SUBENTRY_SENSOR_KEYS
    )
    for sub in entry.subentries.values():
        _add_mapping_entity_refs(
            refs,
            sub.data,
            single_keys=sub_single_keys,
            list_keys=(
                CONF_ROOM_TEMP_SENSORS,
                CONF_ROOM_HUMIDITY_SENSORS,
                CONF_ROOM_FIRE_DETECTORS,
                CONF_WINDOW_SENSORS,
            ),
        )

    return refs


_SUBENTRY_ACTUATOR_SINGLE_KEYS: Final[tuple[str, ...]] = (
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_CLIMATE,
    CONF_IRRIGATION_ACTUATOR,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SWITCH,
)


def collect_referenced_actuator_entities(entry: ConfigEntry[Any]) -> set[str]:
    """Collect all configured actuator entity IDs referenced by ``entry`` and its subentries."""
    refs: set[str] = set()
    for binding in iter_stored_device_bindings(entry.data):
        refs.add(binding.control)
        if binding.mode_select is not None:
            refs.add(binding.mode_select)
        if binding.power_switch is not None:
            refs.add(binding.power_switch)

    for sub in entry.subentries.values():
        _add_mapping_entity_refs(
            refs,
            sub.data,
            single_keys=_SUBENTRY_ACTUATOR_SINGLE_KEYS,
            list_keys=(CONF_SHADING_COVERS,),
        )

    return refs


def collect_entry_power_sensors(entry: ConfigEntry[Any]) -> list[str]:
    """Collect deduplicated power sensor entity IDs across options, bindings, and subentries."""
    power_eids: list[str] = []
    seen: set[str] = set()

    def _add(raw_eid: object) -> None:
        if (eid := opt_str(raw_eid)) is not None and (key := eid.lower()) not in seen:
            seen.add(key)
            power_eids.append(eid)

    _add(entry.options.get(CONF_POWER_SENSOR))
    for binding in iter_stored_device_bindings(entry.data):
        _add(binding.power_sensor)
    for subentry_type, key in (
        (SUBENTRY_TYPE_IRRIGATION_ZONE, CONF_PUMP_POWER_SENSOR),
        (SUBENTRY_TYPE_DEVICE_BINDING, CONF_BINDING_POWER_SENSOR),
    ):
        for sub in entry.subentries.values():
            if sub.subentry_type == subentry_type:
                _add(sub.data.get(key))
    return power_eids


def binding_domains(key: str) -> list[str]:
    """Return the allowed entity domains for config ``key`` as a selector-ready list."""
    return list(ENTITY_BINDING_DOMAINS[key])
