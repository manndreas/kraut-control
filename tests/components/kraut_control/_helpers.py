"""Shared test helper utilities for KrautControl tests."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant, ServiceCall

from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_TEMP_SENSORS,
    DOMAIN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_POWER_AND_LUX,
)
from custom_components.kraut_control.engine import ActuatorRole, ActuatorStateSnapshot


def register_recording_services(
    hass: HomeAssistant,
    domains_and_services: dict[str, tuple[str, ...]],
) -> list[ServiceCall]:
    """Register recording stub services for the given domains and return captured calls."""
    calls: list[ServiceCall] = []

    async def _handler(call: ServiceCall) -> None:
        calls.append(call)

    for domain, services in domains_and_services.items():
        for srv in services:
            hass.services.async_register(domain, srv, _handler)
    return calls


def full_actuators(now: datetime) -> tuple[ActuatorStateSnapshot, ...]:
    """Return a full set of nominal tent actuator snapshots for engine tests."""
    changed = now - timedelta(minutes=10)
    return (
        ActuatorStateSnapshot(
            "light.led", ActuatorRole.GROW_LIGHT, True, 100.0, 280.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0, 18.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0, 18.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=changed
        ),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed),
        ActuatorStateSnapshot("switch.co2", ActuatorRole.CO2_VALVE, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0, last_changed_at=changed
        ),
    )


async def create_tent(
    hass: HomeAssistant,
    name: str,
    *,
    with_uis: bool = False,
) -> Any:
    """Create a fully configured growbox config entry via the real config + options flows."""
    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("light.led", "on")
    hass.states.async_set("sensor.power_w", "250.0")
    hass.states.async_set("humidifier.hum", "off")
    if with_uis:
        hass.states.async_set("number.uis_speed", "4", {"min": 0, "max": 10})
        hass.states.async_set("select.uis_mode", "VPD")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1.get("flow_id"))
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: name,
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 14,
        },
    )
    act_input: dict[str, Any] = {
        CONF_GROW_LIGHT: "light.led",
        CONF_LIGHTS_ON_TIME: "06:00:00",
        CONF_CARBON_FILTER_INSTALLED: True,
        CONF_CIRCULATION_FANS: [],
    }
    if with_uis:
        act_input[CONF_EXHAUST_FAN] = "number.uis_speed"
        act_input[SECTION_ADVANCED_EXHAUST] = {CONF_EXHAUST_MODE_SELECT: "select.uis_mode"}
    await hass.config_entries.flow.async_configure(fid, act_input)

    done = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HUMIDIFIER: "humidifier.hum",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    entry = done.get("result")
    assert entry is not None

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_menu.get("flow_id")),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_aux.get("flow_id")),
        {
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.secret_home",
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.power_w",
            },
        },
    )
    await hass.async_block_till_done()
    return entry
