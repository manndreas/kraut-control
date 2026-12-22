"""Declarative entity-binding rules and referenced-entity collectors (TD-11).

Allowed entity domains per config key live here once; repairs, flows and telemetry read them.
Pure module: it imports only constants, so no layer needs to import ``repairs`` for rules.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal, NamedTuple

from homeassistant.config_entries import ConfigEntry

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
    CONF_DEHUMIDIFIER_POWER_SENSOR,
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
    CONF_HUMIDIFIER_POWER_SENSOR,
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
    CONF_TENT_CAMERA,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_VPD_OFFSET_KPA,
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
    CONF_HUMIDIFIER_POWER_SENSOR: ("sensor",),
    CONF_DEHUMIDIFIER_POWER_SENSOR: ("sensor",),
    CONF_OUTDOOR_WEATHER_ENTITY: ("weather", "sensor"),
    CONF_OUTDOOR_HUMIDITY_SENSOR: ("sensor",),
    CONF_TENT_CAMERA: ("camera", "image"),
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


def _collect_camera_entities(options: Mapping[str, Any]) -> set[str]:
    refs: set[str] = set()
    raw_cameras = options.get(CONF_TENT_CAMERAS)
    if isinstance(raw_cameras, (list, tuple)):
        for item in raw_cameras:
            if isinstance(item, Mapping):
                cam_eid = item.get("entity_id")
                if isinstance(cam_eid, str) and cam_eid.strip():
                    refs.add(cam_eid.strip())
    return refs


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
        CONF_OUTDOOR_HUMIDITY_SENSOR,
        CONF_TENT_CAMERA,
    ):
        val = entry.options.get(opt_key)
        if isinstance(val, str) and val:
            refs.add(val)

    refs.update(_collect_camera_entities(entry.options))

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
            CONF_BINDING_POWER_SENSOR,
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
        CONF_GROW_LIGHT_MODE_SELECT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_EXHAUST_FAN,
        CONF_EXHAUST_MODE_SELECT,
        CONF_EXHAUST_POWER_SWITCH,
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
