"""Declarative entity-binding rules, actuator uniqueness validation, and entity collectors.

Allowed entity domains per config key live here once; repairs, flows and telemetry read them.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final, Literal, NamedTuple

from homeassistant.config_entries import ConfigEntry

from .cameras import resolve_configured_cameras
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
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LEAK_SENSOR,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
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
    DOMAIN,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_VPD_OFFSET_KPA,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from .engine.models import ActuatorRole

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant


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

_TENT_BINDING_ROLE_BY_VALUE: Final[Mapping[str, ActuatorRole]] = {
    role.value: role for role in TENT_BINDING_ROLES
}

_MULTI_INSTANCE_TENT_ROLES: Final[frozenset[ActuatorRole]] = frozenset(
    {ActuatorRole.CIRCULATION_FAN}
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

_ROLE_OPTION_POWER_KEY: Final[Mapping[ActuatorRole, str]] = {
    ActuatorRole.GROW_LIGHT: CONF_POWER_SENSOR,
}


ENTITY_BINDING_DOMAINS: Mapping[str, tuple[str, ...]] = {
    CONF_TEMP_SENSORS: ("sensor",),
    CONF_HUMIDITY_SENSORS: ("sensor",),
    CONF_EXHAUST_POWER_SENSOR: ("sensor",),
    CONF_IR_LEAF_TEMP_SENSOR: ("sensor",),
    CONF_TENT_DOOR_SENSOR: ("binary_sensor",),
    CONF_LEAK_SENSOR: ("binary_sensor",),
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
    CONF_BINDING_POWER_SENSOR: ("sensor",),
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

BINDING_ROLE_CONTROL_DOMAINS: Final[Mapping[ActuatorRole, tuple[str, ...]]] = {
    ActuatorRole.GROW_LIGHT: ENTITY_BINDING_DOMAINS[CONF_GROW_LIGHT],
    ActuatorRole.EXHAUST_FAN: ENTITY_BINDING_DOMAINS[CONF_EXHAUST_FAN],
    ActuatorRole.CIRCULATION_FAN: ENTITY_BINDING_DOMAINS[CONF_CIRCULATION_FANS],
    ActuatorRole.HUMIDIFIER: ENTITY_BINDING_DOMAINS[CONF_HUMIDIFIER],
    ActuatorRole.DEHUMIDIFIER: ENTITY_BINDING_DOMAINS[CONF_DEHUMIDIFIER],
    ActuatorRole.HEATER: ENTITY_BINDING_DOMAINS[CONF_HEATER],
    ActuatorRole.COOLER: ENTITY_BINDING_DOMAINS[CONF_COOLER],
}


def _clean_str(value: Any) -> str | None:
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned:
            return cleaned
    return None


def _sanitize_binding_fields(
    *,
    role: ActuatorRole,
    control: str,
    name: str | None = None,
    mode_select: str | None = None,
    power_switch: str | None = None,
    power_sensor: str | None = None,
) -> DeviceBinding:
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
        name=_clean_str(binding.name),
        mode_select=_clean_str(binding.mode_select),
        power_switch=_clean_str(binding.power_switch),
        power_sensor=_clean_str(binding.power_sensor),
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


def _bindings_from_form_draft(data: Mapping[str, Any]) -> list[DeviceBinding]:
    bindings: list[DeviceBinding] = []
    if (light := _clean_str(data.get(CONF_GROW_LIGHT))) is not None:
        bindings.append(
            _sanitize_binding_fields(
                role=ActuatorRole.GROW_LIGHT,
                control=light,
                mode_select=_clean_str(data.get(CONF_GROW_LIGHT_MODE_SELECT)),
                power_switch=_clean_str(data.get(CONF_GROW_LIGHT_POWER_SWITCH)),
            )
        )
    if (exhaust := _clean_str(data.get(CONF_EXHAUST_FAN))) is not None:
        bindings.append(
            _sanitize_binding_fields(
                role=ActuatorRole.EXHAUST_FAN,
                control=exhaust,
                mode_select=_clean_str(data.get(CONF_EXHAUST_MODE_SELECT)),
                power_switch=_clean_str(data.get(CONF_EXHAUST_POWER_SWITCH)),
                power_sensor=_clean_str(data.get(CONF_EXHAUST_POWER_SENSOR)),
            )
        )
    raw_circ = data.get(CONF_CIRCULATION_FANS)
    if isinstance(raw_circ, (list, tuple)):
        seen_circ: set[str] = set()
        for item in raw_circ:
            if (fan_id := _clean_str(item)) is not None and fan_id not in seen_circ:
                seen_circ.add(fan_id)
                bindings.append(DeviceBinding(role=ActuatorRole.CIRCULATION_FAN, control=fan_id))
    for key, role in (
        (CONF_HUMIDIFIER, ActuatorRole.HUMIDIFIER),
        (CONF_DEHUMIDIFIER, ActuatorRole.DEHUMIDIFIER),
        (CONF_HEATER, ActuatorRole.HEATER),
        (CONF_COOLER, ActuatorRole.COOLER),
    ):
        if (entity_id := _clean_str(data.get(key))) is not None:
            bindings.append(DeviceBinding(role=role, control=entity_id))
    return bindings


def _parse_stored_binding_list(raw_bindings: list[Any] | tuple[Any, ...]) -> list[DeviceBinding]:
    parsed: list[DeviceBinding] = []
    seen_single_roles: set[ActuatorRole] = set()
    seen_multi_controls: dict[ActuatorRole, set[str]] = {}

    for item in raw_bindings:
        if not isinstance(item, Mapping):
            continue
        raw_role = _clean_str(item.get("role"))
        control = _clean_str(item.get("control"))
        if raw_role is None or control is None:
            continue
        role = _TENT_BINDING_ROLE_BY_VALUE.get(raw_role)
        if role is None:
            continue
        if role in _MULTI_INSTANCE_TENT_ROLES:
            seen_for_role = seen_multi_controls.setdefault(role, set())
            if control in seen_for_role:
                continue
            seen_for_role.add(control)
        else:
            if role in seen_single_roles:
                continue
            seen_single_roles.add(role)
        parsed.append(
            _sanitize_binding_fields(
                role=role,
                control=control,
                name=_clean_str(item.get("name")),
                mode_select=_clean_str(item.get("mode_select")),
                power_switch=_clean_str(item.get("power_switch")),
                power_sensor=_clean_str(item.get("power_sensor")),
            )
        )
    return parsed


def normalize_stored_device_bindings(raw_bindings: Any) -> list[dict[str, str]]:
    """Normalize stored ``device_bindings`` records into canonical JSON-ready dicts."""
    if isinstance(raw_bindings, (list, tuple)):
        bindings = _parse_stored_binding_list(raw_bindings)
    else:
        bindings = []
    return [serialize_device_binding(binding) for binding in bindings]


def iter_stored_device_bindings(data: Mapping[str, Any]) -> tuple[DeviceBinding, ...]:
    """Return configured tent ``DeviceBinding`` objects from canonical entry data."""
    raw = data.get(CONF_DEVICE_BINDINGS)
    if isinstance(raw, (list, tuple)):
        return tuple(_parse_stored_binding_list(raw))
    return ()


def get_role_bindings(data: Mapping[str, Any], role: ActuatorRole) -> tuple[DeviceBinding, ...]:
    """Return all stored tent bindings matching ``role``."""
    return tuple(b for b in iter_stored_device_bindings(data) if b.role is role)


def get_role_binding(data: Mapping[str, Any], role: ActuatorRole) -> DeviceBinding | None:
    """Return the first stored tent binding matching ``role``, or ``None``."""
    for binding in iter_stored_device_bindings(data):
        if binding.role is role:
            return binding
    return None


def get_role_controls(data: Mapping[str, Any], role: ActuatorRole) -> tuple[str, ...]:
    """Return all configured control entity IDs for ``role`` in order."""
    return tuple(b.control for b in iter_stored_device_bindings(data) if b.role is role)


def get_role_control(data: Mapping[str, Any], role: ActuatorRole) -> str | None:
    """Return the primary control entity ID for ``role``, or ``None``."""
    binding = get_role_binding(data, role)
    return binding.control if binding is not None else None


def get_role_power_sensor(
    data: Mapping[str, Any],
    role: ActuatorRole,
    options: Mapping[str, Any] | None = None,
) -> str | None:
    """Return the configured power sensor for ``role`` across stored bindings and options."""
    binding = get_role_binding(data, role)
    if binding is not None and binding.power_sensor is not None:
        return binding.power_sensor
    if options is not None and (opt_key := _ROLE_OPTION_POWER_KEY.get(role)) is not None:
        return _clean_str(options.get(opt_key))
    return None


def has_role_binding(data: Mapping[str, Any], role: ActuatorRole) -> bool:
    """Return True when at least one tent actuator is bound for ``role``."""
    return get_role_binding(data, role) is not None


def stored_bindings_to_form_defaults(data: Mapping[str, Any]) -> dict[str, Any]:
    """Project canonical bindings onto the 3-step ConfigFlow flat form keys."""
    defaults: dict[str, Any] = {}
    circ_ids: list[str] = []

    for binding in iter_stored_device_bindings(data):
        if binding.role is ActuatorRole.GROW_LIGHT:
            defaults[CONF_GROW_LIGHT] = binding.control
            if binding.mode_select is not None:
                defaults[CONF_GROW_LIGHT_MODE_SELECT] = binding.mode_select
            if binding.power_switch is not None:
                defaults[CONF_GROW_LIGHT_POWER_SWITCH] = binding.power_switch
        elif binding.role is ActuatorRole.EXHAUST_FAN:
            defaults[CONF_EXHAUST_FAN] = binding.control
            if binding.mode_select is not None:
                defaults[CONF_EXHAUST_MODE_SELECT] = binding.mode_select
            if binding.power_switch is not None:
                defaults[CONF_EXHAUST_POWER_SWITCH] = binding.power_switch
            if binding.power_sensor is not None:
                defaults[CONF_EXHAUST_POWER_SENSOR] = binding.power_sensor
        elif binding.role is ActuatorRole.CIRCULATION_FAN:
            circ_ids.append(binding.control)
        elif binding.role is ActuatorRole.HUMIDIFIER:
            defaults[CONF_HUMIDIFIER] = binding.control
        elif binding.role is ActuatorRole.DEHUMIDIFIER:
            defaults[CONF_DEHUMIDIFIER] = binding.control
        elif binding.role is ActuatorRole.HEATER:
            defaults[CONF_HEATER] = binding.control
        elif binding.role is ActuatorRole.COOLER:
            defaults[CONF_COOLER] = binding.control

    if circ_ids:
        defaults[CONF_CIRCULATION_FANS] = circ_ids
    return defaults


def form_draft_to_stored_bindings(
    draft: Mapping[str, Any],
    *,
    existing_bindings: Any = None,
) -> list[dict[str, str]]:
    """Build canonical ``device_bindings`` from the 3-step ConfigFlow draft.

    Preserves non-form binding metadata (custom ``name`` on all roles, plus ``mode_select``,
    ``power_switch``, or ``power_sensor`` on roles whose auxiliary fields are not edited in
    ConfigFlow Steps 2-3) whenever the same ``(role, control)`` remains configured.
    """
    existing_by_key: dict[tuple[ActuatorRole, str], DeviceBinding] = {}
    if isinstance(existing_bindings, (list, tuple)):
        for prev in _parse_stored_binding_list(existing_bindings):
            existing_by_key[(prev.role, prev.control)] = prev

    fresh = _bindings_from_form_draft(draft)
    merged: list[dict[str, str]] = []
    for item in fresh:
        existing = existing_by_key.get((item.role, item.control))
        if existing is None:
            merged.append(serialize_device_binding(item))
            continue
        # Steps 2-3 explicitly manage mode/switch for light & exhaust and power_sensor for exhaust.
        manages_aux = item.role in (ActuatorRole.GROW_LIGHT, ActuatorRole.EXHAUST_FAN)
        manages_power = item.role is ActuatorRole.EXHAUST_FAN
        merged.append(
            serialize_device_binding(
                DeviceBinding(
                    role=item.role,
                    control=item.control,
                    name=existing.name,
                    mode_select=item.mode_select if manages_aux else existing.mode_select,
                    power_switch=item.power_switch if manages_aux else existing.power_switch,
                    power_sensor=item.power_sensor if manages_power else existing.power_sensor,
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
    mapping: Mapping[str, Any],
    *,
    single_keys: tuple[str, ...] = (),
    list_keys: tuple[str, ...] = (),
) -> None:
    for key in single_keys:
        val = mapping.get(key)
        if isinstance(val, str) and val:
            refs.add(val)
    for list_key in list_keys:
        for item in mapping.get(list_key, ()):
            if isinstance(item, str) and item:
                refs.add(item)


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
    _add_mapping_entity_refs(refs, entry.options, single_keys=opt_keys)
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
            list_keys=(CONF_ROOM_TEMP_SENSORS, CONF_ROOM_HUMIDITY_SENSORS, CONF_WINDOW_SENSORS),
        )

    return refs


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
        for sub_key in (
            CONF_ROOM_VENTILATION_ENTITY,
            CONF_ROOM_EXTRACT_FAN,
            CONF_ROOM_DEHUMIDIFIER,
            CONF_ROOM_HUMIDIFIER,
            CONF_ROOM_CLIMATE,
            CONF_IRRIGATION_ACTUATOR,
            CONF_BINDING_CONTROL_ENTITY,
            CONF_BINDING_MODE_SELECT,
            CONF_BINDING_POWER_SWITCH,
        ):
            val = sub.data.get(sub_key)
            if isinstance(val, str) and val:
                refs.add(val)
        for cov in sub.data.get(CONF_SHADING_COVERS, ()):
            if isinstance(cov, str) and cov:
                refs.add(cov)

    return refs


def binding_domains(key: str) -> list[str]:
    """Return the allowed entity domains for config ``key`` as a selector-ready list."""
    return list(ENTITY_BINDING_DOMAINS[key])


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
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned:
            return cleaned
    return None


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


class TuningBound(NamedTuple):
    """Inclusive numeric range shared by the config-flow selector and the number entity."""

    minimum: float
    maximum: float


TUNING_BOUNDS: Mapping[str, TuningBound] = {
    OPT_DAY_TEMP_OFFSET_C: TuningBound(-5.0, 5.0),
    OPT_NIGHT_TEMP_OFFSET_C: TuningBound(-5.0, 5.0),
    OPT_VPD_OFFSET_KPA: TuningBound(-0.5, 0.5),
    OPT_MIN_EXHAUST_PCT: TuningBound(0.0, 100.0),
    OPT_MAX_EXHAUST_PCT: TuningBound(20.0, 100.0),
    OPT_MIN_CIRCULATION_PCT: TuningBound(0.0, 100.0),
    OPT_MAX_CIRCULATION_PCT: TuningBound(10.0, 100.0),
    CONF_DAY_LEAF_TEMP_OFFSET_C: TuningBound(-5.0, 2.0),
    CONF_NIGHT_LEAF_TEMP_OFFSET_C: TuningBound(-3.0, 2.0),
    CONF_MAX_ROOM_RH_PCT: TuningBound(45.0, 75.0),
    CONF_MIN_ROOM_TEMP_C: TuningBound(12.0, 26.0),
    CONF_MAX_ROOM_TEMP_C: TuningBound(16.0, 32.0),
    CONF_MIN_ROOM_VENTILATION_PCT: TuningBound(0.0, 100.0),
    CONF_MAX_ROOM_VENTILATION_PCT: TuningBound(10.0, 100.0),
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: TuningBound(0.0, 100.0),
}
