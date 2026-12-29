"""Integration tests for all 7 entity platforms, live controls, recipes, curing jars, and units."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from typing import Any, cast
from unittest.mock import AsyncMock, patch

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
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorExtraStoredData, SensorStateClass
from homeassistant.config_entries import ConfigSubentry, ConfigSubentryData
from homeassistant.const import (
    ATTR_ENTITY_ID,
    ATTR_OPTION,
    CONF_NAME,
    MATCH_ALL,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
    EntityCategory,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.capabilities import (
    circulation_fans_variable_status,
    fan_variable_speed_status,
)
from custom_components.kraut_control.binary_sensor import (
    KrautControlBinarySensor,
    KrautControlSubentryBinarySensor,
)
from custom_components.kraut_control.climate import KrautControlClimateEntity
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
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEHUMIDIFIER,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_NIGHT_TEMP_OFFSET_C,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_POWER_AND_LUX,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine import (
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    LightIntensityMode,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
)
from custom_components.kraut_control.entity_cleanup import cleanup_orphaned_capability_entities
from custom_components.kraut_control.frontend import build_light_cycle_response
from custom_components.kraut_control.identifiers import (
    custom_recipe_label,
    entity_unique_id,
    friendly_entity_name,
)
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.number import KrautControlConfigNumber
from custom_components.kraut_control.select import KrautControlConfigSelect
from custom_components.kraut_control.sensor import (
    KrautControlLifetimeEnergySensor,
    KrautControlProjectedRunCostSensor,
    KrautControlRunCostSensor,
    KrautControlSensor,
    _next_light_transition_attributes,
)
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    SWITCH_DESCRIPTIONS,
    KrautControlConfigSwitch,
)
from custom_components.kraut_control.telemetry import read_standalone_power_watts_optional

from ._helpers import (
    expire_startup_grace,
    get_shared_room,
    make_growbox_entry,
    require_state,
    track_service_calls,
)


def _coordinator(entry: MockConfigEntry) -> KrautControlCoordinator:
    """Extract the strictly typed coordinator from a loaded KrautControl config entry."""
    assert isinstance(entry.runtime_data, KrautControlRuntimeData)
    return entry.runtime_data.coordinator


def _ensure_noop_services(
    hass: HomeAssistant,
    domain: str,
    services: tuple[str, ...],
) -> None:
    """Register lightweight @callback no-op service stubs when not already registered."""

    @callback
    def _noop(_call: ServiceCall) -> None:
        return None

    for srv in services:
        if not hass.services.has_service(domain, srv):
            hass.services.async_register(domain, srv, _noop)


def _require_flow_form(result: Mapping[str, object]) -> str:
    """Assert a flow step returned a clean form and return its ``flow_id``."""
    assert result.get("type") == FlowResultType.FORM, result
    assert not result.get("errors"), result
    flow_id = result.get("flow_id")
    assert isinstance(flow_id, str) and flow_id, result
    return flow_id


def _require_flow_menu(result: Mapping[str, object]) -> str:
    """Assert a flow step returned a menu and return its ``flow_id``."""
    assert result.get("type") == FlowResultType.MENU, result
    flow_id = result.get("flow_id")
    assert isinstance(flow_id, str) and flow_id, result
    return flow_id


def _assert_flow_created(result: Mapping[str, object]) -> None:
    """Assert a flow step completed with ``FlowResultType.CREATE_ENTRY``."""
    assert result.get("type") == FlowResultType.CREATE_ENTRY, result


def _require_created_entry(result: Mapping[str, object]) -> KrautControlConfigEntry:
    """Assert a config flow created a loaded KrautControl config entry."""
    _assert_flow_created(result)
    entry = result.get("result")
    assert isinstance(entry, config_entries.ConfigEntry), result
    assert isinstance(entry.runtime_data, KrautControlRuntimeData), result
    return cast(KrautControlConfigEntry, entry)


def _get_climate_entity(hass: HomeAssistant, entity_id: str) -> KrautControlClimateEntity:
    """Fetch a registered ``KrautControlClimateEntity`` with strict type narrowing."""
    entity = hass.data["entity_components"][CLIMATE_DOMAIN].get_entity(entity_id)
    assert isinstance(entity, KrautControlClimateEntity), f"Missing climate entity {entity_id}"
    return entity


def _get_number_entity(hass: HomeAssistant, entity_id: str) -> KrautControlConfigNumber:
    """Fetch a registered ``KrautControlConfigNumber`` with strict type narrowing."""
    entity = hass.data["entity_components"]["number"].get_entity(entity_id)
    assert isinstance(entity, KrautControlConfigNumber), f"Missing number entity {entity_id}"
    return entity


def _get_config_select_entity(hass: HomeAssistant, entity_id: str) -> KrautControlConfigSelect:
    """Fetch a registered ``KrautControlConfigSelect`` with strict type narrowing."""
    entity = hass.data["entity_components"]["select"].get_entity(entity_id)
    assert isinstance(entity, KrautControlConfigSelect), f"Missing select entity {entity_id}"
    return entity


async def _setup_equipped_growbox(
    hass: HomeAssistant, name: str = "Main Tent"
) -> KrautControlConfigEntry:
    """Create and configure a fully equipped growbox entry for entity platform tests."""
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
    fid = _require_flow_form(s1)
    s2 = await hass.config_entries.flow.async_configure(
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
    _require_flow_form(s2)
    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.grow_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_EXHAUST_FAN: "fan.tent_exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.tent_clip"],
        },
    )
    _require_flow_form(s3)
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
    entry = _require_created_entry(done)

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        _require_flow_menu(opt_menu),
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done = await hass.config_entries.options.async_configure(
        _require_flow_form(opt_aux),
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
    _assert_flow_created(opt_done)
    await hass.async_block_till_done()
    return entry


async def test_all_seven_entity_platforms_and_live_controls(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    """Verify select, sensor, binary_sensor, number, switch, button, and climate platforms."""
    lights_on_local = dt_util.as_utc(
        dt_util.now().replace(year=2026, month=6, day=15, hour=8, minute=0, second=0, microsecond=0)
    )
    freezer.move_to(lights_on_local)
    track_service_calls(hass)
    hass.states.async_set("humidifier.tent_hum", "off")
    hass.states.async_set("humidifier.tent_dehum", "off")
    hass.states.async_set("climate.tent_heater", "off")
    hass.states.async_set("fan.tent_ac", "off")
    entry = await _setup_equipped_growbox(hass, "Connoisseur Tent")

    status_state = require_state(hass, "sensor.connoisseur_tent_controller_status")
    assert status_state.state in {s.value for s in ControllerStatus}
    reason_key = status_state.attributes.get("reason_key")
    assert isinstance(reason_key, str) and bool(reason_key)

    vpd_state = require_state(hass, "sensor.connoisseur_tent_leaf_vpd")
    assert float(vpd_state.state) > 0.5

    phase_day_state = require_state(hass, "sensor.connoisseur_tent_phase_day")
    assert int(phase_day_state.state) == 21

    stab_state = require_state(hass, "sensor.connoisseur_tent_climate_stability_score")
    assert 0.0 <= float(stab_state.attributes["instant_score"]) <= 100.0
    assert 0.0 <= float(stab_state.attributes["run_average_score"]) <= 100.0
    assert float(stab_state.attributes["temp_penalty"]) >= 0.0
    assert float(stab_state.attributes["vpd_penalty"]) >= 0.0
    assert float(stab_state.attributes["mold_penalty"]) >= 0.0
    assert stab_state.attributes.get("limiting_factor") in {
        "optimal",
        "temperature",
        "vpd",
        "humidity",
        "humidity_ceiling",
        "mold_risk",
        "sensor_unavailable",
    }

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

    # Exercise catalog-backed CONFIG select entities (including PPFD-unlocked option & validation)
    ent_reg = er.async_get(hass)
    manual_mode_id = ent_reg.async_get_entity_id(
        "select", DOMAIN, entity_unique_id(entry.entry_id, "manual_target_mode")
    )
    light_mode_id = ent_reg.async_get_entity_id(
        "select", DOMAIN, entity_unique_id(entry.entry_id, "light_intensity_mode")
    )
    assert manual_mode_id is not None
    assert light_mode_id is not None

    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: manual_mode_id, ATTR_OPTION: ManualTargetMode.TEMP_RH.value},
        blocking=True,
    )
    assert require_state(hass, manual_mode_id).state == ManualTargetMode.TEMP_RH.value
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: manual_mode_id, ATTR_OPTION: ManualTargetMode.TEMP_VPD.value},
        blocking=True,
    )
    assert require_state(hass, manual_mode_id).state == ManualTargetMode.TEMP_VPD.value

    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: light_mode_id, ATTR_OPTION: LightIntensityMode.PPFD_TARGET.value},
        blocking=True,
    )
    assert require_state(hass, light_mode_id).state == LightIntensityMode.PPFD_TARGET.value
    light_mode_ent = _get_config_select_entity(hass, light_mode_id)
    with pytest.raises(ServiceValidationError) as bad_light_mode_err:
        await light_mode_ent.async_select_option("not_a_mode")
    assert bad_light_mode_err.value.translation_key == "invalid_light_intensity_mode"
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: light_mode_id, ATTR_OPTION: LightIntensityMode.MANUAL_PERCENT.value},
        blocking=True,
    )
    assert require_state(hass, light_mode_id).state == LightIntensityMode.MANUAL_PERCENT.value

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

    # Advanced calibration numbers start disabled by default; active controls update in-place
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
    assert float(
        require_state(hass, "number.connoisseur_tent_minimum_exhaust_speed").state
    ) == pytest.approx(35.0)

    await hass.services.async_call(
        "switch",
        SERVICE_TURN_ON,
        {ATTR_ENTITY_ID: "switch.connoisseur_tent_quiet_hours_schedule"},
        blocking=True,
    )
    assert require_state(hass, "switch.connoisseur_tent_quiet_hours_schedule").state == "on"
    await hass.services.async_call(
        "switch",
        SERVICE_TURN_OFF,
        {ATTR_ENTITY_ID: "switch.connoisseur_tent_quiet_hours_schedule"},
        blocking=True,
    )
    assert require_state(hass, "switch.connoisseur_tent_quiet_hours_schedule").state == "off"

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
    after_range = require_state(hass, clim_id)
    range_mid = (
        float(after_range.attributes["target_temp_low"])
        + float(after_range.attributes["target_temp_high"])
    ) / 2.0
    assert range_mid == pytest.approx(25.0)

    # Bypass service schema to verify direct single-temp update and empty-kwargs no-op
    clim_entity = _get_climate_entity(hass, clim_id)
    await clim_entity.async_set_temperature(temperature=24.5)
    after_single = require_state(hass, clim_id)
    single_mid = (
        float(after_single.attributes["target_temp_low"])
        + float(after_single.attributes["target_temp_high"])
    ) / 2.0
    assert single_mid == pytest.approx(24.5)
    offset_before_noop = entry.options.get(OPT_DAY_TEMP_OFFSET_C)
    await clim_entity.async_set_temperature()
    assert entry.options.get(OPT_DAY_TEMP_OFFSET_C) == offset_before_noop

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

    # Critical binary sensor event (water leak) triggers immediate coordinator refresh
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

    tent_a = await _setup_equipped_growbox(hass, "Tent A")
    tent_b = await _setup_equipped_growbox(hass, "Tent B")

    lr_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_step2 = await hass.config_entries.subentries.async_configure(
        _require_flow_form(lr_init),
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
    lr_done = await hass.config_entries.subentries.async_configure(
        _require_flow_form(lr_step2),
        {CONF_STANDBY_BASELINE_FAN_PCT: 25.0},
    )
    _assert_flow_created(lr_done)
    await hass.async_block_till_done()

    sub_a = next(iter(tent_a.subentries.values()))
    lr_b = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_b_done = await hass.config_entries.subentries.async_configure(
        _require_flow_form(lr_b),
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:{sub_a.subentry_id}"},
    )
    _assert_flow_created(lr_b_done)
    await hass.async_block_till_done()

    # Room RH 65% exceeds the 60% ceiling, activating the shared dehumidifier
    assert any(
        c.get("domain") == "humidifier"
        and c.get("service") == "turn_on"
        and c.get("service_data", {}).get("entity_id") == "humidifier.room_dehum"
        for c in calls
    )

    rec_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    rec_done = await hass.config_entries.subentries.async_configure(
        _require_flow_form(rec_init),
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
    _assert_flow_created(rec_done)
    await hass.async_block_till_done()

    jar_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    jar_done = await hass.config_entries.subentries.async_configure(
        _require_flow_form(jar_init),
        {
            CONF_CONTAINER_NAME: "Jar 1 Haze",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_t",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    _assert_flow_created(jar_done)
    await hass.async_block_till_done()

    coord_a = tent_a.runtime_data.coordinator
    coord_b = tent_b.runtime_data.coordinator
    rec_sub = next(iter(coord_a.custom_recipe_subentries.values()))
    assert custom_recipe_label(rec_sub) == "Lotus Cool Finish"
    recipe_token = f"recipe:{rec_sub.subentry_id}"
    await coord_a.async_select_phase_option(recipe_token)
    assert coord_a.active_phase_option() == recipe_token

    with pytest.raises(ValueError, match="Unknown custom phase recipe"):
        await coord_a.async_select_phase_option("recipe:non_existent")

    # Jar RH 67.2% >= 64.0% threshold raises the burp alert
    assert require_state(hass, "binary_sensor.jar_1_haze_burp_needed").state == "on"
    assert float(require_state(hass, "sensor.jar_1_haze_humidity").state) == pytest.approx(67.2)

    # Both tents in Standby trigger the ref-counted room standby baseline (25%)
    calls.clear()
    await coord_a.async_set_operating_mode(OperatingMode.STANDBY)
    await coord_b.async_set_operating_mode(OperatingMode.STANDBY)
    assert any(
        c.get("domain") == "fan"
        and c.get("service") == "set_percentage"
        and c.get("service_data", {}).get("entity_id") == "fan.room_hrv"
        and c.get("service_data", {}).get("percentage") == 25
        for c in calls
    )

    # Dry winter outdoor + dry room + Tent A in Early Veg triggers transient ventilation throttle & restore
    ent_reg = er.async_get(hass)
    lung_status_id = ent_reg.async_get_entity_id(
        "sensor",
        DOMAIN,
        entity_unique_id(tent_a.entry_id, "lung_room_status", subentry_id=sub_a.subentry_id),
    )
    assert lung_status_id is not None
    hass.states.async_set("weather.home", "sunny", {"temperature": 5.0, "humidity": 30.0})
    hass.states.async_set("sensor.room_h", "35.0")
    hass.states.async_set("sensor.tent_t", "25.0")
    hass.states.async_set("sensor.tent_h", "35.0")
    await coord_a.async_select_phase_option("early_veg")
    await coord_a.async_set_operating_mode(OperatingMode.AUTOPILOT)
    assert require_state(hass, lung_status_id).attributes["ventilation_throttled"] is True
    hass.states.async_set("sensor.tent_h", "62.0")
    await coord_a.async_refresh()
    assert require_state(hass, lung_status_id).attributes["ventilation_throttled"] is False

    assert await hass.config_entries.async_unload(tent_a.entry_id)
    assert await hass.config_entries.async_unload(tent_b.entry_id)


async def test_autoflower_recipe_hours_multi_phase_flower_days_and_shared_climate(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Autoflower custom recipe hours, multi-stage flower_days, & shared climate."""
    freezer.move_to("2026-06-15T18:00:00Z")
    calls = track_service_calls(hass)
    _ensure_noop_services(hass, CLIMATE_DOMAIN, (SERVICE_SET_HVAC_MODE, SERVICE_SET_TEMPERATURE))

    hass.states.async_set("sensor.auto_t", "17.5")
    hass.states.async_set("sensor.auto_h", "50.0")
    hass.states.async_set("climate.shared_split", HVACMode.OFF)
    hass.states.async_set("sensor.out_temp", "28.5", {"device_class": "temperature"})
    freezer.tick(timedelta(minutes=4))

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = _require_flow_form(s1)
    s2 = await hass.config_entries.flow.async_configure(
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
    _require_flow_form(s2)
    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    _require_flow_form(s3)
    done = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HEATER: "climate.shared_split",
            CONF_COOLER: "climate.shared_split",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    entry = _require_created_entry(done)

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        _require_flow_menu(opt_menu),
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done = await hass.config_entries.options.async_configure(
        _require_flow_form(opt_aux),
        {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.out_temp"},
    )
    _assert_flow_created(opt_done)
    await hass.async_block_till_done()

    # Shared heater==cooler must command HEAT without the cooler branch turning it OFF
    split_hvac_calls = [
        c["service_data"]["hvac_mode"]
        for c in calls
        if c.get("domain") == "climate"
        and c.get("service") == "set_hvac_mode"
        and c.get("service_data", {}).get("entity_id") == "climate.shared_split"
    ]
    assert split_hvac_calls
    assert split_hvac_calls[-1] == "heat"

    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    assert coord.data.snapshot.outdoor is not None
    assert coord.data.snapshot.outdoor.temperature_c == pytest.approx(28.5)

    hass.states.async_set("sensor.out_temp", "55.0", {"device_class": "humidity"})
    await coord.async_refresh()
    assert coord.data is not None
    assert coord.data.snapshot.outdoor is not None
    assert coord.data.snapshot.outdoor.relative_humidity_pct == pytest.approx(55.0)
    hass.states.async_set("sensor.out_temp", "bad_val")
    await coord.async_refresh()
    assert coord.data is not None
    assert coord.data.snapshot.outdoor is None

    # Custom recipe photoperiod_hours_on=20.0 overrides default autoflower 18.0h
    rec = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    rec_done = await hass.config_entries.subentries.async_configure(
        _require_flow_form(rec),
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
    _assert_flow_created(rec_done)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    rec_id = next(iter(coord.custom_recipe_subentries))
    await coord.async_select_phase_option(f"recipe:{rec_id}")
    assert coord.data is not None
    assert coord.data.snapshot.targets.hours_on == 20.0

    # Exercise set_phase_day across completed_flower_days == 0 and > 0 transitions
    await coord.async_set_phase_day(25)
    assert coord.stored_state.flower_started_at is not None

    await coord.async_select_phase_option("drying")
    assert coord.stored_state.completed_flower_days >= 25
    await coord.async_select_phase_option("early_flower")
    await coord.async_set_phase_day(5)
    await coord.async_select_phase_option("drying")
    assert coord.stored_state.completed_flower_days >= 29
    await coord.async_finish_run()
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.flower_days >= 29


async def test_fahrenheit_sensors_standalone_power_resume_room_holds_and_flower_days(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify °F/K input conversion, standalone power metering, room hold clear, & flower days."""
    freezer.move_to("2026-06-15T18:00:00Z")
    track_service_calls(hass)
    # Sensors in °F (77 °F = 25 °C), Kelvin (293.15 K = 20 °C), and kW power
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
    fid = _require_flow_form(s1)
    s2 = await hass.config_entries.flow.async_configure(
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
    _require_flow_form(s2)
    # Intentionally omit CONF_GROW_LIGHT to test standalone CONF_POWER_SENSOR accumulation
    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    _require_flow_form(s3)
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry = _require_created_entry(done)

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        _require_flow_menu(opt_menu),
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done = await hass.config_entries.options.async_configure(
        _require_flow_form(opt_aux),
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.f_out",
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.tent_total_kw",
            },
        },
    )
    _assert_flow_created(opt_done)
    await hass.async_block_till_done()

    lr_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_done = await hass.config_entries.subentries.async_configure(
        _require_flow_form(lr_init),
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
    _assert_flow_created(lr_done)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    # 77 °F -> 25.0 °C, 293.15 K -> 20.0 °C, 86 °F -> 30.0 °C
    assert coord.data.snapshot.growbox.temperature_c == pytest.approx(25.0)
    assert coord.data.snapshot.lung_room is not None
    assert coord.data.snapshot.lung_room.temperature_c == pytest.approx(20.0)
    assert coord.data.snapshot.outdoor is not None
    assert coord.data.snapshot.outdoor.temperature_c == pytest.approx(30.0)

    # Standalone kW power sensor accumulates energy even without CONF_GROW_LIGHT
    freezer.tick(timedelta(minutes=6))
    await coord.async_refresh()
    assert coord.data is not None
    # 0.3 kW * 0.1 h = 0.03 kWh
    assert coord.data.result.counters.energy.energy_kwh_current_run == pytest.approx(0.03, abs=1e-3)

    hass.states.async_set("sensor.tent_total_kw", "500", {"unit_of_measurement": "mW"})
    assert read_standalone_power_watts_optional(
        hass, coord.entry.options, coord.adapters
    ) == pytest.approx(0.5)

    # Resume Autopilot clears shared Lung-Room override tracker holds too
    room_rt = get_shared_room(coord)
    room_rt.override_tracker.restore_holds(
        {"humidifier.room_dehum_f": dt_util.utcnow() + timedelta(minutes=25)}
    )
    assert room_rt.override_tracker.is_on_hold("humidifier.room_dehum_f") is True
    await coord.async_resume_autopilot()
    assert room_rt.override_tracker.is_on_hold("humidifier.room_dehum_f") is False

    # Stretch (14 days) -> Early Flower -> set_phase_day(5) preserves Stretch days (18 >= 15)
    await coord.async_select_phase_option("early_flower")
    await coord.async_set_phase_day(5)
    # Zero energy must still archive last_run_summary when starting a new run
    coord.stored_state.counters = PersistentCounters(
        run_started_at=coord.stored_state.counters.run_started_at,
        phase_started_at=coord.stored_state.counters.phase_started_at,
        last_tick_utc=coord.stored_state.counters.last_tick_utc,
    )
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.flower_days >= 18

    # Legacy non-climate room_climate entity is safely ignored without crashing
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
    lkey = coord.domain_arbiter.register_growbox_room(
        "legacy_entry",
        fake_sub,
        coord.override_tracker,
    )
    assert get_shared_room(coord, lkey).targets.cooler_id is None
    assert get_shared_room(coord, lkey).targets.heater_id is None
    await coord.domain_arbiter.async_unregister_growbox(
        lkey,
        "legacy_entry",
        now_utc=dt_util.utcnow(),
    )


async def test_climate_advisor_off_single_temp_bounds_and_advisor_inspection_guard(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Climate Advisor=OFF, single-bound temp updates, & Advisor inspection light refusal."""
    freezer.move_to("2026-06-15T18:00:00Z")
    hass.states.async_set("sensor.adv_clim_t", "24.0")
    hass.states.async_set("sensor.adv_clim_h", "55.0")
    hass.states.async_set("light.adv_clim_led", "on")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = _require_flow_form(s1)
    s2 = await hass.config_entries.flow.async_configure(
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
    _require_flow_form(s2)
    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.adv_clim_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    _require_flow_form(s3)
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    entry = _require_created_entry(done)
    coord = entry.runtime_data.coordinator
    clim_id = "climate.advisor_climate_tent_climate"

    # Advisor mode shows OFF / OFF on ClimateEntity (never falsely claims AUTO)
    st_adv = require_state(hass, clim_id)
    assert st_adv.state == HVACMode.OFF
    assert st_adv.attributes.get("hvac_action") == HVACAction.OFF

    with pytest.raises(ServiceValidationError) as adv_err:
        await hass.services.async_call(
            "button",
            "press",
            {ATTR_ENTITY_ID: "button.advisor_climate_tent_inspection_light_10_min"},
            blocking=True,
        )
    assert adv_err.value.translation_key == "advisor_mode_inspection_blocked"
    assert coord.stored_state.inspection_light_until is None

    # Single-bound target_temp_low and target_temp_high adjust offsets instead of being ignored
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    assert require_state(hass, clim_id).state == HVACMode.AUTO
    clim_entity = _get_climate_entity(hass, clim_id)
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
    """Verify DLI/dimmer gating, nominal PPFD, friendly override names, and fault summary."""
    # Freeze during the 00:00-18:00 local photoperiod window (US/Pacific in HA test harness)
    freezer.move_to("2026-06-15T18:00:00Z")

    hass.states.async_set("sensor.dli_t", "24.5")
    hass.states.async_set("sensor.dli_h", "46.0")
    hass.states.async_set(
        "light.dli_onoff",
        "on",
        {"supported_color_modes": ["onoff"], "friendly_name": "Steckdose Growlight"},
    )

    entry = make_growbox_entry(
        name="DLI Tent",
        temp_sensors=("sensor.dli_t",),
        humidity_sensors=("sensor.dli_h",),
        genetics_type="photoperiod",
        initial_phase="seedling",
        phase_day=3,
        grow_light="light.dli_onoff",
        lights_on_time="00:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # On/Off light without PPFD sensor or calibrated nominal PPFD: NO DLI, NO inspection_dim
    assert hass.states.get("sensor.dli_tent_daily_light_integral_dli") is None
    assert hass.states.get("switch.dli_tent_tending_light_dimming") is None

    # Seedling at 46% RH without humidifier reports out_of_range with translated status_reason
    orig_lang = hass.config.language
    try:
        hass.config.language = "de"
        coord = _coordinator(entry)
        await coord.async_refresh()
        await hass.async_block_till_done()
        st = require_state(hass, "sensor.dli_tent_controller_status")
        assert st.state == "out_of_range"
        assert st.attributes["status_reason"] == "Zu trocken · kein Befeuchter aktiv"

        # Manual override reports human-readable friendly_name alongside raw entity_id
        coord.override_tracker.restore_holds(
            {"light.dli_onoff": datetime(2099, 1, 1, 0, 0, tzinfo=UTC)}
        )
        await coord.async_refresh()
        await hass.async_block_till_done()
        st_ov = require_state(hass, "sensor.dli_tent_controller_status")
        assert st_ov.state == "manual_override"
        assert "light.dli_onoff" in st_ov.attributes["manual_override_actuators"]
        assert st_ov.attributes["manual_override_names"] == ["Steckdose Growlight"]
        # Exercise fallback to entity registry & raw entity_id when state has no friendly_name
        assert friendly_entity_name(hass, "fan.missing_entity") == "fan.missing_entity"
        assert friendly_entity_name(hass, "cooler:light.dli_onoff") == "Steckdose Growlight"
        assert (
            friendly_entity_name(hass, "sensor.dli_tent_controller_status")
            == "DLI Tent Controller status"
        )
        hass.states.async_remove("sensor.dli_tent_controller_status")
        assert friendly_entity_name(hass, "sensor.dli_tent_controller_status") == (
            "Controller status"
        )

        # Device fault exposes localized fault_summary alongside raw fault_reasons
        hass.states.async_set("light.dli_onoff", "unavailable")
        # Bypass startup grace so actuator_unavailable raises a fault immediately
        expire_startup_grace(coord)
        await coord.async_refresh()
        await hass.async_block_till_done()
        fault_st = require_state(hass, "binary_sensor.dli_tent_device_or_sensor_fault")
        assert fault_st.state == "on"
        assert "actuator_unavailable" in fault_st.attributes["fault_reasons"]
        assert "verknüpfter Aktor nicht verfügbar" in fault_st.attributes["fault_summary"]
    finally:
        hass.config.language = orig_lang

    # Configure calibrated nominal_ppfd_umol via OptionsFlow -> estimated DLI sensor appears
    opt_init = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        _require_flow_menu(opt_init),
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done = await hass.config_entries.options.async_configure(
        _require_flow_form(opt_aux),
        {
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.0185,
                CONF_NOMINAL_PPFD_UMOL: 600,
            },
        },
    )
    _assert_flow_created(opt_done)
    await hass.async_block_till_done()
    dli_est = require_state(hass, "sensor.dli_tent_daily_light_integral_dli")
    assert dli_est.attributes["source"] == "estimated"
    assert dli_est.attributes["nominal_ppfd_umol"] == 600.0

    # Linking a real PPFD sensor switches DLI source to "measured" and clears nominal_ppfd_umol
    hass.states.async_set("sensor.dli_ppfd", "420.0")
    opt_init2 = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux2 = await hass.config_entries.options.async_configure(
        _require_flow_menu(opt_init2),
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done2 = await hass.config_entries.options.async_configure(
        _require_flow_form(opt_aux2),
        {
            CONF_PPFD_SENSOR: "sensor.dli_ppfd",
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.0185,
            },
        },
    )
    _assert_flow_created(opt_done2)
    await hass.async_block_till_done()
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options
    dli_meas = require_state(hass, "sensor.dli_tent_daily_light_integral_dli")
    assert dli_meas.attributes["source"] == "measured"


async def _setup_safety_guard_tent_entities(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> tuple[MockConfigEntry, KrautControlCoordinator, list[dict[str, Any]]]:
    """Create Guard Tent with Lung Room, Irrigation Bed, and Curing Jar for entity tests."""
    freezer.move_to("2026-06-15T18:00:00Z")
    calls = track_service_calls(hass)
    _ensure_noop_services(hass, "valve", ("open_valve", "close_valve"))

    hass.states.async_set("sensor.r6_t", "24.0")
    hass.states.async_set("sensor.r6_h", "52.0")
    hass.states.async_set(
        "light.r6_led", "on", {"brightness": 255, "supported_color_modes": ["brightness"]}
    )
    hass.states.async_set("fan.r6_exh", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("sensor.r6_power", "180.0")
    hass.states.async_set("sensor.r6_ppfd", "500.0")
    hass.states.async_set("binary_sensor.r6_leak", "off")
    hass.states.async_set("binary_sensor.r6_res_empty", "off")
    hass.states.async_set("valve.r6_bed", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.r6_vwc", "50.0")
    hass.states.async_set("sensor.r6_ec", "1.8")
    hass.states.async_set("sensor.r6_room_t", "21.0")
    hass.states.async_set("sensor.r6_room_h", "48.0")
    hass.states.async_set("sensor.r6_jar_rh", "62.0")

    entry = make_growbox_entry(
        name="R6 Guard Tent",
        temp_sensors=("sensor.r6_t",),
        humidity_sensors=("sensor.r6_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=5,
        grow_light="light.r6_led",
        lights_on_time="00:00:00",
        exhaust_fan="fan.r6_exh",
        carbon_filter_installed=True,
        circulation_fans=(),
        operating_mode="autopilot",
        options={
            CONF_LEAK_SENSOR: "binary_sensor.r6_leak",
            CONF_POWER_SENSOR: "sensor.r6_power",
            CONF_PPFD_SENSOR: "sensor.r6_ppfd",
        },
        subentries_data=[
            {
                "subentry_id": "sub_r6_lung",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "R6 Lung Room",
                "unique_id": "r6_lung_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "R6 Lung Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.r6_room_t"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.r6_room_h"],
                        CONF_ROOM_VENTILATION_ENTITY: "fan.r6_exh",
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            },
            {
                "subentry_id": "sub_r6_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "R6 Bed",
                "unique_id": "r6_bed",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "R6 Bed",
                        CONF_IRRIGATION_ACTUATOR: "valve.r6_bed",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.r6_vwc",
                        CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.r6_res_empty",
                        CONF_EC_SENSOR: "sensor.r6_ec",
                        CONF_INTERVAL_HOURS: 24,
                        CONF_PULSE_SECONDS: 12,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                        CONF_DAILY_MAX_SECONDS: 180,
                    }
                ),
            },
            {
                "subentry_id": "sub_r6_jar",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "R6 Jar",
                "unique_id": "r6_jar",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "R6 Jar",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.r6_jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry, _coordinator(entry), calls


async def test_recorder_hygiene_lts_counters_and_offline_problem_states(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Lung-Room device model, recorder hygiene, LTS state classes, and offline states."""
    entry, coord, _calls = await _setup_safety_guard_tent_entities(hass, freezer)

    # Lung-Room child device keeps model="Coupled Lung Room" after number & switch setup
    dev_reg = dr.async_get(hass)
    lung_dev = next(
        (
            dev
            for dev in dr.async_entries_for_config_entry(dev_reg, entry.entry_id)
            if (DOMAIN, f"{entry.entry_id}_sub_r6_lung") in dev.identifiers
        ),
        None,
    )
    assert lung_dev is not None
    assert lung_dev.model == "Coupled Lung Room"

    # All attribute-bearing sensor & binary_sensor classes exclude extra attrs from Recorder
    for cls in (
        KrautControlSensor,
        KrautControlRunCostSensor,
        KrautControlProjectedRunCostSensor,
        KrautControlBinarySensor,
    ):
        assert MATCH_ALL in cls._unrecorded_attributes

    # Resetting counters use TOTAL_INCREASING or TOTAL + last_reset
    assert (
        require_state(hass, "sensor.r6_guard_tent_daily_light_integral_dli").attributes[
            "state_class"
        ]
        == SensorStateClass.TOTAL_INCREASING
    )
    assert (
        require_state(hass, "sensor.r6_bed_daily_irrigation_runtime").attributes["state_class"]
        == SensorStateClass.TOTAL_INCREASING
    )
    run_energy_st = require_state(hass, "sensor.r6_guard_tent_run_energy")
    assert run_energy_st.attributes["state_class"] == SensorStateClass.TOTAL
    assert run_energy_st.attributes["last_reset"] is not None
    run_cost_st = require_state(hass, "sensor.r6_guard_tent_run_electricity_cost")
    assert run_cost_st.attributes["state_class"] == SensorStateClass.TOTAL
    assert run_cost_st.attributes["last_reset"] == run_energy_st.attributes["last_reset"]

    # Expired maintenance_pause_until immediately reports unknown (no 30s stale timestamp)
    await coord.async_start_maintenance_pause(minutes=1)
    assert require_state(hass, "sensor.r6_guard_tent_maintenance_pause_ends").state != "unknown"
    freezer.tick(timedelta(minutes=2))
    await coord.async_refresh()
    assert require_state(hass, "sensor.r6_guard_tent_maintenance_pause_ends").state == "unknown"

    # _next_light_transition_attributes passes local_dt cleanly
    nlt_attrs = _next_light_transition_attributes(coord)
    assert nlt_attrs["next_state"] in ("on", "off")

    # Offline sensors report "unknown" (None) on Problem binary sensors, not "off" ("OK")
    hass.states.async_set("sensor.r6_t", "unavailable")
    hass.states.async_set("sensor.r6_room_t", "unavailable")
    hass.states.async_set("sensor.r6_jar_rh", "unavailable")
    hass.states.async_set("sensor.r6_ec", "unavailable")
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert require_state(hass, "binary_sensor.r6_guard_tent_condensation_mold_risk").state == (
        "unknown"
    )
    assert require_state(hass, "binary_sensor.r6_lung_room_condensation_mold_risk").state == (
        "unknown"
    )
    assert require_state(hass, "binary_sensor.r6_jar_burp_needed").state == "unknown"
    assert require_state(hass, "binary_sensor.r6_bed_reservoir_ec_ph_temp_drift").state == "unknown"

    # Missing zone/jar runtime returns None (unknown) on subentry binary sensors
    orig_coord_data = coord.data
    assert orig_coord_data is not None
    coord.data = replace(
        orig_coord_data,
        irrigation_zones={},
        snapshot=replace(orig_coord_data.snapshot, curing_containers=()),
    )
    try:
        coord.async_update_listeners()
        assert require_state(hass, "binary_sensor.r6_jar_burp_needed").state == "unknown"
        assert (
            require_state(hass, "binary_sensor.r6_bed_irrigation_safety_lockout").state == "unknown"
        )
        assert (
            require_state(hass, "binary_sensor.r6_bed_reservoir_ec_ph_temp_drift").state
            == "unknown"
        )
    finally:
        coord.data = orig_coord_data


async def test_button_safety_guards_advisor_leak_reservoir_and_thermal_lockouts(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify button and coordinator safety guards across Advisor, leak, reservoir, and thermal lockouts."""
    entry, coord, calls = await _setup_safety_guard_tent_entities(hass, freezer)

    # Water Now refused in Advisor mode (read-only invariant)
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    calls.clear()
    with pytest.raises(ServiceValidationError) as err_adv_irr:
        await hass.services.async_call(
            "button",
            "press",
            {ATTR_ENTITY_ID: "button.r6_bed_water_now_bounded_pulse"},
            blocking=True,
        )
    assert err_adv_irr.value.translation_key == "advisor_mode_irrigation_blocked"
    assert not any(c.get("service") == "open_valve" for c in calls)

    # Maintenance pause refused in Advisor and Standby
    with pytest.raises(ServiceValidationError) as err_adv_maint:
        await coord.async_start_maintenance_pause()
    assert err_adv_maint.value.translation_key == "maintenance_pause_requires_autopilot"
    assert coord.stored_state.maintenance_pause_until is None

    await coord.async_set_operating_mode(OperatingMode.STANDBY)
    with pytest.raises(ServiceValidationError) as err_stby_maint:
        await coord.async_start_maintenance_pause()
    assert err_stby_maint.value.translation_key == "maintenance_pause_requires_autopilot"

    # Unknown zone rejected
    with pytest.raises(ServiceValidationError) as err_unknown_zone:
        await coord.async_water_zone_now("no_such_zone")
    assert err_unknown_zone.value.translation_key == "irrigation_zone_not_found"

    # Live leak blocks Water Now, inspection light (even in Standby), and reset
    hass.states.async_set("binary_sensor.r6_leak", "on")
    await hass.async_block_till_done()
    with pytest.raises(ServiceValidationError) as err_leak_insp:
        await coord.async_trigger_inspection_light()
    assert err_leak_insp.value.translation_key == "emergency_lockout_action_blocked"
    assert coord.stored_state.inspection_light_until is None

    # Defense-in-depth: pre-existing inspection_light_until in Standby is cancelled by P0 leak
    coord.stored_state.inspection_light_until = datetime(2026, 6, 15, 19, 0, tzinfo=UTC)
    await coord.async_refresh()
    assert coord.stored_state.inspection_light_until is None
    assert (
        require_state(hass, "sensor.r6_guard_tent_controller_status").attributes[
            "inspection_light_active"
        ]
        is False
    )

    with pytest.raises(ServiceValidationError) as err_leak_water:
        await coord.async_water_zone_now("sub_r6_irr")
    assert err_leak_water.value.translation_key == "irrigation_zone_locked_blocked"

    with pytest.raises(ServiceValidationError) as err_leak_reset:
        await coord.async_clear_zone_lockout("sub_r6_irr")
    assert err_leak_reset.value.translation_key == "irrigation_lockout_condition_active"

    hass.states.async_set("binary_sensor.r6_leak", "off")
    await coord.async_clear_zone_lockout("sub_r6_irr")
    assert coord.stored_state.irrigation_zones["sub_r6_irr"].locked_status is None

    # Empty reservoir blocks Water Now and blocks lockout reset while float switch is still ON
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    hass.states.async_set("binary_sensor.r6_res_empty", "on")
    await coord.async_refresh()
    with pytest.raises(ServiceValidationError) as err_empty_water:
        await coord.async_water_zone_now("sub_r6_irr")
    assert err_empty_water.value.translation_key == "irrigation_zone_locked_blocked"
    with pytest.raises(ServiceValidationError) as err_empty_reset:
        await coord.async_clear_zone_lockout("sub_r6_irr")
    assert err_empty_reset.value.translation_key == "irrigation_lockout_condition_active"

    # Live empty reservoir blocks Water Now even before the next tick latches locked_status
    ent_reg = er.async_get(hass)
    reset_btn_id = ent_reg.async_get_entity_id(
        "button",
        DOMAIN,
        entity_unique_id(entry.entry_id, "reset_irrigation_lockout", subentry_id="sub_r6_irr"),
    )
    assert reset_btn_id is not None

    hass.states.async_set("binary_sensor.r6_res_empty", "off")
    await coord.async_clear_zone_lockout("sub_r6_irr")
    assert require_state(hass, reset_btn_id).state == "unavailable"

    coord.stored_state.irrigation_zones["sub_r6_irr"] = IrrigationZonePersistentState()
    hass.states.async_set("binary_sensor.r6_res_empty", "on")
    with pytest.raises(ServiceValidationError) as err_live_empty:
        await coord.async_water_zone_now("sub_r6_irr")
    assert err_live_empty.value.translation_key == "irrigation_zone_locked_blocked"
    hass.states.async_set("binary_sensor.r6_res_empty", "off")

    # Latched non-leak lockout (e.g. LOCKED_DAILY_CAP) refuses Water Now and enables reset button
    coord.stored_state.irrigation_zones["sub_r6_irr"] = IrrigationZonePersistentState(
        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP
    )
    await coord.async_refresh()
    assert require_state(hass, reset_btn_id).state != "unavailable"
    with pytest.raises(ServiceValidationError) as err_cap_water:
        await coord.async_water_zone_now("sub_r6_irr")
    assert err_cap_water.value.translation_key == "irrigation_zone_locked_blocked"
    await hass.services.async_call(
        "button",
        "press",
        {ATTR_ENTITY_ID: reset_btn_id},
        blocking=True,
    )
    assert coord.stored_state.irrigation_zones["sub_r6_irr"].locked_status is None
    assert require_state(hass, reset_btn_id).state == "unavailable"

    # Offline or excluded irrigation actuator refuses Water Now cleanly
    hass.states.async_set("valve.r6_bed", "unavailable")
    with pytest.raises(ServiceValidationError) as err_unavail_water:
        await coord.async_water_zone_now("sub_r6_irr")
    assert err_unavail_water.value.translation_key == "irrigation_actuator_unavailable"
    hass.states.async_set("valve.r6_bed", "closed")

    coord.override_tracker.set_exclusion("valve.r6_bed", None)
    with pytest.raises(ServiceValidationError) as err_excl_water:
        await coord.async_water_zone_now("sub_r6_irr")
    assert err_excl_water.value.translation_key == "irrigation_actuator_excluded"
    coord.override_tracker.clear_exclusion("valve.r6_bed")

    # P0 thermal cutoff blocks both maintenance_pause and inspection_light
    hass.states.async_set("sensor.r6_t", "45.0")
    await coord.async_refresh()
    assert coord.data is not None
    assert coord.data.result.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    with pytest.raises(ServiceValidationError) as err_therm_maint:
        await coord.async_start_maintenance_pause()
    assert err_therm_maint.value.translation_key == "emergency_lockout_action_blocked"
    with pytest.raises(ServiceValidationError) as err_therm_insp:
        await coord.async_trigger_inspection_light()
    assert err_therm_insp.value.translation_key == "emergency_lockout_action_blocked"

    # Live leak before next tick latches locked_status still refuses Water Now
    hass.states.async_set("sensor.r6_t", "24.0")
    await coord.async_refresh()
    hass.states.async_set("binary_sensor.r6_leak", "on")
    with pytest.raises(ServiceValidationError) as err_pre_tick_leak:
        await coord.async_water_zone_now("sub_r6_irr")
    assert err_pre_tick_leak.value.translation_key == "irrigation_zone_locked_blocked"
    hass.states.async_set("binary_sensor.r6_leak", "off")


def _make_binary_exhaust_tent_entry(hass: HomeAssistant) -> MockConfigEntry:
    """Create minimal tent entry with binary switch.* exhaust fan and corrupt/None options."""
    hass.states.async_set("sensor.min_r6_t", "24.0")
    hass.states.async_set("sensor.min_r6_h", "52.0")
    hass.states.async_set("switch.min_r6_exh", "off")
    hass.states.async_set("sensor.min_r6_rt", "21.0")
    hass.states.async_set("sensor.min_r6_rh", "50.0")
    hass.states.async_set("switch.min_r6_pump", "off")

    entry = make_growbox_entry(
        entry_id="01R6ORPHANCLEANUP00000000",
        name="R6 Binary Tent",
        temp_sensors=("sensor.min_r6_t",),
        humidity_sensors=("sensor.min_r6_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=2,
        lights_on_time="00:00:00",
        exhaust_fan="switch.min_r6_exh",
        carbon_filter_installed=False,
        circulation_fans=(),
        operating_mode="autopilot",
        options={
            CONF_ELECTRICITY_PRICE_PER_KWH: None,
            OPT_DAY_TEMP_OFFSET_C: None,
            OPT_NIGHT_TEMP_OFFSET_C: "not-a-float",
        },
        subentries_data=[
            {
                "subentry_id": "sub_min_lung",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Passive Room",
                "unique_id": "passive_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Passive Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.min_r6_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.min_r6_rh"],
                        CONF_MAX_ROOM_RH_PCT: None,
                    }
                ),
            },
            {
                "subentry_id": "sub_min_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Simple Bed",
                "unique_id": "simple_bed",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Simple Bed",
                        CONF_IRRIGATION_ACTUATOR: "switch.min_r6_pump",
                        CONF_SUBSTRATE_TYPE: "standard_soil",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    return entry


async def test_capability_gating_fan_speed_status_and_orphan_entity_cleanup(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify fan capability status fallbacks, binary fan gating, and orphan entity cleanup."""
    freezer.move_to("2026-06-15T18:00:00Z")
    track_service_calls(hass)

    # fan_variable_speed_status handles None supported_features & cold-boot registry fallback
    ent_reg = er.async_get(hass)
    plug_entry = MockConfigEntry(domain="test_fans", title="Test Fans")
    plug_entry.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "fan",
        "test_fans",
        "cold_onoff_fan",
        suggested_object_id="cold_onoff_fan",
        config_entry=plug_entry,
        supported_features=0,
    )
    ent_reg.async_get_or_create(
        "fan",
        "test_fans",
        "cold_var_fan",
        suggested_object_id="cold_var_fan",
        config_entry=plug_entry,
        supported_features=int(FanEntityFeature.SET_SPEED),
    )
    hass.states.async_set("fan.none_features", "on", {"supported_features": None})
    hass.states.async_set("fan.bad_features", "on", {"supported_features": "bad"})
    assert fan_variable_speed_status(hass, "switch.exh_plug") is False
    assert fan_variable_speed_status(hass, "number.exh_pwm") is True
    assert fan_variable_speed_status(hass, "fan.cold_onoff_fan") is False
    assert fan_variable_speed_status(hass, "fan.cold_var_fan") is True
    assert fan_variable_speed_status(hass, "fan.unknown_cold_fan") is None
    assert fan_variable_speed_status(hass, "fan.none_features") is None
    assert fan_variable_speed_status(hass, "fan.bad_features") is None
    assert fan_variable_speed_status(hass, "sensor.not_a_fan") is False
    assert fan_variable_speed_status(hass, "") is False
    assert circulation_fans_variable_status(hass, None) is False
    assert circulation_fans_variable_status(hass, ["fan.unknown_cold_fan"]) is None

    entry = _make_binary_exhaust_tent_entry(hass)

    # Pre-seed stale orphaned capability entities (simulating removed hardware/options)
    stale_specs = (
        ("sensor", "next_light_transition", None),
        ("button", "inspection_light", None),
        ("sensor", "daily_light_integral", None),
        ("sensor", "carbon_filter_wear_hours", None),
        ("sensor", "run_energy", None),
        ("binary_sensor", "dark_period_light_leak", None),
        ("switch", "auto_tending_enabled", None),
        ("number", "min_exhaust_speed", None),
        ("number", "max_exhaust_speed", None),
        ("number", "min_circulation_speed", None),
        ("number", "lung_room_min_ventilation", "sub_min_lung"),
        ("switch", "lung_room_quiet_hours_enabled", "sub_min_lung"),
        ("sensor", "soil_moisture", "sub_min_irr"),
        ("sensor", "reservoir_ec", "sub_min_irr"),
        ("binary_sensor", "reservoir_nutrient_drift", "sub_min_irr"),
    )
    for dom_name, key, sub_id in stale_specs:
        ent_reg.async_get_or_create(
            dom_name,
            DOMAIN,
            entity_unique_id(entry.entry_id, key, subentry_id=sub_id),
            config_entry=entry,
        )

    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Binary switch.* exhaust fan omits min/max exhaust sliders AND all stale orphans removed
    assert hass.states.get("number.r6_binary_tent_minimum_exhaust_speed") is None
    assert hass.states.get("number.r6_binary_tent_maximum_exhaust_speed") is None
    for dom_name, key, sub_id in stale_specs:
        assert (
            ent_reg.async_get_entity_id(
                dom_name, DOMAIN, entity_unique_id(entry.entry_id, key, subentry_id=sub_id)
            )
            is None
        )

    coord = _coordinator(entry)
    assert cleanup_orphaned_capability_entities(hass, entry, coord) == 0


async def test_number_energy_cost_and_climate_nan_and_mode_hardening(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify corrupt option fallbacks, Number/Energy/Cost NaN guards, and Climate HVAC modes."""
    freezer.move_to("2026-06-15T18:00:00Z")
    track_service_calls(hass)
    entry = _make_binary_exhaust_tent_entry(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = _coordinator(entry)

    # Corrupt None / bad-string stored options fall back safely on Number entities
    day_off_st = require_state(hass, "number.r6_binary_tent_day_temperature_offset")
    assert float(day_off_st.state) == pytest.approx(0.0)
    night_off_st = require_state(hass, "number.r6_binary_tent_night_temperature_offset")
    assert float(night_off_st.state) == pytest.approx(0.0)
    lung_rh_st = require_state(hass, "number.passive_room_mold_ceiling_max_rh")
    assert float(lung_rh_st.state) == pytest.approx(62.0)

    # NumberEntity rejects NaN/inf/bool and clamps out-of-range values
    num_ent = _get_number_entity(hass, "number.r6_binary_tent_day_temperature_offset")
    with pytest.raises(ServiceValidationError) as nan_num_err:
        await num_ent.async_set_native_value(float("nan"))
    assert nan_num_err.value.translation_key == "invalid_numeric_value"
    with pytest.raises(ServiceValidationError) as bool_num_err:
        await num_ent.async_set_native_value(True)
    assert bool_num_err.value.translation_key == "invalid_numeric_value"
    await num_ent.async_set_native_value(99.0)
    assert float(
        require_state(hass, "number.r6_binary_tent_day_temperature_offset").state
    ) == pytest.approx(5.0)

    lung_num_ent = _get_number_entity(hass, "number.passive_room_mold_ceiling_max_rh")
    with pytest.raises(ServiceValidationError) as inf_num_err:
        await lung_num_ent.async_set_native_value(float("inf"))
    assert inf_num_err.value.translation_key == "invalid_numeric_value"
    await lung_num_ent.async_set_native_value(10.0)
    assert float(
        require_state(hass, "number.passive_room_mold_ceiling_max_rh").state
    ) == pytest.approx(45.0)

    # LifetimeEnergySensor ignores NaN / negative / bool restored values
    life_sensor = KrautControlLifetimeEnergySensor(coord)
    life_sensor.hass = hass
    for bad_val in (float("nan"), float("inf"), -12.0, True):
        with patch.object(
            life_sensor,
            "async_get_last_sensor_data",
            AsyncMock(
                return_value=SensorExtraStoredData(
                    native_value=bad_val, native_unit_of_measurement="kWh"
                )
            ),
        ):
            await life_sensor.async_added_to_hass()
        assert life_sensor.native_value == pytest.approx(0.0)

    # Cost sensors handle None electricity price safely
    cost_sensor = KrautControlRunCostSensor(coord)
    cost_sensor.hass = hass
    assert cost_sensor.native_value == pytest.approx(0.0)
    proj_sensor = KrautControlProjectedRunCostSensor(coord)
    proj_sensor.hass = hass
    assert proj_sensor.native_value is None

    # ClimateEntity mode strings, invalid mode, NaN/inverted range, and HVACAction
    clim_id = "climate.r6_binary_tent_climate"
    clim_ent = _get_climate_entity(hass, clim_id)
    # Cast preserves plain runtime str (not HVACMode enum identity) to verify string parsing
    await clim_ent.async_set_hvac_mode(cast(HVACMode, "off"))
    assert coord.stored_state.operating_mode.value == OperatingMode.STANDBY.value
    await clim_ent.async_set_hvac_mode(cast(HVACMode, "auto"))
    assert coord.stored_state.operating_mode.value == OperatingMode.AUTOPILOT.value
    with pytest.raises(ServiceValidationError) as bad_mode_err:
        await clim_ent.async_set_hvac_mode(cast(HVACMode, "heat"))
    assert bad_mode_err.value.translation_key == "invalid_hvac_mode"

    with pytest.raises(ServiceValidationError) as inv_err:
        await clim_ent.async_set_temperature(target_temp_low=28.0, target_temp_high=22.0)
    assert inv_err.value.translation_key == "invalid_temperature_range"
    with pytest.raises(ServiceValidationError) as nan_temp_err:
        await clim_ent.async_set_temperature(temperature=float("nan"))
    assert nan_temp_err.value.translation_key == "invalid_temperature_range"
    with pytest.raises(ServiceValidationError) as bool_temp_err:
        await clim_ent.async_set_temperature(target_temp_low=True)
    assert bool_temp_err.value.translation_key == "invalid_temperature_range"

    # HVACAction mappings for P0 emergencies and pre_dark_purge
    orig_data = coord.data
    assert orig_data is not None
    try:
        for status, expected_action in (
            (ControllerStatus.EMERGENCY_LEAK_LOCKOUT, HVACAction.OFF),
            (ControllerStatus.EMERGENCY_THERMAL_CUTOFF, HVACAction.COOLING),
            (ControllerStatus.PRE_DARK_PURGE, HVACAction.FAN),
        ):
            coord.data = replace(orig_data, result=replace(orig_data.result, status=status))
            assert clim_ent.hvac_action is expected_action
    finally:
        coord.data = orig_data


async def test_quiet_hours_schedule_switch_attributes_and_light_cycle_active_now(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify quiet-hours schedule switch attributes and light_cycle active-now flag."""
    await hass.config.async_set_time_zone("UTC")
    hass.states.async_set("sensor.qh_t", "24.0")
    hass.states.async_set("sensor.qh_h", "55.0")
    hass.states.async_set("fan.qh_exh", "on", {"percentage": 40})
    hass.states.async_set("sensor.qh_rt", "21.0")
    hass.states.async_set("sensor.qh_rh", "50.0")
    hass.states.async_set("fan.qh_rv", "on", {"percentage": 30})

    entry = make_growbox_entry(
        name="Quiet Tent",
        temp_sensors=("sensor.qh_t",),
        humidity_sensors=("sensor.qh_h",),
        exhaust_fan="fan.qh_exh",
        genetics_type="photoperiod",
        initial_phase="early_veg",
        operating_mode="autopilot",
        options={
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
        },
        subentries_data=[
            {
                "data": {
                    CONF_ROOM_NAME: "Quiet Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.qh_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.qh_rh"],
                    CONF_ROOM_VENTILATION_ENTITY: "fan.qh_rv",
                    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True,
                    CONF_LUNG_ROOM_QUIET_HOURS_START: "23:00:00",
                    CONF_LUNG_ROOM_QUIET_HOURS_END: "06:30:00",
                },
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Quiet Room",
                "unique_id": None,
            }
        ],
    )
    entry.add_to_hass(hass)

    # Inside both quiet windows (23:30 UTC)
    freezer.move_to("2026-06-15T23:30:00+00:00")
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    tent_sw = require_state(hass, "switch.quiet_tent_quiet_hours_schedule")
    assert tent_sw.state == "on"
    assert tent_sw.attributes["quiet_hours_start"] == "22:00"
    assert tent_sw.attributes["quiet_hours_end"] == "07:00"
    assert tent_sw.attributes["quiet_hours_active_now"] is True

    room_sw = require_state(hass, "switch.quiet_room_quiet_hours_schedule")
    assert room_sw.state == "on"
    assert room_sw.attributes["quiet_hours_start"] == "23:00"
    assert room_sw.attributes["quiet_hours_end"] == "06:30"
    assert room_sw.attributes["quiet_hours_active_now"] is True

    lc_night = build_light_cycle_response(hass, growbox="Quiet Tent", language="en")
    assert lc_night["quiet_hours_active_now"] is True

    # Outside both quiet windows (14:00 UTC)
    freezer.move_to("2026-06-16T14:00:00+00:00")
    await entry.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    tent_sw_day = require_state(hass, "switch.quiet_tent_quiet_hours_schedule")
    assert tent_sw_day.attributes["quiet_hours_active_now"] is False
    room_sw_day = require_state(hass, "switch.quiet_room_quiet_hours_schedule")
    assert room_sw_day.attributes["quiet_hours_active_now"] is False

    lc_day = build_light_cycle_response(hass, growbox="Quiet Tent", language="en")
    assert lc_day["quiet_hours_active_now"] is False


async def test_climate_entity_uses_planned_photoperiod_during_night_inspection_light(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Night inspection light must not switch climate target band or offset to daytime."""
    await hass.config.async_set_time_zone("UTC")
    # 02:00 UTC is night for early_veg (18h on starting 06:00 -> dark 00:00..06:00).
    freezer.move_to("2026-06-15T02:00:00+00:00")
    # Temp 23.0 C is above night_temp_c.high (22.0) but below day_temp_c.high (26.0).
    hass.states.async_set("sensor.insp_t", "23.0")
    hass.states.async_set("sensor.insp_h", "55.0")
    hass.states.async_set("light.insp_lamp", "off")
    hass.states.async_set("fan.insp_exh", "on", {"percentage": 40})

    entry = make_growbox_entry(
        name="Inspect Tent",
        temp_sensors=("sensor.insp_t",),
        humidity_sensors=("sensor.insp_h",),
        grow_light="light.insp_lamp",
        exhaust_fan="fan.insp_exh",
        genetics_type="photoperiod",
        initial_phase="early_veg",
        lights_on_time="06:00:00",
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = _coordinator(entry)
    clim_id = "climate.inspect_tent_climate"
    clim_entity = _get_climate_entity(hass, clim_id)

    # 1) Autopilot night inspection light: hvac_action compares canopy temp against night_temp_c.
    await coord.async_trigger_inspection_light(minutes=10.0)
    await hass.async_block_till_done()
    assert coord.data is not None
    assert coord.data.result.status is ControllerStatus.INSPECTION_LIGHT
    assert clim_entity.hvac_action is HVACAction.COOLING

    # 2) Standby night inspection light: result.is_lights_on becomes True, yet the climate entity
    #    must still display night_temp_c and write OPT_NIGHT_TEMP_OFFSET_C (never day!).
    await coord.async_set_operating_mode(OperatingMode.STANDBY)
    await hass.async_block_till_done()
    assert coord.data is not None
    assert coord.data.result.is_lights_on is True
    targets = coord.data.snapshot.targets
    assert targets.night_temp_c.high < targets.day_temp_c.high

    assert clim_entity.native_target_temperature_low == targets.night_temp_c.low
    assert clim_entity.native_target_temperature_high == targets.night_temp_c.high

    await clim_entity.async_set_temperature(temperature=targets.night_temp_c.midpoint + 1.0)
    assert entry.options.get(OPT_NIGHT_TEMP_OFFSET_C) == 1.0
    assert entry.options.get(OPT_DAY_TEMP_OFFSET_C, 0.0) == 0.0


async def test_recorder_hygiene_switch_snapshot_reuse_and_default_diagnostic_binary_sensors(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify _unrecorded_attributes, zero-rebuild switch attributes, and enabled diagnostic sensors."""
    assert KrautControlBinarySensor._unrecorded_attributes == frozenset({MATCH_ALL})
    assert KrautControlSubentryBinarySensor._unrecorded_attributes == frozenset({MATCH_ALL})
    assert KrautControlConfigSwitch._unrecorded_attributes == frozenset({MATCH_ALL})

    hass.states.async_set("sensor.rec_t", "24.0")
    hass.states.async_set("sensor.rec_h", "55.0")
    hass.states.async_set("sensor.rec_rt", "21.0")
    hass.states.async_set("sensor.rec_rh", "50.0")
    hass.states.async_set("fan.rec_exh", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("fan.rec_vent", "on", {"percentage": 30, "supported_features": 1})

    lung_sub = ConfigSubentryData(
        data={
            CONF_ROOM_NAME: "Quiet Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rec_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rec_rh"],
            CONF_ROOM_VENTILATION_ENTITY: "fan.rec_vent",
        },
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Quiet Room",
        unique_id="quiet_room_rec",
    )
    entry = make_growbox_entry(
        name="Hygiene Tent",
        temp_sensors=("sensor.rec_t",),
        humidity_sensors=("sensor.rec_h",),
        exhaust_fan="fan.rec_exh",
        operating_mode="advisor",
        options={CONF_QUIET_HOURS_ENABLED: True},
        subentries_data=(lung_sub,),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # All 4 automation-backing diagnostic binary sensors are enabled by default
    ent_reg = er.async_get(hass)
    for key in (
        "actuator_at_capacity",
        "action_hint_active",
        "phase_plan_due",
        "harvest_slot_open",
    ):
        eid = ent_reg.async_get_entity_id("binary_sensor", DOMAIN, f"{entry.entry_id}_{key}")
        assert eid is not None
        reg_entry = ent_reg.async_get(eid)
        assert reg_entry is not None
        assert reg_entry.disabled_by is None
        assert reg_entry.entity_category is EntityCategory.DIAGNOSTIC
        assert hass.states.get(eid) is not None

    # Switch extra_state_attributes reuses snapshot.config & snapshot.local_time without rebuilding
    coord = _coordinator(entry)
    quiet_desc = next(d for d in SWITCH_DESCRIPTIONS if d.key == "quiet_hours_enabled")
    room_desc = next(
        d for d in LUNG_ROOM_SWITCH_DESCRIPTIONS if d.key == "lung_room_quiet_hours_enabled"
    )
    tent_sw = KrautControlConfigSwitch(coord, quiet_desc)
    assert coord.lung_room_subentry is not None
    lung_sw = KrautControlConfigSwitch(coord, room_desc, subentry=coord.lung_room_subentry)

    build_calls = 0
    orig_build = coord.build_controller_config

    def _counting_build() -> ControllerConfig:
        nonlocal build_calls
        build_calls += 1
        return orig_build()

    monkeypatch.setattr(coord, "build_controller_config", _counting_build)

    attrs_tent = tent_sw.extra_state_attributes
    attrs_lung = lung_sw.extra_state_attributes
    assert attrs_tent is not None and "quiet_hours_start" in attrs_tent
    assert attrs_lung is not None and "quiet_hours_start" in attrs_lung
    assert build_calls == 0

    # Fallback when coordinator.data is None still works cleanly
    with monkeypatch.context() as mp:
        mp.setattr(coord, "data", None)
        assert tent_sw.extra_state_attributes is not None
        assert build_calls == 1


async def test_curing_jar_temperature_sensor_capability_gated_and_orphan_cleanup(
    hass: HomeAssistant,
) -> None:
    """Verify curing_jar_temperature is created only when linked, reads °C, and cleans up orphans."""
    hass.states.async_set("sensor.jar_t_tent", "21.0")
    hass.states.async_set("sensor.jar_h_tent", "58.0")
    hass.states.async_set("sensor.jar_a_rh", "62.0")
    hass.states.async_set("sensor.jar_b_rh", "61.5")
    hass.states.async_set("sensor.jar_b_temp", "68.0", {"unit_of_measurement": "°F"})

    jar_no_temp = ConfigSubentryData(
        data={
            CONF_CONTAINER_NAME: "Jar A",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_a_rh",
        },
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar A",
        unique_id="jar_a_uid",
    )
    jar_with_temp = ConfigSubentryData(
        data={
            CONF_CONTAINER_NAME: "Jar B",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_b_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_b_temp",
        },
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="Jar B",
        unique_id="jar_b_uid",
    )
    entry = make_growbox_entry(
        name="Curing Tent",
        temp_sensors=("sensor.jar_t_tent",),
        humidity_sensors=("sensor.jar_h_tent",),
        operating_mode="advisor",
        subentries_data=(jar_no_temp, jar_with_temp),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    subs_by_title = {sub.title: sub for sub in entry.subentries.values()}
    sub_a = subs_by_title["Jar A"]
    sub_b = subs_by_title["Jar B"]

    # Jar A has no temp sensor -> only humidity created
    assert (
        ent_reg.async_get_entity_id(
            "sensor", DOMAIN, f"{entry.entry_id}_{sub_a.subentry_id}_curing_jar_humidity"
        )
        is not None
    )
    assert (
        ent_reg.async_get_entity_id(
            "sensor", DOMAIN, f"{entry.entry_id}_{sub_a.subentry_id}_curing_jar_temperature"
        )
        is None
    )

    # Jar B has temp sensor -> temperature sensor created and normalized from °F to 20.0 °C
    jar_b_temp_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, f"{entry.entry_id}_{sub_b.subentry_id}_curing_jar_temperature"
    )
    assert jar_b_temp_eid is not None
    st_temp = require_state(hass, jar_b_temp_eid)
    assert float(st_temp.state) == pytest.approx(20.0)

    # Removing container_temp_sensor from Jar B triggers orphan cleanup cleanly
    hass.config_entries.async_update_subentry(
        entry,
        sub_b,
        data={
            CONF_CONTAINER_NAME: "Jar B",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_b_rh",
        },
    )
    await hass.async_block_till_done()
    assert (
        ent_reg.async_get_entity_id(
            "sensor", DOMAIN, f"{entry.entry_id}_{sub_b.subentry_id}_curing_jar_temperature"
        )
        is None
    )
    # Direct cleanup call returns 0 when already clean
    assert cleanup_orphaned_capability_entities(hass, entry, _coordinator(entry)) == 0
