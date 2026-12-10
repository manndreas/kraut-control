"""Factory helpers constructing hardware adapters from config-entry bindings."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant

from ..const import (
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_MIN_DIM_PERCENT,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    DEFAULT_MIN_DIM_PERCENT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from ..engine.models import ActuatorRole
from .base import DEFAULT_WRITE_GUARD, HardwareAdapter, WriteGuardConfig
from .composite import AcInfinityUisAdapter, SwitchedDimmerAdapter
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


def create_entity_adapter(
    hass: HomeAssistant,
    *,
    entity_id: str,
    role: ActuatorRole,
    actuator_id: str | None = None,
    override_tracker: ManualOverrideTracker | None = None,
    power_sensor_entity_id: str | None = None,
    power_sensor_shared: bool = False,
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


def build_tent_adapters(
    hass: HomeAssistant,
    *,
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    override_tracker: ManualOverrideTracker,
    subentries: Iterable[ConfigSubentry] = (),
) -> dict[str, HardwareAdapter]:
    """Build all configured primary tent adapters for a growbox ConfigEntry."""
    adapters: dict[str, HardwareAdapter] = {}
    subentry_list = tuple(subentries)
    min_dim = float(options.get(CONF_MIN_DIM_PERCENT, DEFAULT_MIN_DIM_PERCENT))
    light_power = _optional_str(options.get(CONF_POWER_SENSOR))
    raw_exhaust_power = _optional_str(data.get(CONF_EXHAUST_POWER_SENSOR))
    hum_power = _optional_str(options.get(CONF_HUMIDIFIER_POWER_SENSOR))
    dehum_power = _optional_str(options.get(CONF_DEHUMIDIFIER_POWER_SENSOR))
    pump_powers = [
        _optional_str(sub.data.get(CONF_PUMP_POWER_SENSOR))
        for sub in subentry_list
        if sub.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    ]

    power_counts: dict[str, int] = {}
    for pid in (light_power, raw_exhaust_power, hum_power, dehum_power, *pump_powers):
        if pid is not None:
            power_counts[pid] = power_counts.get(pid, 0) + 1
    shared_power_ids = {pid for pid, count in power_counts.items() if count >= 2}

    if (light_id := _optional_str(data.get(CONF_GROW_LIGHT))) is not None:
        light_power_switch = _optional_str(data.get(CONF_GROW_LIGHT_POWER_SWITCH))
        if (
            light_power_switch is not None
            and light_power_switch != light_id
            and not light_id.startswith("switch.")
        ):
            inner_dimmer = create_entity_adapter(
                hass,
                entity_id=light_id,
                role=ActuatorRole.GROW_LIGHT,
                actuator_id=light_id,
                override_tracker=None,
                min_dim_percent=min_dim,
            )
            adapters[light_id] = SwitchedDimmerAdapter(
                hass,
                actuator_id=light_id,
                role=ActuatorRole.GROW_LIGHT,
                power_switch_entity_id=light_power_switch,
                dimmer_adapter=inner_dimmer,
                override_tracker=override_tracker,
                power_sensor_entity_id=light_power,
                power_sensor_shared=bool(light_power in shared_power_ids),
            )
        else:
            adapters[light_id] = create_entity_adapter(
                hass,
                entity_id=light_id,
                role=ActuatorRole.GROW_LIGHT,
                override_tracker=override_tracker,
                power_sensor_entity_id=light_power,
                power_sensor_shared=bool(light_power in shared_power_ids),
                min_dim_percent=min_dim,
            )

    if (exhaust_id := _optional_str(data.get(CONF_EXHAUST_FAN))) is not None:
        exhaust_mode = _optional_str(data.get(CONF_EXHAUST_MODE_SELECT))
        exhaust_power = raw_exhaust_power
        if light_id is not None and exhaust_power == light_power:
            exhaust_power = None
        if exhaust_id.startswith("number.") and exhaust_mode is not None:
            adapters[exhaust_id] = AcInfinityUisAdapter(
                hass,
                actuator_id=exhaust_id,
                role=ActuatorRole.EXHAUST_FAN,
                speed_number_entity_id=exhaust_id,
                mode_select_entity_id=exhaust_mode,
                override_tracker=override_tracker,
                power_sensor_entity_id=exhaust_power,
                power_sensor_shared=bool(exhaust_power in shared_power_ids),
            )
        else:
            adapters[exhaust_id] = create_entity_adapter(
                hass,
                entity_id=exhaust_id,
                role=ActuatorRole.EXHAUST_FAN,
                override_tracker=override_tracker,
                power_sensor_entity_id=exhaust_power,
                power_sensor_shared=bool(exhaust_power in shared_power_ids),
            )

    for fan_id in data.get(CONF_CIRCULATION_FANS, ()):
        if isinstance(fan_id, str) and fan_id:
            adapters[fan_id] = create_entity_adapter(
                hass,
                entity_id=fan_id,
                role=ActuatorRole.CIRCULATION_FAN,
                override_tracker=override_tracker,
            )

    role_keys: tuple[tuple[str, ActuatorRole, str | None], ...] = (
        (
            CONF_HUMIDIFIER,
            ActuatorRole.HUMIDIFIER,
            hum_power,
        ),
        (
            CONF_DEHUMIDIFIER,
            ActuatorRole.DEHUMIDIFIER,
            dehum_power,
        ),
        (CONF_HEATER, ActuatorRole.HEATER, None),
        (CONF_COOLER, ActuatorRole.COOLER, None),
    )
    for conf_key, role, appliance_power in role_keys:
        if (entity_id := _optional_str(data.get(conf_key))) is not None:
            act_id = entity_id if entity_id not in adapters else f"{role.value}:{entity_id}"
            adapters[act_id] = create_entity_adapter(
                hass,
                entity_id=entity_id,
                actuator_id=act_id,
                role=role,
                override_tracker=override_tracker,
                power_sensor_entity_id=appliance_power,
                power_sensor_shared=bool(appliance_power in shared_power_ids),
            )

    # Irrigation actuators execute crisp short pulses -> 0s rate-limit guard
    pulse_guard = WriteGuardConfig(min_command_interval_s=0.0)
    for sub in subentry_list:
        if sub.subentry_type != SUBENTRY_TYPE_IRRIGATION_ZONE:
            continue
        if (irr_act_id := _optional_str(sub.data.get(CONF_IRRIGATION_ACTUATOR))) is not None:
            pump_power = _optional_str(sub.data.get(CONF_PUMP_POWER_SENSOR))
            if irr_act_id in adapters and pump_power is None:
                continue
            adapters[irr_act_id] = create_entity_adapter(
                hass,
                entity_id=irr_act_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                override_tracker=override_tracker,
                power_sensor_entity_id=pump_power,
                power_sensor_shared=bool(pump_power in shared_power_ids),
                write_guard=pulse_guard,
            )

    return adapters


def _optional_str(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None
