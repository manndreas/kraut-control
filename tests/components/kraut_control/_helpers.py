"""Shared test helper utilities for KrautControl tests."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_NAME, EVENT_CALL_SERVICE
from homeassistant.core import Event, HomeAssistant, ServiceCall, State, callback
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.bindings import (
    form_draft_to_stored_bindings,
    normalize_stored_device_bindings,
)
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_POWER_AND_LUX,
)
from custom_components.kraut_control.engine import ActuatorRole, ActuatorStateSnapshot


def _build_entry_device_bindings(
    *,
    device_bindings: Sequence[Mapping[str, Any]] | None,
    single_fields: Mapping[str, str | None],
    circulation_fans: Sequence[str],
) -> list[dict[str, str]]:
    """Build canonical ``device_bindings`` for ``make_growbox_entry``."""
    if device_bindings is not None:
        return normalize_stored_device_bindings(list(device_bindings))
    draft: dict[str, Any] = {
        key: value for key, value in single_fields.items() if value is not None
    }
    if circulation_fans:
        draft[CONF_CIRCULATION_FANS] = list(circulation_fans)
    return form_draft_to_stored_bindings(draft)


def make_growbox_entry(
    *,
    name: str = "Test Growbox",
    title: str | None = None,
    entry_id: str | None = None,
    unique_id: str | None = None,
    temp_sensors: Sequence[str] = ("sensor.t1",),
    humidity_sensors: Sequence[str] = ("sensor.h1",),
    genetics_type: str = "photoperiod",
    initial_phase: str = "early_veg",
    phase_day: int = 1,
    lights_on_time: str = "06:00:00",
    carbon_filter_installed: bool = True,
    operating_mode: str = "autopilot",
    grow_light: str | None = None,
    grow_light_mode_select: str | None = None,
    grow_light_power_switch: str | None = None,
    exhaust_fan: str | None = None,
    exhaust_mode_select: str | None = None,
    exhaust_power_switch: str | None = None,
    exhaust_power_sensor: str | None = None,
    circulation_fans: Sequence[str] = (),
    humidifier: str | None = None,
    dehumidifier: str | None = None,
    heater: str | None = None,
    cooler: str | None = None,
    device_bindings: Sequence[Mapping[str, Any]] | None = None,
    extra_data: Mapping[str, Any] | None = None,
    options: Mapping[str, Any] | None = None,
    subentries_data: Sequence[Mapping[str, Any]] | None = None,
    version: int = CONFIG_ENTRY_VERSION,
    minor_version: int = CONFIG_ENTRY_MINOR_VERSION,
) -> MockConfigEntry:
    """Build a canonical v1.1 ``MockConfigEntry`` with ``device_bindings``."""
    bindings = _build_entry_device_bindings(
        device_bindings=device_bindings,
        single_fields={
            CONF_GROW_LIGHT: grow_light,
            CONF_GROW_LIGHT_MODE_SELECT: grow_light_mode_select,
            CONF_GROW_LIGHT_POWER_SWITCH: grow_light_power_switch,
            CONF_EXHAUST_FAN: exhaust_fan,
            CONF_EXHAUST_MODE_SELECT: exhaust_mode_select,
            CONF_EXHAUST_POWER_SWITCH: exhaust_power_switch,
            CONF_EXHAUST_POWER_SENSOR: exhaust_power_sensor,
            CONF_HUMIDIFIER: humidifier,
            CONF_DEHUMIDIFIER: dehumidifier,
            CONF_HEATER: heater,
            CONF_COOLER: cooler,
        },
        circulation_fans=circulation_fans,
    )

    data: dict[str, Any] = {
        CONF_NAME: name,
        CONF_TEMP_SENSORS: list(temp_sensors),
        CONF_HUMIDITY_SENSORS: list(humidity_sensors),
        CONF_GENETICS_TYPE: genetics_type,
        CONF_INITIAL_PHASE: initial_phase,
        CONF_PHASE_DAY: phase_day,
        CONF_LIGHTS_ON_TIME: lights_on_time,
        CONF_CARBON_FILTER_INSTALLED: carbon_filter_installed,
        CONF_OPERATING_MODE: operating_mode,
        CONF_DEVICE_BINDINGS: bindings,
    }
    if extra_data:
        data.update(extra_data)

    kwargs: dict[str, Any] = {
        "domain": DOMAIN,
        "version": version,
        "minor_version": minor_version,
        "title": title if title is not None else name,
        "data": data,
        "options": dict(options) if options is not None else {},
    }
    if entry_id is not None:
        kwargs["entry_id"] = entry_id
    if unique_id is not None:
        kwargs["unique_id"] = unique_id
    if subentries_data is not None:
        kwargs["subentries_data"] = subentries_data
    return MockConfigEntry(**kwargs)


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


def require_state(hass: HomeAssistant, entity_id: str) -> State:
    """Fetch an entity state and fail the test immediately if it is missing."""
    state = hass.states.get(entity_id)
    assert state is not None, f"Missing state for {entity_id}"
    return state


def track_service_calls(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Record every service call via EVENT_CALL_SERVICE without shadowing entity platforms."""
    recorded: list[dict[str, Any]] = []

    @callback
    def _on_call(event: Event[dict[str, Any]]) -> None:
        recorded.append(dict(event.data))

    hass.bus.async_listen(EVENT_CALL_SERVICE, _on_call)

    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage", "set_preset_mode")),
        ("humidifier", ("turn_on", "turn_off", "set_humidity", "set_mode")),
        ("cover", ("open_cover", "close_cover", "set_cover_position")),
    ):
        for s in srvs:
            if not hass.services.has_service(dom, s):
                hass.services.async_register(dom, s, _noop)
    return recorded


async def setup_equipped_growbox(hass: HomeAssistant, name: str = "Main Tent") -> Any:
    """Create and configure a fully equipped growbox entry for coordinator and entity tests."""
    hass.states.async_set("sensor.tent_t", "24.5")
    hass.states.async_set("sensor.tent_h", "51.0")
    hass.states.async_set(
        "light.grow_led", "on", {"brightness": 255, "supported_color_modes": ["brightness"]}
    )
    hass.states.async_set("fan.tent_exhaust", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("fan.tent_clip", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("sensor.led_power", "265.0")
    hass.states.async_set("sensor.canopy_ppfd", "790.0")
    hass.states.async_set("sensor.tent_co2", "610.0")
    hass.states.async_set("binary_sensor.tent_door", "off")
    hass.states.async_set("binary_sensor.tent_leak", "off")
    hass.states.async_set("weather.home", "sunny", {"temperature": 21.0, "humidity": 50.0})

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1.get("flow_id"))
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: name,
            CONF_TEMP_SENSORS: ["sensor.tent_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.tent_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 21,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.grow_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_EXHAUST_FAN: "fan.tent_exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.tent_clip"],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HUMIDIFIER: "humidifier.tent_hum",
            CONF_DEHUMIDIFIER: "humidifier.tent_dehum",
            CONF_HEATER: "climate.tent_heater",
            CONF_COOLER: "fan.tent_ac",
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
            CONF_TENT_DOOR_SENSOR: "binary_sensor.tent_door",
            CONF_LEAK_SENSOR: "binary_sensor.tent_leak",
            CONF_PPFD_SENSOR: "sensor.canopy_ppfd",
            CONF_CO2_SENSOR: "sensor.tent_co2",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home",
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.led_power",
            },
        },
    )
    await hass.async_block_till_done()
    return entry


async def create_growbox_entry(
    hass: HomeAssistant,
    name: str = "Flower Tent",
) -> ConfigEntry[object]:
    """Create a minimal growbox config entry via the 3-step config flow."""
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
            CONF_PHASE_DAY: 10,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.led",
            CONF_LIGHTS_ON_TIME: "20:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.clip"],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry = done.get("result")
    assert entry is not None
    return entry
