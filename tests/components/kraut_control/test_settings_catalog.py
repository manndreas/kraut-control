"""Tests for the declarative Settings Hub catalog, admin WS API, and Settings dashboard tab."""

from __future__ import annotations

import asyncio
import math
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, time
from types import MappingProxyType, SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.bindings import ENTITY_BINDING_DOMAINS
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
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_FUSION_STRATEGY,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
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
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_NOMINAL_PPFD_UMOL,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_LIGHT_INTENSITY_MODE,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator.config import update_entry_in_place
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    FusionStrategy,
    GrowthPhase,
    LightsOnShiftState,
    LimitInfo,
    OperatingMode,
    SubstrateType,
    VentilationRecoveryType,
    get_substrate_profile,
)
from custom_components.kraut_control.engine.models import LimitedActuatorSummary
from custom_components.kraut_control.frontend import (
    build_dashboard_config,
    build_section_config,
    build_settings_catalog_response,
    build_view_config,
)
from custom_components.kraut_control.frontend.const import (
    SETTINGS_VIEW_PATH,
    WS_TYPE_EXPORT_SETTINGS,
    WS_TYPE_IMPORT_SETTINGS,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
    WS_TYPE_UPDATE_SETTING,
)
from custom_components.kraut_control.frontend.subscriptions import (
    FRONTEND_TOPIC_CONFIG,
    FRONTEND_TOPIC_JOURNAL,
    FRONTEND_TOPIC_TICK,
    _WidgetSubscription,
    async_notify_frontend_update,
)
from custom_components.kraut_control.frontend.widgets.common import resolve_limit_setting_key
from custom_components.kraut_control.frontend.widgets.settings import (
    async_import_settings_action,
    async_update_setting_action,
    build_export_settings_response,
    format_entity_list,
    read_entity_id_list,
)
from custom_components.kraut_control.i18n import format_unit, t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.number import (
    LUNG_ROOM_NUMBER_DESCRIPTIONS,
    NUMBER_DESCRIPTIONS,
)
from custom_components.kraut_control.select import SELECT_DESCRIPTIONS
from custom_components.kraut_control.settings_catalog import (
    EXPORTABLE_SETTING_KEYS,
    GLOBAL_GROUP_SPEC,
    GROWBOX_GROUP_SPECS,
    SETTING_DEFINITIONS,
    SETTING_DEFINITIONS_BY_KEY,
    SETTING_DEFINITIONS_BY_OPTION_KEY,
    SETTINGS_EXPORT_SCHEMA_VERSION,
    TUNING_BOUNDS,
    VALID_GROUP_KEYS,
    SettingDefinition,
    SettingValidationError,
    SettingValueSpec,
    get_numeric_bounds,
    get_setting_spec,
    is_setting_equal,
    normalize_options_mapping,
    normalize_time_str,
    validate_setting_value,
)
from custom_components.kraut_control.settings_catalog.specs import _index_unique
from custom_components.kraut_control.settings_catalog.validation import _validate_numeric_value
from custom_components.kraut_control.switch import (
    LUNG_ROOM_SWITCH_DESCRIPTIONS,
    SWITCH_DESCRIPTIONS,
)

from ._helpers import FakeWsConnection, create_tent, make_growbox_entry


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

    # Climate helper appliances live in Reconfigure Step 3 (not Step 2 actuators)
    for appliance_key in ("humidifier", "dehumidifier", "heater", "cooler"):
        assert SETTING_DEFINITIONS_BY_KEY[appliance_key].menu_key == "reconfigure_climate"
    assert "Step 3" in t_section("en", "settings_hub")["menus"]["reconfigure_climate"]
    assert "Schritt 3" in t_section("de", "settings_hub")["menus"]["reconfigure_climate"]


async def test_settings_catalog_empty_minimal_and_progressive_disclosure(
    hass: HomeAssistant,
) -> None:
    """Empty HA returns found=False; minimal growbox collapses unconfigured optional groups."""
    empty_res = build_settings_catalog_response(hass, language="en")
    assert empty_res["found"] is False
    assert empty_res["growboxes"] == []

    # Minimal sensor-only growbox (no light, no exhaust, no circulation, no appliances, no subentries)
    minimal = make_growbox_entry(
        name="Settings",
        temp_sensors=("sensor.min_t",),
        humidity_sensors=("sensor.min_h",),
        initial_phase="drying",
        operating_mode="advisor",
        carbon_filter_installed=False,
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
    dash = build_dashboard_config(hass, include_settings=True)
    paths = [v["path"] for v in dash["views"]]
    assert SETTINGS_VIEW_PATH in paths
    assert paths.count(SETTINGS_VIEW_PATH) == 1
    assert SETTINGS_VIEW_PATH not in [v["path"] for v in build_dashboard_config(hass)["views"]]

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
    assert cat["lung_rooms_path"] is None
    assert cat["settings_path"] is None
    assert cat["growboxes"][0]["view_path"] is None
    assert cat["growboxes"][0]["devices_path"] is None
    assert cat["growboxes"][0]["journal_path"] is None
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
    ):
        assert groups[unconf]["configured"] is False
        assert groups[unconf]["rows"] == []
        assert groups[unconf].get("add_hint")

    for always_conf in ("sensors_placement", "climate_vpd", "auxiliary_safety", "camera_export"):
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


async def _setup_full_and_sibling_tents(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> tuple[MockConfigEntry, MockConfigEntry]:
    """Create Full Tent (all 13 groups) and Sibling Tent sharing a Lung Room."""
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

    full_entry = make_growbox_entry(
        name="Full Tent",
        temp_sensors=("sensor.full_t1", "sensor.full_t2"),
        humidity_sensors=("sensor.full_h1",),
        genetics_type="autoflower",
        initial_phase="early_veg",
        lights_on_time="07:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        device_bindings=[
            {"role": "grow_light", "control": "light.full_led"},
            {"role": "exhaust_fan", "control": "fan.full_exhaust"},
            {"role": "circulation_fan", "control": "fan.full_circ"},
            {
                "role": "humidifier",
                "control": "humidifier.full_hum",
                "power_sensor": "sensor.full_hum_pw",
            },
            {
                "role": "dehumidifier",
                "control": "humidifier.full_dehum",
                "power_sensor": "sensor.full_dehum_pw",
            },
            {"role": "heater", "control": "switch.full_heater"},
            {"role": "cooler", "control": "switch.full_cooler"},
        ],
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
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.40,
            CONF_MANUAL_HOLD_MINUTES: 45,
            CONF_TENT_CAMERAS: [{"entity_id": "camera.full_cam"}],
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
                        CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.HEAT_RECOVERY.value,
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
                        CONF_BASE_PHASE: "seedling",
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
    sibling = make_growbox_entry(
        name="Sibling Tent",
        temp_sensors=("sensor.full_t1",),
        humidity_sensors=("sensor.full_h1",),
        initial_phase="early_veg",
        operating_mode="autopilot",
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
    return full_entry, sibling


async def test_settings_catalog_full_setup_all_groups_and_live_hints(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Full growbox + sibling tent verifies all 13 groups, live controls, and effective hints."""
    full_entry, _sibling = await _setup_full_and_sibling_tents(hass, freezer)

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
    assert cat["lung_rooms_path"] == "/kraut-control/lung-rooms"
    assert cat["settings_path"] == "/kraut-control/settings"
    assert cat["growboxes"][0]["name"] == "Full Tent"
    assert cat["growboxes"][0]["view_path"] == "/kraut-control/full_tent"
    assert cat["growboxes"][0]["devices_path"] == "/kraut-control/full_tent-devices"
    assert cat["growboxes"][0]["journal_path"] == "/kraut-control/full_tent-journal"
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


async def test_settings_catalog_daytime_armed_quiet_hours_lung_cap_and_akf_hint(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify armed daytime quiet hours, lung_room_cap warn tone, and active AKF cap hint."""
    full_entry, _sibling = await _setup_full_and_sibling_tents(hass, freezer)

    hass.config_entries.async_update_entry(
        full_entry,
        options={**full_entry.options, CONF_PROPAGATION_DOME_USED: False},
    )
    await hass.async_block_till_done()
    coord = full_entry.runtime_data.coordinator
    assert coord.data is not None
    coord.stored_state.custom_recipe_subentry_id = "sub_recipe_full"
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
            handler(hass, FakeWsConnection(is_admin=None), msg)
        with pytest.raises(Unauthorized):
            handler(hass, FakeWsConnection(is_admin=False), msg)

        # Admin connection succeeds
        admin_conn = FakeWsConnection(is_admin=True)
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
    en_hub = t_section("en", "settings_hub")
    assert read_entity_id_list("sensor.one") == ["sensor.one"]
    assert read_entity_id_list(None) == []
    assert format_unit(12.5, None, "en", decimals=1) == "12.5"
    assert format_unit(55.0, "%", "en", decimals=0) == "55%"
    assert format_unit(55.0, "%", "de", decimals=0) == "55\u00a0%"
    assert format_entity_list(hass, [], en_hub) == en_hub["values"]["not_set"]

    hass.states.async_set("sensor.bin_t", "23.0")
    hass.states.async_set("sensor.bin_h", "55.0")
    hass.states.async_set("switch.bin_light", "on")
    hass.states.async_set("switch.bin_exhaust", "on")
    hass.states.async_set("switch.bin_circ", "on")
    hass.states.async_set("valve.bin_z1", "closed", {"supported_features": 0})

    # Two entries both disabling global sidebar/field-guide + binary light/exhaust/circ + auto-export w/o camera
    b1 = make_growbox_entry(
        name="Binary Tent 1",
        temp_sensors=("sensor.bin_t",),
        humidity_sensors=("sensor.bin_h",),
        grow_light="switch.bin_light",
        exhaust_fan="switch.bin_exhaust",
        circulation_fans=("switch.bin_circ",),
        initial_phase="early_veg",
        operating_mode="autopilot",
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
    b2 = make_growbox_entry(
        name="Binary Tent 2",
        temp_sensors=("sensor.bin_t",),
        humidity_sensors=("sensor.bin_h",),
        initial_phase="early_veg",
        operating_mode="standby",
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
    assert [r["key"] for r in b1_groups["camera_export"]["rows"]] == [
        "auto_export_on_finish",
        "auto_export_format",
    ]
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


def test_settings_catalog_single_source_of_truth_parity_and_validators() -> None:
    """Entity descriptions, options schemas, and catalog specs must never drift."""
    assert SETTING_DEFINITIONS_BY_KEY["day_temp_offset"].decimals == 1
    assert SETTING_DEFINITIONS_BY_KEY["fusion_strategy"].enum_section == "fusion_strategy"
    assert SETTING_DEFINITIONS_BY_KEY["auto_export_format"].enum_section == "export_format"

    normalized_opts = normalize_options_mapping(
        {CONF_MANUAL_HOLD_MINUTES: 30.0, "non_catalog_passthrough": "keep"}
    )
    assert normalized_opts[CONF_MANUAL_HOLD_MINUTES] == 30
    assert type(normalized_opts[CONF_MANUAL_HOLD_MINUTES]) is int
    assert normalized_opts["non_catalog_passthrough"] == "keep"

    for num_desc in (*NUMBER_DESCRIPTIONS, *LUNG_ROOM_NUMBER_DESCRIPTIONS):
        spec = get_setting_spec(num_desc.key)
        assert spec.option_key == num_desc.option_key
        assert spec.default == pytest.approx(num_desc.default_value)
        assert spec.min_value == pytest.approx(num_desc.native_min_value)
        assert spec.max_value == pytest.approx(num_desc.native_max_value)
        assert spec.step == pytest.approx(num_desc.native_step)

    for sw_desc in (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS):
        spec = get_setting_spec(sw_desc.key)
        assert spec.option_key == sw_desc.option_key
        assert spec.default is sw_desc.default_value

    for sel_desc in SELECT_DESCRIPTIONS:
        spec = get_setting_spec(sel_desc.key)
        assert spec.option_key == sel_desc.option_key
        assert str(spec.default) == sel_desc.default_value
        assert list(spec.options) == sel_desc.options

    # Entity-binding keys must NEVER appear in editable/exportable scalar catalogs
    binding_keys = set(ENTITY_BINDING_DOMAINS)
    scalar_keys = tuple(defn.key for defn in SETTING_DEFINITIONS if defn.value_spec is not None)
    for key in (*scalar_keys, *EXPORTABLE_SETTING_KEYS):
        val_spec = SETTING_DEFINITIONS_BY_KEY[key].value_spec
        assert val_spec is not None
        assert val_spec.option_key not in binding_keys

    # Value helpers & validator error paths
    assert get_numeric_bounds("day_temp_offset") == (-5.0, 5.0, 0.5)
    assert get_numeric_bounds("lux_to_ppfd_factor") == (0.005, 0.05, 0.001)
    with pytest.raises(KeyError):
        get_setting_spec("temp_sensors")
    with pytest.raises(KeyError):
        get_numeric_bounds("propagation_dome_used")

    assert normalize_time_str("22:30") == "22:30:00"
    assert normalize_time_str("07:15:45") == "07:15:45"
    with pytest.raises(SettingValidationError) as e_time_type:
        normalize_time_str(123)
    assert e_time_type.value.code == "invalid_time"
    with pytest.raises(SettingValidationError) as e_time_fmt:
        normalize_time_str("25:99")
    assert e_time_fmt.value.code == "invalid_time"

    assert validate_setting_value("propagation_dome_used", True) is True
    assert validate_setting_value("quiet_hours_start", "21:30") == "21:30:00"
    assert validate_setting_value("fusion_strategy", "worst_case") == "worst_case"
    assert validate_setting_value("camera_snapshots_per_day", "4") == 4
    assert validate_setting_value("camera_snapshots_per_day", 2.0) == 2
    assert validate_setting_value("camera_snapshots_per_day", 1) == 1
    assert validate_setting_value("tent_door_open_delay_seconds", 25.0) == 25
    assert validate_setting_value("lux_to_ppfd_factor", 0.0185) == pytest.approx(0.0185)

    for bad_key, bad_val, expected_code in (
        ("nonexistent_key", 1, "unknown_setting"),
        ("temp_sensors", ["sensor.a"], "not_editable"),
        ("propagation_dome_used", "yes", "invalid_type"),
        ("camera_snapshots_per_day", True, "invalid_type"),
        ("camera_snapshots_per_day", "bad", "invalid_option"),
        ("camera_snapshots_per_day", 99, "invalid_option"),
        ("fusion_strategy", "invalid_mode", "invalid_option"),
        ("quiet_max_fan_pct", True, "invalid_type"),
        ("quiet_max_fan_pct", float("nan"), "invalid_type"),
        ("quiet_max_fan_pct", 5.0, "out_of_range"),
        ("quiet_max_fan_pct", 150.0, "out_of_range"),
    ):
        with pytest.raises(SettingValidationError) as err:
            validate_setting_value(bad_key, bad_val)
        assert err.value.code == expected_code

    assert is_setting_equal(get_setting_spec("quiet_hours_start"), "22:00", "22:00:00") is True
    assert is_setting_equal(get_setting_spec("propagation_dome_used"), True, True) is True
    assert is_setting_equal(get_setting_spec("fusion_strategy"), "average", "average") is True
    assert is_setting_equal(get_setting_spec("quiet_max_fan_pct"), 50.0, 50) is True
    assert is_setting_equal(get_setting_spec("quiet_max_fan_pct"), "x", 50.0) is False


def test_settings_validation_boundary_and_type_invariants() -> None:
    """Validate strict ASCII time parsing, IEEE-754 bounds, huge ints, and typed equality."""
    # Time parsing trims ASCII horizontal space only and rejects Unicode digits & newlines
    assert normalize_time_str(" 22:30 ") == "22:30:00"
    assert normalize_time_str("\t07:15:45\t") == "07:15:45"
    for bad_time in (
        "0١:0٢",
        "١٢:٣٠",
        "1٢:3٤:5٦",
        "22:30\n",
        "22:30\r\n",
        "\n22:30",
        "22:30\u00a0",
        "24:00",
        "23:60",
        "23:59:60",
        "7:00",
        "",
        None,
        True,
    ):
        with pytest.raises(SettingValidationError) as err_t:
            normalize_time_str(bad_time)
        assert err_t.value.code == "invalid_time"

    # Numeric validation rejects bool/str/non-finite/overflowing ints and normalizes -0.0
    for bad_num in (
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        10**400,
        "50",
        "50.0",
        None,
    ):
        with pytest.raises(SettingValidationError) as err_num:
            validate_setting_value("quiet_max_fan_pct", bad_num)
        assert err_num.value.code == "invalid_type"

    neg_zero = validate_setting_value("day_temp_offset", -0.0)
    assert isinstance(neg_zero, float) and neg_zero == 0.0 and math.copysign(1.0, neg_zero) == 1.0
    tiny_neg = validate_setting_value("day_temp_offset", -0.001)
    assert isinstance(tiny_neg, float) and tiny_neg == 0.0 and math.copysign(1.0, tiny_neg) == 1.0

    # Values within 1e-9 epsilon snap to bounds; values past epsilon fail out_of_range
    near_min = validate_setting_value("min_exhaust_speed", -5e-10)
    assert isinstance(near_min, float) and near_min == 0.0 and math.copysign(1.0, near_min) == 1.0
    assert validate_setting_value("max_exhaust_speed", 100.0 + 5e-10) == 100.0
    near_max_int = validate_setting_value("tent_door_open_delay_seconds", 300.0 + 5e-10)
    assert near_max_int == 300 and type(near_max_int) is int
    assert validate_setting_value("vpd_offset", 0.1 + 0.05) == 0.15

    with pytest.raises(SettingValidationError) as err_low:
        validate_setting_value("min_exhaust_speed", -1e-8)
    assert err_low.value.code == "out_of_range"
    with pytest.raises(SettingValidationError) as err_high:
        validate_setting_value("max_exhaust_speed", 100.0 + 1e-8)
    assert err_high.value.code == "out_of_range"

    # Defensive unbounded/stepless path in _validate_numeric_value (bypassing __post_init__)
    stepless = SettingValueSpec.__new__(SettingValueSpec)
    for attr, val in (
        ("option_key", "custom_free"),
        ("value_type", "number"),
        ("default", 0.0),
        ("min_value", None),
        ("max_value", None),
        ("step", None),
    ):
        object.__setattr__(stepless, attr, val)
    assert _validate_numeric_value("custom_free", stepless, 12.3456789) == 12.3456789
    stepless_zero = _validate_numeric_value("custom_free", stepless, -0.0)
    assert (
        isinstance(stepless_zero, float)
        and stepless_zero == 0.0
        and math.copysign(1.0, stepless_zero) == 1.0
    )

    # Integer select validation handles leading zeros, -0.0, huge ints, and Unicode digits safely
    for raw_snap, expected_snap in ((0, 0), (-0.0, 0), ("00", 0), ("04", 4), (" 2 ", 2)):
        coerced = validate_setting_value("camera_snapshots_per_day", raw_snap)
        assert coerced == expected_snap and type(coerced) is int
    for bad_snap in (
        "²",
        "٢",
        "4\n",
        "1" * 5000,
        10**400,
        10**5000,
        2.5,
        float("nan"),
        float("inf"),
        None,
        "99",
    ):
        with pytest.raises(SettingValidationError) as err_snap:
            validate_setting_value("camera_snapshots_per_day", bad_snap)
        assert err_snap.value.code == "invalid_option"

    # String select normalizes StrEnum to plain str and rejects non-str including huge ints
    enum_val = validate_setting_value("fusion_strategy", FusionStrategy.WORST_CASE)
    assert enum_val == "worst_case" and type(enum_val) is str
    for bad_select in (123, True, None, 10**5000):
        with pytest.raises(SettingValidationError) as err_sel:
            validate_setting_value("fusion_strategy", bad_select)
        assert err_sel.value.code == "invalid_option"

    # is_setting_equal enforces strict types (no True == 1 / False == 0) and never raises
    num_spec = get_setting_spec("quiet_max_fan_pct")
    assert is_setting_equal(num_spec, True, 1) is False
    assert is_setting_equal(num_spec, False, 0) is False
    assert is_setting_equal(num_spec, False, 0.0) is False
    assert is_setting_equal(num_spec, -0.0, 0.0) is True
    assert is_setting_equal(num_spec, float("nan"), float("nan")) is False
    assert is_setting_equal(num_spec, float("inf"), float("inf")) is False
    assert is_setting_equal(num_spec, 10**400, 10**400) is False
    assert is_setting_equal(num_spec, 50.0, 50.0 + 5e-7) is True
    assert is_setting_equal(num_spec, 50.0, 50.0 + 5e-6) is False

    bool_spec = get_setting_spec("propagation_dome_used")
    assert is_setting_equal(bool_spec, True, False) is False
    assert is_setting_equal(bool_spec, 1, True) is False
    assert is_setting_equal(bool_spec, 0, False) is False
    assert is_setting_equal(bool_spec, "false", True) is False

    time_spec = get_setting_spec("quiet_hours_start")
    assert is_setting_equal(time_spec, "21:00", "22:00:00") is False
    assert is_setting_equal(time_spec, "bad", "22:00:00") is False
    assert is_setting_equal(time_spec, "22:00\n", "22:00:00") is False
    assert is_setting_equal(time_spec, "0١:0٢", "01:02:00") is False
    assert is_setting_equal(time_spec, 123, "22:00:00") is False

    snap_spec = get_setting_spec("camera_snapshots_per_day")
    assert is_setting_equal(snap_spec, "2", 2) is True
    assert is_setting_equal(snap_spec, 2.0, 2) is True
    assert is_setting_equal(snap_spec, "04", 4) is True
    assert is_setting_equal(snap_spec, -0.0, 0) is True
    assert is_setting_equal(snap_spec, True, 1) is False
    assert is_setting_equal(snap_spec, False, 0) is False
    assert is_setting_equal(snap_spec, 99, 99) is False
    assert is_setting_equal(snap_spec, 10**5000, 0) is False
    assert is_setting_equal(snap_spec, "²", 2) is False

    str_sel_spec = get_setting_spec("fusion_strategy")
    assert is_setting_equal(str_sel_spec, "average", "median") is False
    assert is_setting_equal(str_sel_spec, 123, "123") is False
    assert is_setting_equal(str_sel_spec, 10**5000, "average") is False

    # normalize_options_mapping coerces catalog entries, preserves unknown keys, fails closed
    frozen_in = MappingProxyType(
        {
            CONF_MANUAL_HOLD_MINUTES: 30.0,
            CONF_QUIET_HOURS_START: "21:30",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "4",
            OPT_DAY_TEMP_OFFSET_C: -0.0,
            "unknown_passthrough": {"keep": True},
        }
    )
    norm = normalize_options_mapping(frozen_in)
    assert norm[CONF_MANUAL_HOLD_MINUTES] == 30 and type(norm[CONF_MANUAL_HOLD_MINUTES]) is int
    assert norm[CONF_QUIET_HOURS_START] == "21:30:00"
    assert (
        norm[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 4
        and type(norm[CONF_CAMERA_SNAPSHOTS_PER_DAY]) is int
    )
    day_off = norm[OPT_DAY_TEMP_OFFSET_C]
    assert isinstance(day_off, float) and day_off == 0.0 and math.copysign(1.0, day_off) == 1.0
    assert norm["unknown_passthrough"] == {"keep": True}

    with pytest.raises(SettingValidationError) as err_corrupt_type:
        normalize_options_mapping({CONF_MANUAL_HOLD_MINUTES: True})
    assert err_corrupt_type.value.code == "invalid_type"
    with pytest.raises(SettingValidationError) as err_corrupt_range:
        normalize_options_mapping({CONF_QUIET_MAX_FAN_PCT: 999.0})
    assert err_corrupt_range.value.code == "out_of_range"


async def test_settings_hub_admin_ws_update_setting_and_permissions(
    hass: HomeAssistant,
) -> None:
    """update_setting enforces admin auth, validates types/preconditions, and handles global/reload."""
    entry1 = await create_tent(hass, "Edit Box A")
    entry2 = await create_tent(hass, "Edit Box B")

    upd_handler, upd_schema = hass.data["websocket_api"][WS_TYPE_UPDATE_SETTING]
    exp_handler, exp_schema = hass.data["websocket_api"][WS_TYPE_EXPORT_SETTINGS]
    imp_handler, imp_schema = hass.data["websocket_api"][WS_TYPE_IMPORT_SETTINGS]

    # Non-admin & anonymous users rejected on all 3 new commands
    for is_admin in (False, None):
        conn = FakeWsConnection(is_admin=is_admin)
        with pytest.raises(Unauthorized):
            upd_handler(
                hass,
                conn,
                upd_schema({"id": 1, "type": WS_TYPE_UPDATE_SETTING, "key": "fusion_strategy"}),
            )
        with pytest.raises(Unauthorized):
            exp_handler(hass, conn, exp_schema({"id": 2, "type": WS_TYPE_EXPORT_SETTINGS}))
        with pytest.raises(Unauthorized):
            imp_handler(
                hass,
                conn,
                imp_schema({"id": 3, "type": WS_TYPE_IMPORT_SETTINGS, "settings": {}}),
            )

    admin = FakeWsConnection(is_admin=True)

    # 1. Global setting updates all loaded growboxes in-place without reload
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 10,
                "type": WS_TYPE_UPDATE_SETTING,
                "key": "show_field_guide",
                "value": False,
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.results[-1][1] == {
        "ok": True,
        "entry_id": "global",
        "key": "show_field_guide",
        "value": False,
        "reloaded": False,
    }
    assert entry1.options[CONF_SHOW_FIELD_GUIDE] is False
    assert entry2.options[CONF_SHOW_FIELD_GUIDE] is False

    # 2. Growbox scalar option updates (time, select, number, int, unset_on_default reset)
    for idx, (k, val) in enumerate(
        (
            ("quiet_hours_start", "21:30"),
            ("fusion_strategy", "worst_case"),
            ("electricity_price_per_kwh", 0.42),
            ("tent_door_open_delay_seconds", 25),
            ("nominal_ppfd_umol", 950.0),
            ("auto_export_on_finish", True),
            ("auto_export_format", "json"),
            ("day_temp_offset", 1.5),
        ),
        start=20,
    ):
        upd_handler(
            hass,
            admin,
            upd_schema(
                {
                    "id": idx,
                    "type": WS_TYPE_UPDATE_SETTING,
                    "entry_id": entry1.entry_id,
                    "key": k,
                    "value": val,
                }
            ),
        )
        await hass.async_block_till_done()
        assert admin.results[-1][1]["ok"] is True
        assert admin.results[-1][1]["reloaded"] is False

    assert entry1.options[CONF_QUIET_HOURS_START] == "21:30:00"
    assert entry1.options[CONF_FUSION_STRATEGY] == "worst_case"
    assert entry1.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.42)
    assert entry1.options[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 25
    assert entry1.options[CONF_NOMINAL_PPFD_UMOL] == pytest.approx(950.0)
    assert entry1.options[CONF_AUTO_EXPORT_FORMAT] == "json"

    # Reset nominal_ppfd_umol pops it from entry.options (unset_on_default)
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 30,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": entry1.entry_id,
                "key": "nominal_ppfd_umol",
                "reset": True,
            }
        ),
    )
    await hass.async_block_till_done()
    assert CONF_NOMINAL_PPFD_UMOL not in entry1.options

    # 3. Preconditions: snapshots without camera & ppfd_target without PPFD sensor rejected
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 31,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": entry1.entry_id,
                "key": "camera_snapshots_per_day",
                "value": "4",
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.errors[-1][1] == "camera_required_for_snapshots"

    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 32,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": entry1.entry_id,
                "key": "light_intensity_mode",
                "value": "ppfd_target",
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.errors[-1][1] == "ppfd_sensor_required"

    # Lung-room setting without lung room configured rejected
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 33,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": entry1.entry_id,
                "key": "lung_room_max_rh",
                "value": 58.0,
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.errors[-1][1] == "lung_room_not_configured"

    # Missing key / unknown setting / missing growbox
    upd_handler(
        hass,
        admin,
        upd_schema({"id": 34, "type": WS_TYPE_UPDATE_SETTING, "key": "   "}),
    )
    await hass.async_block_till_done()
    assert admin.errors[-1][1] == "unknown_setting"

    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 35,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": "nonexistent_id",
                "key": "fusion_strategy",
                "value": "average",
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.errors[-1][1] == "growbox_not_found"

    # 4. Reload-required setting (manual_hold_minutes) reports reloaded=True
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 36,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": entry1.entry_id,
                "key": "manual_hold_minutes",
                "value": 60,
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.results[-1][1]["ok"] is True
    assert admin.results[-1][1]["reloaded"] is True
    assert entry1.options[CONF_MANUAL_HOLD_MINUTES] == 60


async def test_settings_hub_export_and_import_ws_preview_and_apply(
    hass: HomeAssistant,
) -> None:
    """export_settings excludes entity IDs; import_settings previews diffs and applies atomically."""
    entry = await create_tent(hass, "Portable Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_TENT_CAMERAS: [{"entity_id": "camera.secret_tent"}],
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.45,
            CONF_QUIET_HOURS_START: "21:00:00",
        },
    )
    await hass.async_block_till_done()

    exp_handler, exp_schema = hass.data["websocket_api"][WS_TYPE_EXPORT_SETTINGS]
    imp_handler, imp_schema = hass.data["websocket_api"][WS_TYPE_IMPORT_SETTINGS]
    admin = FakeWsConnection(is_admin=True)

    # 1. Export pure scalar settings (strictly zero entity IDs)
    exp_handler(
        hass,
        admin,
        exp_schema({"id": 1, "type": WS_TYPE_EXPORT_SETTINGS, "growbox": "Portable Tent"}),
    )
    export_payload = admin.results[-1][1]
    assert export_payload["schema_version"] == SETTINGS_EXPORT_SCHEMA_VERSION
    assert export_payload["growbox"] == "Portable Tent"
    assert export_payload["diff"]["electricity_price_per_kwh"] == pytest.approx(0.45)
    assert export_payload["diff"]["quiet_hours_start"] == "21:00"
    assert "tent_camera" not in export_payload["all_settings"]
    assert "temp_sensors" not in export_payload["all_settings"]
    assert "camera.secret_tent" not in str(export_payload)

    # Not-found export returns error
    exp_handler(
        hass,
        admin,
        exp_schema({"id": 2, "type": WS_TYPE_EXPORT_SETTINGS, "entry_id": "missing"}),
    )
    assert admin.errors[-1][1] == "growbox_not_found"

    # 2. Import dry_run=True previews diff, skips entity/global/unknown keys, reports invalid keys
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 3,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "dry_run": True,
                "language": "de",
                "settings": {
                    "diff": {
                        "electricity_price_per_kwh": 0.32,
                        "fusion_strategy": "canopy_priority",
                        "tent_camera": "camera.attacker",
                        "register_sidebar_dashboard": False,
                        "unknown_field": 123,
                        "quiet_max_fan_pct": 999,
                    }
                },
            }
        ),
    )
    await hass.async_block_till_done()
    preview = admin.results[-1][1]
    assert preview["ok"] is False
    assert preview["dry_run"] is True
    assert preview["applied_count"] == 0
    assert set(preview["skipped_keys"]) == {
        "tent_camera",
        "register_sidebar_dashboard",
        "unknown_field",
    }
    assert preview["invalid_keys"] == {"quiet_max_fan_pct": "out_of_range"}
    assert preview["has_mid_run_risky"] is True
    assert preview["requires_reload"] is False
    assert {c["key"] for c in preview["changes"]} == {
        "electricity_price_per_kwh",
        "fusion_strategy",
    }
    # Dry-run never mutates options
    assert entry.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.45)

    # 3. Apply valid import in-place (envelope with all_settings)
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 4,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "dry_run": False,
                "settings": {
                    "all_settings": {
                        "electricity_price_per_kwh": 0.32,
                        "fusion_strategy": "canopy_priority",
                        "camera_snapshots_per_day": 4,
                        "propagation_dome_used": True,
                    }
                },
            }
        ),
    )
    await hass.async_block_till_done()
    applied = admin.results[-1][1]
    assert applied["ok"] is True
    assert applied["applied_count"] == 4
    assert applied["requires_reload"] is False
    assert entry.options[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.32)
    assert entry.options[CONF_FUSION_STRATEGY] == "canopy_priority"
    assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 4
    assert entry.options[CONF_PROPAGATION_DOME_USED] is True

    # 4. Apply valid import that triggers reload (manual_hold_minutes)
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 5,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "dry_run": False,
                "settings": {"manual_hold_minutes": 90},
            }
        ),
    )
    await hass.async_block_till_done()
    reloaded_res = admin.results[-1][1]
    assert reloaded_res["ok"] is True
    assert reloaded_res["applied_count"] == 1
    assert reloaded_res["requires_reload"] is True
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 90


async def test_settings_hub_import_edge_formats_and_ws_update_setting_lung_room(
    hass: HomeAssistant,
) -> None:
    """Verify import formatting/unset_on_default edges and update_setting for Lung Room & errors."""
    entry = await create_tent(hass, "Edge Format Tent")
    imp_handler, imp_schema = hass.data["websocket_api"][WS_TYPE_IMPORT_SETTINGS]
    admin = FakeWsConnection(is_admin=True)

    # 1. Import error on missing growbox & additional edge branches (time/unit formatting, unset_on_default)
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 6,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": "missing",
                "settings": {"fusion_strategy": "average"},
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.errors[-1][1] == "growbox_not_found"

    # Exercise formatting for time, percentage, unitless lux factor, snapshots, and unset_on_default in import
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 4,
            CONF_QUIET_HOURS_START: "bad-time-fallback",
            CONF_NOMINAL_PPFD_UMOL: 950.0,
        },
    )
    await hass.async_block_till_done()
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 7,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "dry_run": False,
                "settings": {
                    "quiet_hours_start": "21:15",
                    "quiet_max_fan_pct": 35.0,
                    "lux_to_ppfd_factor": 0.021,
                    "camera_snapshots_per_day": 0,
                    "nominal_ppfd_umol": DEFAULT_NOMINAL_PPFD_UMOL,
                    "tent_door_open_delay_seconds": 25,
                },
            }
        ),
    )
    await hass.async_block_till_done()
    edge_applied = admin.results[-1][1]
    assert edge_applied["ok"] is True
    assert edge_applied["applied_count"] == 6
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options

    # Calling update_setting with same value (no-op) + unknown/not_editable + lung-room update
    upd_handler, upd_schema = hass.data["websocket_api"][WS_TYPE_UPDATE_SETTING]
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 8,
                "type": WS_TYPE_UPDATE_SETTING,
                "key": "show_field_guide",
                "value": True,
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.results[-1][1]["ok"] is True

    for err_id, bad_k in ((9, "does_not_exist"), (10, "temp_sensors")):
        upd_handler(
            hass,
            admin,
            upd_schema(
                {
                    "id": err_id,
                    "type": WS_TYPE_UPDATE_SETTING,
                    "entry_id": entry.entry_id,
                    "key": bad_k,
                    "value": "x",
                }
            ),
        )
        await hass.async_block_till_done()
    assert admin.errors[-2][1] == "unknown_setting"
    assert admin.errors[-1][1] == "not_editable"

    # Lung-room scalar update_setting via WS (both number and bool)
    lr_entry = make_growbox_entry(
        name="LR Update Tent",
        temp_sensors=("sensor.lr_t",),
        humidity_sensors=("sensor.lr_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_id": "sub_lr_upd",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "LR Room",
                "unique_id": "lr_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "LR Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.lr_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                    }
                ),
            }
        ],
    )
    for sid, st in (
        ("sensor.lr_t", "24.0"),
        ("sensor.lr_h", "55.0"),
        ("sensor.lr_rt", "21.0"),
        ("sensor.lr_rh", "50.0"),
    ):
        hass.states.async_set(sid, st)
    lr_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(lr_entry.entry_id)
    await hass.async_block_till_done()

    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 11,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": lr_entry.entry_id,
                "key": "lung_room_max_rh",
                "value": 58.0,
            }
        ),
    )
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 12,
                "type": WS_TYPE_UPDATE_SETTING,
                "entry_id": lr_entry.entry_id,
                "key": "lung_room_quiet_hours_enabled",
                "value": True,
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.results[-1][1]["ok"] is True
    assert lr_entry.subentries["sub_lr_upd"].data[CONF_MAX_ROOM_RH_PCT] == pytest.approx(58.0)
    assert lr_entry.subentries["sub_lr_upd"].data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True

    # Global setting when no growbox is loaded returns growbox_not_found
    for loaded_e in list(hass.config_entries.async_entries(DOMAIN)):
        await hass.config_entries.async_unload(loaded_e.entry_id)
    upd_handler(
        hass,
        admin,
        upd_schema(
            {
                "id": 13,
                "type": WS_TYPE_UPDATE_SETTING,
                "key": "show_field_guide",
                "value": False,
            }
        ),
    )
    await hass.async_block_till_done()
    assert admin.errors[-1][1] == "growbox_not_found"


async def test_settings_hub_multi_camera_row_display(hass: HomeAssistant) -> None:
    """Settings Hub tent_camera row summarizes multi-camera labels & count in EN/DE."""
    hass.states.async_set("sensor.mc_t", "24.0")
    hass.states.async_set("sensor.mc_h", "55.0")
    hass.states.async_set("camera.mc_top", "idle")
    hass.states.async_set("image.mc_side", "2026-06-15T12:00:00+00:00")
    entry = make_growbox_entry(
        entry_id="01KRAUTSETTINGSMCAM0001",
        unique_id="settings_multicam",
        name="MultiCam Box",
        temp_sensors=("sensor.mc_t",),
        humidity_sensors=("sensor.mc_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.mc_top", "label": "Top View"},
                {"entity_id": "image.mc_side", "label": "Side Canopy"},
            ],
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    en_payload = build_settings_catalog_response(hass, language="en")
    de_payload = build_settings_catalog_response(hass, language="de")
    en_cam_group = next(
        g for g in en_payload["growboxes"][0]["groups"] if g["key"] == "camera_export"
    )
    de_cam_group = next(
        g for g in de_payload["growboxes"][0]["groups"] if g["key"] == "camera_export"
    )
    en_row = next(r for r in en_cam_group["rows"] if r["key"] == "tent_camera")
    de_row = next(r for r in de_cam_group["rows"] if r["key"] == "tent_camera")
    assert en_row["value_display"] == "2 cameras · Top View, Side Canopy"
    assert de_row["value_display"] == "2 Kameras · Top View, Side Canopy"
    assert "image.mc_side" in en_row["keywords"]
    assert "camera.mc_top" in en_row["keywords"]


async def _drain_loop(hass: HomeAssistant) -> None:
    """Yield across scheduled next-turn timers and background tasks without wall-clock sleeps."""
    for _ in range(3):
        await asyncio.sleep(0)
        await hass.async_block_till_done(wait_background_tasks=True)


async def test_subscription_scoping_startup_entry_id_and_exception_rerun_recovery(
    hass: HomeAssistant,
) -> None:
    """Subscriptions resolve target entry_id up front, scope settings_catalog, and recover on error."""
    box_a = await create_tent(hass, "Scope Box A")
    box_b = await create_tent(hass, "Scope Box B")

    with patch(
        "custom_components.kraut_control.frontend.subscriptions._COALESCE_DELAY_SECONDS",
        0.0,
    ):
        # 1. Settings catalog WS subscription ignores tick/journal and scopes growbox config updates.
        handler, schema = hass.data["websocket_api"][WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG]
        conn_a = FakeWsConnection(is_admin=True)
        handler(
            hass,
            conn_a,
            schema(
                {
                    "id": 101,
                    "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
                    "scope": "growbox",
                    "growbox": "Scope Box A",
                    "language": "en",
                }
            ),
        )
        assert len(conn_a.messages) == 1

        # Tick, journal, and sibling-box config signals must NOT trigger a rebuild for Box A.
        async_notify_frontend_update(hass, entry_id=box_a.entry_id, topic=FRONTEND_TOPIC_TICK)
        async_notify_frontend_update(hass, entry_id=box_a.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
        async_notify_frontend_update(hass, entry_id=box_b.entry_id, topic=FRONTEND_TOPIC_CONFIG)
        await _drain_loop(hass)
        assert len(conn_a.messages) == 1

        # Config update for Box A triggers an updated push when payload changes.
        hass.config_entries.async_update_entry(
            box_a,
            options={**box_a.options, CONF_FUSION_STRATEGY: "worst_case"},
        )
        async_notify_frontend_update(hass, entry_id=box_a.entry_id, topic=FRONTEND_TOPIC_CONFIG)
        await conn_a.wait_for_messages(2)
        await _drain_loop(hass)
        assert len(conn_a.messages) == 2

        # Global scope="all" ignores tick/journal and reacts to any box config change.
        conn_all = FakeWsConnection(is_admin=True)
        handler(
            hass,
            conn_all,
            schema(
                {
                    "id": 102,
                    "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
                    "scope": "all",
                    "language": "en",
                }
            ),
        )
        assert len(conn_all.messages) == 1
        async_notify_frontend_update(hass, entry_id=box_b.entry_id, topic=FRONTEND_TOPIC_TICK)
        async_notify_frontend_update(hass, entry_id=box_b.entry_id, topic=FRONTEND_TOPIC_JOURNAL)
        await _drain_loop(hass)
        assert len(conn_all.messages) == 1
        hass.config_entries.async_update_entry(
            box_b,
            options={**box_b.options, CONF_FUSION_STRATEGY: "canopy_priority"},
        )
        async_notify_frontend_update(hass, entry_id=box_b.entry_id, topic=FRONTEND_TOPIC_CONFIG)
        await conn_all.wait_for_messages(2)
        await _drain_loop(hass)
        assert len(conn_all.messages) == 2

        # Implicit scope="growbox" (without growbox name) scopes to first loaded growbox.
        conn_implicit = FakeWsConnection(is_admin=True)
        handler(
            hass,
            conn_implicit,
            schema(
                {
                    "id": 103,
                    "type": WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
                    "scope": "growbox",
                    "language": "en",
                }
            ),
        )
        assert len(conn_implicit.messages) == 1
        conn_a.subscriptions[101]()
        conn_all.subscriptions[102]()
        conn_implicit.subscriptions[103]()

        # 2. _WidgetSubscription pre-populates target_entry_id before startup and recovers
        # after an exception when a rerun was requested mid-flight.
        first_started = asyncio.Event()
        release_first = asyncio.Event()
        call_count = 0

        async def _flaky_builder() -> dict[str, object]:
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                first_started.set()
                await release_first.wait()
                raise RuntimeError("transient build failure")
            return {"found": True, "entry_id": box_a.entry_id, "step": call_count}

        async_conn = FakeWsConnection(is_admin=True)
        sub = _WidgetSubscription(
            hass,
            cast(websocket_api.ActiveConnection, async_conn),
            msg_id=201,
            async_build_payload=_flaky_builder,
            topics=frozenset({FRONTEND_TOPIC_CONFIG}),
            resolve_target_entry_id=lambda: box_a.entry_id,
        )
        sub.start()
        await asyncio.wait_for(first_started.wait(), timeout=2.0)
        # Target entry_id is already set before the first push completes, so box_b is filtered out.
        async_notify_frontend_update(hass, entry_id=box_b.entry_id, topic=FRONTEND_TOPIC_CONFIG)
        for _ in range(3):
            await asyncio.sleep(0)
        assert sub._pending_handle is None
        assert sub._rerun_requested is False
        # Matching box_a queues a rerun while call 1 is still in flight; call 1 then raises.
        flushed = asyncio.Event()
        orig_flush = sub._flush

        def _on_flush() -> None:
            orig_flush()
            flushed.set()

        with patch.object(sub, "_flush", side_effect=_on_flush):
            async_notify_frontend_update(hass, entry_id=box_a.entry_id, topic=FRONTEND_TOPIC_CONFIG)
            await asyncio.wait_for(flushed.wait(), timeout=2.0)
        assert sub._rerun_requested is True
        release_first.set()
        await async_conn.wait_for_messages(1)
        await _drain_loop(hass)

        assert call_count == 2
        assert len(async_conn.messages) == 1
        assert async_conn.messages[0]["event"]["step"] == 2
        async_conn.subscriptions[201]()


async def test_settings_import_coupled_min_max_validation_and_reload_unset_on_default(
    hass: HomeAssistant,
) -> None:
    """Import rejects contradictory min > max pairs and reload-required unset_on_default unsets."""
    entry = await create_tent(hass, "Coupled Bounds Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            OPT_MIN_EXHAUST_PCT: 20.0,
            OPT_MAX_EXHAUST_PCT: 50.0,
            OPT_MIN_CIRCULATION_PCT: 30.0,
            OPT_MAX_CIRCULATION_PCT: 60.0,
        },
    )
    await hass.async_block_till_done()

    imp_handler, imp_schema = hass.data["websocket_api"][WS_TYPE_IMPORT_SETTINGS]
    admin = FakeWsConnection(is_admin=True)

    # 1. Paired contradictory min > max (exhaust & circulation) rejected in dry-run and apply.
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 1,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "dry_run": True,
                "settings": {
                    "min_exhaust_speed": 80.0,
                    "max_exhaust_speed": 40.0,
                    "min_circulation_speed": 70.0,
                    "max_circulation_speed": 30.0,
                },
            }
        ),
    )
    await hass.async_block_till_done()
    paired = admin.results[-1][1]
    assert paired["ok"] is False
    assert paired["changes"] == []
    assert paired["invalid_keys"] == {
        "min_exhaust_speed": "min_exceeds_max",
        "max_exhaust_speed": "min_exceeds_max",
        "min_circulation_speed": "min_exceeds_max",
        "max_circulation_speed": "min_exceeds_max",
    }

    # 2. Single-sided import exceeding existing stored partner is also rejected cleanly,
    # while unchanged values and already-invalid keys skip coupled comparison cleanly.
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 2,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "dry_run": False,
                "settings": {
                    "min_exhaust_speed": 75.0,
                    "max_circulation_speed": 15.0,
                    "fusion_strategy": "average",
                },
            }
        ),
    )
    await hass.async_block_till_done()
    single = admin.results[-1][1]
    assert single["ok"] is False
    assert single["applied_count"] == 0
    assert single["invalid_keys"] == {
        "min_exhaust_speed": "min_exceeds_max",
        "max_circulation_speed": "min_exceeds_max",
    }
    assert entry.options[OPT_MIN_EXHAUST_PCT] == pytest.approx(20.0)
    assert entry.options[OPT_MAX_CIRCULATION_PCT] == pytest.approx(60.0)

    # Out-of-range value on one side keeps its original validation code without overwriting.
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 21,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "dry_run": True,
                "settings": {
                    "min_exhaust_speed": 999.0,
                    "max_exhaust_speed": 45.0,
                },
            }
        ),
    )
    await hass.async_block_till_done()
    oor_res = admin.results[-1][1]
    assert oor_res["invalid_keys"] == {"min_exhaust_speed": "out_of_range"}

    # 3. Valid shifted range (new min > old max, new max >= new min) applies cleanly without clamping.
    imp_handler(
        hass,
        admin,
        imp_schema(
            {
                "id": 3,
                "type": WS_TYPE_IMPORT_SETTINGS,
                "entry_id": entry.entry_id,
                "dry_run": False,
                "settings": {
                    "min_exhaust_speed": 60.0,
                    "max_exhaust_speed": 90.0,
                },
            }
        ),
    )
    await hass.async_block_till_done()
    shifted = admin.results[-1][1]
    assert shifted["ok"] is True
    assert shifted["applied_count"] == 2
    assert entry.options[OPT_MIN_EXHAUST_PCT] == pytest.approx(60.0)
    assert entry.options[OPT_MAX_EXHAUST_PCT] == pytest.approx(90.0)

    # 4. requires_reload=True combined with unset_on_default=True removes the option key before reload.
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_NOMINAL_PPFD_UMOL: 900.0},
    )
    orig_defn = SETTING_DEFINITIONS_BY_KEY["nominal_ppfd_umol"]
    reload_unset_defn = replace(orig_defn, requires_reload=True)
    patched_map = {**SETTING_DEFINITIONS_BY_KEY, "nominal_ppfd_umol": reload_unset_defn}
    with patch(
        "custom_components.kraut_control.frontend.widgets.settings.actions.SETTING_DEFINITIONS_BY_KEY",
        patched_map,
    ):
        res = await async_update_setting_action(
            hass,
            entry_id=entry.entry_id,
            key="nominal_ppfd_umol",
            value=None,
            reset=True,
        )
    assert res["ok"] is True
    assert res["reloaded"] is True
    assert CONF_NOMINAL_PPFD_UMOL not in entry.options

    # 5. update_entry_in_place consumes reload suppression cleanly on no-op or error.
    coord = entry.runtime_data.coordinator
    assert (
        update_entry_in_place(hass, entry, options=dict(entry.options), coordinator=coord) is False
    )
    with (
        patch.object(
            hass.config_entries, "async_update_entry", side_effect=RuntimeError("write fail")
        ),
        pytest.raises(RuntimeError, match="write fail"),
    ):
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, CONF_FUSION_STRATEGY: "worst_case"},
            coordinator=coord,
        )
    with (
        patch.object(
            hass.config_entries, "async_update_entry", side_effect=RuntimeError("unarmed fail")
        ),
        pytest.raises(RuntimeError, match="unarmed fail"),
    ):
        update_entry_in_place(
            hass,
            entry,
            options={**entry.options, CONF_FUSION_STRATEGY: "worst_case"},
            coordinator=None,
        )


async def test_settings_hub_per_device_power_sensors_camera_export_and_substrate_pulse_defaults(
    hass: HomeAssistant,
) -> None:
    """Verify per-device power sensors, camera-less auto-export visibility, and substrate pulse default."""
    hass.states.async_set("sensor.drift_t", "24.0")
    hass.states.async_set("sensor.drift_h", "55.0")
    hass.states.async_set("light.drift_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("sensor.drift_led_power", "180.0", {"friendly_name": "LED Power"})
    hass.states.async_set("fan.drift_circ", "on")
    hass.states.async_set("sensor.drift_circ_power", "24.0", {"friendly_name": "Circ Power"})
    hass.states.async_set("valve.drift_coco", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.drift_pump_power", "18.0", {"friendly_name": "Pump Power"})

    coco_default_pulse = get_substrate_profile(SubstrateType.COCO_ROCKWOOL).pulse_seconds
    entry = make_growbox_entry(
        name="Drift Guard Tent",
        temp_sensors=("sensor.drift_t",),
        humidity_sensors=("sensor.drift_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
        extra_data={
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "light.drift_led",
                    "power_sensor": "sensor.drift_led_power",
                }
            ]
        },
        options={},
        subentries_data=[
            {
                "subentry_id": "sub_bind_circ",
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Circ Fan Binding",
                "unique_id": "circ_binding",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_NAME: "Circ Fan Binding",
                        CONF_BINDING_CONTROL_ENTITY: "fan.drift_circ",
                        CONF_BINDING_POWER_SENSOR: "sensor.drift_circ_power",
                    }
                ),
            },
            {
                "subentry_id": "sub_irr_coco",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Zone",
                "unique_id": "coco_zone",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Coco Zone",
                        CONF_IRRIGATION_ACTUATOR: "valve.drift_coco",
                        CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL.value,
                        CONF_IRRIGATION_MODE: "interval",
                        CONF_PULSE_SECONDS: coco_default_pulse,
                        CONF_PUMP_POWER_SENSOR: "sensor.drift_pump_power",
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    cat = build_settings_catalog_response(hass, growbox="Drift Guard Tent", language="en")
    assert cat["found"] is True
    groups = {g["key"]: g for g in cat["growboxes"][0]["groups"]}

    # 1. Per-device power sensors appear in both grow_light row and auxiliary power_sensors row.
    light_rows = {r["key"]: r for r in groups["light_photoperiod"]["rows"]}
    assert "LED Power" in light_rows["grow_light"]["value_display"]
    assert "sensor.drift_led_power" in light_rows["grow_light"]["keywords"]

    aux_rows = {r["key"]: r for r in groups["auxiliary_safety"]["rows"]}
    assert "power_sensors" in aux_rows
    assert "LED Power" in aux_rows["power_sensors"]["value_display"]
    assert "Circ Power" in aux_rows["power_sensors"]["value_display"]
    assert "Pump Power" in aux_rows["power_sensors"]["value_display"]
    assert "sensor.drift_led_power" in aux_rows["power_sensors"]["keywords"]
    assert "sensor.drift_circ_power" in aux_rows["power_sensors"]["keywords"]
    assert "sensor.drift_pump_power" in aux_rows["power_sensors"]["keywords"]

    # 2. Camera & Export group remains configured and inline-editable even without cameras/auto-export.
    cam_group = groups["camera_export"]
    assert cam_group["configured"] is True
    assert [r["key"] for r in cam_group["rows"]] == [
        "auto_export_on_finish",
        "auto_export_format",
    ]
    assert cam_group["rows"][0]["option_control"] is not None
    assert cam_group["rows"][1]["option_control"] is not None

    # 3. Coco zone using substrate-specific pulse default is NOT flagged as modified.
    irr_rows = {r["key"]: r for r in groups["irrigation"]["rows"]}
    wd_row = irr_rows["irrigation_zone_watchdogs"]
    assert wd_row["is_modified"] is False
    assert f"{int(coco_default_pulse)} s" in str(wd_row.get("default_display"))


async def test_settings_hub_standalone_nominal_ppfd_disabled_select_live_akf_and_de_standby(
    hass: HomeAssistant,
) -> None:
    """Verify standalone nominal PPFD, disabled select hint, live AKF targets, and DE DIN 5008 %."""
    for eid, state, attrs in (
        ("sensor.rev_t1", "24.0", {}),
        ("sensor.rev_h1", "55.0", {}),
        ("light.rev_led", "on", {"brightness": 180, "supported_color_modes": ["brightness"]}),
        ("fan.rev_exh", "on", {"percentage": 40, "supported_features": 1}),
        ("sensor.rev_rt", "21.0", {}),
        ("sensor.rev_rh", "48.0", {}),
    ):
        hass.states.async_set(eid, state, attrs)

    entry = make_growbox_entry(
        name="Review Parity Tent",
        temp_sensors=("sensor.rev_t1",),
        humidity_sensors=("sensor.rev_h1",),
        initial_phase="seedling",
        carbon_filter_installed=True,
        device_bindings=[
            {"role": "grow_light", "control": "light.rev_led"},
            {"role": "exhaust_fan", "control": "fan.rev_exh"},
        ],
        options={
            # Calibrated standalone nominal PPFD with NO PPFD/Lux sensor linked.
            CONF_NOMINAL_PPFD_UMOL: 850.0,
        },
        subentries_data=[
            {
                "subentry_id": "sub_lung_rev",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Review Room",
                "unique_id": "review_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Review Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.rev_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rev_rh"],
                        CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
                        CONF_STANDBY_BASELINE_PRESET: "low",
                        CONF_STANDBY_BASELINE_FAN_PCT: 30.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Disable select.<box>_light_intensity_mode in entity registry -> disabled hint must appear.
    ent_reg = er.async_get(hass)
    mode_eid = ent_reg.async_get_entity_id(
        "select", DOMAIN, entity_unique_id(entry.entry_id, "light_intensity_mode")
    )
    assert mode_eid is not None
    ent_reg.async_update_entity(mode_eid, disabled_by=er.RegistryEntryDisabler.USER)

    # Mutate stored phase from seedling (where AKF RH cap is active) to late_flower (where AKF cap
    # is NOT active) WITHOUT running a coordinator tick, verifying live build_effective_targets().
    coord = entry.runtime_data.coordinator
    assert coord.data is not None
    assert coord.data.snapshot.targets.akf_rh_cap_active is True
    coord.stored_state.active_phase = GrowthPhase.LATE_FLOWER

    cat_de = build_settings_catalog_response(hass, growbox="Review Parity Tent", language="de")
    assert cat_de["found"] is True
    groups_de = {g["key"]: g for g in cat_de["growboxes"][0]["groups"]}

    # 1. Standalone nominal_ppfd_umol is visible and marked modified without CONF_PPFD_SENSOR.
    aux_rows = {r["key"]: r for r in groups_de["auxiliary_safety"]["rows"]}
    assert "ppfd_sensor" not in aux_rows
    assert "lux_to_ppfd_factor" not in aux_rows
    assert "nominal_ppfd_umol" in aux_rows
    assert aux_rows["nominal_ppfd_umol"]["is_modified"] is True
    assert "850" in aux_rows["nominal_ppfd_umol"]["value_display"]

    # 2. Disabled light_intensity_mode select carries entity_disabled_default info hint.
    light_rows = {r["key"]: r for r in groups_de["light_photoperiod"]["rows"]}
    mode_row = light_rows["light_intensity_mode"]
    assert mode_row["entity_control"] is not None
    assert mode_row["entity_control"]["disabled_in_registry"] is True
    assert mode_row.get("effective_hint") is not None
    assert mode_row.get("effective_tone") == "info"

    # 3. Exhaust AKF hint uses live build_effective_targets(), not stale seedling tick snapshot.
    exhaust_rows = {r["key"]: r for r in groups_de["exhaust"]["rows"]}
    assert exhaust_rows["carbon_filter_installed"].get("effective_hint") is None

    # 4. German lung_room_standby_policy uses DIN 5008 percent spacing ("30\u00a0%"), EN uses "30%".
    lr_rows_de = {r["key"]: r for r in groups_de["lung_room"]["rows"]}
    assert "30\u00a0%" in lr_rows_de["lung_room_standby_policy"]["value_display"]

    cat_en = build_settings_catalog_response(hass, growbox="Review Parity Tent", language="en")
    groups_en = {g["key"]: g for g in cat_en["growboxes"][0]["groups"]}
    lr_rows_en = {r["key"]: r for r in groups_en["lung_room"]["rows"]}
    assert "30%" in lr_rows_en["lung_room_standby_policy"]["value_display"]
    # Lung Room exposes stable room_key metadata; single tent does not populate shared_tents.
    assert groups_en["lung_room"].get("room_key") == "review_room"
    assert "shared_tents" not in groups_en["lung_room"]


async def test_settings_hub_ux_redesign_metadata_active_limits_inactive_groups_and_shared_room(
    hass: HomeAssistant,
) -> None:
    """Verify is_active_limit, inactive_group, and shared Lung Room deduplication metadata."""
    for eid, state, attrs in (
        ("sensor.ux_t1", "24.5", {}),
        ("sensor.ux_h1", "56.0", {}),
        ("sensor.ux_t2", "20.0", {}),
        ("sensor.ux_h2", "58.0", {}),
        ("sensor.ux_ir_leaf", "23.0", {}),
        ("fan.ux_exh", "on", {"percentage": 75, "supported_features": 1}),
        ("sensor.ux_rt", "21.0", {}),
        ("sensor.ux_rh", "50.0", {}),
    ):
        hass.states.async_set(eid, state, attrs)

    shared_room_subentry = {
        "subentry_id": "sub_shared_lr",
        "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
        "title": "Grow Room",
        "unique_id": "grow_room",
        "data": MappingProxyType(
            {
                CONF_ROOM_NAME: "Grow Room",
                CONF_ROOM_TEMP_SENSORS: ["sensor.ux_rt"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ux_rh"],
            }
        ),
    }

    tent1 = make_growbox_entry(
        name="UX Tent 1",
        temp_sensors=("sensor.ux_t1",),
        humidity_sensors=("sensor.ux_h1",),
        device_bindings=[{"role": "exhaust_fan", "control": "fan.ux_exh"}],
        options={
            OPT_MAX_EXHAUST_PCT: 75.0,
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ux_ir_leaf",
        },
        subentries_data=[shared_room_subentry],
    )
    tent2 = make_growbox_entry(
        name="UX Tent 2",
        temp_sensors=("sensor.ux_t2",),
        humidity_sensors=("sensor.ux_h2",),
        subentries_data=[
            {
                **shared_room_subentry,
                "subentry_id": "sub_shared_lr_2",
            }
        ],
    )
    tent1.add_to_hass(hass)
    tent2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(tent1.entry_id)
    await hass.async_block_till_done()

    # Inject a relevant active limit on Tent 1's exhaust fan to verify is_active_limit flag.
    coord1 = tent1.runtime_data.coordinator
    assert coord1.data is not None
    coord1.data = replace(
        coord1.data,
        result=replace(
            coord1.data.result,
            limited_actuators=(
                LimitedActuatorSummary(
                    actuator_id="fan.ux_exh",
                    role=ActuatorRole.EXHAUST_FAN,
                    kind="user_max",
                    applied_pct=75.0,
                    unconstrained_pct=95.0,
                    relevant=True,
                    safety_purge_capped=False,
                ),
            ),
        ),
    )

    cat = build_settings_catalog_response(hass, language="en")
    assert cat["found"] is True
    by_name = {b["name"]: {g["key"]: g for g in b["groups"]} for b in cat["growboxes"]}

    # 1. Active limit flag is set strictly on the limiting row, not on normal rows.
    exh_rows = {r["key"]: r for r in by_name["UX Tent 1"]["exhaust"]["rows"]}
    assert exh_rows["max_exhaust_speed"].get("is_active_limit") is True
    assert exh_rows["min_exhaust_speed"].get("is_active_limit") is None

    # 2. Autopilot + IR leaf sensor marks manual targets and leaf-temp offsets with inactive_group.
    clim_rows = {r["key"]: r for r in by_name["UX Tent 1"]["climate_vpd"]["rows"]}
    for k in (
        "manual_target_mode",
        "manual_target_temp",
        "manual_target_rh",
        "manual_target_vpd",
        "manual_night_temp_drop",
    ):
        assert clim_rows[k].get("inactive_group") == "manual_targets"
    for k in ("day_leaf_temp_offset", "night_leaf_temp_offset"):
        assert clim_rows[k].get("inactive_group") == "leaf_temp_offsets"
    for k in ("day_temp_offset", "night_temp_offset", "vpd_offset"):
        assert clim_rows[k].get("inactive_group") is None

    # 3. Switching to Manual mode flips inactive_group to phase_offsets and activates manual targets.
    coord1.stored_state.operating_mode = OperatingMode.MANUAL
    cat_manual = build_settings_catalog_response(hass, growbox="UX Tent 1", language="en")
    clim_manual = {
        r["key"]: r
        for g in cat_manual["growboxes"][0]["groups"]
        if g["key"] == "climate_vpd"
        for r in g["rows"]
    }
    for k in ("day_temp_offset", "night_temp_offset", "vpd_offset"):
        assert clim_manual[k].get("inactive_group") == "phase_offsets"
    for k in ("manual_target_mode", "manual_target_temp", "manual_target_rh", "manual_target_vpd"):
        assert clim_manual[k].get("inactive_group") is None

    # 4. Shared Lung Room exposes identical room_key and shared_tents across both growboxes.
    for tent_name in ("UX Tent 1", "UX Tent 2"):
        lr_grp = by_name[tent_name]["lung_room"]
        assert lr_grp.get("room_key") == "grow_room"
        assert set(lr_grp.get("shared_tents") or []) == {"UX Tent 1", "UX Tent 2"}


async def test_sidebar_sync_driven_by_catalog_without_duplicate_notifications(
    hass: HomeAssistant,
) -> None:
    """Verify catalog-driven sidebar sync, single notify/sync per update, and limit key SSOT."""
    hass.states.async_set("sensor.sync_t", "24.0")
    hass.states.async_set("sensor.sync_h", "55.0")
    entry = make_growbox_entry(
        name="Sync Tent",
        temp_sensors=("sensor.sync_t",),
        humidity_sensors=("sensor.sync_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # 1. Option with sync_sidebar=True in catalog (previously omitted from coordinator list) syncs sidebar.
    with patch(
        "custom_components.kraut_control.coordinator.async_sync_sidebar_dashboard",
        new_callable=AsyncMock,
    ) as coord_sync:
        await coord.async_update_option_value(CONF_AUTOFLOWER_HOURS_ON, 20)
        assert coord_sync.await_count == 1

    # 2. Settings Hub write delegates to coordinator without duplicating sidebar sync or WS notify.
    with (
        patch(
            "custom_components.kraut_control.coordinator.async_sync_sidebar_dashboard",
            new_callable=AsyncMock,
        ) as coord_sync,
        patch(
            "custom_components.kraut_control.frontend.widgets.settings.actions.async_sync_sidebar_dashboard",
            new_callable=AsyncMock,
        ) as action_sync,
        patch(
            "custom_components.kraut_control.coordinator.async_notify_frontend_update",
        ) as coord_notify,
        patch(
            "custom_components.kraut_control.frontend.widgets.settings.actions.async_notify_frontend_update",
        ) as action_notify,
    ):
        res = await async_update_setting_action(
            hass,
            entry_id=entry.entry_id,
            key="vpd_offset",
            value=0.1,
        )
        assert res["ok"] is True
        assert coord_sync.await_count == 1
        assert action_sync.await_count == 0
        config_notifies = [
            call for call in coord_notify.call_args_list if call.kwargs.get("topic") == "config"
        ]
        assert len(config_notifies) == 1
        assert action_notify.call_count == 0

    # 3. Shared resolve_limit_setting_key covers Hub vs entity-key fallback and unknown limits.
    quiet_lim = LimitInfo(kind="quiet_hours", unconstrained_pct=80.0, applied_pct=50.0)
    assert resolve_limit_setting_key(ActuatorRole.EXHAUST_FAN, quiet_lim) == "quiet_max_fan_pct"
    assert (
        resolve_limit_setting_key(ActuatorRole.EXHAUST_FAN, quiet_lim, for_entity=True)
        == "quiet_hours_enabled"
    )
    min_dim = LimitInfo(kind="light_min_dim", unconstrained_pct=5.0, applied_pct=15.0)
    assert resolve_limit_setting_key(ActuatorRole.GROW_LIGHT, min_dim) == "min_dim_percent"
    assert (
        resolve_limit_setting_key(ActuatorRole.GROW_LIGHT, min_dim, for_entity=True)
        == "min_dim_percent"
    )
    room_min = LimitInfo(kind="lung_room_cap", unconstrained_pct=10.0, applied_pct=25.0)
    room_max = LimitInfo(kind="lung_room_cap", unconstrained_pct=90.0, applied_pct=70.0)
    assert (
        resolve_limit_setting_key(ActuatorRole.ROOM_VENTILATION, room_min)
        == "lung_room_min_ventilation"
    )
    assert (
        resolve_limit_setting_key(ActuatorRole.ROOM_VENTILATION, room_max)
        == "lung_room_max_ventilation"
    )
    assert resolve_limit_setting_key(ActuatorRole.HEATER, quiet_lim) is None


async def test_localized_validation_and_settings_action_errors_de(
    hass: HomeAssistant,
) -> None:
    """Verify validation.py and settings/actions.py emit German error strings for language='de'."""
    # 1) validation.py localized errors
    with pytest.raises(SettingValidationError) as err_time_type:
        normalize_time_str(123, language="de")
    assert err_time_type.value.code == "invalid_time"
    assert err_time_type.value.message == "Zeitangabe muss im Format HH:MM vorliegen."

    with pytest.raises(SettingValidationError) as err_time_fmt:
        normalize_time_str("99:99", language="de")
    assert err_time_fmt.value.message == "Zeitangabe muss im Format HH:MM vorliegen."

    with pytest.raises(SettingValidationError) as err_min:
        validate_setting_value("vpd_offset", -99.0, language="de")
    assert err_min.value.code == "out_of_range"
    assert "vpd_offset" in err_min.value.message and "≥" in err_min.value.message

    with pytest.raises(SettingValidationError) as err_max:
        validate_setting_value("vpd_offset", 99.0, language="de")
    assert err_max.value.code == "out_of_range"
    assert "vpd_offset" in err_max.value.message and "≤" in err_max.value.message

    # 2) actions.py localized errors with no growbox loaded
    with pytest.raises(SettingValidationError) as err_no_loaded:
        await async_update_setting_action(
            hass,
            key="register_sidebar_dashboard",
            value=True,
            language="de",
        )
    assert err_no_loaded.value.code == "growbox_not_found"
    assert err_no_loaded.value.message == "Keine aktive KrautControl-Growbox geladen."

    with pytest.raises(SettingValidationError) as err_not_found:
        await async_update_setting_action(
            hass,
            key="vpd_offset",
            value=0.1,
            growbox="Missing",
            language="de",
        )
    assert err_not_found.value.message == "Growbox nicht gefunden."

    with pytest.raises(SettingValidationError) as err_exp_nf:
        build_export_settings_response(hass, growbox="Missing", language="de")
    assert err_exp_nf.value.message == "Growbox nicht gefunden."

    with pytest.raises(SettingValidationError) as err_imp_nf:
        await async_import_settings_action(hass, settings={}, growbox="Missing", language="de")
    assert err_imp_nf.value.message == "Growbox nicht gefunden."

    with pytest.raises(SettingValidationError) as err_flow_only:
        await async_update_setting_action(
            hass,
            key="temp_sensors",
            value="sensor.x",
            language="de",
        )
    assert err_flow_only.value.code == "not_editable"
    assert "Home-Assistant-Dialog" in err_flow_only.value.message

    # 3) actions.py localized precondition & lung-room errors on a loaded growbox
    hass.states.async_set("sensor.de_err_t", "24.0")
    hass.states.async_set("sensor.de_err_h", "55.0")
    entry = make_growbox_entry(
        name="DE Err Tent",
        temp_sensors=("sensor.de_err_t",),
        humidity_sensors=("sensor.de_err_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    with pytest.raises(SettingValidationError) as err_lr:
        await async_update_setting_action(
            hass,
            entry_id=entry.entry_id,
            key="lung_room_max_rh",
            value=60.0,
            language="de",
        )
    assert err_lr.value.code == "lung_room_not_configured"
    assert err_lr.value.message == "Für diese Growbox ist kein Lung Room eingerichtet."

    with pytest.raises(SettingValidationError) as err_cam:
        await async_update_setting_action(
            hass,
            entry_id=entry.entry_id,
            key="camera_snapshots_per_day",
            value=1,
            language="de",
        )
    assert err_cam.value.code == "camera_required_for_snapshots"
    assert "Zeltkamera" in err_cam.value.message

    with pytest.raises(SettingValidationError) as err_ppfd:
        await async_update_setting_action(
            hass,
            entry_id=entry.entry_id,
            key="light_intensity_mode",
            value="ppfd_target",
            language="de",
        )
    assert err_ppfd.value.code == "ppfd_sensor_required"
    assert "PPFD-/Lux-Sensor" in err_ppfd.value.message


async def test_settings_catalog_exposes_active_lights_on_shift(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Settings catalog exposes active_lights_on_shift when a gradual shift is active."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=UTC))

    hass.states.async_set("sensor.shift_cat_t", "24.0")
    hass.states.async_set("sensor.shift_cat_h", "55.0")
    hass.states.async_set("light.shift_cat_lamp", "on")

    entry = make_growbox_entry(
        name="Shift Cat Tent",
        temp_sensors=("sensor.shift_cat_t",),
        humidity_sensors=("sensor.shift_cat_h",),
        grow_light="light.shift_cat_lamp",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    idle_catalog = build_settings_catalog_response(hass, growbox="Shift Cat Tent", language="en")
    assert idle_catalog["found"] is True
    assert idle_catalog["growboxes"][0]["active_lights_on_shift"] is None

    coord = entry.runtime_data.coordinator
    await coord.async_shift_lights_on_time(target_time=time(9, 0), max_minutes_per_day=30)
    await hass.async_block_till_done()

    active_catalog = build_settings_catalog_response(hass, growbox="Shift Cat Tent", language="en")
    active_shift = active_catalog["growboxes"][0]["active_lights_on_shift"]
    assert active_shift is not None
    assert active_shift["start_time"] == "06:00"
    assert active_shift["current_time"] == "06:00"
    assert active_shift["target_time"] == "09:00"
    assert active_shift["max_minutes_per_day"] == 30
    assert active_shift["direction"] == "later"
    assert active_shift["completed_steps"] == 0
    assert active_shift["total_steps"] == 6

    # Earlier shift direction + live topic="config" emission on shift mutation
    with patch(
        "custom_components.kraut_control.coordinator.run_actions.async_notify_frontend_update",
    ) as run_notify:
        earlier_res = await coord.async_shift_lights_on_time(
            target_time=time(3, 0), max_minutes_per_day=30
        )
        await hass.async_block_till_done()
        assert earlier_res["direction"] == "earlier"
        assert earlier_res["total_steps"] == 6
        assert any(
            call.kwargs.get("topic") == "config" and call.kwargs.get("entry_id") == entry.entry_id
            for call in run_notify.call_args_list
        )

    earlier_cat = build_settings_catalog_response(hass, growbox="Shift Cat Tent", language="en")
    earlier_shift = earlier_cat["growboxes"][0]["active_lights_on_shift"]
    assert earlier_shift is not None
    assert earlier_shift["direction"] == "earlier"
    assert earlier_shift["target_time"] == "03:00"
    assert earlier_shift["total_steps"] == 6

    # fresh_config=True: stale cached tick data without a shift does not hide stored active shift
    orig_data = coord.data
    assert orig_data is not None
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            counters=replace(orig_data.result.counters, lights_on_shift=None),
        ),
    )
    try:
        fresh_cat = build_settings_catalog_response(hass, growbox="Shift Cat Tent", language="en")
        assert fresh_cat["growboxes"][0]["active_lights_on_shift"] is not None
        light_grp = next(
            g for g in fresh_cat["growboxes"][0]["groups"] if g["key"] == "light_photoperiod"
        )
        on_row = next(r for r in light_grp["rows"] if r["key"] == "lights_on_time")
        assert on_row.get("effective_hint") is not None
        assert "03:00" in str(on_row["effective_hint"])
    finally:
        coord.data = orig_data

    # Completing a shift during a coordinator tick emits topic="config" for Settings Hub live push
    past_due = datetime(2026, 6, 14, 6, 0, tzinfo=UTC)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(6, 0),
            target_time=time(6, 30),
            max_minutes_per_day=30,
            step_direction=1,
            next_step_at_utc=past_due,
            total_steps=1,
            completed_steps=0,
        ),
    )
    with patch(
        "custom_components.kraut_control.coordinator.tick.async_notify_frontend_update",
    ) as tick_notify:
        await coord.async_refresh()
        await hass.async_block_till_done()
        assert any(
            call.kwargs.get("topic") == "config" and call.kwargs.get("entry_id") == entry.entry_id
            for call in tick_notify.call_args_list
        )

    completed_cat = build_settings_catalog_response(hass, growbox="Shift Cat Tent", language="en")
    assert completed_cat["growboxes"][0]["active_lights_on_shift"] is None

    # Re-start and cancel emits topic="config" and clears shift
    await coord.async_shift_lights_on_time(target_time=time(8, 0), max_minutes_per_day=30)
    with patch(
        "custom_components.kraut_control.coordinator.run_actions.async_notify_frontend_update",
    ) as cancel_notify:
        await coord.async_shift_lights_on_time(cancel=True)
        await hass.async_block_till_done()
        assert any(
            call.kwargs.get("topic") == "config" and call.kwargs.get("entry_id") == entry.entry_id
            for call in cancel_notify.call_args_list
        )

    cancelled_catalog = build_settings_catalog_response(
        hass, growbox="Shift Cat Tent", language="en"
    )
    assert cancelled_catalog["growboxes"][0]["active_lights_on_shift"] is None


async def test_settings_catalog_preserves_distinct_emoji_lung_room_keys(
    hass: HomeAssistant,
) -> None:
    """Two emoji-only Lung Rooms keep distinct canonical room keys in Settings Hub."""
    hass.states.async_set("sensor.sc_em_t1", "24.0")
    hass.states.async_set("sensor.sc_em_h1", "55.0")
    hass.states.async_set("sensor.sc_em_t2", "23.0")
    hass.states.async_set("sensor.sc_em_h2", "52.0")

    e1 = make_growbox_entry(
        name="Hub Emoji A",
        temp_sensors=("sensor.sc_em_t1",),
        humidity_sensors=("sensor.sc_em_h1",),
        subentries_data=[
            {
                "subentry_id": "01KRAUTHUBEMOJI000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "🌿",
                "unique_id": "hub_emoji_1",
                "data": {CONF_ROOM_NAME: "🌿"},
            }
        ],
    )
    e2 = make_growbox_entry(
        name="Hub Emoji B",
        temp_sensors=("sensor.sc_em_t2",),
        humidity_sensors=("sensor.sc_em_h2",),
        subentries_data=[
            {
                "subentry_id": "01KRAUTHUBEMOJI000002",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "🔥",
                "unique_id": "hub_emoji_2",
                "data": {CONF_ROOM_NAME: "🔥"},
            }
        ],
    )
    e1.add_to_hass(hass)
    e2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e1.entry_id)
    await hass.async_block_till_done()

    cat = build_settings_catalog_response(hass, language="en")
    assert cat["found"] is True
    assert cat["global_group"] is not None
    shared_row = next(r for r in cat["global_group"]["rows"] if r["key"] == "shared_lung_rooms")
    assert "🌿 (Hub Emoji A)" in shared_row["value_display"]
    assert "🔥 (Hub Emoji B)" in shared_row["value_display"]
    assert shared_row.get("effective_hint") is None

    lr_groups = [
        next(g for g in gb["groups"] if g["key"] == "lung_room") for gb in cat["growboxes"]
    ]
    assert lr_groups[0]["room_key"] != lr_groups[1]["room_key"]
    assert lr_groups[0].get("shared_tents") is None
    assert lr_groups[1].get("shared_tents") is None

    assert await hass.config_entries.async_unload(e1.entry_id)
    assert await hass.config_entries.async_unload(e2.entry_id)


def test_settings_catalog_specs_immutability_and_invariants() -> None:
    """Catalog lookup tables are immutable and every definition obeys group/scope/keyword rules."""
    # All derived lookup tables are read-only MappingProxyType instances
    for mapping in (
        SETTING_DEFINITIONS_BY_KEY,
        SETTING_DEFINITIONS_BY_OPTION_KEY,
        TUNING_BOUNDS,
    ):
        assert isinstance(mapping, MappingProxyType)
        with pytest.raises(TypeError):
            cast(dict[str, object], mapping)["injected"] = None

    assert SETTINGS_EXPORT_SCHEMA_VERSION == 1
    assert len(VALID_GROUP_KEYS) == len(GROWBOX_GROUP_SPECS)
    optional_groups = {spec.key for spec in GROWBOX_GROUP_SPECS if spec.optional}
    for lang in ("en", "de"):
        assert set(t_section(lang, "settings_hub")["add_hints"]) == optional_groups

    valid_all_groups = {GLOBAL_GROUP_SPEC.key, *VALID_GROUP_KEYS}
    expected_numeric_option_keys: set[str] = set()
    expected_exportable: list[str] = []
    for defn in SETTING_DEFINITIONS:
        assert defn.group in valid_all_groups
        spec = defn.value_spec
        if spec is None:
            continue
        assert validate_setting_value(defn.key, spec.default) == (
            normalize_time_str(str(spec.default)) if spec.value_type == "time" else spec.default
        )
        assert spec.option_key in defn.keywords.split()
        if defn.group == "global":
            assert spec.scope == "global"
        elif defn.group == "lung_room":
            assert spec.scope == "lung_room"
        else:
            assert spec.scope == "growbox"
            expected_exportable.append(defn.key)
        if spec.value_type in ("number", "int"):
            expected_numeric_option_keys.add(spec.option_key)
            assert get_numeric_bounds(defn.key) == (
                spec.min_value,
                spec.max_value,
                spec.step,
            )
            assert TUNING_BOUNDS[spec.option_key] == (spec.min_value, spec.max_value)

    assert set(TUNING_BOUNDS) == expected_numeric_option_keys
    assert EXPORTABLE_SETTING_KEYS == tuple(expected_exportable)


def test_settings_catalog_spec_dataclasses_reject_invalid_definitions() -> None:
    """SettingValueSpec, SettingDefinition, and unique indexing fail fast on malformed specs."""
    with pytest.raises(ValueError, match="Duplicate test key"):
        _index_unique([("dup", 1), ("dup", 2)], label="test key")

    invalid_value_specs: tuple[tuple[str, Callable[[], SettingValueSpec]], ...] = (
        (
            "non-empty",
            lambda: SettingValueSpec(option_key="  ", value_type="bool", default=False),
        ),
        # Numeric / int invariant failures
        (
            "cannot define select options",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=5.0,
                min_value=0.0,
                max_value=10.0,
                step=1.0,
                options=("a",),
            ),
        ),
        (
            "cannot define select options",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=5.0,
                min_value=0.0,
                max_value=10.0,
                step=1.0,
                store_as_int=True,
            ),
        ),
        (
            "requires finite min_value, max_value, and step",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=5.0,
                min_value=None,
                max_value=10.0,
                step=1.0,
            ),
        ),
        (
            "requires finite min_value, max_value, and step",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=5.0,
                min_value=0.0,
                max_value=float("inf"),
                step=1.0,
            ),
        ),
        (
            r"min_value .* must be < max_value",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=5.0,
                min_value=10.0,
                max_value=10.0,
                step=1.0,
            ),
        ),
        (
            r"step .* must be > 0",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=5.0,
                min_value=0.0,
                max_value=10.0,
                step=0.0,
            ),
        ),
        (
            "requires an int default",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="int",
                default=5.0,
                min_value=0.0,
                max_value=10.0,
                step=1.0,
            ),
        ),
        (
            "requires an int default",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="int",
                default=True,
                min_value=0.0,
                max_value=10.0,
                step=1.0,
            ),
        ),
        (
            "requires a finite numeric default",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=True,
                min_value=0.0,
                max_value=10.0,
                step=1.0,
            ),
        ),
        (
            "requires a finite numeric default",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=float("nan"),
                min_value=0.0,
                max_value=10.0,
                step=1.0,
            ),
        ),
        (
            "outside",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="number",
                default=11.0,
                min_value=0.0,
                max_value=10.0,
                step=1.0,
            ),
        ),
        # Select invariant failures
        (
            "cannot define numeric bounds",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="select",
                default="a",
                options=("a", "b"),
                min_value=0.0,
            ),
        ),
        (
            "requires non-empty unique options",
            lambda: SettingValueSpec(option_key="k", value_type="select", default="a", options=()),
        ),
        (
            "requires non-empty unique options",
            lambda: SettingValueSpec(
                option_key="k", value_type="select", default="a", options=("a", "a")
            ),
        ),
        (
            "canonical digit strings",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="select",
                default=1,
                options=("01", "2"),
                store_as_int=True,
            ),
        ),
        (
            "must be an int present in options",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="select",
                default=True,
                options=("0", "1"),
                store_as_int=True,
            ),
        ),
        (
            "must be an int present in options",
            lambda: SettingValueSpec(
                option_key="k",
                value_type="select",
                default=3,
                options=("0", "1"),
                store_as_int=True,
            ),
        ),
        (
            "must be in options",
            lambda: SettingValueSpec(
                option_key="k", value_type="select", default="c", options=("a", "b")
            ),
        ),
        # Bool / time invariant failures
        (
            "cannot define bounds or select options",
            lambda: SettingValueSpec(
                option_key="k", value_type="bool", default=True, min_value=0.0
            ),
        ),
        (
            "cannot define bounds or select options",
            lambda: SettingValueSpec(
                option_key="k", value_type="bool", default=True, options=("a",)
            ),
        ),
        (
            "requires a bool default",
            lambda: SettingValueSpec(option_key="k", value_type="bool", default=1),
        ),
        (
            r"must be HH:MM\[:SS\]",
            lambda: SettingValueSpec(option_key="k", value_type="time", default="25:00"),
        ),
        (
            r"must be HH:MM\[:SS\]",
            lambda: SettingValueSpec(option_key="k", value_type="time", default=1200),
        ),
    )
    for expected_error, make_spec in invalid_value_specs:
        with pytest.raises(ValueError, match=expected_error):
            make_spec()

    # SettingDefinition invariant failures
    with pytest.raises(ValueError, match="non-empty"):
        SettingDefinition(key=" ", group="global", source="options", menu_key="m", keywords="k")
    with pytest.raises(ValueError, match="decimals"):
        SettingDefinition(
            key="k",
            group="global",
            source="options",
            menu_key="m",
            keywords="k",
            decimals=-1,
        )
    with pytest.raises(ValueError, match="enum_section"):
        SettingDefinition(
            key="k",
            group="global",
            source="options",
            menu_key="m",
            keywords="k",
            enum_section="fusion_strategy",
        )
    with pytest.raises(ValueError, match="enum_section"):
        SettingDefinition(
            key="k",
            group="global",
            source="options",
            menu_key="m",
            keywords="k",
            enum_section="fusion_strategy",
            value_spec=SettingValueSpec(option_key="opt", value_type="bool", default=False),
        )
