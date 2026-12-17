"""Integration tests for KrautControlCoordinator, Multi-Tent Arbiter, and all 7 Entity Platforms."""

from __future__ import annotations

from datetime import timedelta
from types import MappingProxyType
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.components.climate import (
    ATTR_HVAC_MODE,
    ATTR_TARGET_TEMP_HIGH,
    ATTR_TARGET_TEMP_LOW,
    SERVICE_SET_HVAC_MODE,
    SERVICE_SET_TEMPERATURE,
    HVACAction,
    HVACMode,
)
from homeassistant.components.climate import (
    DOMAIN as CLIMATE_DOMAIN,
)
from homeassistant.const import (
    ATTR_ENTITY_ID,
    ATTR_OPTION,
    CONF_NAME,
    EVENT_CALL_SERVICE,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
)
from homeassistant.core import Event, HomeAssistant, ServiceCall, State, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEHUMIDIFIER,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_ROOM_RH_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_RECIPE_NAME,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    DOMAIN,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_POWER_AND_LUX,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import custom_recipe_label


def _require_state(hass: HomeAssistant, entity_id: str) -> State:
    state = hass.states.get(entity_id)
    assert state is not None, f"Missing state for {entity_id}"
    return state


def _track_service_calls(hass: HomeAssistant) -> list[dict[str, Any]]:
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


async def _setup_equipped_growbox(hass: HomeAssistant, name: str = "Main Tent"):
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

    # Link auxiliary sensors via OptionsFlow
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


async def test_all_seven_entity_platforms_and_live_controls(
    hass: HomeAssistant, freezer: Any
) -> None:
    """Verify select, sensor, binary_sensor, number, switch, button, and climate platforms."""
    lights_on_local = dt_util.as_utc(
        dt_util.now().replace(year=2026, month=6, day=15, hour=8, minute=0, second=0)
    )
    freezer.move_to(lights_on_local)
    _track_service_calls(hass)
    hass.states.async_set("humidifier.tent_hum", "off")
    hass.states.async_set("humidifier.tent_dehum", "off")
    hass.states.async_set("climate.tent_heater", "off")
    hass.states.async_set("fan.tent_ac", "off")
    entry = await _setup_equipped_growbox(hass, "Connoisseur Tent")

    # 1) Primary ENUM Status Sensor + Leaf VPD + Phase Day
    status_state = hass.states.get("sensor.connoisseur_tent_controller_status")
    assert status_state is not None
    assert status_state.attributes.get("reason_key") is not None

    vpd_state = hass.states.get("sensor.connoisseur_tent_leaf_vpd")
    assert vpd_state is not None
    assert float(vpd_state.state) > 0.5

    phase_day_state = hass.states.get("sensor.connoisseur_tent_phase_day")
    assert phase_day_state is not None
    assert int(phase_day_state.state) >= 21

    stab_state = _require_state(hass, "sensor.connoisseur_tent_climate_stability_score")
    assert stab_state.attributes.get("instant_score") is not None
    assert stab_state.attributes.get("run_average_score") is not None
    assert "temp_penalty" in stab_state.attributes
    assert "vpd_penalty" in stab_state.attributes
    assert "mold_penalty" in stab_state.attributes
    assert stab_state.attributes.get("limiting_factor") in {
        "optimal",
        "temperature",
        "vpd",
        "humidity",
        "humidity_ceiling",
        "mold_risk",
        "sensor_unavailable",
    }

    # 2) Select entities: switch Operating Mode -> advisor, switch Growth Phase -> late_flower
    await hass.services.async_call(
        "select",
        "select_option",
        {
            ATTR_ENTITY_ID: "select.connoisseur_tent_operating_mode",
            ATTR_OPTION: "advisor",
        },
        blocking=True,
    )
    assert (
        _require_state(hass, "sensor.connoisseur_tent_controller_status").state
        == "advisor_observing"
    )

    await hass.services.async_call(
        "select",
        "select_option",
        {
            ATTR_ENTITY_ID: "select.connoisseur_tent_growth_phase",
            ATTR_OPTION: "late_flower",
        },
        blocking=True,
    )
    assert _require_state(hass, "select.connoisseur_tent_growth_phase").state == "late_flower"

    # 3) Buttons: Maintenance Pause sets TIMESTAMP sensor; Resume Autopilot clears it; Inspection Light
    await hass.services.async_call(
        "select",
        "select_option",
        {
            ATTR_ENTITY_ID: "select.connoisseur_tent_operating_mode",
            ATTR_OPTION: "autopilot",
        },
        blocking=True,
    )
    await hass.services.async_call(
        "button",
        "press",
        {ATTR_ENTITY_ID: "button.connoisseur_tent_maintenance_pause_30_min"},
        blocking=True,
    )
    assert (
        _require_state(hass, "sensor.connoisseur_tent_controller_status").state
        == "paused_maintenance"
    )
    assert _require_state(hass, "sensor.connoisseur_tent_maintenance_pause_ends").state != "unknown"

    await hass.services.async_call(
        "button",
        "press",
        {ATTR_ENTITY_ID: "button.connoisseur_tent_resume_autopilot"},
        blocking=True,
    )
    assert _require_state(hass, "sensor.connoisseur_tent_maintenance_pause_ends").state == "unknown"

    # Inspection light is refused during the photoperiod flowering dark period (12/12 from 00:00)
    freezer.move_to(lights_on_local + timedelta(hours=8))
    with pytest.raises(ServiceValidationError) as dark_err:
        await hass.services.async_call(
            "button",
            "press",
            {ATTR_ENTITY_ID: "button.connoisseur_tent_inspection_light_10_min"},
            blocking=True,
        )
    assert dark_err.value.translation_key == "dark_period_inspection_blocked"
    assert entry.runtime_data.coordinator.stored_state.inspection_light_until is None

    freezer.move_to(lights_on_local)
    await hass.services.async_call(
        "button",
        "press",
        {ATTR_ENTITY_ID: "button.connoisseur_tent_inspection_light_10_min"},
        blocking=True,
    )
    assert entry.runtime_data.coordinator.stored_state.inspection_light_until is not None

    # 4) CONFIG Number & Switch entities update in-place without tearing down runtime_data
    ent_reg = er.async_get(hass)
    for disabled_key in (
        "day_leaf_temp_offset",
        "night_leaf_temp_offset",
        "sunrise_ramp_duration",
    ):
        reg_entry = next(
            e
            for e in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
            if e.unique_id == f"{entry.entry_id}_{disabled_key}"
        )
        assert reg_entry.disabled_by is er.RegistryEntryDisabler.INTEGRATION
        assert hass.states.get(reg_entry.entity_id) is None

    await hass.services.async_call(
        "number",
        "set_value",
        {
            ATTR_ENTITY_ID: "number.connoisseur_tent_minimum_exhaust_speed",
            "value": 35.0,
        },
        blocking=True,
    )
    assert float(
        _require_state(hass, "number.connoisseur_tent_minimum_exhaust_speed").state
    ) == pytest.approx(35.0)
    # Setting identical value exercises no-op suppression cleanup
    await hass.services.async_call(
        "number",
        "set_value",
        {
            ATTR_ENTITY_ID: "number.connoisseur_tent_minimum_exhaust_speed",
            "value": 35.0,
        },
        blocking=True,
    )

    await hass.services.async_call(
        "switch",
        SERVICE_TURN_ON,
        {ATTR_ENTITY_ID: "switch.connoisseur_tent_quiet_hours"},
        blocking=True,
    )
    assert _require_state(hass, "switch.connoisseur_tent_quiet_hours").state == "on"
    await hass.services.async_call(
        "switch",
        SERVICE_TURN_OFF,
        {ATTR_ENTITY_ID: "switch.connoisseur_tent_quiet_hours"},
        blocking=True,
    )
    assert _require_state(hass, "switch.connoisseur_tent_quiet_hours").state == "off"

    # 5) ClimateEntity: range setpoint offset + turn_off (Standby) + turn_on (Autopilot)
    clim_id = "climate.connoisseur_tent_climate"
    clim_state = _require_state(hass, clim_id)
    assert clim_state.state == HVACMode.AUTO
    assert clim_state.attributes.get("hvac_action") in tuple(HVACAction)

    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_SET_TEMPERATURE,
        {
            ATTR_ENTITY_ID: clim_id,
            ATTR_TARGET_TEMP_LOW: 24.0,
            ATTR_TARGET_TEMP_HIGH: 26.0,
        },
        blocking=True,
    )
    # Direct single-temperature and empty-kwargs paths on ClimateEntity
    clim_entity = hass.data["entity_components"][CLIMATE_DOMAIN].get_entity(clim_id)
    assert clim_entity is not None
    await clim_entity.async_set_temperature(temperature=24.5)
    await clim_entity.async_set_temperature()

    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_SET_HVAC_MODE,
        {ATTR_ENTITY_ID: clim_id, ATTR_HVAC_MODE: HVACMode.OFF},
        blocking=True,
    )
    assert _require_state(hass, clim_id).state == HVACMode.OFF
    assert _require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.OFF
    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_TURN_ON,
        {ATTR_ENTITY_ID: clim_id},
        blocking=True,
    )
    assert _require_state(hass, clim_id).state == HVACMode.AUTO

    # Exercise HEATING, COOLING, and DRYING HVACAction mappings via canopy state shifts
    coord = entry.runtime_data.coordinator
    hass.states.async_set("sensor.tent_t", "17.0")
    hass.states.async_set("sensor.tent_h", "44.0")
    await coord.async_refresh()
    assert _require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.HEATING

    hass.states.async_set("sensor.tent_t", "29.0")
    hass.states.async_set("sensor.tent_h", "42.0")
    await coord.async_refresh()
    assert _require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.COOLING

    hass.states.async_set("sensor.tent_t", "23.0")
    hass.states.async_set("sensor.tent_h", "70.0")
    await coord.async_refresh()
    assert _require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.DRYING

    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_TURN_OFF,
        {ATTR_ENTITY_ID: clim_id},
        blocking=True,
    )
    assert _require_state(hass, clim_id).state == HVACMode.OFF

    # 6) Critical binary sensor event (water leak!) triggers immediate refresh
    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_TURN_ON,
        {ATTR_ENTITY_ID: clim_id},
        blocking=True,
    )
    hass.states.async_set("binary_sensor.tent_leak", "on")
    await hass.async_block_till_done()
    assert (
        _require_state(hass, "sensor.connoisseur_tent_controller_status").state
        == "emergency_leak_lockout"
    )


async def test_multi_tent_shared_lung_room_custom_recipe_and_curing_jar_entities(
    hass: HomeAssistant,
) -> None:
    """Verify multi-tent LungRoomDomainCoordinator, custom phase recipes, and curing jar alerts."""
    calls = _track_service_calls(hass)
    hass.states.async_set("sensor.room_t", "21.5")
    hass.states.async_set("sensor.room_h", "65.0")
    hass.states.async_set("binary_sensor.room_win", "off")
    hass.states.async_set("fan.room_hrv", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("humidifier.room_dehum", "off")
    hass.states.async_set("humidifier.room_hum", "off")
    hass.states.async_set("climate.room_ac", "off")
    hass.states.async_set(
        "cover.room_shade", "open", {"current_position": 100, "supported_features": 4}
    )
    hass.states.async_set("sensor.jar_rh", "67.2")
    hass.states.async_set("sensor.jar_t", "19.0")

    tent_a = await _setup_equipped_growbox(hass, "Tent A")
    tent_b = await _setup_equipped_growbox(hass, "Tent B")

    # Add Lung Room to Tent A
    lr_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_init.get("flow_id")),
        {
            CONF_ROOM_NAME: "Shared Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_WINDOW_SENSORS: ["binary_sensor.room_win"],
                CONF_ROOM_VENTILATION_ENTITY: "fan.room_hrv",
            },
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "humidifier.room_dehum",
                CONF_ROOM_HUMIDIFIER: "humidifier.room_hum",
                CONF_ROOM_CLIMATE: "climate.room_ac",
                CONF_SHADING_COVERS: ["cover.room_shade"],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_init.get("flow_id")),
        {CONF_STANDBY_BASELINE_FAN_PCT: 25.0},
    )
    await hass.async_block_till_done()

    # Share Lung Room in 1 click on Tent B
    sub_a = next(iter(tent_a.subentries.values()))
    lr_b = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_b.get("flow_id")),
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:{sub_a.subentry_id}"},
    )
    await hass.async_block_till_done()

    # Room RH 65% > 60% mold ceiling -> shared room dehumidifier was turned on!
    assert any(
        c.get("domain") == "humidifier"
        and c.get("service") == "turn_on"
        and c.get("service_data", {}).get("entity_id") == "humidifier.room_dehum"
        for c in calls
    )

    # Add Custom Phase Recipe & Curing Container subentries on Tent A
    rec_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(rec_init.get("flow_id")),
        {
            CONF_RECIPE_NAME: "Lotus Cool Finish",
            CONF_BASE_PHASE: "late_flower",
            CONF_PHOTOPERIOD_HOURS_ON: 11.5,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 20.0,
                CONF_DAY_TEMP_HIGH_C: 22.5,
                CONF_NIGHT_TEMP_LOW_C: 17.0,
                CONF_NIGHT_TEMP_HIGH_C: 19.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 42.0,
                CONF_TARGET_RH_HIGH_PCT: 48.0,
                CONF_TARGET_VPD_LOW_KPA: 1.3,
                CONF_TARGET_VPD_HIGH_KPA: 1.55,
            },
        },
    )
    await hass.async_block_till_done()

    jar_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar_init.get("flow_id")),
        {
            CONF_CONTAINER_NAME: "Jar 1 Haze",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_t",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()

    coord_a = tent_a.runtime_data.coordinator
    rec_sub = next(iter(coord_a.custom_recipe_subentries.values()))
    assert custom_recipe_label(rec_sub) == "Lotus Cool Finish"
    recipe_token = f"recipe:{rec_sub.subentry_id}"
    await coord_a.async_select_phase_option(recipe_token)
    assert coord_a.active_phase_option() == recipe_token

    with pytest.raises(ValueError, match="Unknown custom phase recipe"):
        await coord_a.async_select_phase_option("recipe:non_existent")

    # Curing Jar RH 67.2% >= 64.0% -> Burp binary sensor is ON!
    burp_state = hass.states.get("binary_sensor.jar_1_haze_burp_jar_needed")
    assert burp_state is not None
    assert burp_state.state == "on"
    jar_rh_state = hass.states.get("sensor.jar_1_haze_jar_humidity")
    assert jar_rh_state is not None
    assert float(jar_rh_state.state) == pytest.approx(67.2)

    # Put both Tent A and Tent B into Standby -> triggers ref-counted room standby baseline!
    await tent_a.runtime_data.coordinator.async_set_operating_mode(
        tent_a.runtime_data.state.operating_mode.__class__("standby")
    )
    await tent_b.runtime_data.coordinator.async_set_operating_mode(
        tent_b.runtime_data.state.operating_mode.__class__("standby")
    )
    assert any(
        c.get("domain") == "fan" and c.get("service_data", {}).get("entity_id") == "fan.room_hrv"
        for c in calls
    )

    # Dry room + Tent A in Early Veg triggers transient ventilation throttle snapshot & restore
    hass.states.async_set("sensor.room_h", "35.0")
    hass.states.async_set("sensor.tent_t", "25.0")
    hass.states.async_set("sensor.tent_h", "35.0")
    await tent_a.runtime_data.coordinator.async_select_phase_option("early_veg")
    await tent_a.runtime_data.coordinator.async_set_operating_mode(
        tent_a.runtime_data.state.operating_mode.__class__("autopilot")
    )
    hass.states.async_set("sensor.tent_h", "62.0")
    await tent_a.runtime_data.coordinator.async_refresh()

    # Unloading both tents unregisters and cleans up the shared room runtime
    assert await hass.config_entries.async_unload(tent_a.entry_id)
    assert await hass.config_entries.async_unload(tent_b.entry_id)


async def test_autoflower_recipe_hours_multi_phase_flower_days_and_shared_climate(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify Autoflower custom recipe hours, multi-stage flower_days, & shared climate."""
    from datetime import timedelta

    calls = _track_service_calls(hass)
    if not hass.services.has_service(CLIMATE_DOMAIN, SERVICE_SET_HVAC_MODE):
        hass.services.async_register(CLIMATE_DOMAIN, SERVICE_SET_HVAC_MODE, lambda _c: None)
    if not hass.services.has_service(CLIMATE_DOMAIN, SERVICE_SET_TEMPERATURE):
        hass.services.async_register(CLIMATE_DOMAIN, SERVICE_SET_TEMPERATURE, lambda _c: None)

    hass.states.async_set("sensor.auto_t", "17.5")
    hass.states.async_set("sensor.auto_h", "50.0")
    hass.states.async_set("climate.shared_split", HVACMode.OFF)
    hass.states.async_set("sensor.out_temp", "28.5", {"device_class": "temperature"})
    freezer.tick(timedelta(minutes=4))

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1["flow_id"])
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Auto MiniSplit Tent",
            CONF_TEMP_SENSORS: ["sensor.auto_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.auto_h"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "stretch",
            CONF_PHASE_DAY: 14,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HEATER: "climate.shared_split",
            CONF_COOLER: "climate.shared_split",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    entry = done.get("result")
    assert entry is not None

    # Link outdoor temperature sensor.* via OptionsFlow
    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_menu["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_aux["flow_id"]),
        {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.out_temp"},
    )
    await hass.async_block_till_done()

    # Cold 17.5°C tent with shared heater==cooler sets HVACMode.HEAT without turning itself OFF!
    split_hvac_calls = [
        c["service_data"]["hvac_mode"]
        for c in calls
        if c.get("domain") == "climate"
        and c.get("service") == "set_hvac_mode"
        and c.get("service_data", {}).get("entity_id") == "climate.shared_split"
    ]
    assert split_hvac_calls[-1] == "heat"

    coord = entry.runtime_data.coordinator
    assert coord.data.snapshot.outdoor is not None
    assert coord.data.snapshot.outdoor.temperature_c == pytest.approx(28.5)

    hass.states.async_set("sensor.out_temp", "55.0", {"device_class": "humidity"})
    await coord.async_refresh()
    assert coord.data.snapshot.outdoor is not None
    assert coord.data.snapshot.outdoor.relative_humidity_pct == pytest.approx(55.0)
    hass.states.async_set("sensor.out_temp", "bad_val")
    await coord.async_refresh()
    assert coord.data.snapshot.outdoor is None

    # Custom recipe with photoperiod_hours_on=20.0 overrides default autoflower_hours_on (18.0)!
    rec = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(rec["flow_id"]),
        {
            CONF_RECIPE_NAME: "Auto 20h Boost",
            CONF_BASE_PHASE: "early_flower",
            CONF_PHOTOPERIOD_HOURS_ON: 20.0,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 24.0,
                CONF_DAY_TEMP_HIGH_C: 26.0,
                CONF_NIGHT_TEMP_LOW_C: 20.0,
                CONF_NIGHT_TEMP_HIGH_C: 22.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 48.0,
                CONF_TARGET_RH_HIGH_PCT: 54.0,
                CONF_TARGET_VPD_LOW_KPA: 1.1,
                CONF_TARGET_VPD_HIGH_KPA: 1.4,
            },
        },
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    rec_id = next(iter(coord.custom_recipe_subentries))
    await coord.async_select_phase_option(f"recipe:{rec_id}")
    assert coord.data.snapshot.targets.hours_on == 20.0

    # Adjust phase_day while in flower with completed_flower_days == 0 and > 0
    await coord.async_set_phase_day(25)
    assert coord.stored_state.flower_started_at is not None

    # Transition Stretch/Flower -> Drying -> early_flower -> set_phase_day -> Drying -> finish_run!
    await coord.async_select_phase_option("drying")
    assert coord.stored_state.completed_flower_days >= 25
    await coord.async_select_phase_option("early_flower")
    await coord.async_set_phase_day(5)
    await coord.async_select_phase_option("drying")
    await coord.async_finish_run()
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.flower_days >= 25


async def test_fahrenheit_sensors_standalone_power_resume_room_holds_and_flower_days(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify °F/K input conversion, standalone power metering, room hold clear, & flower days."""
    from datetime import timedelta

    from homeassistant.const import UnitOfTemperature
    from homeassistant.util import dt as dt_util

    from custom_components.kraut_control.engine import GrowthPhase

    _track_service_calls(hass)
    # Tent sensors reporting in °F (77 °F = 25 °C) and Kelvin (293.15 K = 20 °C), plus kW power!
    hass.states.async_set(
        "sensor.f_tent_t",
        "77.0",
        {"unit_of_measurement": UnitOfTemperature.FAHRENHEIT},
    )
    hass.states.async_set("sensor.f_tent_h", "50.0")
    hass.states.async_set(
        "sensor.k_room_t",
        "293.15",
        {"unit_of_measurement": UnitOfTemperature.KELVIN},
    )
    hass.states.async_set("sensor.k_room_h", "48.0")
    hass.states.async_set(
        "weather.f_out",
        "sunny",
        {"temperature": 86.0, "humidity": 40.0, "temperature_unit": UnitOfTemperature.FAHRENHEIT},
    )
    hass.states.async_set("sensor.tent_total_kw", "0.3", {"unit_of_measurement": "kW"})
    hass.states.async_set("humidifier.room_dehum_f", "off")
    hass.states.async_set("switch.legacy_room_sw", "off")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1["flow_id"])
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Imperial Tent",
            CONF_TEMP_SENSORS: ["sensor.f_tent_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.f_tent_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "stretch",
            CONF_PHASE_DAY: 14,
        },
    )
    # Intentionally omit CONF_GROW_LIGHT to test standalone CONF_POWER_SENSOR accumulation!
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry = done.get("result")
    assert entry is not None

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_menu["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_aux["flow_id"]),
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.f_out",
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.tent_total_kw",
            },
        },
    )
    await hass.async_block_till_done()

    # Add Lung Room (with a legacy non-climate switch injected to verify defensive ignore)
    lr_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Imperial Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.k_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.k_room_h"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "humidifier.room_dehum_f",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    # 77 °F -> 25.0 °C, 293.15 K -> 20.0 °C, 86 °F -> 30.0 °C!
    assert coord.data.snapshot.growbox.temperature_c == pytest.approx(25.0)
    assert coord.data.snapshot.lung_room is not None
    assert coord.data.snapshot.lung_room.temperature_c == pytest.approx(20.0)
    assert coord.data.snapshot.outdoor is not None
    assert coord.data.snapshot.outdoor.temperature_c == pytest.approx(30.0)

    # Standalone kW power sensor accumulates energy even without CONF_GROW_LIGHT!
    freezer.tick(timedelta(minutes=6))
    await coord.async_refresh()
    # 0.3 kW * 0.1 h = 0.03 kWh
    assert coord.data.result.counters.energy_kwh_current_run == pytest.approx(0.03, abs=1e-3)
    # Also test mW scaling branch
    hass.states.async_set("sensor.tent_total_kw", "500", {"unit_of_measurement": "mW"})
    assert coord._read_standalone_power_watts() == pytest.approx(0.5)

    # Resume Autopilot clears shared Lung-Room override tracker holds too!
    room_rt = coord._domain_arbiter._rooms[coord._room_key]  # type: ignore[index]
    room_rt.override_tracker._holds_until_utc["humidifier.room_dehum_f"] = (
        dt_util.utcnow() + timedelta(minutes=25)
    )
    assert room_rt.override_tracker.is_on_hold("humidifier.room_dehum_f") is True
    await coord.async_resume_autopilot()
    assert room_rt.override_tracker.is_on_hold("humidifier.room_dehum_f") is False

    # Stretch (14 days) -> Early Flower -> set_phase_day(5) preserves Stretch days (18 >= 15)!
    await coord.async_select_phase_option("early_flower")
    await coord.async_set_phase_day(5)
    # Zero energy before start_new_run -> STILL archives last_run_summary without power sensor!
    coord.stored_state.counters = coord.stored_state.counters.__class__(
        run_started_at=coord.stored_state.counters.run_started_at,
        phase_started_at=coord.stored_state.counters.phase_started_at,
        last_tick_utc=coord.stored_state.counters.last_tick_utc,
        energy_kwh_current_run=0.0,
    )
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.flower_days >= 18

    # Legacy non-climate room_climate entity is safely ignored without crashing
    from types import MappingProxyType

    from homeassistant.config_entries import ConfigSubentry

    fake_sub = ConfigSubentry(
        subentry_id="legacy_sub",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Legacy Room",
        unique_id="legacy_room",
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Legacy Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.k_room_t"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.k_room_h"],
                CONF_ROOM_CLIMATE: "switch.legacy_room_sw",
            }
        ),
    )
    lkey = coord._domain_arbiter.register_growbox_room(
        "legacy_entry",
        fake_sub,
        coord.override_tracker,
    )
    assert coord._domain_arbiter._rooms[lkey].targets.cooler_id is None
    assert coord._domain_arbiter._rooms[lkey].targets.heater_id is None
    await coord._domain_arbiter.async_unregister_growbox(
        lkey,
        "legacy_entry",
        now_utc=dt_util.utcnow(),
    )


async def test_advisor_irrigation_non_interference_shared_pump_and_room_vent_hold(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify Advisor/Standby never shuts off external pumps, shared-pump dedup, & room vent hold."""
    from homeassistant.core import Context

    freezer.move_to("2026-12-10T12:00:00+00:00")
    from custom_components.kraut_control.const import (
        CONF_DAILY_MAX_SECONDS,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_PULSE_SECONDS,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import OperatingMode

    calls = _track_service_calls(hass)
    if not hass.services.has_service("switch", "turn_on"):
        hass.services.async_register("switch", "turn_on", lambda _c: None)
    if not hass.services.has_service("switch", "turn_off"):
        hass.services.async_register("switch", "turn_off", lambda _c: None)
    if not hass.services.has_service("select", "select_option"):
        hass.services.async_register("select", "select_option", lambda _c: None)

    hass.states.async_set("sensor.adv_t", "24.5")
    hass.states.async_set("sensor.adv_h", "50.0")
    hass.states.async_set("switch.ext_pump", "on")
    hass.states.async_set("sensor.adv_rt", "21.0")
    hass.states.async_set("sensor.adv_rh", "35.0")
    hass.states.async_set(
        "select.adv_hrv", "medium", {"options": ["inactive", "low", "medium", "high"]}
    )

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1["flow_id"])
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Shadow Irrigation Tent",
            CONF_TEMP_SENSORS: ["sensor.adv_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.adv_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    entry = done.get("result")
    assert entry is not None

    # Add two Irrigation Zones sharing switch.ext_pump + a Lung Room with ventilation
    for zname in ("Zone A", "Zone B"):
        iz = await hass.config_entries.subentries.async_init(
            (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.config_entries.subentries.async_configure(
            str(iz["flow_id"]),
            {
                CONF_ZONE_NAME: zname,
                CONF_IRRIGATION_ACTUATOR: "switch.ext_pump",
                CONF_SUBSTRATE_TYPE: "standard_soil",
                CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                SECTION_IRRIGATION_SCHEDULE: {
                    CONF_INTERVAL_HOURS: 24,
                    CONF_PULSE_SECONDS: 20,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                    CONF_DAILY_MAX_SECONDS: 180,
                },
            },
        )
        await hass.async_block_till_done()

    lr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr["flow_id"]),
        {
            CONF_ROOM_NAME: "Shadow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.adv_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.adv_rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.adv_hrv",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    await hass.config_entries.subentries.async_configure(
        str(lr["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "low"},
    )
    await hass.async_block_till_done()

    # 1) In Advisor mode, KrautControl must NOT turn off switch.ext_pump or force standby HRV!
    pump_off_calls = [
        c
        for c in calls
        if c.get("domain") == "switch"
        and c.get("service") == "turn_off"
        and c.get("service_data", {}).get("entity_id") == "switch.ext_pump"
    ]
    assert pump_off_calls == []
    hrv_calls = [
        c
        for c in calls
        if c.get("domain") == "select"
        and c.get("service_data", {}).get("entity_id") == "select.adv_hrv"
    ]
    assert hrv_calls == []

    # 2) Switch to Autopilot: trigger room ventilation throttle, then user manually changes HRV!
    coord = entry.runtime_data.coordinator
    hass.states.async_set("sensor.adv_h", "35.0")
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    room_rt = coord._domain_arbiter._rooms[coord._room_key]  # type: ignore[index]
    assert room_rt.ventilation_adapter is not None
    assert room_rt.ventilation_adapter.has_transient_snapshot is True

    # Human manually overrides select.adv_hrv -> hold activates; when humidify demand clears,
    # stale snapshot must be discarded rather than overwriting the user's manual choice!
    hass.states.async_set(
        "select.adv_hrv",
        "high",
        {"options": ["inactive", "low", "medium", "high"]},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    calls_before = len(calls)
    hass.states.async_set("sensor.adv_h", "62.0")
    await coord.async_refresh()
    assert room_rt.ventilation_adapter.has_transient_snapshot is False
    assert not any(
        c.get("domain") == "select"
        and c.get("service_data", {}).get("entity_id") == "select.adv_hrv"
        for c in calls[calls_before:]
    )

    # 3) Shared pump: when Zone A is pulsing and Zone B is idle, pump stays ON (not turned off!)
    z_a, z_b = coord.irrigation_zone_subentries
    hass.states.async_set("switch.ext_pump", "off")
    await hass.async_block_till_done()
    coord.override_tracker.clear_hold()
    calls_before_pump = len(calls)
    # Mark Zone B recently watered so only Zone A pulses
    from homeassistant.util import dt as dt_util

    from custom_components.kraut_control.engine import IrrigationZonePersistentState

    coord.stored_state.irrigation_zones[z_b.subentry_id] = IrrigationZonePersistentState(
        last_completed_watering_at=dt_util.utcnow()
    )
    coord.stored_state.irrigation_zones[z_a.subentry_id] = IrrigationZonePersistentState()
    await coord.async_refresh()
    pump_calls_after = [
        c.get("service")
        for c in calls[calls_before_pump:]
        if c.get("domain") == "switch"
        and c.get("service_data", {}).get("entity_id") == "switch.ext_pump"
    ]
    assert pump_calls_after == ["turn_on"]


async def test_appliance_and_pump_power_sensors_end_to_end(
    hass: HomeAssistant,
) -> None:
    """Verify humidifier/dehumidifier tank-empty and pump dry-run wattage end-to-end."""
    from datetime import timedelta

    from homeassistant.helpers import issue_registry as ir
    from homeassistant.util import dt as dt_util
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_DEHUMIDIFIER_POWER_SENSOR,
        CONF_HUMIDIFIER_POWER_SENSOR,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_PUMP_POWER_SENSOR,
        CONF_SUBSTRATE_TYPE,
        CONF_TEMP_SENSORS,
        CONF_ZONE_NAME,
        DOMAIN,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import (
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
    )
    from custom_components.kraut_control.repairs import collect_referenced_sensor_entities

    hass.states.async_set("sensor.pwr_t", "24.5", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.pwr_rh", "40.0", {"unit_of_measurement": "%"})
    hass.states.async_set("switch.pwr_hum", "on")
    hass.states.async_set("sensor.pwr_hum_w", "0.8", {"unit_of_measurement": "W"})
    hass.states.async_set("switch.pwr_dehum", "off")
    hass.states.async_set("switch.pwr_pump", "on")
    hass.states.async_set("sensor.pwr_pump_w", "1.2", {"unit_of_measurement": "W"})

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Power Tent",
        unique_id="power_tent",
        data={
            CONF_NAME: "Power Tent",
            CONF_TEMP_SENSORS: ["sensor.pwr_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.pwr_rh"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_HUMIDIFIER: "switch.pwr_hum",
            CONF_DEHUMIDIFIER: "switch.pwr_dehum",
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_HUMIDIFIER_POWER_SENSOR: "sensor.pwr_hum_w",
            CONF_DEHUMIDIFIER_POWER_SENSOR: "sensor.pwr_dehum_missing_w",
        },
        subentries_data=[
            {
                "data": {
                    CONF_ZONE_NAME: "Pump Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.pwr_pump",
                    CONF_SUBSTRATE_TYPE: "standard_soil",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    CONF_PUMP_POWER_SENSOR: "sensor.pwr_pump_w",
                },
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pump Zone",
                "unique_id": "pump_zone",
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # All three power sensors are tracked for missing-entity repairs & device_fault
    refs = collect_referenced_sensor_entities(entry)
    assert "sensor.pwr_hum_w" in refs
    assert "sensor.pwr_dehum_missing_w" in refs
    assert "sensor.pwr_pump_w" in refs

    # Power telemetry entities are created even without light/exhaust power sensors
    assert hass.states.get("sensor.power_tent_grow_run_energy") is not None
    assert hass.states.get("sensor.power_tent_lifetime_energy") is not None

    coord = entry.runtime_data.coordinator
    coord.startup_grace._started_monotonic = -1000.0

    # Simulate humidifier running > 60s at 0.8 W and pump pulsing > 5s at 1.2 W
    hum_state = hass.states.get("switch.pwr_hum")
    assert hum_state is not None
    hum_state.last_changed = dt_util.utcnow() - timedelta(minutes=3)

    zone_sub = next(iter(entry.subentries.values()))
    coord.stored_state.irrigation_zones[zone_sub.subentry_id] = IrrigationZonePersistentState(
        pulse_started_at=dt_util.utcnow() - timedelta(seconds=10),
        pulse_target_seconds=20.0,
    )
    await coord.async_refresh()
    await hass.async_block_till_done()

    assert coord.data.result.status.value == "fault_empty_tank"
    assert coord.data.irrigation_zones[zone_sub.subentry_id].result.status is (
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    )
    fault_state = hass.states.get("binary_sensor.power_tent_device_or_sensor_fault")
    assert fault_state is not None
    assert fault_state.state == "on"
    assert "empty_tank" in fault_state.attributes["fault_reasons"]
    assert "sensor.pwr_dehum_missing_w" in fault_state.attributes["affected_entities"]

    issue_reg = ir.async_get(hass)
    assert issue_reg.async_get_issue(DOMAIN, f"empty_tank_{entry.entry_id}") is not None
    assert (
        issue_reg.async_get_issue(
            DOMAIN, f"missing_entity_{entry.entry_id}_sensor.pwr_dehum_missing_w"
        )
        is not None
    )


async def test_service_failure_isolation_priority_order_delayed_save_and_lung_room_conflict(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify P0 irrigation runs despite light failure, routine ticks delay-save, & room conflicts."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T06:00:00+00:00")
    import asyncio
    from unittest.mock import patch

    from homeassistant.exceptions import HomeAssistantError

    from custom_components.kraut_control.const import (
        CONF_DAILY_MAX_SECONDS,
        CONF_INTERVAL_HOURS,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_PULSE_WATCHDOG_SECONDS,
        CONF_PULSE_SECONDS,
        CONF_ROOM_DEHUMIDIFIER,
        CONF_SHARED_LUNG_ROOM_SOURCE,
        CONF_SUBSTRATE_TYPE,
        CONF_ZONE_NAME,
        SHARED_LUNG_ROOM_NEW,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
    )
    from custom_components.kraut_control.engine import IrrigationZonePersistentState

    dispatch_order: list[tuple[str, str]] = []
    fail_light = {"on": False}

    async def _rec_valve(call: ServiceCall) -> None:
        dispatch_order.append((call.domain, call.service))

    async def _rec_light(call: ServiceCall) -> None:
        dispatch_order.append((call.domain, call.service))
        if fail_light["on"]:
            raise HomeAssistantError("light offline")

    async def _rec_switch(call: ServiceCall) -> None:
        dispatch_order.append((call.domain, call.service))
        if call.data.get("entity_id") == "switch.room_bad_dehum":
            raise HomeAssistantError("dehum offline")

    for srv in ("open_valve", "close_valve", "set_valve_position"):
        hass.services.async_register("valve", srv, _rec_valve)
    for srv in ("turn_on", "turn_off"):
        hass.services.async_register("light", srv, _rec_light)
        hass.services.async_register("switch", srv, _rec_switch)

    hass.states.async_set("sensor.iso_t", "24.5")
    hass.states.async_set("sensor.iso_h", "55.0")
    hass.states.async_set("light.iso_led", "on")
    hass.states.async_set("valve.iso_bed", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.iso_rt", "21.0")
    hass.states.async_set("sensor.iso_rh", "72.0")
    hass.states.async_set("switch.room_bad_dehum", "off")
    hass.states.async_set("switch.room_other_dehum", "off")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1["flow_id"])
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Iso Tent A",
            CONF_TEMP_SENSORS: ["sensor.iso_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.iso_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.iso_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done_a = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry_a = done_a.get("result")
    assert entry_a is not None

    irr = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(irr["flow_id"]),
        {
            CONF_ZONE_NAME: "Iso Bed",
            CONF_IRRIGATION_ACTUATOR: "valve.iso_bed",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: "interval",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 30,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    lr_a = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_a["flow_id"]),
        {
            CONF_ROOM_NAME: "Conflict Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.iso_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.iso_rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "switch.room_bad_dehum",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
            },
        },
    )
    await hass.async_block_till_done()

    loaded_a = hass.config_entries.async_get_entry(entry_a.entry_id)
    assert loaded_a is not None
    coord_a = loaded_a.runtime_data.coordinator
    coord_a.startup_grace._started_monotonic = -1000.0
    sub_id = next(iter(coord_a.irrigation_zone_subentries)).subentry_id

    # 1) P0 watchdog valve close executes BEFORE failing P3 light command, tick stays healthy,
    #    and actuator_command_failed surfaces in device_fault_reasons (tent + room)!
    hass.states.async_set("light.iso_led", "off")
    hass.states.async_set("valve.iso_bed", "open", {"supported_features": 0})
    coord_a.override_tracker.clear_hold()
    for adapter in coord_a.adapters.values():
        adapter._last_write_monotonic = None
        adapter._last_applied_command = None
    coord_a.stored_state.irrigation_zones[sub_id] = IrrigationZonePersistentState(
        pulse_started_at=dt_util.utcnow() - timedelta(seconds=120),
        pulse_target_seconds=30.0,
    )
    fail_light["on"] = True
    hass.services.async_register("switch", "turn_on", _rec_switch)
    hass.services.async_register("switch", "turn_off", _rec_switch)
    dispatch_order.clear()
    await coord_a.async_refresh()
    assert coord_a.last_update_success is True
    assert ("valve", "close_valve") in dispatch_order
    assert ("light", "turn_on") in dispatch_order
    assert dispatch_order.index(("valve", "close_valve")) < dispatch_order.index(
        ("light", "turn_on")
    )
    assert "actuator_command_failed" in coord_a.data.device_fault_reasons
    assert "light.iso_led" in coord_a.data.device_fault_entities
    assert "switch.room_bad_dehum" in coord_a.data.device_fault_entities
    fail_light["on"] = False

    # 2) Routine idle tick uses async_delay_save (no immediate SD-card write on every 30s tick)
    hass.states.async_set("light.iso_led", "on")
    hass.states.async_set("valve.iso_bed", "closed", {"supported_features": 0})
    await coord_a.async_refresh()
    with (
        patch.object(coord_a.store, "async_save", wraps=coord_a.store.async_save) as spy_save,
        patch.object(
            coord_a.store,
            "async_delay_save",
            wraps=coord_a.store.async_delay_save,
        ) as spy_delay,
    ):
        await asyncio.gather(coord_a.async_refresh(), coord_a.async_refresh())
        assert spy_save.await_count == 0
        assert spy_delay.call_count >= 1

    # 3) Second tent registering conflicting hardware under the same room name preserves
    #    canonical targets and surfaces lung_room_config_mismatch
    s2 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid2 = str(s2["flow_id"])
    await hass.config_entries.flow.async_configure(
        fid2,
        {
            CONF_NAME: "Iso Tent B",
            CONF_TEMP_SENSORS: ["sensor.iso_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.iso_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid2,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done_b = await hass.config_entries.flow.async_configure(
        fid2,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry_b = done_b.get("result")
    assert entry_b is not None

    lr_b_pick = await hass.config_entries.subentries.async_init(
        (entry_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_b_details = await hass.config_entries.subentries.async_configure(
        str(lr_b_pick["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_b_details["flow_id"]),
        {
            CONF_ROOM_NAME: "Conflict Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.iso_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.iso_rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "switch.room_other_dehum",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
            },
        },
    )
    await hass.async_block_till_done()

    room_rt = coord_a._domain_arbiter._rooms[coord_a._room_key]  # type: ignore[index]
    assert room_rt.targets.dehumidifier_id == "switch.room_bad_dehum"
    assert coord_a._domain_arbiter.has_config_mismatch(coord_a._room_key) is True
    await coord_a.async_refresh()
    assert "lung_room_config_mismatch" in coord_a.data.device_fault_reasons

    await hass.config_entries.async_unload(entry_b.entry_id)
    assert coord_a._domain_arbiter.has_config_mismatch(coord_a._room_key) is False


async def test_climate_advisor_off_single_temp_bounds_and_advisor_inspection_guard(
    hass: HomeAssistant,
) -> None:
    """Verify Climate Advisor=OFF, single-bound temp updates, & Advisor inspection light refusal."""
    from homeassistant.exceptions import ServiceValidationError

    from custom_components.kraut_control.engine import OperatingMode

    hass.states.async_set("sensor.adv_clim_t", "24.0")
    hass.states.async_set("sensor.adv_clim_h", "55.0")
    hass.states.async_set("light.adv_clim_led", "on")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1["flow_id"])
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Advisor Climate Tent",
            CONF_TEMP_SENSORS: ["sensor.adv_clim_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.adv_clim_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 3,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.adv_clim_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    entry = done.get("result")
    assert entry is not None
    coord = entry.runtime_data.coordinator
    clim_id = "climate.advisor_climate_tent_climate"

    # 1) Advisor mode shows OFF / OFF on ClimateEntity (never falsely claims AUTO)
    st_adv = _require_state(hass, clim_id)
    assert st_adv.state == HVACMode.OFF
    assert st_adv.attributes.get("hvac_action") == HVACAction.OFF

    # 2) Inspection light button refuses with translated error in Advisor mode
    with pytest.raises(ServiceValidationError) as adv_err:
        await hass.services.async_call(
            "button",
            "press",
            {ATTR_ENTITY_ID: "button.advisor_climate_tent_inspection_light_10_min"},
            blocking=True,
        )
    assert adv_err.value.translation_key == "advisor_mode_inspection_blocked"
    assert coord.stored_state.inspection_light_until is None

    # 3) Single-bound target_temp_low and target_temp_high adjust offsets instead of being ignored
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    assert _require_state(hass, clim_id).state == HVACMode.AUTO
    clim_entity = hass.data["entity_components"][CLIMATE_DOMAIN].get_entity(clim_id)
    assert clim_entity is not None
    orig_low = float(_require_state(hass, clim_id).attributes["target_temp_low"])
    await clim_entity.async_set_temperature(**{ATTR_TARGET_TEMP_LOW: orig_low + 1.0})
    assert float(_require_state(hass, clim_id).attributes["target_temp_low"]) == pytest.approx(
        orig_low + 1.0
    )
    cur_high = float(_require_state(hass, clim_id).attributes["target_temp_high"])
    await clim_entity.async_set_temperature(**{ATTR_TARGET_TEMP_HIGH: cur_high - 1.5})
    assert float(_require_state(hass, clim_id).attributes["target_temp_high"]) == pytest.approx(
        cur_high - 1.5
    )


async def test_honest_dli_dimmer_gating_friendly_overrides_and_fault_summary(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify DLI & dimmer gating, calibrated nominal PPFD, friendly override names, and fault summary."""
    from datetime import UTC, datetime

    from homeassistant.data_entry_flow import FlowResultType
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_LUX_TO_PPFD_FACTOR,
        CONF_NOMINAL_PPFD_UMOL,
        CONF_PPFD_SENSOR,
        SECTION_POWER_AND_LUX,
    )

    # Freeze during the 00:00-18:00 local photoperiod window (US/Pacific in HA test harness)
    freezer.move_to("2026-06-15T18:00:00Z")

    hass.states.async_set("sensor.ap2_t", "24.5")
    hass.states.async_set("sensor.ap2_h", "46.0")
    hass.states.async_set(
        "light.ap2_onoff",
        "on",
        {"supported_color_modes": ["onoff"], "friendly_name": "Steckdose Growlight"},
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="AP2 Tent",
        data={
            CONF_NAME: "AP2 Tent",
            CONF_TEMP_SENSORS: ["sensor.ap2_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ap2_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "seedling",
            CONF_PHASE_DAY: 3,
            CONF_GROW_LIGHT: "light.ap2_onoff",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_OPERATING_MODE: "autopilot",
        },
        options={},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # 1) On/Off light without PPFD sensor or calibrated nominal PPFD: NO DLI, NO inspection_dim
    assert hass.states.get("sensor.ap2_tent_daily_light_integral_dli") is None
    assert hass.states.get("switch.ap2_tent_tending_inspection_dim") is None

    # 2) Seedling at 46% RH without humidifier reports out_of_range with translated status_reason
    orig_lang = hass.config.language
    try:
        hass.config.language = "de"
        coord = entry.runtime_data.coordinator
        await coord.async_refresh()
        await hass.async_block_till_done()
        st = _require_state(hass, "sensor.ap2_tent_controller_status")
        assert st.state == "out_of_range"
        assert st.attributes["status_reason"] == "Zu trocken · kein Befeuchter aktiv"

        # 3) Manual override reports human-readable friendly_name alongside raw entity_id
        from custom_components.kraut_control.identifiers import friendly_entity_name

        coord.override_tracker._holds_until_utc["light.ap2_onoff"] = datetime(
            2099, 1, 1, 0, 0, tzinfo=UTC
        )
        await coord.async_refresh()
        await hass.async_block_till_done()
        st_ov = _require_state(hass, "sensor.ap2_tent_controller_status")
        assert st_ov.state == "manual_override"
        assert "light.ap2_onoff" in st_ov.attributes["manual_override_actuators"]
        assert st_ov.attributes["manual_override_names"] == ["Steckdose Growlight"]
        # Exercise fallback to entity registry & raw entity_id when state has no friendly_name
        assert friendly_entity_name(hass, "fan.missing_entity") == "fan.missing_entity"
        assert friendly_entity_name(hass, "cooler:light.ap2_onoff") == "Steckdose Growlight"
        assert (
            friendly_entity_name(hass, "sensor.ap2_tent_controller_status")
            == "AP2 Tent Controller status"
        )
        hass.states.async_remove("sensor.ap2_tent_controller_status")
        assert friendly_entity_name(hass, "sensor.ap2_tent_controller_status") == (
            "Controller status"
        )

        # 4) Device fault exposes localized fault_summary alongside raw fault_reasons
        hass.states.async_set("light.ap2_onoff", "unavailable")
        coord.startup_grace._started_monotonic = -1000.0
        await coord.async_refresh()
        await hass.async_block_till_done()
        fault_st = _require_state(hass, "binary_sensor.ap2_tent_device_or_sensor_fault")
        assert fault_st.state == "on"
        assert "actuator_unavailable" in fault_st.attributes["fault_reasons"]
        assert "verknüpfter Aktor nicht verfügbar" in fault_st.attributes["fault_summary"]
    finally:
        hass.config.language = orig_lang

    # 5) Configure calibrated nominal_ppfd_umol via OptionsFlow -> estimated DLI sensor appears
    opt_init = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        opt_init["flow_id"],
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done = await hass.config_entries.options.async_configure(
        opt_aux["flow_id"],
        {
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.0185,
                CONF_NOMINAL_PPFD_UMOL: 600,
            },
        },
    )
    assert opt_done.get("type") == FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    dli_est = _require_state(hass, "sensor.ap2_tent_daily_light_integral_dli")
    assert dli_est.attributes["source"] == "estimated"
    assert dli_est.attributes["nominal_ppfd_umol"] == 600.0

    # 6) Linking a real PPFD sensor switches DLI source to "measured"
    hass.states.async_set("sensor.ap2_ppfd", "420.0")
    opt_init2 = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux2 = await hass.config_entries.options.async_configure(
        opt_init2["flow_id"],
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done2 = await hass.config_entries.options.async_configure(
        opt_aux2["flow_id"],
        {
            CONF_PPFD_SENSOR: "sensor.ap2_ppfd",
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.0185,
            },
        },
    )
    assert opt_done2.get("type") == FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options
    dli_meas = _require_state(hass, "sensor.ap2_tent_daily_light_integral_dli")
    assert dli_meas.attributes["source"] == "measured"


async def test_ap4_end_to_end_uis_conflict_power_faults_and_lung_room_quiet_hours(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify AP 4 end-to-end: UIS circulation conflict, actuator power-loss Repairs, & room quiet."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import issue_registry as ir
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_EXHAUST_POWER_SENSOR,
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        CONF_LUNG_ROOM_QUIET_HOURS_END,
        CONF_LUNG_ROOM_QUIET_HOURS_START,
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
    )
    from custom_components.kraut_control.engine import OperatingMode
    from custom_components.kraut_control.frontend import build_dashboard_config
    from custom_components.kraut_control.repairs import (
        ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
        ISSUE_UIS_CONFLICT_PREFIX,
    )

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-15T23:00:00+00:00")

    # Register mock external devices for UIS circulation fan & smart-plug power sensors
    ext_entry = MockConfigEntry(domain="ac_infinity", title="External HW")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    dev_circ = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "ap4_circ")},
        name="Umluft Unten",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "ap4_circ_spd",
        suggested_object_id="ap4_circ_on_power_level",
        device_id=dev_circ.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "ap4_circ_mode",
        suggested_object_id="ap4_circ_mode",
        device_id=dev_circ.id,
    )

    dev_circ_plug = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "ap4_circ2_plug")},
        name="Umluft Oben",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "ap4_circ2_sw",
        suggested_object_id="ap4_circ2",
        device_id=dev_circ_plug.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "ap4_circ2_pw",
        suggested_object_id="ap4_circ2_power",
        device_id=dev_circ_plug.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    dev_heater = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "ap4_heat_plug")},
        name="Zeltheizung",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "ap4_heat_sw",
        suggested_object_id="ap4_heater",
        device_id=dev_heater.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "ap4_heat_pw",
        suggested_object_id="ap4_heater_power",
        device_id=dev_heater.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    dev_cooler = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "ap4_cool_plug")},
        name="Zeltkühlung",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "ap4_cool_sw",
        suggested_object_id="ap4_cooler",
        device_id=dev_cooler.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "ap4_cool_pw",
        suggested_object_id="ap4_cooler_power",
        device_id=dev_cooler.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    dev_room_dehum = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "ap4_rdehum_plug")},
        name="Raumentfeuchter",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "ap4_rdehum_sw",
        suggested_object_id="ap4_room_dehum",
        device_id=dev_room_dehum.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "ap4_rdehum_pw",
        suggested_object_id="ap4_room_dehum_power",
        device_id=dev_room_dehum.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    # Register dummy service handlers so actuator dispatches succeed cleanly
    hass.services.async_register("fan", "set_percentage", lambda _c: None)
    hass.services.async_register("fan", "turn_on", lambda _c: None)
    hass.services.async_register("fan", "turn_off", lambda _c: None)
    hass.services.async_register("number", "set_value", lambda _c: None)
    hass.services.async_register("select", "select_option", lambda _c: None)
    hass.services.async_register("switch", "turn_on", lambda _c: None)
    hass.services.async_register("switch", "turn_off", lambda _c: None)

    hass.states.async_set("sensor.ap4_t", "18.0")
    hass.states.async_set("sensor.ap4_h", "55.0")
    hass.states.async_set("sensor.ap4_rt", "22.0")
    hass.states.async_set("sensor.ap4_rh", "70.0")
    hass.states.async_set("fan.ap4_exh", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("sensor.ap4_exh_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set(
        "number.ap4_circ_on_power_level",
        "3",
        {"min": 0, "max": 10, "friendly_name": "Umluft Unten Einschaltstufe"},
    )
    hass.states.async_set(
        "select.ap4_circ_mode",
        "Auto",
        {"options": ["Off", "On", "Auto", "VPD", "Cycle", "Schedule"]},
    )
    hass.states.async_set("switch.ap4_circ2", "on", {"friendly_name": "Umluft Oben"})
    hass.states.async_set("sensor.ap4_circ2_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set("switch.ap4_heater", "on", {"friendly_name": "Zeltheizung"})
    hass.states.async_set("sensor.ap4_heater_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set("switch.ap4_cooler", "off", {"friendly_name": "Zeltkühlung"})
    hass.states.async_set("sensor.ap4_cooler_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set(
        "select.ap4_kwl",
        "low",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    hass.states.async_set("switch.ap4_room_dehum", "on", {"friendly_name": "Raumentfeuchter"})
    hass.states.async_set("sensor.ap4_room_dehum_power", "0.0", {"unit_of_measurement": "W"})

    lung_sub_data = {
        CONF_ROOM_NAME: "Bedroom AP4",
        CONF_ROOM_TEMP_SENSORS: ["sensor.ap4_rt"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ap4_rh"],
        CONF_ROOM_VENTILATION_ENTITY: "select.ap4_kwl",
        CONF_ROOM_DEHUMIDIFIER: "switch.ap4_room_dehum",
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: False,
        CONF_LUNG_ROOM_QUIET_HOURS_START: "22:00:00",
        CONF_LUNG_ROOM_QUIET_HOURS_END: "07:00:00",
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 25.0,
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: False,
    }
    entry_a = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="AP4 Tent A",
        data={
            CONF_NAME: "AP4 Tent A",
            CONF_TEMP_SENSORS: ["sensor.ap4_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ap4_h"],
            CONF_EXHAUST_FAN: "fan.ap4_exh",
            CONF_EXHAUST_POWER_SENSOR: "sensor.ap4_exh_power",
            CONF_CIRCULATION_FANS: ["number.ap4_circ_on_power_level", "switch.ap4_circ2"],
            CONF_HEATER: "switch.ap4_heater",
            CONF_COOLER: "switch.ap4_cooler",
            CONF_OPERATING_MODE: OperatingMode.AUTOPILOT.value,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Bedroom AP4",
                "unique_id": "lung_room:bedroom_ap4",
                "data": MappingProxyType(dict(lung_sub_data)),
            }
        ],
    )
    entry_b = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="AP4 Tent B",
        data={
            CONF_NAME: "AP4 Tent B",
            CONF_TEMP_SENSORS: ["sensor.ap4_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ap4_h"],
            CONF_OPERATING_MODE: OperatingMode.AUTOPILOT.value,
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Bedroom AP4",
                "unique_id": "lung_room:bedroom_ap4",
                "data": MappingProxyType(dict(lung_sub_data)),
            }
        ],
    )
    entry_a.add_to_hass(hass)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    coord_a.startup_grace._started_monotonic = -1000.0
    coord_b.startup_grace._started_monotonic = -1000.0

    # Advance past 90 s settle window and refresh
    freezer.tick(timedelta(seconds=120))
    await coord_a.async_refresh()
    await hass.async_block_till_done()

    # 1) UIS circulation fan mode conflict + exhaust/circ/heater/room power faults + Repairs
    fault_st = _require_state(hass, "binary_sensor.ap4_tent_a_device_or_sensor_fault")
    assert fault_st.state == "on"
    reasons = set(fault_st.attributes["fault_reasons"])
    assert "controller_mode_conflict" in reasons
    assert "exhaust_fan_failure" in reasons
    assert "circulation_fan_failure" in reasons
    assert "heater_no_power" in reasons
    assert "lung_room_actuator_no_power" in reasons
    affected = set(fault_st.attributes["affected_entities"])
    assert "select.ap4_circ_mode" in affected
    assert "fan.ap4_exh" in affected
    assert "switch.ap4_circ2" in affected
    assert "switch.ap4_heater" in affected
    assert "switch.ap4_room_dehum" in affected

    issue_reg = ir.async_get(hass)
    uis_issue = issue_reg.async_get_issue(
        DOMAIN,
        f"{ISSUE_UIS_CONFLICT_PREFIX}{entry_a.entry_id}_number.ap4_circ_on_power_level",
    )
    assert uis_issue is not None
    assert uis_issue.data is not None
    assert uis_issue.data["mode_entity_id"] == "select.ap4_circ_mode"
    for act_eid in (
        "fan.ap4_exh",
        "switch.ap4_circ2",
        "switch.ap4_heater",
        "switch.ap4_room_dehum",
    ):
        pf_issue = issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_{act_eid}",
        )
        assert pf_issue is not None
        assert pf_issue.translation_key == "actuator_no_power"

    # 2) Restoring wattage + UIS mode auto-clears power-fault & conflict issues; test cooler fault too
    hass.states.async_set("select.ap4_circ_mode", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("sensor.ap4_exh_power", "22.0", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.ap4_circ2_power", "1.2", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.ap4_heater_power", "200.0", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.ap4_room_dehum_power", "180.0", {"unit_of_measurement": "W"})
    hass.states.async_set("sensor.ap4_t", "32.0")
    hass.states.async_set("switch.ap4_cooler", "on", {"friendly_name": "Zeltkühlung"})
    freezer.tick(timedelta(seconds=120))
    await coord_a.async_refresh()
    await hass.async_block_till_done()

    assert (
        issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_fan.ap4_exh",
        )
        is None
    )
    fault_cool = _require_state(hass, "binary_sensor.ap4_tent_a_device_or_sensor_fault")
    assert "cooler_no_power" in fault_cool.attributes["fault_reasons"]
    assert (
        issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_switch.ap4_cooler",
        )
        is not None
    )

    # 3) Live Lung-Room quiet hours switch & max-vent slider sync across sharing sibling growboxes
    sw_eid = "switch.bedroom_ap4_room_quiet_hours"
    num_eid = "number.bedroom_ap4_maximum_room_ventilation_quiet_hours"
    assert _require_state(hass, sw_eid).state == "off"
    assert float(_require_state(hass, num_eid).state) == 25.0

    await hass.services.async_call(
        "switch",
        "turn_on",
        {"entity_id": sw_eid},
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": num_eid, "value": 20.0},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert _require_state(hass, sw_eid).state == "on"
    assert float(_require_state(hass, num_eid).state) == 20.0
    # Sibling Tent B subentry stays automatically in sync!
    sub_b = coord_b.lung_room_subentry
    assert sub_b is not None
    assert sub_b.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True
    assert sub_b.data[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 20.0

    # Status attribute reflects active quiet hours (23:00 local is inside 22:00-07:00)
    lr_status = _require_state(hass, "sensor.bedroom_ap4_room_status")
    assert lr_status.attributes["quiet_hours_active"] is True

    # Dashboard Lung-Room tab includes both quiet-hours tiles cleanly paired (6 + 6)
    dash = build_dashboard_config(hass)
    lr_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")
    hw_cards = lr_view["sections"][2]["cards"]
    quiet_tiles = [c for c in hw_cards if str(c.get("entity", "")).startswith((sw_eid, num_eid))]
    assert len(quiet_tiles) == 2
    assert all(c["grid_options"]["columns"] == 6 for c in quiet_tiles)

    # Turning off syncs back cleanly
    await hass.services.async_call(
        "switch",
        "turn_off",
        {"entity_id": sw_eid},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert _require_state(hass, sw_eid).state == "off"
    assert coord_b.lung_room_subentry is not None
    assert coord_b.lung_room_subentry.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is False


async def test_ap_r1_dual_role_exclusion_and_shared_room_standby_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify dual-role exclusion/faults, standby exclusion guard, partial reload, and _parse_time."""
    from datetime import time as dt_time

    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import issue_registry as ir
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_COOLER,
        CONF_HEATER,
        CONF_ROOM_VENTILATION_ENTITY,
        CONF_STANDBY_RELEASE_POLICY,
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
    )
    from custom_components.kraut_control.coordinator_config import parse_time_value as _parse_time
    from custom_components.kraut_control.engine import OperatingMode
    from custom_components.kraut_control.repairs import ISSUE_ACTUATOR_POWER_FAULT_PREFIX

    assert _parse_time("not-a-time", default_str="22:30:00") == dt_time(22, 30)
    assert _parse_time("not-a-time", default_str="also-bad") == dt_time(6, 0)

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-07-15T12:00:00+00:00")

    ext = MockConfigEntry(domain="test_hw", title="Dual HW")
    ext.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev_dual = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("test_hw", "dual_unit")},
        name="Dual Split",
    )
    ent_reg.async_get_or_create(
        "climate",
        "test_hw",
        "dual_clim",
        suggested_object_id="dual_split",
        device_id=dev_dual.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "test_hw",
        "dual_pw",
        suggested_object_id="dual_split_power",
        device_id=dev_dual.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    hass.states.async_set("sensor.r1_t", "32.0")
    hass.states.async_set("sensor.r1_h", "55.0")
    hass.states.async_set("sensor.r1_room_t", "22.0")
    hass.states.async_set("sensor.r1_room_h", "70.0")
    hass.states.async_set(
        "climate.dual_split",
        "cool",
        {"hvac_modes": ["off", "heat", "cool"], "friendly_name": "Dual Mini Split"},
    )
    hass.states.async_set("sensor.dual_split_power", "0.0", {"unit_of_measurement": "W"})
    hass.states.async_set(
        "select.r1_kwl",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )

    select_calls: list[dict[str, Any]] = []

    async def _rec_select(call: Any) -> None:
        select_calls.append(dict(call.data))

    hass.services.async_register("select", "select_option", _rec_select)
    hass.services.async_register("climate", "set_hvac_mode", lambda _c: None)
    hass.services.async_register("climate", "set_temperature", lambda _c: None)

    lung_sub = {
        "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
        "title": "R1 Room",
        "unique_id": "lung_room:r1_room",
        "data": {
            CONF_ROOM_TEMP_SENSORS: ["sensor.r1_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.r1_room_h"],
            CONF_ROOM_VENTILATION_ENTITY: "select.r1_kwl",
            CONF_STANDBY_RELEASE_POLICY: "restore_baseline",
        },
    }
    entry_a = MockConfigEntry(
        domain=DOMAIN,
        title="R1 Tent A",
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        data={
            CONF_NAME: "R1 Tent A",
            CONF_TEMP_SENSORS: ["sensor.r1_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.r1_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_HEATER: "climate.dual_split",
            CONF_COOLER: "climate.dual_split",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_OPERATING_MODE: "autopilot",
        },
        options={},
        subentries_data=[lung_sub],
    )
    entry_b = MockConfigEntry(
        domain=DOMAIN,
        title="R1 Tent B",
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        data={
            CONF_NAME: "R1 Tent B",
            CONF_TEMP_SENSORS: ["sensor.r1_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.r1_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_OPERATING_MODE: "standby",
        },
        options={},
        subentries_data=[lung_sub],
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id)
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()

    coord_a = entry_a.runtime_data.coordinator
    coord_b = entry_b.runtime_data.coordinator
    coord_a.startup_grace._started_monotonic = -9999.0
    coord_b.startup_grace._started_monotonic = -9999.0

    # 1) Dual-role cooler power fault strips "cooler:" prefix in faults & Repairs
    freezer.tick(timedelta(seconds=120))
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    fault_st = _require_state(hass, "binary_sensor.r1_tent_a_device_or_sensor_fault")
    assert "climate.dual_split" in fault_st.attributes["affected_entities"]
    assert "cooler:climate.dual_split" not in fault_st.attributes["affected_entities"]
    issue_reg = ir.async_get(hass)
    assert (
        issue_reg.async_get_issue(
            DOMAIN,
            f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{entry_a.entry_id}_climate.dual_split",
        )
        is not None
    )

    # 2) Excluding dual-role entity excludes BOTH heater & cooler adapters and deduplicates attrs
    await coord_a.async_set_actuator_exclusion("climate.dual_split", excluded=True)
    assert coord_a.override_tracker.is_excluded("climate.dual_split") is True
    assert coord_a.override_tracker.is_excluded("cooler:climate.dual_split") is True
    st_a = _require_state(hass, "sensor.r1_tent_a_controller_status")
    assert st_a.attributes["excluded_actuators"] == ["climate.dual_split"]
    assert st_a.attributes["excluded_actuator_names"] == ["Dual Mini Split"]
    await coord_a.async_set_actuator_exclusion("climate.dual_split", excluded=False)
    assert coord_a.override_tracker.is_excluded("cooler:climate.dual_split") is False

    # 3) Excluding Lung-Room ventilation prevents transient snapshot capture on P1 & blocks standby write
    await coord_a.async_set_actuator_exclusion("select.r1_kwl", excluded=True)
    select_calls.clear()
    # P1 room mold breach while excluded -> no transient snapshot captured!
    hass.states.async_set("sensor.r1_room_h", "78.0")
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    room_rt = coord_a._domain_arbiter._rooms[coord_a.room_key]
    assert room_rt.ventilation_adapter is not None
    assert room_rt.ventilation_adapter.has_transient_snapshot is False

    # Switching Tent A to Standby while select.r1_kwl is excluded must NOT invoke async_apply_standby
    coord_a.stored_state.operating_mode = OperatingMode.STANDBY
    await coord_a.async_refresh()
    await hass.async_block_till_done()
    assert not select_calls

    # 4) Unload Tent B while excluded, clear exclusion on Tent A, reload Tent B -> must NOT resurrect!
    assert await hass.config_entries.async_unload(entry_b.entry_id)
    await coord_a.async_set_actuator_exclusion("select.r1_kwl", excluded=False)
    assert not coord_a.active_room_exclusions()
    assert await hass.config_entries.async_setup(entry_b.entry_id)
    await hass.async_block_till_done()
    assert not coord_a.active_room_exclusions()
    assert "select.r1_kwl" not in entry_b.runtime_data.coordinator.stored_state.excluded_actuators


async def test_p1b_cold_boot_dimmable_cleanup_and_lung_room_assist_end_to_end(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify B-03 cold-boot dimmable entity cleanup, B-01 heat-only TRV, and W-02 live status."""
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
    )
    from custom_components.kraut_control.frontend import build_actuator_overview_response
    from custom_components.kraut_control.identifiers import entity_unique_id
    from custom_components.kraut_control.number import (
        cleanup_orphaned_dimmable_light_entities,
        grow_light_dimmable_status,
    )

    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-12-15T12:00:00+00:00")

    async def _noop(_call: ServiceCall) -> None:
        return None

    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("climate", ("set_hvac_mode", "set_temperature")),
        ("switch", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

    ent_reg = er.async_get(hass)
    plug_entry = MockConfigEntry(domain="shelly", title="Smart Plug")
    plug_entry.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "light",
        "shelly",
        "plug_growlight_uid",
        suggested_object_id="p1b_plug_growlight",
        config_entry=plug_entry,
        capabilities={"supported_color_modes": ["onoff"]},
    )
    ent_reg.async_get_or_create(
        "light",
        "shelly",
        "dim_growlight_uid",
        suggested_object_id="p1b_dim_growlight",
        config_entry=plug_entry,
        capabilities={"supported_color_modes": ["brightness"]},
    )
    # Cold boot: live states for both lights are NOT yet populated (None)
    assert grow_light_dimmable_status(hass, "light.p1b_plug_growlight") is False
    assert grow_light_dimmable_status(hass, "light.p1b_dim_growlight") is True
    assert grow_light_dimmable_status(hass, "light.p1b_unknown_cold") is None

    # Pre-seed orphaned dimmable entities for our entry as left behind by pre-B-03 cold boot
    entry_id = "01KRAUTP1BCOLDBOOT000001"
    hass.states.async_set("sensor.p1b_tent_t", "18.5")
    hass.states.async_set("sensor.p1b_tent_h", "52.0")
    hass.states.async_set("fan.p1b_exhaust", "on", {"percentage": 20, "supported_features": 1})
    hass.states.async_set("sensor.p1b_room_t", "19.5")
    hass.states.async_set("sensor.p1b_room_h", "50.0")
    hass.states.async_set(
        "climate.p1b_room_trv",
        "heat",
        {"hvac_modes": ["off", "heat"], "temperature": 23.0, "supported_features": 1},
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        entry_id=entry_id,
        unique_id="p1b_coldboot_tent",
        title="P1b Tent",
        data={
            CONF_NAME: "P1b Tent",
            CONF_TEMP_SENSORS: ["sensor.p1b_tent_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.p1b_tent_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 5,
            CONF_GROW_LIGHT: "light.p1b_plug_growlight",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "fan.p1b_exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTP1BLUNGROOM000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Andis Room",
                "unique_id": "andis_room_p1b",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Andis Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.p1b_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.p1b_room_h"],
                        CONF_ROOM_CLIMATE: "climate.p1b_room_trv",
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    for dom_name, key in (
        ("switch", "inspection_dim_enabled"),
        ("number", "max_light_intensity"),
        ("number", "sunrise_ramp_duration"),
        ("select", "light_intensity_mode"),
    ):
        ent_reg.async_get_or_create(
            dom_name,
            DOMAIN,
            entity_unique_id(entry_id, key),
            config_entry=entry,
        )

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # B-03: All 4 orphaned dimmable entities were cleaned up and NOT re-created on cold boot!
    for dom_name, key in (
        ("switch", "inspection_dim_enabled"),
        ("number", "max_light_intensity"),
        ("number", "sunrise_ramp_duration"),
        ("select", "light_intensity_mode"),
    ):
        assert (
            ent_reg.async_get_entity_id(dom_name, DOMAIN, entity_unique_id(entry_id, key)) is None
        )

    # W-02 + B-01: Cold tent assisted by heat-only Lung-Room TRV reports HEATING (not OUT_OF_RANGE!)
    coord = entry.runtime_data.coordinator
    status_st = _require_state(hass, "sensor.p1b_tent_controller_status")
    assert status_st.state == "heating"
    assert status_st.attributes["reason_key"] == "lung_room_heating_assist"
    assert coord.stored_state.counters.unmet_demand.unmet_heating_hours == 0.0

    # B-01 in widgets.py: heat-only room TRV shows heater role & mdi:radiator (NOT cooler/snowflake!)
    ov = build_actuator_overview_response(hass, growbox="P1b Tent", language="de")
    trv_row = next(d for d in ov["devices"] if d["actuator_id"] == "climate.p1b_room_trv")
    assert trv_row["role"] == "heater"
    assert trv_row["icon"] == "mdi:radiator"
    assert trv_row["actual_is_on"] is True

    # Unknown cold-boot light returns 0 removed (does not destructively delete)
    entry_unknown = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_GROW_LIGHT: "light.p1b_unknown_cold"},
    )
    assert cleanup_orphaned_dimmable_light_entities(hass, entry_unknown) == 0

    assert await hass.config_entries.async_unload(entry.entry_id)
