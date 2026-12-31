"""Tests for ConfigSubentryFlows: Lung Room, Irrigation, Phase Recipes, Curing, and Device Bindings."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from typing import cast

import probatio as vol
from homeassistant import config_entries
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, section
from homeassistant.helpers import selector

from custom_components.kraut_control.coercion import clean_entity_id_list
from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_EC_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.engine import GrowthPhase, PersistentCounters
from custom_components.kraut_control.flows import (
    CuringContainerSubentryFlow,
    DeviceBindingSubentryFlow,
    IrrigationZoneSubentryFlow,
    LungRoomSubentryFlow,
    PhaseRecipeSubentryFlow,
    build_curing_container_schema,
    build_device_binding_schema,
    build_irrigation_zone_schema,
    build_lung_room_schema,
    build_lung_room_standby_schema,
    build_phase_recipe_schema,
)
from custom_components.kraut_control.flows.subentry import (
    _has_duplicate_irrigation_actuator,
    _merge_irrigation_zone_input,
    _merge_phase_recipe_input,
    _normalize_lung_room_commit_data,
    _validate_device_binding,
    _validate_irrigation_zone,
)
from custom_components.kraut_control.flows.subentry_schemas import (
    PHASE_RECIPE_NUMERIC_DEFAULTS,
)
from custom_components.kraut_control.frontend import build_dashboard_config
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.runs.lifecycle import (
    apply_phase_change,
    apply_set_phase_day,
)

from ._helpers import create_growbox_entry, make_growbox_entry


async def _init_subentry(
    hass: HomeAssistant,
    entry_id: str,
    subentry_type: str,
) -> config_entries.SubentryFlowResult:
    """Initialize a user-triggered subentry flow on ``entry_id``."""
    return await hass.config_entries.subentries.async_init(
        (entry_id, subentry_type),
        context={"source": config_entries.SOURCE_USER},
    )


async def _init_reconfigure_subentry(
    hass: HomeAssistant,
    entry_id: str,
    subentry_type: str,
    subentry_id: str,
) -> config_entries.SubentryFlowResult:
    """Initialize a reconfigure subentry flow for ``subentry_id``."""
    return await hass.config_entries.subentries.async_init(
        (entry_id, subentry_type),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": subentry_id,
        },
    )


async def _configure_subentry(
    hass: HomeAssistant,
    result: config_entries.SubentryFlowResult,
    user_input: Mapping[str, object],
) -> config_entries.SubentryFlowResult:
    """Submit ``user_input`` to an active subentry flow."""
    return await hass.config_entries.subentries.async_configure(
        str(result["flow_id"]),
        dict(user_input),
    )


def _schema_markers(schema: vol.Schema) -> dict[str, vol.Marker]:
    """Map Voluptuous/Probatio field names to their markers."""
    return {
        str(marker.schema): marker for marker in schema.schema if isinstance(marker, vol.Marker)
    }


def _schema_sections(schema: vol.Schema) -> dict[str, section]:
    """Map collapsible section names to their HA ``section`` objects."""
    return {
        str(marker.schema): val
        for marker, val in schema.schema.items()
        if isinstance(marker, vol.Marker) and isinstance(val, section)
    }


def _flow_markers(result: config_entries.SubentryFlowResult) -> dict[str, vol.Marker]:
    """Extract field markers from a form ``SubentryFlowResult``."""
    schema = result.get("data_schema")
    assert schema is not None
    return _schema_markers(schema)


def _marker_default(marker: vol.Marker) -> object:
    """Resolve a Probatio marker's default value (or ``vol.UNDEFINED`` when unset)."""
    assert isinstance(marker, (vol.Required, vol.Optional))
    default = marker.default
    return default() if callable(default) else default


def _flow_sections(result: config_entries.SubentryFlowResult) -> dict[str, section]:
    """Extract collapsible sections from a form ``SubentryFlowResult``."""
    schema = result.get("data_schema")
    assert schema is not None
    return _schema_sections(schema)


def _irrigation_payload(
    name: str,
    actuator: str,
    *,
    substrate: str = "standard_soil",
    mode: str = IRRIGATION_MODE_INTERVAL,
    moisture_sensor: str | None = None,
    interval_hours: int = 24,
    pulse_seconds: int = 15,
    watchdog_seconds: int = 45,
    daily_max_seconds: int = 180,
) -> dict[str, object]:
    """Build a valid Irrigation Zone subentry form submission."""
    payload: dict[str, object] = {
        CONF_ZONE_NAME: name,
        CONF_IRRIGATION_ACTUATOR: actuator,
        CONF_SUBSTRATE_TYPE: substrate,
        CONF_IRRIGATION_MODE: mode,
        SECTION_IRRIGATION_SCHEDULE: {
            CONF_INTERVAL_HOURS: interval_hours,
            CONF_PULSE_SECONDS: pulse_seconds,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: watchdog_seconds,
            CONF_DAILY_MAX_SECONDS: daily_max_seconds,
        },
    }
    if moisture_sensor is not None:
        payload[CONF_SOIL_MOISTURE_SENSOR] = moisture_sensor
    return payload


def _phase_recipe_payload(
    name: str,
    *,
    base_phase: str = "early_flower",
    photoperiod_hours: float = 12.0,
    day_low: float = 23.0,
    day_high: float = 25.0,
    night_low: float = 19.0,
    night_high: float = 21.0,
    rh_low: float = 48.0,
    rh_high: float = 54.0,
    vpd_low: float = 1.1,
    vpd_high: float = 1.4,
) -> dict[str, object]:
    """Build a Phase Recipe subentry form submission."""
    return {
        CONF_RECIPE_NAME: name,
        CONF_BASE_PHASE: base_phase,
        CONF_PHOTOPERIOD_HOURS_ON: photoperiod_hours,
        SECTION_RECIPE_TEMPERATURES: {
            CONF_DAY_TEMP_LOW_C: day_low,
            CONF_DAY_TEMP_HIGH_C: day_high,
            CONF_NIGHT_TEMP_LOW_C: night_low,
            CONF_NIGHT_TEMP_HIGH_C: night_high,
        },
        SECTION_RECIPE_HUMIDITY_VPD: {
            CONF_TARGET_RH_LOW_PCT: rh_low,
            CONF_TARGET_RH_HIGH_PCT: rh_high,
            CONF_TARGET_VPD_LOW_KPA: vpd_low,
            CONF_TARGET_VPD_HIGH_KPA: vpd_high,
        },
    }


async def _setup_shared_lung_room_tents(
    hass: HomeAssistant,
) -> tuple[
    config_entries.ConfigEntry[object],
    config_entries.ConfigEntry[object],
    config_entries.ConfigEntry[object],
    config_entries.ConfigSubentry,
]:
    """Create Veg & Flower tents sharing Basement Lung Room plus Drying Tent with Attic Room."""
    hass.states.async_set(
        "select.meltem_basement",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    tent_a = await create_growbox_entry(hass, "Veg Tent")
    tent_b = await create_growbox_entry(hass, "Flower Tent")
    tent_c = await create_growbox_entry(hass, "Drying Tent")

    sub_init = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert sub_init.get("type") is FlowResultType.FORM
    assert sub_init.get("step_id") == "details"
    sb_a = await _configure_subentry(
        hass,
        sub_init,
        {
            CONF_ROOM_NAME: "Basement Lung Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_basement",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_MIN_ROOM_TEMP_C: 18.0,
                CONF_MAX_ROOM_TEMP_C: 24.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 10.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 70.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert sb_a.get("type") is FlowResultType.FORM
    assert sb_a.get("step_id") == "standby_baseline"
    created_a = await _configure_subentry(hass, sub_init, {CONF_STANDBY_BASELINE_PRESET: "low"})
    assert created_a.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_a = next(iter(tent_a.subentries.values()))

    share_init = await _init_subentry(hass, tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert share_init.get("type") is FlowResultType.FORM
    assert share_init.get("step_id") == "user"
    shared_b = await _configure_subentry(
        hass,
        share_init,
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:{sub_a.subentry_id}"},
    )
    assert shared_b.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    hass.states.async_set(
        "fan.attic_preset_fan",
        "on",
        {"supported_features": 8, "preset_modes": ["eco", "low", "boost"]},
    )
    new_init = await _init_subentry(hass, tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert new_init.get("type") is FlowResultType.FORM
    assert new_init.get("step_id") == "user"
    new_details = await _configure_subentry(
        hass, new_init, {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW}
    )
    assert new_details.get("type") is FlowResultType.FORM
    assert new_details.get("step_id") == "details"
    sb_c = await _configure_subentry(
        hass,
        new_init,
        {
            CONF_ROOM_NAME: "Attic Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.attic_preset_fan",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert sb_c.get("type") is FlowResultType.FORM
    assert sb_c.get("step_id") == "standby_baseline"
    created_c = await _configure_subentry(hass, new_init, {CONF_STANDBY_BASELINE_PRESET: "eco"})
    assert created_c.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    return tent_a, tent_b, tent_c, sub_a


async def test_lung_room_subentry_creation_sharing_and_fan_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room creation validation, 1-per-tent limit, 1-click sharing, and fan reconfigure."""
    hass.states.async_set(
        "select.meltem_basement",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    tent_a = await create_growbox_entry(hass, "Veg Tent")
    tent_b = await create_growbox_entry(hass, "Flower Tent")
    tent_c = await create_growbox_entry(hass, "Drying Tent")

    # Tent A: first Lung Room goes directly to details; validate errors first
    sub_init = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert sub_init.get("type") is FlowResultType.FORM
    assert sub_init.get("step_id") == "details"

    bad = await _configure_subentry(
        hass,
        sub_init,
        {
            CONF_ROOM_NAME: " ",
            CONF_ROOM_TEMP_SENSORS: [],
            CONF_ROOM_HUMIDITY_SENSORS: [],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_MIN_ROOM_TEMP_C: 24.0,
                CONF_MAX_ROOM_TEMP_C: 20.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 80.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 50.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert bad.get("type") is FlowResultType.FORM
    assert bad.get("step_id") == "details"
    assert bad.get("errors") == {
        CONF_ROOM_NAME: "invalid_name",
        CONF_ROOM_TEMP_SENSORS: "sensors_required",
        CONF_ROOM_HUMIDITY_SENSORS: "sensors_required",
        "base": "invalid_range",
    }

    sb_step = await _configure_subentry(
        hass,
        sub_init,
        {
            CONF_ROOM_NAME: "Basement Lung Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_basement",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_MIN_ROOM_TEMP_C: 18.0,
                CONF_MAX_ROOM_TEMP_C: 24.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 10.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 70.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert sb_step.get("type") is FlowResultType.FORM
    assert sb_step.get("step_id") == "standby_baseline"
    created = await _configure_subentry(hass, sub_init, {CONF_STANDBY_BASELINE_PRESET: "low"})
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Adding a second Lung Room on Tent A aborts cleanly
    dup = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert dup.get("type") is FlowResultType.ABORT
    assert dup.get("reason") == "already_configured"

    # Tent B gets the 1-click "Share existing Lung Room" prompt and links Basement Lung Room
    sub_a = next(iter(tent_a.subentries.values()))
    assert sub_a.title == "Basement Lung Room"
    assert sub_a.data[CONF_STANDBY_BASELINE_PRESET] == "low"
    share_init = await _init_subentry(hass, tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert share_init.get("type") is FlowResultType.FORM
    assert share_init.get("step_id") == "user"
    share_done = await _configure_subentry(
        hass,
        share_init,
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:{sub_a.subentry_id}"},
    )
    assert share_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_b = next(iter(tent_b.subentries.values()))
    assert sub_b.title == "Basement Lung Room"
    assert sub_b.data[CONF_ROOM_VENTILATION_ENTITY] == "select.meltem_basement"

    # Tent C: chooses SHARED_LUNG_ROOM_NEW and configures a percentage fan with standby %
    hass.states.async_set("fan.attic_fan", "on", {"percentage": 40, "supported_features": 1})
    new_init = await _init_subentry(hass, tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert new_init.get("type") is FlowResultType.FORM
    assert new_init.get("step_id") == "user"
    step_details = await _configure_subentry(
        hass, new_init, {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW}
    )
    assert step_details.get("type") is FlowResultType.FORM
    assert step_details.get("step_id") == "details"
    step_sb_pct = await _configure_subentry(
        hass,
        new_init,
        {
            CONF_ROOM_NAME: "Attic Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.attic_fan",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert step_sb_pct.get("type") is FlowResultType.FORM
    assert step_sb_pct.get("step_id") == "standby_baseline"
    attic_created = await _configure_subentry(hass, new_init, {CONF_STANDBY_BASELINE_FAN_PCT: 30.0})
    assert attic_created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_c = next(iter(tent_c.subentries.values()))
    assert sub_c.data[CONF_STANDBY_BASELINE_FAN_PCT] == 30.0

    # Reconfigure Lung Room on Tent C with a preset-capable fan (tests preset_modes + reconfigure)
    hass.states.async_set(
        "fan.attic_preset_fan",
        "on",
        {"supported_features": 8, "preset_modes": ["eco", "low", "boost"]},
    )
    reconf_c = await _init_reconfigure_subentry(
        hass, tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM, sub_c.subentry_id
    )
    assert reconf_c.get("type") is FlowResultType.FORM
    assert reconf_c.get("step_id") == "reconfigure"
    rec_c_sb = await _configure_subentry(
        hass,
        reconf_c,
        {
            CONF_ROOM_NAME: "Attic Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.attic_preset_fan",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert rec_c_sb.get("type") is FlowResultType.FORM
    assert rec_c_sb.get("step_id") == "standby_baseline"
    rec_c_done = await _configure_subentry(hass, reconf_c, {CONF_STANDBY_BASELINE_PRESET: "eco"})
    assert rec_c_done.get("type") is FlowResultType.ABORT
    assert rec_c_done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    refreshed_c = tent_c.subentries[sub_c.subentry_id]
    assert refreshed_c.data[CONF_STANDBY_BASELINE_PRESET] == "eco"
    assert CONF_STANDBY_BASELINE_FAN_PCT not in refreshed_c.data


async def test_lung_room_reconfigure_sibling_sync_clamping_and_dashboard_dedup(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room reconfigure sibling sync, live number clamping, and dashboard deduplication."""
    tent_a, tent_b, _tent_c, sub_a = await _setup_shared_lung_room_tents(hass)

    # Reconfigure Lung Room on Tent A (with validation check + direct release_only completion)
    reconf = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM, sub_a.subentry_id
    )
    assert reconf.get("type") is FlowResultType.FORM
    assert reconf.get("step_id") == "reconfigure"
    bad_rec = await _configure_subentry(
        hass,
        reconf,
        {
            CONF_ROOM_NAME: "",
            CONF_ROOM_TEMP_SENSORS: [],
            CONF_ROOM_HUMIDITY_SENSORS: [],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_MIN_ROOM_TEMP_C: 24.0,
                CONF_MAX_ROOM_TEMP_C: 20.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 80.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 50.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert bad_rec.get("type") is FlowResultType.FORM
    assert bad_rec.get("step_id") == "reconfigure"
    assert bad_rec.get("errors") == {
        CONF_ROOM_NAME: "invalid_name",
        CONF_ROOM_TEMP_SENSORS: "sensors_required",
        CONF_ROOM_HUMIDITY_SENSORS: "sensors_required",
        "base": "invalid_range",
    }

    ok_rec = await _configure_subentry(
        hass,
        reconf,
        {
            CONF_ROOM_NAME: "Basement Lung Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_basement",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 58.0,
                CONF_MIN_ROOM_TEMP_C: 20.0,
                CONF_MAX_ROOM_TEMP_C: 22.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 15.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 65.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert ok_rec.get("type") is FlowResultType.ABORT
    assert ok_rec.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    # Shared Lung Room sibling Tent B automatically synced to updated limits and ventilation
    synced_sub_b = next(iter(tent_b.subentries.values()))
    assert synced_sub_b.data[CONF_MAX_ROOM_RH_PCT] == 58.0
    assert synced_sub_b.data[CONF_MIN_ROOM_TEMP_C] == 20.0
    assert synced_sub_b.data[CONF_MAX_ROOM_TEMP_C] == 22.0
    assert synced_sub_b.data[CONF_MIN_ROOM_VENTILATION_PCT] == 15.0
    assert synced_sub_b.data[CONF_MAX_ROOM_VENTILATION_PCT] == 65.0

    # Live Lung-Room number entities clamp crossed bounds (0.5 C temp gap) and sync siblings
    for entity_id, value in (
        ("number.basement_lung_room_maximum_room_ventilation", 10.0),
        ("number.basement_lung_room_minimum_room_ventilation", 30.0),
        ("number.basement_lung_room_minimum_comfort_temperature", 23.0),
        ("number.basement_lung_room_maximum_comfort_temperature", 22.0),
    ):
        await hass.services.async_call(
            "number",
            "set_value",
            {"entity_id": entity_id, "value": value},
            blocking=True,
        )
    await hass.async_block_till_done()
    synced_sub_b2 = next(iter(tent_b.subentries.values()))
    assert synced_sub_b2.data[CONF_MIN_ROOM_VENTILATION_PCT] == 30.0
    assert synced_sub_b2.data[CONF_MAX_ROOM_VENTILATION_PCT] == 30.0
    assert synced_sub_b2.data[CONF_MIN_ROOM_TEMP_C] == 21.5
    assert synced_sub_b2.data[CONF_MAX_ROOM_TEMP_C] == 22.0

    # Shared Lung Room deduplicates across Tent A & Tent B (2 rooms -> 4 sections in 2-col layout)
    shared_dash = build_dashboard_config(hass)
    lr_view = next(v for v in shared_dash["views"] if v["path"] == "lung-rooms")
    assert lr_view["title"] == "Lung Rooms"
    assert lr_view["max_columns"] == 2
    assert len(lr_view["sections"]) == 4
    room_status_card = next(
        c
        for c in lr_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "Veg Tent" in room_status_card["context_subtitle"]
    assert "Flower Tent" in room_status_card["context_subtitle"]
    # Dedicated multi-room Lung Room Activity subviews + per-tent Activity subviews (zero native logbook)
    assert all(
        c.get("type") != "logbook"
        for v in shared_dash["views"]
        for s in v["sections"]
        for c in s["cards"]
    )
    lr_act_views = [
        v
        for v in shared_dash["views"]
        if v["path"].startswith("lung-rooms-") and v["path"].endswith("-activity")
    ]
    assert len(lr_act_views) == 2
    assert all(v["back_path"] == "lung-rooms" for v in lr_act_views)
    assert all(v["sections"][0]["cards"][1]["scope"] == "lung_room" for v in lr_act_views)
    veg_activity = next(v for v in shared_dash["views"] if v["path"] == "veg_tent-activity")
    flower_activity = next(v for v in shared_dash["views"] if v["path"] == "flower_tent-activity")
    assert veg_activity["sections"][0]["cards"][1]["include_linked_lung_room"] is True
    assert flower_activity["sections"][0]["cards"][1]["include_linked_lung_room"] is True


async def test_irrigation_zone_subentry_validation_create_and_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify validation, creation, flat storage, and reconfiguration of Irrigation Zones."""
    tent = await create_growbox_entry(hass, "Irrigation Modular Tent")

    irr_init = await _init_subentry(hass, tent.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE)
    assert irr_init.get("type") is FlowResultType.FORM
    assert irr_init.get("step_id") == "user"

    irr_bad = await _configure_subentry(
        hass,
        irr_init,
        _irrigation_payload(
            " ",
            "valve.pot1",
            substrate="coco_rockwool",
            mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            pulse_seconds=40,
            watchdog_seconds=20,
            daily_max_seconds=30,
        ),
    )
    assert irr_bad.get("type") is FlowResultType.FORM
    assert irr_bad.get("errors") == {
        CONF_ZONE_NAME: "invalid_name",
        CONF_SOIL_MOISTURE_SENSOR: "moisture_sensor_required",
        "base": "watchdog_below_pulse",
    }

    irr_bad_daily = await _configure_subentry(
        hass,
        irr_init,
        _irrigation_payload(
            "Pot 1",
            "valve.pot1",
            substrate="coco_rockwool",
            mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            moisture_sensor="sensor.pot1_vwc",
            pulse_seconds=40,
            watchdog_seconds=60,
            daily_max_seconds=30,
        ),
    )
    assert irr_bad_daily.get("type") is FlowResultType.FORM
    assert irr_bad_daily.get("errors") == {"base": "daily_cap_below_pulse"}

    irr_ok = await _configure_subentry(
        hass,
        irr_init,
        _irrigation_payload(
            "Pot 1",
            "valve.pot1",
            substrate="coco_rockwool",
            mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            moisture_sensor="sensor.pot1_vwc",
            pulse_seconds=15,
            watchdog_seconds=45,
            daily_max_seconds=180,
        ),
    )
    assert irr_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    irr_sub = next(
        s for s in tent.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    )
    assert irr_sub.title == "Pot 1"
    assert SECTION_IRRIGATION_SCHEDULE not in irr_sub.data
    assert SECTION_IRRIGATION_SENSORS not in irr_sub.data
    assert irr_sub.data[CONF_PULSE_SECONDS] == 15
    assert irr_sub.data[CONF_MAX_PULSE_WATCHDOG_SECONDS] == 45
    assert irr_sub.data[CONF_DAILY_MAX_SECONDS] == 180

    irr_rec = await _init_reconfigure_subentry(
        hass, tent.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE, irr_sub.subentry_id
    )
    assert irr_rec.get("type") is FlowResultType.FORM
    assert irr_rec.get("step_id") == "reconfigure"
    irr_rec_done = await _configure_subentry(
        hass,
        irr_rec,
        _irrigation_payload(
            "Pot 1 Updated",
            "valve.pot1",
            substrate="living_soil",
            mode=IRRIGATION_MODE_INTERVAL,
            interval_hours=48,
            pulse_seconds=20,
            watchdog_seconds=60,
            daily_max_seconds=120,
        ),
    )
    assert irr_rec_done.get("type") is FlowResultType.ABORT
    assert irr_rec_done.get("reason") == "reconfigure_successful"
    refreshed_irr = tent.subentries[irr_sub.subentry_id]
    assert refreshed_irr.title == "Pot 1 Updated"
    assert SECTION_IRRIGATION_SCHEDULE not in refreshed_irr.data
    assert SECTION_IRRIGATION_SENSORS not in refreshed_irr.data
    assert refreshed_irr.data[CONF_SUBSTRATE_TYPE] == "living_soil"
    assert refreshed_irr.data[CONF_IRRIGATION_MODE] == IRRIGATION_MODE_INTERVAL
    assert refreshed_irr.data[CONF_INTERVAL_HOURS] == 48
    assert refreshed_irr.data[CONF_PULSE_SECONDS] == 20


async def test_phase_recipe_and_curing_container_subentries(hass: HomeAssistant) -> None:
    """Verify validation, creation, and reconfiguration of Phase Recipes and Curing Jars."""
    tent = await create_growbox_entry(hass, "Full Modular Tent")

    # 1) Custom Phase Recipe: test min > max validation, create, and reconfigure
    rec_init = await _init_subentry(hass, tent.entry_id, SUBENTRY_TYPE_PHASE_RECIPE)
    assert rec_init.get("type") is FlowResultType.FORM
    assert rec_init.get("step_id") == "user"
    rec_bad = await _configure_subentry(
        hass,
        rec_init,
        _phase_recipe_payload(
            " ",
            base_phase="late_flower",
            photoperiod_hours=12.0,
            day_low=25.0,
            day_high=22.0,
            night_low=21.0,
            night_high=18.0,
            rh_low=55.0,
            rh_high=45.0,
            vpd_low=1.6,
            vpd_high=1.2,
        ),
    )
    assert rec_bad.get("type") is FlowResultType.FORM
    assert rec_bad.get("errors") == {
        CONF_RECIPE_NAME: "invalid_name",
        "base": "min_above_max",
    }

    rec_ok = await _configure_subentry(
        hass,
        rec_init,
        _phase_recipe_payload(
            "Autumn Terp Finish",
            base_phase="late_flower",
            photoperiod_hours=11.5,
            day_low=21.0,
            day_high=23.0,
            night_low=17.0,
            night_high=19.0,
            rh_low=42.0,
            rh_high=47.0,
            vpd_low=1.35,
            vpd_high=1.55,
        ),
    )
    assert rec_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    recipe_sub = next(
        s for s in tent.subentries.values() if s.subentry_type == SUBENTRY_TYPE_PHASE_RECIPE
    )
    assert recipe_sub.title == "Autumn Terp Finish"
    assert SECTION_RECIPE_TEMPERATURES not in recipe_sub.data
    assert SECTION_RECIPE_HUMIDITY_VPD not in recipe_sub.data
    assert recipe_sub.data[CONF_PHOTOPERIOD_HOURS_ON] == 11.5

    rec_edit = await _init_reconfigure_subentry(
        hass, tent.entry_id, SUBENTRY_TYPE_PHASE_RECIPE, recipe_sub.subentry_id
    )
    assert rec_edit.get("type") is FlowResultType.FORM
    assert rec_edit.get("step_id") == "reconfigure"
    rec_edit_done = await _configure_subentry(
        hass,
        rec_edit,
        _phase_recipe_payload(
            "Autumn Terp Finish v2",
            base_phase=str(recipe_sub.data[CONF_BASE_PHASE]),
            photoperiod_hours=float(recipe_sub.data[CONF_PHOTOPERIOD_HOURS_ON]),
            day_low=float(recipe_sub.data[CONF_DAY_TEMP_LOW_C]),
            day_high=float(recipe_sub.data[CONF_DAY_TEMP_HIGH_C]),
            night_low=float(recipe_sub.data[CONF_NIGHT_TEMP_LOW_C]),
            night_high=float(recipe_sub.data[CONF_NIGHT_TEMP_HIGH_C]),
            rh_low=float(recipe_sub.data[CONF_TARGET_RH_LOW_PCT]),
            rh_high=float(recipe_sub.data[CONF_TARGET_RH_HIGH_PCT]),
            vpd_low=float(recipe_sub.data[CONF_TARGET_VPD_LOW_KPA]),
            vpd_high=float(recipe_sub.data[CONF_TARGET_VPD_HIGH_KPA]),
        ),
    )
    assert rec_edit_done.get("type") is FlowResultType.ABORT
    assert rec_edit_done.get("reason") == "reconfigure_successful"
    refreshed_recipe = tent.subentries[recipe_sub.subentry_id]
    assert refreshed_recipe.title == "Autumn Terp Finish v2"
    assert SECTION_RECIPE_TEMPERATURES not in refreshed_recipe.data
    assert SECTION_RECIPE_HUMIDITY_VPD not in refreshed_recipe.data

    # 2) Curing Container: test empty name, optional temp sensor, create, and reconfigure
    jar_init = await _init_subentry(hass, tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER)
    assert jar_init.get("type") is FlowResultType.FORM
    assert jar_init.get("step_id") == "user"
    jar_bad = await _configure_subentry(
        hass,
        jar_init,
        {
            CONF_CONTAINER_NAME: " ",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert jar_bad.get("type") is FlowResultType.FORM
    assert jar_bad.get("errors") == {CONF_CONTAINER_NAME: "invalid_name"}

    jar_ok = await _configure_subentry(
        hass,
        jar_init,
        {
            CONF_CONTAINER_NAME: "Jar #1 — Super Lemon Haze",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.jar1_temp",
            CONF_BURP_ALERT_RH_PCT: 63.5,
        },
    )
    assert jar_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    jar_sub = next(
        s for s in tent.subentries.values() if s.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
    )
    assert jar_sub.title == "Jar #1 — Super Lemon Haze"
    assert jar_sub.data[CONF_CONTAINER_TEMP_SENSOR] == "sensor.jar1_temp"
    assert jar_sub.data[CONF_BURP_ALERT_RH_PCT] == 63.5

    jar_edit = await _init_reconfigure_subentry(
        hass, tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER, jar_sub.subentry_id
    )
    assert jar_edit.get("type") is FlowResultType.FORM
    assert jar_edit.get("step_id") == "reconfigure"
    jar_edit_bad = await _configure_subentry(
        hass,
        jar_edit,
        {
            CONF_CONTAINER_NAME: "",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 63.5,
        },
    )
    assert jar_edit_bad.get("type") is FlowResultType.FORM
    assert jar_edit_bad.get("errors") == {CONF_CONTAINER_NAME: "invalid_name"}
    jar_edit_ok = await _configure_subentry(
        hass,
        jar_edit,
        {
            CONF_CONTAINER_NAME: "Grove Bag #1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert jar_edit_ok.get("type") is FlowResultType.ABORT
    assert jar_edit_ok.get("reason") == "reconfigure_successful"
    refreshed_jar = tent.subentries[jar_sub.subentry_id]
    assert refreshed_jar.title == "Grove Bag #1"
    assert CONF_CONTAINER_TEMP_SENSOR not in refreshed_jar.data

    # Reconfiguring a subentry while parent entry is unloaded uses async_update_reload_and_abort
    assert await hass.config_entries.async_unload(tent.entry_id)
    unloaded_edit = await _init_reconfigure_subentry(
        hass, tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER, jar_sub.subentry_id
    )
    assert unloaded_edit.get("type") is FlowResultType.FORM
    unloaded_done = await _configure_subentry(
        hass,
        unloaded_edit,
        {
            CONF_CONTAINER_NAME: "Grove Bag #1 Reloaded",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert unloaded_done.get("type") is FlowResultType.ABORT
    assert unloaded_done.get("reason") == "reconfigure_successful"
    assert tent.subentries[jar_sub.subentry_id].title == "Grove Bag #1 Reloaded"


async def _create_autoflower_tent(hass: HomeAssistant) -> config_entries.ConfigEntry[object]:
    """Create an autoflower growbox entry via the 3-step ConfigFlow."""
    init_af = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert init_af.get("type") is FlowResultType.FORM
    s2 = await hass.config_entries.flow.async_configure(
        str(init_af["flow_id"]),
        {
            CONF_NAME: "Autoflower Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert s2.get("type") is FlowResultType.FORM
    s3 = await hass.config_entries.flow.async_configure(str(s2["flow_id"]), {})
    assert s3.get("type") is FlowResultType.FORM
    done = await hass.config_entries.flow.async_configure(
        str(s3["flow_id"]), {CONF_OPERATING_MODE: "autopilot"}
    )
    assert done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    return hass.config_entries.async_entries(DOMAIN)[-1]


async def test_options_flow_autoflower_door_debounce_and_camera_guard(
    hass: HomeAssistant,
) -> None:
    """Verify autoflower tuning hours, tent door debounce delay, and camera snapshot guard."""
    af_entry = await _create_autoflower_tent(hass)

    opt_m = await hass.config_entries.options.async_init(af_entry.entry_id)
    assert opt_m.get("type") is FlowResultType.MENU
    af_tune = await hass.config_entries.options.async_configure(
        str(opt_m["flow_id"]), {"next_step_id": "tuning"}
    )
    assert af_tune.get("type") is FlowResultType.FORM
    tune_done = await hass.config_entries.options.async_configure(
        str(af_tune["flow_id"]),
        {CONF_AUTOFLOWER_HOURS_ON: 20.0},
    )
    assert tune_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert af_entry.options[CONF_AUTOFLOWER_HOURS_ON] == 20.0

    # Tent door debounce delay saved via auxiliary_sensors
    opt_m2 = await hass.config_entries.options.async_init(af_entry.entry_id)
    aux_f = await hass.config_entries.options.async_configure(
        str(opt_m2["flow_id"]), {"next_step_id": "auxiliary_sensors"}
    )
    assert aux_f.get("type") is FlowResultType.FORM
    aux_done = await hass.config_entries.options.async_configure(
        str(aux_f["flow_id"]),
        {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 25},
    )
    assert aux_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert af_entry.options[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 25

    # Camera snapshots > 0 without tent_camera yields form error
    opt_m3 = await hass.config_entries.options.async_init(af_entry.entry_id)
    cam_f = await hass.config_entries.options.async_configure(
        str(opt_m3["flow_id"]), {"next_step_id": "camera"}
    )
    assert cam_f.get("type") is FlowResultType.FORM
    cam_err = await hass.config_entries.options.async_configure(
        str(cam_f["flow_id"]),
        {CONF_CAMERA_SNAPSHOTS_PER_DAY: "2"},
    )
    assert cam_err.get("type") is FlowResultType.FORM
    assert cam_err.get("errors") == {CONF_CAMERA_SNAPSHOTS_PER_DAY: "camera_required_for_snapshots"}


async def test_subentry_duplicate_name_guards_and_dynamic_defaults(
    hass: HomeAssistant,
) -> None:
    """Verify subentry duplicate name errors (user + reconfigure) and dynamic Zone/Jar defaults."""
    af_entry = await _create_autoflower_tent(hass)

    z1_init = await _init_subentry(hass, af_entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE)
    z1_ok = await _configure_subentry(hass, z1_init, _irrigation_payload("Zone 1", "switch.pump1"))
    assert z1_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    z2_init = await _init_subentry(hass, af_entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE)
    assert _marker_default(_flow_markers(z2_init)[CONF_ZONE_NAME]) == "Zone 2"
    z2_dup = await _configure_subentry(hass, z2_init, _irrigation_payload("Zone 1", "switch.pump2"))
    assert z2_dup.get("type") is FlowResultType.FORM
    assert z2_dup.get("errors") == {CONF_ZONE_NAME: "name_already_exists"}
    z2_ok = await _configure_subentry(hass, z2_init, _irrigation_payload("Zone 2", "switch.pump2"))
    assert z2_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    zones = [
        s for s in af_entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    ]
    z2_rec = await _init_reconfigure_subentry(
        hass, af_entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE, zones[1].subentry_id
    )
    z2_rec_dup = await _configure_subentry(
        hass,
        z2_rec,
        _irrigation_payload(
            "Zone 1",
            str(zones[1].data[CONF_IRRIGATION_ACTUATOR]),
            substrate=str(zones[1].data[CONF_SUBSTRATE_TYPE]),
            mode=str(zones[1].data[CONF_IRRIGATION_MODE]),
            interval_hours=int(zones[1].data[CONF_INTERVAL_HOURS]),
            pulse_seconds=int(zones[1].data[CONF_PULSE_SECONDS]),
            watchdog_seconds=int(zones[1].data[CONF_MAX_PULSE_WATCHDOG_SECONDS]),
            daily_max_seconds=int(zones[1].data[CONF_DAILY_MAX_SECONDS]),
        ),
    )
    assert z2_rec_dup.get("type") is FlowResultType.FORM
    assert z2_rec_dup.get("errors") == {CONF_ZONE_NAME: "name_already_exists"}

    # Phase recipe & curing container duplicate checks (cross-type name reuse stays allowed)
    r1 = await _init_subentry(hass, af_entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE)
    r1_ok = await _configure_subentry(hass, r1, _phase_recipe_payload("Zone 1"))
    assert r1_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    r2 = await _init_subentry(hass, af_entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE)
    r2_dup = await _configure_subentry(hass, r2, _phase_recipe_payload("Zone 1"))
    assert r2_dup.get("type") is FlowResultType.FORM
    assert r2_dup.get("errors") == {CONF_RECIPE_NAME: "name_already_exists"}
    r2_ok = await _configure_subentry(hass, r2, _phase_recipe_payload("Recipe 2"))
    assert r2_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    recipes = [
        s for s in af_entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_PHASE_RECIPE
    ]
    r2_rec = await _init_reconfigure_subentry(
        hass, af_entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE, recipes[1].subentry_id
    )
    r2_rec_dup = await _configure_subentry(hass, r2_rec, _phase_recipe_payload("Zone 1"))
    assert r2_rec_dup.get("type") is FlowResultType.FORM
    assert r2_rec_dup.get("errors") == {CONF_RECIPE_NAME: "name_already_exists"}

    j1 = await _init_subentry(hass, af_entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER)
    j1_ok = await _configure_subentry(
        hass,
        j1,
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert j1_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    j2 = await _init_subentry(hass, af_entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER)
    assert _marker_default(_flow_markers(j2)[CONF_CONTAINER_NAME]) == "Jar 2"
    j2_dup = await _configure_subentry(
        hass,
        j2,
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert j2_dup.get("type") is FlowResultType.FORM
    assert j2_dup.get("errors") == {CONF_CONTAINER_NAME: "name_already_exists"}
    j2_ok = await _configure_subentry(
        hass,
        j2,
        {
            CONF_CONTAINER_NAME: "Jar 2",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert j2_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    jars = [
        s for s in af_entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
    ]
    j2_rec = await _init_reconfigure_subentry(
        hass, af_entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER, jars[1].subentry_id
    )
    j2_rec_dup = await _configure_subentry(
        hass,
        j2_rec,
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert j2_rec_dup.get("type") is FlowResultType.FORM
    assert j2_rec_dup.get("errors") == {CONF_CONTAINER_NAME: "name_already_exists"}


async def test_reconfigure_phase_revert_and_flower_day_clamping(
    hass: HomeAssistant,
) -> None:
    """Verify reconfigure phase revert refreshes coordinator and flower-day bounds clamp safely."""
    af_entry = await _create_autoflower_tent(hass)

    # Reconfigure reverting phase back to original entry.data refreshes live coordinator
    coord = cast(KrautControlConfigEntry, af_entry).runtime_data.coordinator
    await coord.async_select_phase_option("late_flower")
    assert coord.stored_state.active_phase is GrowthPhase.LATE_FLOWER
    rc1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": af_entry.entry_id},
    )
    assert rc1.get("type") is FlowResultType.FORM
    rc2 = await hass.config_entries.flow.async_configure(
        str(rc1["flow_id"]),
        {
            CONF_NAME: "Autoflower Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert rc2.get("type") is FlowResultType.FORM
    rc3 = await hass.config_entries.flow.async_configure(str(rc2["flow_id"]), {})
    assert rc3.get("type") is FlowResultType.FORM
    rc_done = await hass.config_entries.flow.async_configure(
        str(rc3["flow_id"]), {CONF_OPERATING_MODE: "autopilot"}
    )
    assert rc_done.get("type") is FlowResultType.ABORT
    assert rc_done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert coord.data.snapshot.targets.phase is GrowthPhase.EARLY_VEG

    # Flower-day bounce out of flower and back must not double-count +1 day
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    st = StoredGrowboxState(active_phase=GrowthPhase.EARLY_FLOWER)
    st.flower_started_at = now - timedelta(days=20, hours=4)
    st.counters = PersistentCounters(
        run_started_at=now - timedelta(days=30),
        phase_started_at=now - timedelta(days=10),
    )
    apply_phase_change(st, now=now, next_phase=GrowthPhase.EARLY_VEG)
    assert st.completed_flower_days == 20
    apply_phase_change(st, now=now + timedelta(seconds=10), next_phase=GrowthPhase.EARLY_FLOWER)
    assert st.completed_flower_days == 20
    assert st.flower_started_at == now + timedelta(seconds=10)

    # Shifting phase_day earlier than run_started_at clamps run_started_at <= flower_started_at
    st2 = StoredGrowboxState(active_phase=GrowthPhase.LATE_FLOWER)
    st2.flower_started_at = now - timedelta(days=25)
    st2.counters = PersistentCounters(
        run_started_at=now - timedelta(days=28),
        phase_started_at=now - timedelta(days=5),
    )
    apply_set_phase_day(st2, now=now, phase_day=15)
    assert st2.flower_started_at is not None
    assert st2.counters.run_started_at is not None
    assert st2.counters.run_started_at <= st2.flower_started_at


async def test_lung_room_subentry_quiet_hours_section_flattens_and_reconfigures(
    hass: HomeAssistant,
) -> None:
    """Verify collapsible Lung-Room quiet hours section flattens into subentry.data cleanly."""
    entry = make_growbox_entry(name="Bedroom Tent")
    entry.add_to_hass(hass)

    res = await _init_subentry(hass, entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert res.get("type") is FlowResultType.FORM
    assert res.get("step_id") == "details"

    created = await _configure_subentry(
        hass,
        res,
        {
            CONF_ROOM_NAME: "Bedroom",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_mode",
            },
            SECTION_LUNG_ROOM_QUIET_HOURS: {
                CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True,
                CONF_LUNG_ROOM_QUIET_HOURS_START: "22:30:00",
                CONF_LUNG_ROOM_QUIET_HOURS_END: "06:30:00",
                CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 25.0,
                CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: True,
            },
        },
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    sub = next(iter(entry.subentries.values()))
    assert SECTION_LUNG_ROOM_VENTILATION not in sub.data
    assert SECTION_LUNG_ROOM_APPLIANCES not in sub.data
    assert SECTION_LUNG_ROOM_LIMITS not in sub.data
    assert SECTION_LUNG_ROOM_QUIET_HOURS not in sub.data
    assert sub.data[CONF_ROOM_VENTILATION_ENTITY] == "select.meltem_mode"
    assert sub.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True
    assert sub.data[CONF_LUNG_ROOM_QUIET_HOURS_START] == "22:30:00"
    assert sub.data[CONF_LUNG_ROOM_QUIET_HOURS_END] == "06:30:00"
    assert sub.data[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 25.0
    assert sub.data[CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES] is True

    # Reconfigure preserves flat storage and updates quiet hours cleanly
    reconf = await _init_reconfigure_subentry(
        hass, entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM, sub.subentry_id
    )
    assert reconf.get("type") is FlowResultType.FORM
    assert reconf.get("step_id") == "reconfigure"
    updated = await _configure_subentry(
        hass,
        reconf,
        {
            CONF_ROOM_NAME: "Bedroom",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_mode",
            },
            SECTION_LUNG_ROOM_QUIET_HOURS: {
                CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: False,
                CONF_LUNG_ROOM_QUIET_HOURS_START: "23:00:00",
                CONF_LUNG_ROOM_QUIET_HOURS_END: "07:00:00",
                CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 20.0,
                CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: False,
            },
        },
    )
    assert updated.get("type") is FlowResultType.ABORT
    assert updated.get("reason") == "reconfigure_successful"
    refreshed = entry.subentries[sub.subentry_id]
    assert refreshed.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is False
    assert refreshed.data[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 20.0


def test_subentry_sections_collapse_defaults_and_flat_storage() -> None:
    """Verify collapse defaults and legacy flat-data expansion for all 3 grouped subentry forms."""
    # 1) Lung Room: defaults collapse all 4 sections; flat legacy data expands matching sections
    lr_schema = build_lung_room_schema({})
    assert list(_schema_markers(lr_schema)) == [
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_FIRE_DETECTORS,
        SECTION_LUNG_ROOM_VENTILATION,
        SECTION_LUNG_ROOM_APPLIANCES,
        SECTION_LUNG_ROOM_LIMITS,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    ]
    lr_default_sections = _schema_sections(lr_schema)
    for sec_key in (
        SECTION_LUNG_ROOM_VENTILATION,
        SECTION_LUNG_ROOM_APPLIANCES,
        SECTION_LUNG_ROOM_LIMITS,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    ):
        assert lr_default_sections[sec_key].options["collapsed"] is True

    lr_custom_sections = _schema_sections(
        build_lung_room_schema(
            {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem",
                CONF_MAX_ROOM_RH_PCT: 58.0,
            }
        )
    )
    assert lr_custom_sections[SECTION_LUNG_ROOM_VENTILATION].options["collapsed"] is False
    assert lr_custom_sections[SECTION_LUNG_ROOM_APPLIANCES].options["collapsed"] is True
    assert lr_custom_sections[SECTION_LUNG_ROOM_LIMITS].options["collapsed"] is False
    assert lr_custom_sections[SECTION_LUNG_ROOM_QUIET_HOURS].options["collapsed"] is True

    # 2) Irrigation Zone: defaults collapse all 3 sections; custom settings expand them
    irr_schema = build_irrigation_zone_schema({})
    assert list(_schema_markers(irr_schema)) == [
        CONF_ZONE_NAME,
        CONF_IRRIGATION_ACTUATOR,
        CONF_SUBSTRATE_TYPE,
        CONF_IRRIGATION_MODE,
        CONF_SOIL_MOISTURE_SENSOR,
        SECTION_IRRIGATION_SCHEDULE,
        SECTION_IRRIGATION_CUSTOM_VWC,
        SECTION_IRRIGATION_SENSORS,
    ]
    irr_default_sections = _schema_sections(irr_schema)
    assert irr_default_sections[SECTION_IRRIGATION_SCHEDULE].options["collapsed"] is True
    assert irr_default_sections[SECTION_IRRIGATION_CUSTOM_VWC].options["collapsed"] is True
    assert irr_default_sections[SECTION_IRRIGATION_SENSORS].options["collapsed"] is True

    irr_custom_sections = _schema_sections(
        build_irrigation_zone_schema(
            {
                CONF_PULSE_SECONDS: 25,
                CONF_CUSTOM_VWC_LOW_PCT: 30.0,
                CONF_CUSTOM_VWC_HIGH_PCT: 50.0,
                CONF_EC_SENSOR: "sensor.ec",
            }
        )
    )
    assert irr_custom_sections[SECTION_IRRIGATION_SCHEDULE].options["collapsed"] is False
    assert irr_custom_sections[SECTION_IRRIGATION_CUSTOM_VWC].options["collapsed"] is False
    assert irr_custom_sections[SECTION_IRRIGATION_SENSORS].options["collapsed"] is False

    # 3) Phase Recipe: 4 core fields on top + 2 always-open visual sections
    rec_schema = build_phase_recipe_schema({})
    assert list(_schema_markers(rec_schema)) == [
        CONF_RECIPE_NAME,
        CONF_BASE_PHASE,
        CONF_PHOTOPERIOD_HOURS_ON,
        CONF_TARGET_LIGHT_INTENSITY_PCT,
        SECTION_RECIPE_TEMPERATURES,
        SECTION_RECIPE_HUMIDITY_VPD,
    ]
    rec_sections = _schema_sections(rec_schema)
    assert rec_sections[SECTION_RECIPE_TEMPERATURES].options["collapsed"] is False
    assert rec_sections[SECTION_RECIPE_HUMIDITY_VPD].options["collapsed"] is False


async def test_lung_room_collision_vent_range_and_standby_cleanup(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room validation, duplicate name collisions, and standby preset cleanup."""
    tent_a = await create_growbox_entry(hass, "Room Tent A")
    tent_b = await create_growbox_entry(hass, "Room Tent B")

    # 1) Create Lung Room "Basement" on Tent A with apply_baseline_preset
    hass.states.async_set(
        "select.kwl_mode",
        "low",
        {"options": ["low", "medium", "high"]},
    )
    lr_a = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert lr_a.get("type") is FlowResultType.FORM
    assert lr_a.get("step_id") == "details"

    # Test distinct ventilation range error & identical supply/extract fan rejection
    vent_err = await _configure_subentry(
        hass,
        lr_a,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_TEMP_C: 18.0,
                CONF_MAX_ROOM_TEMP_C: 24.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 70.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 40.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert vent_err.get("type") is FlowResultType.FORM
    assert vent_err.get("errors") == {"base": "invalid_ventilation_range"}

    same_fan_err = await _configure_subentry(
        hass,
        lr_a,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_same",
                CONF_ROOM_EXTRACT_FAN: "fan.kwl_same",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
            },
        },
    )
    assert same_fan_err.get("type") is FlowResultType.FORM
    assert same_fan_err.get("errors") == {"base": "extract_fan_required"}

    sb_a = await _configure_subentry(
        hass,
        lr_a,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.kwl_mode",
                CONF_ROOM_EXTRACT_FAN: "fan.kwl_extract",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
            },
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_SHADING_COVERS: ["cover.east"],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert sb_a.get("type") is FlowResultType.FORM
    assert sb_a.get("step_id") == "standby_baseline"
    # Blank custom standby preset is rejected
    blank_preset = await _configure_subentry(hass, lr_a, {CONF_STANDBY_BASELINE_PRESET: "   "})
    assert blank_preset.get("type") is FlowResultType.FORM
    assert blank_preset.get("errors") == {CONF_STANDBY_BASELINE_PRESET: "invalid_preset"}
    a_done = await _configure_subentry(hass, lr_a, {CONF_STANDBY_BASELINE_PRESET: "medium"})
    assert a_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_a = next(iter(tent_a.subentries.values()))
    assert sub_a.data[CONF_STANDBY_BASELINE_PRESET] == "medium"

    # 2) Tent B chooses "new room" -> colliding name "Basement" is rejected
    lr_b = await _init_subentry(hass, tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    lr_b_det = await _configure_subentry(
        hass, lr_b, {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW}
    )
    assert lr_b_det.get("type") is FlowResultType.FORM
    assert lr_b_det.get("step_id") == "details"
    dup_room = await _configure_subentry(
        hass,
        lr_b,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh2"],
        },
    )
    assert dup_room.get("type") is FlowResultType.FORM
    assert dup_room.get("errors") == {CONF_ROOM_NAME: "name_already_exists"}

    b_done = await _configure_subentry(
        hass,
        lr_b,
        {
            CONF_ROOM_NAME: "Office",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh2"],
        },
    )
    assert b_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_b = next(iter(tent_b.subentries.values()))

    # 3) Tent B reconfigure cannot rename "Office" into existing "Basement"
    rec_b = await _init_reconfigure_subentry(
        hass, tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM, sub_b.subentry_id
    )
    rec_b_dup = await _configure_subentry(
        hass,
        rec_b,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh2"],
        },
    )
    assert rec_b_dup.get("type") is FlowResultType.FORM
    assert rec_b_dup.get("errors") == {CONF_ROOM_NAME: "name_already_exists"}

    # 4) Tent A reconfigure: clearing shading_covers stays cleared on validation error,
    #    and switching to release_only strips stale standby_baseline_preset
    rec_a = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM, sub_a.subentry_id
    )
    rec_a_err = await _configure_subentry(
        hass,
        rec_a,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {},
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_TEMP_C: 25.0,
                CONF_MAX_ROOM_TEMP_C: 20.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert rec_a_err.get("type") is FlowResultType.FORM
    assert rec_a_err.get("errors") == {"base": "invalid_range"}
    app_sec = _flow_sections(rec_a_err)[SECTION_LUNG_ROOM_APPLIANCES]
    assert _schema_markers(app_sec.schema)[CONF_SHADING_COVERS].description is None

    rec_a_ok = await _configure_subentry(
        hass,
        rec_a,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.kwl_mode",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: False,
            },
            SECTION_LUNG_ROOM_APPLIANCES: {},
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_TEMP_C: 18.0,
                CONF_MAX_ROOM_TEMP_C: 24.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert rec_a_ok.get("type") is FlowResultType.ABORT
    assert rec_a_ok.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    refreshed_a = tent_a.subentries[sub_a.subentry_id]
    assert CONF_STANDBY_BASELINE_PRESET not in refreshed_a.data
    assert CONF_STANDBY_BASELINE_FAN_PCT not in refreshed_a.data

    # Verify _RoomConfigSignature neutralizes stale standby preset for release_only too
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    legacy_sub = config_entries.ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Basement",
        unique_id="lung_room:basement",
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_VENTILATION_ENTITY: "select.kwl_mode",
                CONF_STANDBY_RELEASE_POLICY: "release_only",
                CONF_STANDBY_BASELINE_PRESET: "stale_eco",
            }
        ),
    )
    sig_legacy, *_ = arbiter._parse_room_config_signature("basement", legacy_sub)
    sig_clean, *_ = arbiter._parse_room_config_signature("basement", refreshed_a)
    assert sig_legacy == sig_clean


async def test_irrigation_curing_reconfigure_errors_and_schema_resilience(
    hass: HomeAssistant,
) -> None:
    """Verify Irrigation/Curing validation errors and subentry schema None/corrupt resilience."""
    tent_a = await create_growbox_entry(hass, "Schema Tent A")

    # 1) Irrigation reconfigure keeps cleared moisture sensor on error & rejects empty actuator
    assert _validate_irrigation_zone(
        {
            CONF_ZONE_NAME: "Zone Empty",
            CONF_IRRIGATION_ACTUATOR: "",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            CONF_PULSE_SECONDS: 15,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
            CONF_DAILY_MAX_SECONDS: 180,
        }
    ) == {CONF_IRRIGATION_ACTUATOR: "actuator_required"}

    irr_i = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE)
    irr_created = await _configure_subentry(
        hass,
        irr_i,
        {
            CONF_ZONE_NAME: "Zone Clear",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_clear",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_1",
        },
    )
    assert irr_created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    irr_sub = next(
        s for s in tent_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    )
    irr_rec = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE, irr_sub.subentry_id
    )
    irr_rec_err = await _configure_subentry(
        hass,
        irr_rec,
        {
            CONF_ZONE_NAME: "Zone Clear",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_clear",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
        },
    )
    assert irr_rec_err.get("type") is FlowResultType.FORM
    assert irr_rec_err.get("errors") == {CONF_SOIL_MOISTURE_SENSOR: "moisture_sensor_required"}
    assert _flow_markers(irr_rec_err)[CONF_SOIL_MOISTURE_SENSOR].description is None

    # 2) Curing container rejects empty humidity sensor (defensive handler validation)
    jar_flow = CuringContainerSubentryFlow()
    jar_flow.hass = hass
    jar_flow.handler = (tent_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER)
    jar_err = await jar_flow.async_step_user(
        {
            CONF_CONTAINER_NAME: "Jar Empty",
            CONF_CONTAINER_HUMIDITY_SENSOR: "   ",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        }
    )
    assert jar_err.get("type") is FlowResultType.FORM
    assert jar_err.get("errors") == {CONF_CONTAINER_HUMIDITY_SENSOR: "sensor_required"}

    # 3) Subentry schemas fall back to safe defaults on None / corrupt / omitted values
    hass.states.async_set("fan.none_features", "on", {"supported_features": None})
    sb_none = build_lung_room_standby_schema(
        hass,
        {
            CONF_ROOM_VENTILATION_ENTITY: "fan.none_features",
            CONF_STANDBY_BASELINE_FAN_PCT: None,
        },
    )
    assert (
        _marker_default(_schema_markers(sb_none)[CONF_STANDBY_BASELINE_FAN_PCT])
        == DEFAULT_STANDBY_BASELINE_FAN_PCT
    )
    # Standby schema with no ventilation entity or offline select entity resolves cleanly
    sb_empty = build_lung_room_standby_schema(hass, {})
    assert (
        _marker_default(_schema_markers(sb_empty)[CONF_STANDBY_BASELINE_FAN_PCT])
        == DEFAULT_STANDBY_BASELINE_FAN_PCT
    )
    sb_offline_select = build_lung_room_standby_schema(
        hass,
        {CONF_ROOM_VENTILATION_ENTITY: "select.offline_kwl"},
    )
    assert (
        _marker_default(_schema_markers(sb_offline_select)[CONF_STANDBY_BASELINE_PRESET]) == "low"
    )

    lr_corrupt = build_lung_room_schema(
        {
            CONF_MAX_ROOM_RH_PCT: None,
            CONF_MIN_ROOM_TEMP_C: "bad",
            CONF_WINDOW_SENSORS: "binary_sensor.win1",
            CONF_LUNG_ROOM_QUIET_HOURS_START: "not-a-time",
        }
    )
    lr_sections = _schema_sections(lr_corrupt)
    assert lr_sections[SECTION_LUNG_ROOM_VENTILATION].options["collapsed"] is False
    limits_markers = _schema_markers(lr_sections[SECTION_LUNG_ROOM_LIMITS].schema)
    assert _marker_default(limits_markers[CONF_MAX_ROOM_RH_PCT]) == DEFAULT_LUNG_ROOM_MAX_RH_PCT
    assert _marker_default(limits_markers[CONF_MIN_ROOM_TEMP_C]) == DEFAULT_LUNG_ROOM_MIN_TEMP_C
    quiet_markers = _schema_markers(lr_sections[SECTION_LUNG_ROOM_QUIET_HOURS].schema)
    assert _marker_default(quiet_markers[CONF_LUNG_ROOM_QUIET_HOURS_START]) == (
        DEFAULT_QUIET_HOURS_START
    )

    irr_corrupt = build_irrigation_zone_schema(
        {CONF_IRRIGATION_ACTUATOR: "", CONF_PULSE_SECONDS: None}
    )
    assert _marker_default(_schema_markers(irr_corrupt)[CONF_IRRIGATION_ACTUATOR]) is vol.UNDEFINED
    sched_markers = _schema_markers(
        _schema_sections(irr_corrupt)[SECTION_IRRIGATION_SCHEDULE].schema
    )
    assert _marker_default(sched_markers[CONF_PULSE_SECONDS]) == DEFAULT_PULSE_SECONDS

    rec_corrupt = build_phase_recipe_schema(
        {CONF_DAY_TEMP_LOW_C: None, CONF_PHOTOPERIOD_HOURS_ON: "bad"}
    )
    assert _marker_default(_schema_markers(rec_corrupt)[CONF_PHOTOPERIOD_HOURS_ON]) == 12.0
    temp_markers = _schema_markers(
        _schema_sections(rec_corrupt)[SECTION_RECIPE_TEMPERATURES].schema
    )
    assert (
        _marker_default(temp_markers[CONF_DAY_TEMP_LOW_C])
        == PHASE_RECIPE_NUMERIC_DEFAULTS[CONF_DAY_TEMP_LOW_C]
    )

    jar_corrupt = build_curing_container_schema(
        {CONF_CONTAINER_HUMIDITY_SENSOR: "", CONF_BURP_ALERT_RH_PCT: None}
    )
    jar_markers = _schema_markers(jar_corrupt)
    assert _marker_default(jar_markers[CONF_CONTAINER_HUMIDITY_SENSOR]) is vol.UNDEFINED
    assert _marker_default(jar_markers[CONF_BURP_ALERT_RH_PCT]) == DEFAULT_CURING_JAR_BURP_RH_PCT


async def test_irrigation_duplicate_actuator_guard_and_custom_vwc_band(
    hass: HomeAssistant,
) -> None:
    """Verify duplicate-actuator guard & per-zone custom VWC band flow."""
    tent_a = await create_growbox_entry(hass, "Multi-Plant Tent A")
    tent_b = await create_growbox_entry(hass, "Multi-Plant Tent B")

    assert (
        _has_duplicate_irrigation_actuator(hass, "   ", exclude_entry_id=tent_a.entry_id) is False
    )

    # Pure validator checks for custom VWC bounds
    base_payload: dict[str, object] = {
        CONF_ZONE_NAME: "Pot 1",
        CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
        CONF_SUBSTRATE_TYPE: "coco_rockwool",
        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        CONF_PULSE_SECONDS: 15,
        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
        CONF_DAILY_MAX_SECONDS: 180,
    }
    assert _validate_irrigation_zone({**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 30.0}) == {
        "base": "custom_vwc_pair_required"
    }
    assert _validate_irrigation_zone({**base_payload, CONF_CUSTOM_VWC_HIGH_PCT: 50.0}) == {
        "base": "custom_vwc_pair_required"
    }
    assert _validate_irrigation_zone(
        {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 45.0, CONF_CUSTOM_VWC_HIGH_PCT: 47.0}
    ) == {"base": "invalid_custom_vwc_range"}
    assert _validate_irrigation_zone(
        {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 3.0, CONF_CUSTOM_VWC_HIGH_PCT: 50.0}
    ) == {"base": "invalid_custom_vwc_range"}
    assert _validate_irrigation_zone(
        {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: "bad", CONF_CUSTOM_VWC_HIGH_PCT: 50.0}
    ) == {"base": "invalid_custom_vwc_range"}
    assert (
        _validate_irrigation_zone(
            {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 28.0, CONF_CUSTOM_VWC_HIGH_PCT: 44.0}
        )
        == {}
    )

    # 1) Create Zone 1 with custom VWC band via flow (after rejecting incomplete bounds)
    z1_init = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE)
    z1_pair_err = await _configure_subentry(
        hass,
        z1_init,
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.mp_vwc_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {CONF_CUSTOM_VWC_LOW_PCT: 28.0},
        },
    )
    assert z1_pair_err.get("type") is FlowResultType.FORM
    assert z1_pair_err.get("errors") == {"base": "custom_vwc_pair_required"}

    z1_ok = await _configure_subentry(
        hass,
        z1_init,
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.mp_vwc_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {
                CONF_CUSTOM_VWC_LOW_PCT: 28.0,
                CONF_CUSTOM_VWC_HIGH_PCT: 44.0,
            },
        },
    )
    assert z1_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    z1 = next(
        s for s in tent_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    )
    assert SECTION_IRRIGATION_CUSTOM_VWC not in z1.data
    assert z1.data[CONF_CUSTOM_VWC_LOW_PCT] == 28.0
    assert z1.data[CONF_CUSTOM_VWC_HIGH_PCT] == 44.0

    # 2) Same-growbox duplicate actuator is rejected (case-insensitive)
    z2_init = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE)
    z2_dup = await _configure_subentry(
        hass,
        z2_init,
        {
            CONF_ZONE_NAME: "Pot 2",
            CONF_IRRIGATION_ACTUATOR: "SWITCH.MP_PUMP_1",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert z2_dup.get("type") is FlowResultType.FORM
    assert z2_dup.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}

    # Distinct actuator succeeds on Tent A
    z2_ok = await _configure_subentry(
        hass,
        z2_init,
        {
            CONF_ZONE_NAME: "Pot 2",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_2",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert z2_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    z2 = next(s for s in tent_a.subentries.values() if s.title == "Pot 2")

    # 3) Cross-growbox duplicate actuator is also rejected
    tb_init = await _init_subentry(hass, tent_b.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE)
    tb_dup = await _configure_subentry(
        hass,
        tb_init,
        {
            CONF_ZONE_NAME: "Tent B Pot",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert tb_dup.get("type") is FlowResultType.FORM
    assert tb_dup.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}

    # 4) Reconfigure Zone 2 trying to steal Zone 1's actuator -> rejected
    z2_rec = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE, z2.subentry_id
    )
    z2_steal = await _configure_subentry(
        hass,
        z2_rec,
        {
            CONF_ZONE_NAME: "Pot 2",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert z2_steal.get("type") is FlowResultType.FORM
    assert z2_steal.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}

    # 5) Reconfigure Zone 1 keeping its own actuator and clearing custom VWC band -> succeeds
    z1_rec = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE, z1.subentry_id
    )
    assert _flow_sections(z1_rec)[SECTION_IRRIGATION_CUSTOM_VWC].options["collapsed"] is False

    z1_rec_ok = await _configure_subentry(
        hass,
        z1_rec,
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.mp_vwc_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {},
        },
    )
    assert z1_rec_ok.get("type") is FlowResultType.ABORT
    assert z1_rec_ok.get("reason") == "reconfigure_successful"
    refreshed_z1 = tent_a.subentries[z1.subentry_id]
    assert CONF_CUSTOM_VWC_LOW_PCT not in refreshed_z1.data
    assert CONF_CUSTOM_VWC_HIGH_PCT not in refreshed_z1.data


async def test_lung_room_key_normalization_syncs_unknown_room_and_avoids_punctuation_collision(
    hass: HomeAssistant,
) -> None:
    """Verify Lung-Room reconfigure sibling sync and name-conflict checks use lung_room_key."""
    for eid, val in (
        ("sensor.lrk_t1", "23.0"),
        ("sensor.lrk_h1", "55.0"),
        ("sensor.lrk_t2", "23.0"),
        ("sensor.lrk_h2", "55.0"),
        ("sensor.lrk_rt", "21.0"),
        ("sensor.lrk_rh", "48.0"),
    ):
        hass.states.async_set(eid, val)

    # 1. Two tents sharing a Lung Room literally named "Unknown" stay linked on reconfigure.
    room_data = {
        CONF_ROOM_NAME: "Unknown",
        CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
        CONF_MAX_ROOM_RH_PCT: 62.0,
    }
    tent_a = make_growbox_entry(
        name="LRK Tent A",
        temp_sensors=("sensor.lrk_t1",),
        humidity_sensors=("sensor.lrk_h1",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Unknown",
                "unique_id": "lung_room:growbox",
                "data": MappingProxyType(room_data),
            }
        ],
    )
    tent_b = make_growbox_entry(
        name="LRK Tent B",
        temp_sensors=("sensor.lrk_t2",),
        humidity_sensors=("sensor.lrk_h2",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Unknown",
                "unique_id": "lung_room:growbox",
                "data": MappingProxyType(room_data),
            }
        ],
    )
    tent_a.add_to_hass(hass)
    tent_b.add_to_hass(hass)

    rec_init = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM, "sub_lr_a"
    )
    assert rec_init.get("type") is FlowResultType.FORM
    rec_done = await _configure_subentry(
        hass,
        rec_init,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
            SECTION_LUNG_ROOM_LIMITS: {CONF_MAX_ROOM_RH_PCT: 58.0},
        },
    )
    assert rec_done.get("type") is FlowResultType.ABORT
    assert rec_done.get("reason") == "reconfigure_successful"
    sib_sub = tent_b.subentries["sub_lr_b"]
    assert sib_sub.title == "Basement"
    assert sib_sub.data[CONF_MAX_ROOM_RH_PCT] == 58.0

    # 2. Punctuation-only Lung Room names do not falsely collide on a shared fallback key.
    tent_c = make_growbox_entry(
        name="LRK Tent C",
        temp_sensors=("sensor.lrk_t1",),
        humidity_sensors=("sensor.lrk_h1",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_c",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "!!!",
                "unique_id": "lung_room:growbox",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "!!!",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
                    }
                ),
            }
        ],
    )
    tent_d = make_growbox_entry(
        name="LRK Tent D",
        temp_sensors=("sensor.lrk_t2",),
        humidity_sensors=("sensor.lrk_h2",),
    )
    tent_c.add_to_hass(hass)
    tent_d.add_to_hass(hass)

    d_init = await _init_subentry(hass, tent_d.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert d_init.get("type") is FlowResultType.FORM
    assert d_init.get("step_id") == "user"
    d_details = await _configure_subentry(
        hass, d_init, {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW}
    )
    assert d_details.get("type") is FlowResultType.FORM
    assert d_details.get("step_id") == "details"
    d_created = await _configure_subentry(
        hass,
        d_details,
        {
            CONF_ROOM_NAME: "???",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
        },
    )
    assert d_created.get("type") is FlowResultType.CREATE_ENTRY


async def test_device_binding_subentry_flow_lifecycle_and_validation(
    hass: HomeAssistant,
) -> None:
    """Verify Device Binding abort, schema options, validation errors, creation, and reconfigure."""
    # 1) Entry with zero actuators aborts with no_actuators_configured
    empty_entry = make_growbox_entry(name="Bare Tent")
    empty_entry.add_to_hass(hass)
    empty_schema = build_device_binding_schema(hass, empty_entry, {})
    assert (
        _marker_default(_schema_markers(empty_schema)[CONF_BINDING_CONTROL_ENTITY]) is vol.UNDEFINED
    )
    aborted = await _init_subentry(hass, empty_entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING)
    assert aborted.get("type") is FlowResultType.ABORT
    assert aborted.get("reason") == "no_actuators_configured"

    # 2) Entry with tent actuators + irrigation zone + sibling entry with irrigation pump
    hass.states.async_set("number.uis_speed", "4", {"friendly_name": "Exhaust Speed"})
    tent_a = make_growbox_entry(
        name="Wired Tent A",
        exhaust_fan="number.uis_speed",
        grow_light="light.main_led",
        humidifier="switch.hum_plug",
        subentries_data=[
            {
                "subentry_id": "sub_irr_a",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pot 1",
                "unique_id": "irrigation_zone:pot_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Pot 1",
                        CONF_IRRIGATION_ACTUATOR: "valve.zone_1",
                    }
                ),
            }
        ],
    )
    tent_b = make_growbox_entry(
        name="Wired Tent B",
        subentries_data=[
            {
                "subentry_id": "sub_irr_b",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Pot B",
                "unique_id": "irrigation_zone:pot_b",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Pot B",
                        CONF_IRRIGATION_ACTUATOR: "switch.tent_b_pump",
                    }
                ),
            }
        ],
    )
    tent_a.add_to_hass(hass)
    tent_b.add_to_hass(hass)

    # Verify schema resolves friendly labels, case-insensitive defaults, and suggested binding name
    named_schema = build_device_binding_schema(
        hass,
        tent_a,
        {
            CONF_BINDING_CONTROL_ENTITY: "NUMBER.UIS_SPEED",
            CONF_BINDING_NAME: "Exhaust Relay",
        },
    )
    named_markers = _schema_markers(named_schema)
    assert _marker_default(named_markers[CONF_BINDING_CONTROL_ENTITY]) == "number.uis_speed"
    assert named_markers[CONF_BINDING_NAME].description == {"suggested_value": "Exhaust Relay"}
    control_selector = named_schema.schema[named_markers[CONF_BINDING_CONTROL_ENTITY]]
    assert isinstance(control_selector, selector.SelectSelector)
    option_values = [
        opt["value"] if isinstance(opt, dict) else opt for opt in control_selector.config["options"]
    ]
    assert option_values == [
        "light.main_led",
        "number.uis_speed",
        "switch.hum_plug",
        "valve.zone_1",
    ]

    # Unrecognized default control falls back to the first bindable control entity
    fallback_schema = build_device_binding_schema(
        hass,
        tent_a,
        {CONF_BINDING_CONTROL_ENTITY: "light.removed_entity"},
    )
    assert (
        _marker_default(_schema_markers(fallback_schema)[CONF_BINDING_CONTROL_ENTITY])
        == "light.main_led"
    )

    # Direct validator coverage for control_required, self-binding, hass=None, and switch-on-switch rules
    assert (
        _validate_device_binding(
            tent_a,
            hass=None,
            control="number.uis_speed",
            mode_select="select.standalone_mode",
            power_switch="",
            power_sensor="",
        )
        == {}
    )
    assert _validate_device_binding(
        tent_a,
        hass=hass,
        control=" ",
        mode_select="select.mode",
        power_switch="",
        power_sensor="",
    ) == {CONF_BINDING_CONTROL_ENTITY: "control_required"}
    assert _validate_device_binding(
        tent_a,
        hass=hass,
        control="light.unconfigured",
        mode_select="select.mode",
        power_switch="",
        power_sensor="",
        allowed_controls=["number.uis_speed"],
    ) == {CONF_BINDING_CONTROL_ENTITY: "control_required"}
    assert _validate_device_binding(
        tent_a,
        hass=hass,
        control="number.uis_speed",
        mode_select="NUMBER.UIS_SPEED",
        power_switch="number.uis_speed",
        power_sensor="number.uis_speed",
    ) == {
        CONF_BINDING_MODE_SELECT: "self_binding_not_allowed",
        CONF_BINDING_POWER_SWITCH: "self_binding_not_allowed",
        CONF_BINDING_POWER_SENSOR: "self_binding_not_allowed",
    }

    # _merge_input preserves non-matching or omitted control values for downstream validation
    binding_flow = DeviceBindingSubentryFlow()
    assert binding_flow._merge_input({}, {}, entry=tent_a, subentry=None) == {}
    assert binding_flow._merge_input(
        {},
        {CONF_BINDING_CONTROL_ENTITY: "light.unconfigured"},
        entry=tent_a,
        subentry=None,
    ) == {CONF_BINDING_CONTROL_ENTITY: "light.unconfigured"}

    # 3) User flow: reject empty wiring slots & power_switch on switch.* control, then create
    init_b = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_DEVICE_BINDING)
    assert init_b.get("type") is FlowResultType.FORM
    assert init_b.get("step_id") == "user"

    no_slot_err = await _configure_subentry(
        hass, init_b, {CONF_BINDING_CONTROL_ENTITY: "number.uis_speed"}
    )
    assert no_slot_err.get("type") is FlowResultType.FORM
    assert no_slot_err.get("errors") == {"base": "wiring_slot_required"}

    sw_on_sw_err = await _configure_subentry(
        hass,
        init_b,
        {
            CONF_BINDING_CONTROL_ENTITY: "switch.hum_plug",
            CONF_BINDING_POWER_SWITCH: "switch.hum_aux",
        },
    )
    assert sw_on_sw_err.get("type") is FlowResultType.FORM
    assert sw_on_sw_err.get("errors") == {
        CONF_BINDING_POWER_SWITCH: "power_switch_on_switch_control"
    }

    created_b = await _configure_subentry(
        hass,
        init_b,
        {
            CONF_BINDING_CONTROL_ENTITY: "number.uis_speed",
            CONF_BINDING_MODE_SELECT: "select.uis_mode",
            CONF_BINDING_POWER_SWITCH: "switch.uis_pwr",
            CONF_BINDING_POWER_SENSOR: "sensor.uis_w",
        },
    )
    assert created_b.get("type") is FlowResultType.CREATE_ENTRY
    binding_sub = next(
        s for s in tent_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING
    )
    assert binding_sub.title == "Exhaust Speed"
    assert binding_sub.data[CONF_BINDING_CONTROL_ENTITY] == "number.uis_speed"
    assert binding_sub.data[CONF_BINDING_MODE_SELECT] == "select.uis_mode"
    assert binding_sub.data[CONF_BINDING_POWER_SWITCH] == "switch.uis_pwr"
    assert binding_sub.data[CONF_BINDING_POWER_SENSOR] == "sensor.uis_w"

    # 4) Second binding: duplicate control, same-tent aux collision, cross-tent irrigation collision
    init_b2 = await _init_subentry(hass, tent_a.entry_id, SUBENTRY_TYPE_DEVICE_BINDING)
    dup_ctrl = await _configure_subentry(
        hass,
        init_b2,
        {
            CONF_BINDING_CONTROL_ENTITY: "number.uis_speed",
            CONF_BINDING_POWER_SENSOR: "sensor.other_w",
        },
    )
    assert dup_ctrl.get("type") is FlowResultType.FORM
    assert dup_ctrl.get("errors") == {CONF_BINDING_CONTROL_ENTITY: "control_already_bound"}

    dup_aux = await _configure_subentry(
        hass,
        init_b2,
        {
            CONF_BINDING_CONTROL_ENTITY: "light.main_led",
            CONF_BINDING_POWER_SWITCH: "switch.uis_pwr",
        },
    )
    assert dup_aux.get("type") is FlowResultType.FORM
    assert dup_aux.get("errors") == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}

    cross_tent_aux = await _configure_subentry(
        hass,
        init_b2,
        {
            CONF_BINDING_CONTROL_ENTITY: "light.main_led",
            CONF_BINDING_POWER_SWITCH: "switch.tent_b_pump",
        },
    )
    assert cross_tent_aux.get("type") is FlowResultType.FORM
    assert cross_tent_aux.get("errors") == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}

    created_b2 = await _configure_subentry(
        hass,
        init_b2,
        {
            CONF_BINDING_CONTROL_ENTITY: "light.main_led",
            CONF_BINDING_NAME: "Main LED Wiring",
            CONF_BINDING_POWER_SWITCH: "switch.led_relay",
        },
    )
    assert created_b2.get("type") is FlowResultType.CREATE_ENTRY
    led_sub = next(s for s in tent_a.subentries.values() if s.title == "Main LED Wiring")
    assert led_sub.data[CONF_BINDING_NAME] == "Main LED Wiring"

    # 5) Reconfigure first binding: keeps its own switch without self-collision and updates title
    rec_b = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_DEVICE_BINDING, binding_sub.subentry_id
    )
    assert rec_b.get("type") is FlowResultType.FORM
    assert rec_b.get("step_id") == "reconfigure"
    assert _marker_default(_flow_markers(rec_b)[CONF_BINDING_CONTROL_ENTITY]) == "number.uis_speed"
    rec_b_done = await _configure_subentry(
        hass,
        rec_b,
        {
            CONF_BINDING_CONTROL_ENTITY: "number.uis_speed",
            CONF_BINDING_NAME: "Exhaust Wiring",
            CONF_BINDING_POWER_SWITCH: "switch.uis_pwr",
        },
    )
    assert rec_b_done.get("type") is FlowResultType.ABORT
    assert rec_b_done.get("reason") == "reconfigure_successful"
    refreshed_b = tent_a.subentries[binding_sub.subentry_id]
    assert refreshed_b.title == "Exhaust Wiring"
    assert CONF_BINDING_MODE_SELECT not in refreshed_b.data
    assert refreshed_b.data[CONF_BINDING_POWER_SWITCH] == "switch.uis_pwr"


async def test_lung_room_sharing_and_reconfigure_actuator_collisions(
    hass: HomeAssistant,
) -> None:
    """Verify actuator uniqueness checks on 1-click Lung Room sharing, creation, and sibling reconfigure."""
    shared_room_data = {
        CONF_ROOM_NAME: "Basement",
        CONF_ROOM_TEMP_SENSORS: ["sensor.col_rt"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.col_rh"],
        CONF_ROOM_DEHUMIDIFIER: "humidifier.shared_dehum",
    }
    tent_a = make_growbox_entry(
        name="Col Tent A",
        subentries_data=[
            {
                "subentry_id": "sub_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "lung_room:basement",
                "data": MappingProxyType(shared_room_data),
            },
            {
                "subentry_id": "sub_irr_a",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone A",
                "unique_id": "irrigation_zone:zone_a",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Zone A",
                        CONF_IRRIGATION_ACTUATOR: "switch.col_pump",
                    }
                ),
            },
        ],
    )
    # Tent B already owns humidifier.shared_dehum as a tent actuator -> cannot 1-click share Basement
    tent_b = make_growbox_entry(
        name="Col Tent B",
        dehumidifier="humidifier.shared_dehum",
    )
    # Tent C has no Lung Room yet and tries creating a distinct room with colliding actuators
    tent_c = make_growbox_entry(name="Col Tent C")
    # Tent D shares Basement with Tent A and has its own tent dehumidifier
    tent_d = make_growbox_entry(
        name="Col Tent D",
        dehumidifier="humidifier.tent_d_dehum",
        subentries_data=[
            {
                "subentry_id": "sub_lr_d",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement",
                "unique_id": "lung_room:basement",
                "data": MappingProxyType(shared_room_data),
            }
        ],
    )
    for entry in (tent_a, tent_b, tent_c, tent_d):
        entry.add_to_hass(hass)

    # 1) 1-click share blocked when shared room actuator collides with target tent's own actuator
    share_b = await _init_subentry(hass, tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    assert share_b.get("type") is FlowResultType.FORM
    assert share_b.get("step_id") == "user"
    share_err = await _configure_subentry(
        hass,
        share_b,
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:sub_lr_a"},
    )
    assert share_err.get("type") is FlowResultType.FORM
    assert share_err.get("step_id") == "user"
    assert share_err.get("errors") == {"base": "actuator_already_assigned"}

    # If the selected sibling room disappears before submit, flow falls back to manual details
    assert hass.config_entries.async_remove_subentry(tent_a, "sub_lr_a")
    fallback_details = await _configure_subentry(
        hass,
        share_b,
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:sub_lr_a"},
    )
    assert fallback_details.get("type") is FlowResultType.FORM
    assert fallback_details.get("step_id") == "details"

    # Re-add Tent A's Lung Room subentry for subsequent distinct-room & sibling-reconfigure checks
    hass.config_entries.async_add_subentry(
        tent_a,
        config_entries.ConfigSubentry(
            subentry_id="sub_lr_a",
            subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
            title="Basement",
            unique_id="lung_room:basement",
            data=MappingProxyType(shared_room_data),
        ),
    )

    # 2) Creating a distinct Lung Room collides with another room's actuator or sibling irrigation actuator
    lr_c = await _init_subentry(hass, tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    lr_c_det = await _configure_subentry(
        hass, lr_c, {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW}
    )
    assert lr_c_det.get("step_id") == "details"
    room_col = await _configure_subentry(
        hass,
        lr_c,
        {
            CONF_ROOM_NAME: "Office",
            CONF_ROOM_TEMP_SENSORS: ["sensor.col_rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.col_rh2"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "humidifier.shared_dehum",
            },
        },
    )
    assert room_col.get("type") is FlowResultType.FORM
    assert room_col.get("errors") == {"base": "actuator_already_assigned"}

    irr_col = await _configure_subentry(
        hass,
        lr_c,
        {
            CONF_ROOM_NAME: "Office",
            CONF_ROOM_TEMP_SENSORS: ["sensor.col_rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.col_rh2"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "switch.col_pump",
            },
        },
    )
    assert irr_col.get("type") is FlowResultType.FORM
    assert irr_col.get("errors") == {"base": "actuator_already_assigned"}

    # 3) Reconfiguring shared Basement on Tent A rejects an actuator owned by sibling Tent D
    rec_a = await _init_reconfigure_subentry(
        hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM, "sub_lr_a"
    )
    sib_col = await _configure_subentry(
        hass,
        rec_a,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.col_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.col_rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "humidifier.tent_d_dehum",
            },
        },
    )
    assert sib_col.get("type") is FlowResultType.FORM
    assert sib_col.get("step_id") == "reconfigure"
    assert sib_col.get("errors") == {"base": "actuator_already_assigned"}

    # Non-colliding actuator succeeds and syncs to sibling Tent D
    sib_ok = await _configure_subentry(
        hass,
        rec_a,
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.col_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.col_rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "humidifier.new_room_dehum",
            },
        },
    )
    assert sib_ok.get("type") is FlowResultType.ABORT
    assert sib_ok.get("reason") == "reconfigure_successful"
    assert tent_d.subentries["sub_lr_d"].data[CONF_ROOM_DEHUMIDIFIER] == "humidifier.new_room_dehum"


def test_subentry_sanitization_fallbacks_and_edge_merges() -> None:
    """Verify entity list cleaning, commit sanitization fallbacks, and partial section merges."""
    # 1) Entity list cleaning handles strings, blanks, non-sequences, and case-insensitive dedup
    assert clean_entity_id_list(" sensor.rt ") == ["sensor.rt"]
    assert clean_entity_id_list("   ") == []
    assert clean_entity_id_list(123) == []
    assert clean_entity_id_list(["sensor.rt", " ", "SENSOR.RT", "sensor.rt2"]) == [
        "sensor.rt",
        "sensor.rt2",
    ]

    # 2) Lung-Room commit sanitization falls back cleanly on corrupt time & window delay values
    normalized = _normalize_lung_room_commit_data(
        {
            CONF_LUNG_ROOM_QUIET_HOURS_START: "not-a-time",
            CONF_LUNG_ROOM_QUIET_HOURS_END: "06:15",
            CONF_WINDOW_OPEN_DELAY_SECONDS: "bad-delay",
        },
        "Sanitized Room",
    )
    assert normalized[CONF_ROOM_NAME] == "Sanitized Room"
    assert normalized[CONF_LUNG_ROOM_QUIET_HOURS_START] == DEFAULT_QUIET_HOURS_START
    assert normalized[CONF_LUNG_ROOM_QUIET_HOURS_END] == "06:15:00"
    assert normalized[CONF_WINDOW_OPEN_DELAY_SECONDS] == int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS)

    # 3) Lung-Room input merge strips blank optional single/multi entities and empty scalar values
    merged_lr = LungRoomSubentryFlow._merge_lung_room_input(
        {
            CONF_ROOM_CLIMATE: "climate.old",
            CONF_WINDOW_SENSORS: ["binary_sensor.win_old"],
        },
        {
            CONF_ROOM_CLIMATE: "   ",
            CONF_WINDOW_SENSORS: [],
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            CONF_MAX_ROOM_RH_PCT: "   ",
        },
        "Clean Room",
    )
    assert CONF_ROOM_CLIMATE not in merged_lr
    assert CONF_WINDOW_SENSORS not in merged_lr
    assert CONF_MAX_ROOM_RH_PCT not in merged_lr

    # 4) Irrigation merge & finalize preserve defaults on blank schedule values and sanitize mode/sensors
    merged_irr = _merge_irrigation_zone_input(
        {CONF_PULSE_SECONDS: 25},
        {
            CONF_ZONE_NAME: "Zone Edge",
            CONF_IRRIGATION_ACTUATOR: "valve.edge",
            SECTION_IRRIGATION_SCHEDULE: {CONF_PULSE_SECONDS: "   "},
        },
    )
    assert merged_irr[CONF_PULSE_SECONDS] == 25

    irr_flow = IrrigationZoneSubentryFlow()
    _, cleaned_irr, _ = irr_flow._finalize_submission(
        {
            CONF_ZONE_NAME: "Zone Edge",
            CONF_IRRIGATION_ACTUATOR: "valve.edge",
            CONF_IRRIGATION_MODE: "unknown_mode",
            CONF_EC_SENSOR: "sensor.ec_edge",
        }
    )
    assert CONF_SUBSTRATE_TYPE not in cleaned_irr
    assert cleaned_irr[CONF_IRRIGATION_MODE] == IRRIGATION_MODE_INTERVAL
    assert cleaned_irr[CONF_EC_SENSOR] == "sensor.ec_edge"

    _, cleaned_irr_minimal, _ = irr_flow._finalize_submission(
        {
            CONF_ZONE_NAME: "Zone Minimal",
            CONF_IRRIGATION_ACTUATOR: "valve.min",
        }
    )
    assert CONF_IRRIGATION_MODE not in cleaned_irr_minimal

    # 5) Phase recipe merge preserves defaults on blank numeric values and drops omitted light fields
    merged_rec = _merge_phase_recipe_input(
        {CONF_DAY_TEMP_LOW_C: 22.5},
        {
            CONF_RECIPE_NAME: "Recipe Edge",
            SECTION_RECIPE_TEMPERATURES: {CONF_DAY_TEMP_LOW_C: ""},
        },
    )
    assert merged_rec[CONF_DAY_TEMP_LOW_C] == 22.5

    rec_flow = PhaseRecipeSubentryFlow()
    _, cleaned_rec, _ = rec_flow._finalize_submission(
        {
            CONF_RECIPE_NAME: "Recipe Edge",
            CONF_BASE_PHASE: "early_flower",
            CONF_PHOTOPERIOD_HOURS_ON: None,
            CONF_TARGET_LIGHT_INTENSITY_PCT: "",
        }
    )
    assert CONF_PHOTOPERIOD_HOURS_ON not in cleaned_rec
    assert CONF_TARGET_LIGHT_INTENSITY_PCT not in cleaned_rec
    assert cleaned_rec[CONF_DAY_TEMP_LOW_C] == PHASE_RECIPE_NUMERIC_DEFAULTS[CONF_DAY_TEMP_LOW_C]
