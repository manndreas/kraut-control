"""Tests for the declarative Settings Hub catalog, admin WS API, and Settings dashboard tab (#26 Stage 1)."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, time
from types import MappingProxyType, SimpleNamespace
from typing import Any

import pytest
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_RECIPE_NAME,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MAX_EXHAUST_PCT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    LightsOnShiftState,
    LimitedActuatorSummary,
    LimitInfo,
)
from custom_components.kraut_control.frontend import (
    build_dashboard_config,
    build_section_config,
    build_settings_catalog_response,
    build_view_config,
)
from custom_components.kraut_control.frontend.const import (
    SETTINGS_VIEW_PATH,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
)
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.settings_catalog import (
    GLOBAL_GROUP_SPEC,
    GROWBOX_GROUP_SPECS,
    SETTING_DEFINITIONS,
)

from ._helpers import create_tent


class _FakeWsConn:
    """Minimal WS connection stub with configurable user admin flag."""

    def __init__(self, *, is_admin: bool | None) -> None:
        self.user = None if is_admin is None else SimpleNamespace(id="u1", is_admin=is_admin)
        self.results: list[tuple[int, Any]] = []
        self.messages: list[dict[str, Any]] = []
        self.subscriptions: dict[int, Any] = {}

    def send_result(self, msg_id: int, result: Any = None) -> None:
        self.results.append((msg_id, result))

    def send_message(self, msg: dict[str, Any]) -> None:
        self.messages.append(msg)


def test_settings_catalog_locale_coverage() -> None:
    """Every catalog definition and group key must exist in EN and DE settings_hub locales."""
    for lang in ("en", "de"):
        hub = t_section(lang, "settings_hub")
        assert GLOBAL_GROUP_SPEC.key in hub["groups"]
        for gspec in GROWBOX_GROUP_SPECS:
            assert gspec.key in hub["groups"]
        for defn in SETTING_DEFINITIONS:
            assert defn.key in hub["items"], f"Missing {defn.key} in {lang} settings_hub.items"
            assert defn.source in hub["sources"]
            assert defn.menu_key in hub["menus"]


async def test_settings_catalog_empty_minimal_and_progressive_disclosure(
    hass: HomeAssistant,
) -> None:
    """Empty HA returns found=False; minimal growbox collapses unconfigured optional groups."""
    empty_res = build_settings_catalog_response(hass, language="en")
    assert empty_res["found"] is False
    assert empty_res["growboxes"] == []

    # Minimal sensor-only growbox (no light, no exhaust, no circulation, no appliances, no subentries)
    minimal = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Settings",
        data={
            CONF_NAME: "Settings",
            CONF_TEMP_SENSORS: ["sensor.min_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.min_h"],
            CONF_INITIAL_PHASE: "drying",
            CONF_OPERATING_MODE: "advisor",
        },
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_SHOW_FIELD_GUIDE: False,
        },
    )
    hass.states.async_set("sensor.min_t", "19.5")
    hass.states.async_set("sensor.min_h", "58.0")
    minimal.add_to_hass(hass)
    assert await hass.config_entries.async_setup(minimal.entry_id)
    await hass.async_block_till_done()

    # Path reservation ensures a tent named "Settings" does not collide with the built-in tab
    dash = build_dashboard_config(hass)
    paths = [v["path"] for v in dash["views"]]
    assert SETTINGS_VIEW_PATH in paths
    assert paths.count(SETTINGS_VIEW_PATH) == 1

    # Single view & section strategies support "settings" (and unknown growbox fallback)
    settings_view = build_view_config(hass, view="settings", growbox="Settings", language="de")
    assert settings_view["path"] == SETTINGS_VIEW_PATH
    assert settings_view["sections"][0]["cards"][0]["scope"] == "growbox"
    assert settings_view["sections"][0]["cards"][0]["growbox"] == "Settings"

    missing_view = build_view_config(hass, view="settings", growbox="Missing", language="en")
    assert missing_view["sections"][0]["cards"][0]["type"] == "markdown"

    settings_sec = build_section_config(hass, section="settings", growbox="Settings", language="en")
    assert settings_sec["cards"][0]["type"] == "custom:kraut-control-settings-card"
    missing_sec = build_section_config(hass, section="settings", growbox="Missing", language="en")
    assert missing_sec["cards"][0]["type"] == "markdown"

    # Catalog reflects progressive disclosure
    cat = build_settings_catalog_response(hass, language="de", scope="invalid_scope_falls_back")
    assert cat["found"] is True
    assert cat["scope"] == "all"
    assert cat["global_group"] is not None
    global_by_key = {r["key"]: r for r in cat["global_group"]["rows"]}
    assert global_by_key["register_sidebar_dashboard"]["is_modified"] is True
    assert global_by_key["show_field_guide"]["is_modified"] is True
    assert global_by_key["ui_language"]["value_display"] == "Deutsch"

    assert len(cat["growboxes"]) == 1
    groups = {g["key"]: g for g in cat["growboxes"][0]["groups"]}
    for unconf in (
        "light_photoperiod",
        "exhaust",
        "circulation",
        "appliances",
        "quiet_hours",
        "lung_room",
        "irrigation",
        "curing",
        "device_wiring",
        "camera_export",
    ):
        assert groups[unconf]["configured"] is False
        assert groups[unconf]["rows"] == []
        assert groups[unconf].get("add_hint")

    for always_conf in ("sensors_placement", "climate_vpd", "auxiliary_safety"):
        assert groups[always_conf]["configured"] is True
        assert groups[always_conf]["rows"]

    # Global-only scope omits growboxes
    global_only = build_settings_catalog_response(hass, scope="global", language="en")
    assert global_only["global_group"] is not None
    assert global_only["growboxes"] == []

    # Single-group scope returns only that topic group
    climate_only = build_settings_catalog_response(hass, scope="climate_vpd", language="en")
    assert climate_only["global_group"] is None
    assert len(climate_only["growboxes"][0]["groups"]) == 1
    assert climate_only["growboxes"][0]["groups"][0]["key"] == "climate_vpd"


async def test_settings_catalog_full_setup_live_hints_and_multi_tent_global(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Full growbox + sibling tent verifies all 13 groups, live controls, and effective hints."""
    freezer.move_to(datetime(2026, 6, 15, 23, 0, tzinfo=dt_util.get_default_time_zone()))

    for eid, state, attrs in (
        ("sensor.full_t1", "25.0", {}),
        ("sensor.full_t2", "27.5", {}),
        ("sensor.full_h1", "55.0", {}),
        ("light.full_led", "on", {"brightness": 200, "supported_color_modes": ["brightness"]}),
        ("fan.full_exhaust", "on", {"percentage": 45, "supported_features": 1}),
        ("fan.full_circ", "on", {"percentage": 35, "supported_features": 1}),
        ("humidifier.full_hum", "off", {}),
        ("humidifier.full_dehum", "off", {}),
        ("switch.full_heater", "off", {}),
        ("switch.full_cooler", "off", {}),
        ("sensor.full_ir", "23.5", {}),
        ("binary_sensor.full_door", "off", {}),
        ("binary_sensor.full_leak", "off", {}),
        ("sensor.full_ppfd", "650", {}),
        ("sensor.full_co2", "500", {}),
        ("weather.full_out", "sunny", {"temperature": 22.0, "humidity": 50.0}),
        ("sensor.full_out_rh", "50.0", {}),
        ("sensor.full_power", "240.0", {}),
        ("sensor.full_hum_pw", "12.0", {}),
        ("sensor.full_dehum_pw", "180.0", {}),
        ("camera.full_cam", "streaming", {}),
        ("sensor.full_rt", "21.0", {}),
        ("sensor.full_rh", "48.0", {}),
        ("fan.full_hrv", "on", {"percentage": 30, "supported_features": 1}),
        ("fan.full_hrv_out", "on", {"percentage": 40, "supported_features": 1}),
        ("binary_sensor.full_win", "off", {}),
        ("valve.full_z1", "closed", {"supported_features": 0}),
        ("sensor.full_vwc", "42.0", {}),
        ("binary_sensor.full_tank", "off", {}),
        ("sensor.full_pump_pw", "0.0", {}),
        ("sensor.full_ec", "1.4", {}),
        ("sensor.full_ph", "6.0", {}),
        ("sensor.full_wt", "20.0", {}),
        ("sensor.full_jar_rh", "61.0", {}),
        ("sensor.full_jar_t", "19.5", {}),
        ("select.full_uis_mode", "On", {"options": ["On", "Off"]}),
        ("switch.full_plug", "on", {}),
        ("sensor.full_bind_pw", "120.0", {}),
    ):
        hass.states.async_set(eid, state, attrs)

    full_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Full Tent",
        data={
            CONF_NAME: "Full Tent",
            CONF_TEMP_SENSORS: ["sensor.full_t1", "sensor.full_t2"],
            CONF_HUMIDITY_SENSORS: ["sensor.full_h1"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_GROW_LIGHT: "light.full_led",
            CONF_LIGHTS_ON_TIME: "07:00:00",
            CONF_EXHAUST_FAN: "fan.full_exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.full_circ"],
            CONF_HUMIDIFIER: "humidifier.full_hum",
            CONF_DEHUMIDIFIER: "humidifier.full_dehum",
            CONF_HEATER: "switch.full_heater",
            CONF_COOLER: "switch.full_cooler",
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_FUSION_STRATEGY: "canopy_priority",
            CONF_SENSOR_PLACEMENTS: {"sensor.full_t2": "upper"},
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            CONF_MIN_DIM_PERCENT: 15.0,
            CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: 10.0,
            CONF_PROPAGATION_DOME_USED: True,
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
            CONF_QUIET_MAX_FAN_PCT: 40.0,
            CONF_QUIET_MAX_CIRCULATION_PCT: 30.0,
            OPT_MAX_EXHAUST_PCT: 80.0,
            OPT_LIGHT_INTENSITY_MODE: "ppfd_target",
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.full_ir",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.full_door",
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 20.0,
            CONF_LEAK_SENSOR: "binary_sensor.full_leak",
            CONF_PPFD_SENSOR: "sensor.full_ppfd",
            CONF_LUX_TO_PPFD_FACTOR: 0.02,
            CONF_NOMINAL_PPFD_UMOL: 900.0,
            CONF_CO2_SENSOR: "sensor.full_co2",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.full_out",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.full_out_rh",
            CONF_AI_TASK_ENTITY: "ai_task.grow_ai",
            CONF_POWER_SENSOR: "sensor.full_power",
            CONF_HUMIDIFIER_POWER_SENSOR: "sensor.full_hum_pw",
            CONF_DEHUMIDIFIER_POWER_SENSOR: "sensor.full_dehum_pw",
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.40,
            CONF_MANUAL_HOLD_MINUTES: 45,
            CONF_TENT_CAMERA: "camera.full_cam",
            CONF_CAMERA_VIEW: "live",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 2,
            CONF_CAMERA_TIMELAPSE_GIF: False,
            CONF_AUTO_EXPORT_ON_FINISH: True,
            CONF_AUTO_EXPORT_FORMAT: "json",
            CONF_REGISTER_SIDEBAR_DASHBOARD: True,
            CONF_SHOW_FIELD_GUIDE: True,
        },
        subentries_data=[
            {
                "subentry_id": "sub_lung_full",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Room",
                "unique_id": "shared_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Shared Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.full_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.full_rh"],
                        CONF_ROOM_VENTILATION_ENTITY: "fan.full_hrv",
                        CONF_ROOM_EXTRACT_FAN: "fan.full_hrv_out",
                        CONF_VENTILATION_RECOVERY_TYPE: "wrg",
                        CONF_VENTILATION_SUMMER_BYPASS: True,
                        CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
                        CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 15.0,
                        CONF_MAX_ROOM_RH_PCT: 60.0,
                        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True,
                        CONF_LUNG_ROOM_QUIET_HOURS_START: "21:00:00",
                        CONF_LUNG_ROOM_QUIET_HOURS_END: "07:00:00",
                        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 20.0,
                        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: True,
                        CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
                        CONF_STANDBY_BASELINE_PRESET: "low",
                        CONF_STANDBY_BASELINE_FAN_PCT: 30.0,
                        CONF_WINDOW_SENSORS: ["binary_sensor.full_win"],
                        CONF_WINDOW_OPEN_DELAY_SECONDS: 45.0,
                    }
                ),
            },
            {
                "subentry_id": "sub_irr_full",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Zone",
                "unique_id": "coco_zone",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Coco Zone",
                        CONF_IRRIGATION_ACTUATOR: "valve.full_z1",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.full_vwc",
                        CONF_CUSTOM_VWC_LOW_PCT: 38.0,
                        CONF_CUSTOM_VWC_HIGH_PCT: 56.0,
                        CONF_PULSE_SECONDS: 15,
                        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                        CONF_DAILY_MAX_SECONDS: 120,
                        CONF_INTERVAL_HOURS: 12,
                        CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.full_tank",
                        CONF_PUMP_POWER_SENSOR: "sensor.full_pump_pw",
                        CONF_EC_SENSOR: "sensor.full_ec",
                        CONF_PH_SENSOR: "sensor.full_ph",
                        CONF_WATER_TEMP_SENSOR: "sensor.full_wt",
                    }
                ),
            },
            {
                "subentry_id": "sub_jar_full",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Amber Jar",
                "unique_id": "amber_jar",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Amber Jar",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.full_jar_rh",
                        CONF_CONTAINER_TEMP_SENSOR: "sensor.full_jar_t",
                        CONF_BURP_ALERT_RH_PCT: 63.0,
                    }
                ),
            },
            {
                "subentry_id": "sub_recipe_full",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Hot Veg",
                "unique_id": "hot_veg",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Hot Veg",
                        CONF_BASE_PHASE: "early_veg",
                        CONF_DAY_TEMP_LOW_C: 24.0,
                        CONF_DAY_TEMP_HIGH_C: 28.0,
                        CONF_NIGHT_TEMP_LOW_C: 20.0,
                        CONF_NIGHT_TEMP_HIGH_C: 22.0,
                        CONF_TARGET_RH_LOW_PCT: 55.0,
                        CONF_TARGET_RH_HIGH_PCT: 72.0,
                    }
                ),
            },
            {
                "subentry_id": "sub_bind_full",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Lamp Plug",
                "unique_id": "lamp_plug",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_NAME: "Lamp Plug",
                        CONF_BINDING_CONTROL_ENTITY: "light.full_led",
                        CONF_BINDING_MODE_SELECT: "select.full_uis_mode",
                        CONF_BINDING_POWER_SWITCH: "switch.full_plug",
                        CONF_BINDING_POWER_SENSOR: "sensor.full_bind_pw",
                    }
                ),
            },
        ],
    )
    full_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(full_entry.entry_id)

    # Sibling tent sharing the same Lung Room + opposite sidebar option -> exercises global_mixed & shared room
    sibling = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Sibling Tent",
        data={
            CONF_NAME: "Sibling Tent",
            CONF_TEMP_SENSORS: ["sensor.full_t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.full_h1"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "autopilot",
        },
        options={CONF_REGISTER_SIDEBAR_DASHBOARD: False},
        subentries_data=[
            {
                "subentry_id": "sub_lung_sibling",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Room",
                "unique_id": "shared_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Shared Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.full_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.full_rh"],
                    }
                ),
            }
        ],
    )
    sibling.add_to_hass(hass)
    assert await hass.config_entries.async_setup(sibling.entry_id)
    await hass.async_block_till_done()

    # Inject active custom recipe, lights-on shift, and relevant limited_actuators on Full Tent
    coord = full_entry.runtime_data.coordinator
    coord.stored_state.custom_recipe_subentry_id = "sub_recipe_full"
    shift_state = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(7, 0),
        target_time=time(9, 0),
        max_minutes_per_day=30,
        step_direction=1,
        completed_steps=2,
        total_steps=6,
        next_step_at_utc=None,
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        lights_on_shift=shift_state,
    )
    assert coord.data is not None
    new_result = replace(
        coord.data.result,
        counters=replace(coord.data.result.counters, lights_on_shift=shift_state),
        limited_actuators=(
            LimitedActuatorSummary(
                role=ActuatorRole.EXHAUST_FAN,
                actuator_id="fan.full_exhaust",
                kind="user_max",
                unconstrained_pct=100.0,
                applied_pct=80.0,
                relevant=True,
                safety_purge_capped=True,
            ),
            LimitedActuatorSummary(
                role=ActuatorRole.CIRCULATION_FAN,
                actuator_id="fan.full_circ",
                kind="quiet_hours",
                unconstrained_pct=60.0,
                applied_pct=30.0,
                relevant=True,
            ),
            LimitedActuatorSummary(
                role=ActuatorRole.GROW_LIGHT,
                actuator_id="light.full_led",
                kind="light_max",
                unconstrained_pct=100.0,
                applied_pct=85.0,
                relevant=True,
            ),
        ),
    )
    coord.data = replace(
        coord.data,
        result=new_result,
        room_arbitration=SimpleNamespace(
            commands=(
                ActuatorCommand(
                    actuator_id="fan.full_hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=20.0,
                    reason_key="arbiter_quiet_hours_cap",
                    limit=LimitInfo(
                        kind="quiet_hours",
                        unconstrained_pct=70.0,
                        applied_pct=20.0,
                    ),
                ),
            )
        ),
    )

    cat = build_settings_catalog_response(hass, language="en", growbox="Full Tent")
    assert cat["found"] is True
    assert cat["selected_growbox"] == "Full Tent"
    assert cat["global_group"] is not None
    g_rows = {r["key"]: r for r in cat["global_group"]["rows"]}
    assert "Mixed" in g_rows["register_sidebar_dashboard"]["value_display"]
    assert g_rows["register_sidebar_dashboard"].get("effective_hint")
    assert g_rows["shared_lung_rooms"].get("effective_hint")

    box = cat["growboxes"][0]
    groups = {g["key"]: g for g in box["groups"]}
    assert all(g["configured"] for g in groups.values())

    all_rows = {r["key"]: r for g in box["groups"] for r in g["rows"]}
    assert all_rows["lights_on_time"].get("effective_hint")
    assert "07:00" in str(all_rows["lights_on_time"]["effective_hint"])
    assert all_rows["max_exhaust_speed"].get("effective_tone") == "warn"
    assert "80%" in str(all_rows["max_exhaust_speed"]["effective_hint"])
    assert all_rows["quiet_max_circulation_pct"].get("effective_tone") == "warn"
    assert all_rows["max_light_intensity"].get("effective_tone") == "warn"
    assert all_rows["lung_room_quiet_max_ventilation"].get("effective_tone") == "warn"
    assert all_rows["quiet_hours_enabled"].get("effective_tone") == "warn"  # 23:00 inside 22-07
    assert all_rows["day_leaf_temp_offset"].get("effective_hint")  # IR sensor overrides
    assert all_rows["sunrise_ramp_duration"]["entity_control"] is not None
    assert all_rows["sunrise_ramp_duration"]["entity_control"]["disabled_in_registry"] is True
    assert all_rows["light_intensity_mode"]["entity_control"] is not None
    assert len(all_rows["light_intensity_mode"]["entity_control"]["options"]) == 3
    assert all_rows["phase_recipe"].get("effective_tone") == "ok"
    assert all_rows["irrigation_zone_vwc"]["is_modified"] is True
    assert all_rows["irrigation_zone_vwc"].get("effective_hint")
    assert all_rows["lung_room_identity"].get("effective_hint")  # Shared across 2 growboxes
    assert all_rows["propagation_dome_used"]["is_modified"] is True
    assert "effective_hint" not in all_rows["carbon_filter_installed"]  # dome bypasses AKF cap

    # Also test lung_room_cap hint branch, AKF cap active (no dome), & armed quiet hours (daytime 12:00)
    hass.config_entries.async_update_entry(
        full_entry,
        options={**full_entry.options, CONF_PROPAGATION_DOME_USED: False},
    )
    await hass.async_block_till_done()
    coord = full_entry.runtime_data.coordinator
    assert coord.data is not None
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    coord.data = replace(
        coord.data,
        room_arbitration=SimpleNamespace(
            commands=(
                ActuatorCommand(
                    actuator_id="fan.full_hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=60.0,
                    reason_key="arbiter_room_ventilation_boost",
                    limit=LimitInfo(
                        kind="lung_room_cap",
                        unconstrained_pct=90.0,
                        applied_pct=60.0,
                    ),
                ),
            )
        ),
    )
    day_cat = build_settings_catalog_response(hass, language="en", growbox="Full Tent")
    day_rows = {r["key"]: r for g in day_cat["growboxes"][0]["groups"] for r in g["rows"]}
    assert day_rows["quiet_hours_enabled"].get("effective_tone") == "ok"  # armed, next at 22:00
    assert day_rows["lung_room_max_ventilation"].get("effective_tone") == "warn"
    assert day_rows["carbon_filter_installed"].get("effective_hint") is not None


async def test_settings_catalog_ws_enforces_require_admin(hass: HomeAssistant) -> None:
    """Both one-shot and subscription settings_catalog WS commands strictly require admin."""
    entry = await create_tent(hass, "Admin Tent", with_uis=True)
    ws_handlers = hass.data["websocket_api"]

    for ws_type in (WS_TYPE_SETTINGS_CATALOG, WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG):
        handler, schema = ws_handlers[ws_type]
        msg = schema({"id": 1, "type": ws_type, "language": "en", "scope": "all"})

        # Anonymous & non-admin connections are rejected with Unauthorized
        with pytest.raises(Unauthorized):
            handler(hass, _FakeWsConn(is_admin=None), msg)
        with pytest.raises(Unauthorized):
            handler(hass, _FakeWsConn(is_admin=False), msg)

        # Admin connection succeeds
        admin_conn = _FakeWsConn(is_admin=True)
        handler(hass, admin_conn, msg)
        assert len(admin_conn.results) == 1
        if ws_type == WS_TYPE_SETTINGS_CATALOG:
            payload = admin_conn.results[0][1]
            assert payload["found"] is True
            assert payload["growboxes"][0]["entry_id"] == entry.entry_id
        else:
            assert len(admin_conn.messages) == 1
            assert admin_conn.messages[0]["event"]["found"] is True
            admin_conn.subscriptions[1]()

    # Also verify growbox scope with explicit growbox omitted returns first growbox only
    gb_only = build_settings_catalog_response(hass, scope="growbox", language="en")
    assert gb_only["global_group"] is None
    assert len(gb_only["growboxes"]) == 1
    assert gb_only["growboxes"][0]["entry_id"] == entry.entry_id

    # Disabled registry entity check via entity_registry on a live switch
    from custom_components.kraut_control.identifiers import entity_unique_id

    ent_reg = er.async_get(hass)
    sw_uid = entity_unique_id(entry.entry_id, "quiet_hours_enabled")
    sw_eid = ent_reg.async_get_entity_id("switch", DOMAIN, sw_uid)
    assert sw_eid is not None
    ent_reg.async_update_entity(sw_eid, disabled_by=er.RegistryEntryDisabler.USER)
    dis_cat = build_settings_catalog_response(hass, growbox="Admin Tent", language="en")
    dis_rows = {r["key"]: r for g in dis_cat["growboxes"][0]["groups"] for r in g["rows"]}
    assert dis_rows["quiet_hours_enabled"]["entity_control"] is not None
    assert dis_rows["quiet_hours_enabled"]["entity_control"]["disabled_in_registry"] is True


async def test_settings_catalog_edge_branches_binary_hardware_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Cover binary hardware, multi-tent all-off global, non-relevant limits, and helper edges."""
    from custom_components.kraut_control.frontend.widgets.settings_hub import (
        _fmt_num_unit,
        _format_entity_list,
        _read_entity_id_list,
    )

    en_hub = t_section("en", "settings_hub")
    assert _read_entity_id_list("sensor.one") == ["sensor.one"]
    assert _read_entity_id_list(None) == []
    assert _fmt_num_unit(12.5, None, "en", decimals=1) == "12.5"
    assert _format_entity_list(hass, [], en_hub) == en_hub["values"]["not_set"]

    hass.states.async_set("sensor.bin_t", "23.0")
    hass.states.async_set("sensor.bin_h", "55.0")
    hass.states.async_set("switch.bin_light", "on")
    hass.states.async_set("switch.bin_exhaust", "on")
    hass.states.async_set("switch.bin_circ", "on")
    hass.states.async_set("valve.bin_z1", "closed", {"supported_features": 0})

    # Two entries both disabling global sidebar/field-guide + binary light/exhaust/circ + auto-export w/o camera
    b1 = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Binary Tent 1",
        data={
            CONF_NAME: "Binary Tent 1",
            CONF_TEMP_SENSORS: ["sensor.bin_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.bin_h"],
            CONF_GROW_LIGHT: "switch.bin_light",
            CONF_EXHAUST_FAN: "switch.bin_exhaust",
            CONF_CIRCULATION_FANS: ["switch.bin_circ"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_SHOW_FIELD_GUIDE: False,
            CONF_AUTO_EXPORT_ON_FINISH: True,
            OPT_LIGHT_INTENSITY_MODE: "ppfd_target",  # no PPFD sensor -> falls back safely
        },
        subentries_data=[
            {
                "subentry_id": "sub_irr_bin",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Interval Only",
                "unique_id": "interval_only",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Interval Only",
                        CONF_IRRIGATION_ACTUATOR: "valve.bin_z1",
                        CONF_SUBSTRATE_TYPE: "standard_soil",
                        CONF_IRRIGATION_MODE: "interval",
                    }
                ),
            }
        ],
    )
    b2 = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Binary Tent 2",
        data={
            CONF_NAME: "Binary Tent 2",
            CONF_TEMP_SENSORS: ["sensor.bin_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.bin_h"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "standby",
        },
        options={
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
            CONF_SHOW_FIELD_GUIDE: False,
        },
    )
    b1.add_to_hass(hass)
    assert await hass.config_entries.async_setup(b1.entry_id)
    b2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(b2.entry_id)
    await hass.async_block_till_done()

    # Exercise non-relevant limit, non-ventilation room command, and lung_room_cap min floor
    c1 = b1.runtime_data.coordinator
    assert c1.data is not None
    c1.data = replace(
        c1.data,
        result=replace(
            c1.data.result,
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="switch.bin_exhaust",
                    kind="user_max",
                    unconstrained_pct=100.0,
                    applied_pct=80.0,
                    relevant=False,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.HUMIDIFIER,
                    actuator_id="humidifier.none",
                    kind="user_max",
                    unconstrained_pct=100.0,
                    applied_pct=50.0,
                    relevant=True,
                ),
            ),
        ),
        room_arbitration=SimpleNamespace(
            commands=(
                ActuatorCommand(
                    actuator_id="humidifier.room",
                    role=ActuatorRole.HUMIDIFIER,
                    turn_on=True,
                    reason_key="arbiter_room_humidify",
                ),
                ActuatorCommand(
                    actuator_id="fan.room_hrv",
                    role=ActuatorRole.ROOM_VENTILATION,
                    turn_on=True,
                    level_pct=20.0,
                    reason_key="arbiter_room_ventilation_boost",
                    limit=LimitInfo(
                        kind="lung_room_cap",
                        unconstrained_pct=10.0,
                        applied_pct=20.0,
                    ),
                ),
            )
        ),
    )
    # Also exercise coord.data is None on sibling b2
    b2.runtime_data.coordinator.data = None

    cat = build_settings_catalog_response(hass, language="en")
    assert cat["found"] is True
    assert cat["global_group"] is not None
    g_rows = {r["key"]: r for r in cat["global_group"]["rows"]}
    assert g_rows["register_sidebar_dashboard"]["value_display"] == "Off"
    assert g_rows["register_sidebar_dashboard"]["is_modified"] is True

    b1_groups = {g["key"]: g for g in cat["growboxes"][0]["groups"]}
    # Binary light/exhaust/circ omit variable speed/dimmer sliders
    assert all(r["key"] != "max_light_intensity" for r in b1_groups["light_photoperiod"]["rows"])
    assert all(r["key"] != "max_exhaust_speed" for r in b1_groups["exhaust"]["rows"])
    assert all(r["key"] != "max_circulation_speed" for r in b1_groups["circulation"]["rows"])
    # Auto-export without camera still expands camera_export group
    assert b1_groups["camera_export"]["configured"] is True
    assert [r["key"] for r in b1_groups["camera_export"]["rows"]] == ["auto_export_on_finish"]
    # Interval-only irrigation omits VWC and reservoir rows
    irr_keys = [r["key"] for r in b1_groups["irrigation"]["rows"]]
    assert irr_keys == ["irrigation_zone_mode", "irrigation_zone_watchdogs"]

    # Also test light_intensity_mode fallback on a dimmable tent without PPFD sensor
    dim_entry = await create_tent(hass, "Dim Fallback Tent")
    hass.states.async_set(
        "light.led", "on", {"brightness": 255, "supported_color_modes": ["brightness"]}
    )
    hass.config_entries.async_update_entry(
        dim_entry,
        options={**dim_entry.options, OPT_LIGHT_INTENSITY_MODE: "ppfd_target"},
    )
    await hass.async_block_till_done()
    dim_cat = build_settings_catalog_response(hass, growbox="Dim Fallback Tent", language="en")
    dim_light = {
        r["key"]: r
        for g in dim_cat["growboxes"][0]["groups"]
        if g["key"] == "light_photoperiod"
        for r in g["rows"]
    }
    assert dim_light["light_intensity_mode"]["is_modified"] is False

    # And remove registry entries to verify entity_control is None when unregistered
    ent_reg = er.async_get(hass)
    for item in list(er.async_entries_for_config_entry(ent_reg, dim_entry.entry_id)):
        ent_reg.async_remove(item.entity_id)
    bare_cat = build_settings_catalog_response(hass, growbox="Dim Fallback Tent", language="en")
    bare_rows = {r["key"]: r for g in bare_cat["growboxes"][0]["groups"] for r in g["rows"]}
    assert bare_rows["day_temp_offset"].get("entity_control") is None
    assert bare_rows["inspection_dim_enabled"].get("entity_control") is None
