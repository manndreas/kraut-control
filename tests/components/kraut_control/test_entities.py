"""Integration tests for all 7 KrautControl entity platforms, live controls, recipes, curing jars, and sensor units."""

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
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HEATER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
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
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TEMP_SENSORS,
    CONF_WINDOW_SENSORS,
    DOMAIN,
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

from ._helpers import require_state, setup_equipped_growbox, track_service_calls


async def test_all_seven_entity_platforms_and_live_controls(
    hass: HomeAssistant, freezer: Any
) -> None:
    """Verify select, sensor, binary_sensor, number, switch, button, and climate platforms."""
    lights_on_local = dt_util.as_utc(
        dt_util.now().replace(year=2026, month=6, day=15, hour=8, minute=0, second=0)
    )
    freezer.move_to(lights_on_local)
    track_service_calls(hass)
    hass.states.async_set("humidifier.tent_hum", "off")
    hass.states.async_set("humidifier.tent_dehum", "off")
    hass.states.async_set("climate.tent_heater", "off")
    hass.states.async_set("fan.tent_ac", "off")
    entry = await setup_equipped_growbox(hass, "Connoisseur Tent")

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

    stab_state = require_state(hass, "sensor.connoisseur_tent_climate_stability_score")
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
        require_state(hass, "sensor.connoisseur_tent_controller_status").state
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
    assert require_state(hass, "select.connoisseur_tent_growth_phase").state == "late_flower"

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
        require_state(hass, "sensor.connoisseur_tent_controller_status").state
        == "paused_maintenance"
    )
    assert require_state(hass, "sensor.connoisseur_tent_maintenance_pause_ends").state != "unknown"

    await hass.services.async_call(
        "button",
        "press",
        {ATTR_ENTITY_ID: "button.connoisseur_tent_resume_autopilot"},
        blocking=True,
    )
    assert require_state(hass, "sensor.connoisseur_tent_maintenance_pause_ends").state == "unknown"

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
        require_state(hass, "number.connoisseur_tent_minimum_exhaust_speed").state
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
    assert require_state(hass, "switch.connoisseur_tent_quiet_hours").state == "on"
    await hass.services.async_call(
        "switch",
        SERVICE_TURN_OFF,
        {ATTR_ENTITY_ID: "switch.connoisseur_tent_quiet_hours"},
        blocking=True,
    )
    assert require_state(hass, "switch.connoisseur_tent_quiet_hours").state == "off"

    # 5) ClimateEntity: range setpoint offset + turn_off (Standby) + turn_on (Autopilot)
    clim_id = "climate.connoisseur_tent_climate"
    clim_state = require_state(hass, clim_id)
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
    assert require_state(hass, clim_id).state == HVACMode.OFF
    assert require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.OFF
    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_TURN_ON,
        {ATTR_ENTITY_ID: clim_id},
        blocking=True,
    )
    assert require_state(hass, clim_id).state == HVACMode.AUTO

    # Exercise HEATING, COOLING, and DRYING HVACAction mappings via canopy state shifts
    coord = entry.runtime_data.coordinator
    hass.states.async_set("sensor.tent_t", "17.0")
    hass.states.async_set("sensor.tent_h", "44.0")
    await coord.async_refresh()
    assert require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.HEATING

    hass.states.async_set("sensor.tent_t", "29.0")
    hass.states.async_set("sensor.tent_h", "42.0")
    await coord.async_refresh()
    assert require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.COOLING

    hass.states.async_set("sensor.tent_t", "23.0")
    hass.states.async_set("sensor.tent_h", "70.0")
    await coord.async_refresh()
    assert require_state(hass, clim_id).attributes.get("hvac_action") == HVACAction.DRYING

    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_TURN_OFF,
        {ATTR_ENTITY_ID: clim_id},
        blocking=True,
    )
    assert require_state(hass, clim_id).state == HVACMode.OFF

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
        require_state(hass, "sensor.connoisseur_tent_controller_status").state
        == "emergency_leak_lockout"
    )


async def test_multi_tent_shared_lung_room_custom_recipe_and_curing_jar_entities(
    hass: HomeAssistant,
) -> None:
    """Verify multi-tent LungRoomDomainCoordinator, custom phase recipes, and curing jar alerts."""
    calls = track_service_calls(hass)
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

    tent_a = await setup_equipped_growbox(hass, "Tent A")
    tent_b = await setup_equipped_growbox(hass, "Tent B")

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

    calls = track_service_calls(hass)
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

    track_service_calls(hass)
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
    st_adv = require_state(hass, clim_id)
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
    assert require_state(hass, clim_id).state == HVACMode.AUTO
    clim_entity = hass.data["entity_components"][CLIMATE_DOMAIN].get_entity(clim_id)
    assert clim_entity is not None
    orig_low = float(require_state(hass, clim_id).attributes["target_temp_low"])
    await clim_entity.async_set_temperature(**{ATTR_TARGET_TEMP_LOW: orig_low + 1.0})
    assert float(require_state(hass, clim_id).attributes["target_temp_low"]) == pytest.approx(
        orig_low + 1.0
    )
    cur_high = float(require_state(hass, clim_id).attributes["target_temp_high"])
    await clim_entity.async_set_temperature(**{ATTR_TARGET_TEMP_HIGH: cur_high - 1.5})
    assert float(require_state(hass, clim_id).attributes["target_temp_high"]) == pytest.approx(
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
        st = require_state(hass, "sensor.ap2_tent_controller_status")
        assert st.state == "out_of_range"
        assert st.attributes["status_reason"] == "Zu trocken · kein Befeuchter aktiv"

        # 3) Manual override reports human-readable friendly_name alongside raw entity_id
        from custom_components.kraut_control.identifiers import friendly_entity_name

        coord.override_tracker._holds_until_utc["light.ap2_onoff"] = datetime(
            2099, 1, 1, 0, 0, tzinfo=UTC
        )
        await coord.async_refresh()
        await hass.async_block_till_done()
        st_ov = require_state(hass, "sensor.ap2_tent_controller_status")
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
        fault_st = require_state(hass, "binary_sensor.ap2_tent_device_or_sensor_fault")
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
    dli_est = require_state(hass, "sensor.ap2_tent_daily_light_integral_dli")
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
    dli_meas = require_state(hass, "sensor.ap2_tent_daily_light_integral_dli")
    assert dli_meas.attributes["source"] == "measured"
