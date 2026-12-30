"""Unit and flow tests for ConfigSubentryFlows in ``flows/subentry.py``."""

from __future__ import annotations

import math
from types import MappingProxyType
from typing import Any

import pytest
from homeassistant import config_entries
from homeassistant.components.fan import FanEntityFeature
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_EC_SENSOR,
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
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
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
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_LUNG_ROOM_NAME,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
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
from custom_components.kraut_control.flows import subentry as sub_mod
from custom_components.kraut_control.flows.subentry import (
    CuringContainerSubentryFlow,
    DeviceBindingSubentryFlow,
    IrrigationZoneSubentryFlow,
    LungRoomSubentryFlow,
    PhaseRecipeSubentryFlow,
)

from ._helpers import make_growbox_entry


def _make_subentry_dict(
    subentry_id: str,
    subentry_type: str,
    title: str,
    data: dict[str, object],
    *,
    unique_id: str | None = None,
) -> dict[str, Any]:
    return {
        "subentry_id": subentry_id,
        "subentry_type": subentry_type,
        "title": title,
        "unique_id": unique_id or f"{subentry_type}:{subentry_id}",
        "data": MappingProxyType(data),
    }


def _bind_direct_flow[TFlow: config_entries.ConfigSubentryFlow](
    flow_cls: type[TFlow],
    hass: HomeAssistant,
    entry_id: str,
    subentry_type: str,
    *,
    subentry_id: str | None = None,
) -> TFlow:
    """Instantiate a ConfigSubentryFlow directly to test raw/malformed programmatic inputs."""
    flow = flow_cls()
    flow.hass = hass
    flow.handler = (entry_id, subentry_type)
    if subentry_id is not None:
        flow.context = {
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": subentry_id,
        }
    else:
        flow.context = {"source": config_entries.SOURCE_USER}
    return flow


def test_exports_and_pure_coercion_helpers() -> None:
    """Verify sorted __all__ and strict coercion / entity-list / time helpers."""
    assert sub_mod.__all__ == sorted(sub_mod.__all__)
    assert set(sub_mod.__all__) == {
        "CuringContainerSubentryFlow",
        "DeviceBindingSubentryFlow",
        "IrrigationZoneSubentryFlow",
        "LungRoomSubentryFlow",
        "PhaseRecipeSubentryFlow",
    }

    # Strict bool coercion never accepts truthy strings or ints.
    assert sub_mod._safe_bool(True, False) is True
    assert sub_mod._safe_bool(False, True) is False
    assert sub_mod._safe_bool("false", False) is False
    assert sub_mod._safe_bool("true", False) is False
    assert sub_mod._safe_bool(1, False) is False
    assert sub_mod._safe_bool(None, True) is True

    # Finite float & int clamping with -0.0 and non-finite fallbacks.
    assert sub_mod._clamped_float(-0.0, 10.0, min_value=0.0, max_value=100.0) == 0.0
    assert (
        not math.copysign(1.0, sub_mod._clamped_float(-0.0, 10.0, min_value=0.0, max_value=100.0))
        < 0
    )
    assert sub_mod._clamped_float(float("nan"), 25.0, min_value=0.0, max_value=100.0) == 25.0
    assert sub_mod._clamped_float(float("inf"), 25.0, min_value=0.0, max_value=100.0) == 25.0
    assert sub_mod._clamped_float(True, 25.0, min_value=0.0, max_value=100.0) == 25.0
    assert sub_mod._clamped_float("150.0", 25.0, min_value=0.0, max_value=100.0) == 100.0
    assert sub_mod._clamped_float(-10.0, 25.0, min_value=0.0, max_value=100.0) == 0.0

    assert sub_mod._clamped_int("24.6", 10, min_value=1, max_value=100) == 25
    assert sub_mod._clamped_int(None, 10, min_value=1, max_value=100) == 10
    assert sub_mod._clamped_int(True, 10, min_value=1, max_value=100) == 10
    assert sub_mod._clamped_int(-5, 10, min_value=1, max_value=100) == 1
    assert sub_mod._clamped_int(999, 10, min_value=1, max_value=100) == 100

    # Time normalization accepts HH:MM and falls back on invalid values.
    assert sub_mod._normalize_time_value("22:30", DEFAULT_QUIET_HOURS_START) == "22:30:00"
    assert sub_mod._normalize_time_value("invalid", DEFAULT_QUIET_HOURS_END) == "07:00:00"

    # Presence check treats None and whitespace-only strings as absent, preserving 0 and False.
    assert sub_mod._is_present(None) is False
    assert sub_mod._is_present("") is False
    assert sub_mod._is_present("   ") is False
    assert sub_mod._is_present(0) is True
    assert sub_mod._is_present(False) is True
    assert sub_mod._is_present("ok") is True

    # Entity list sanitizer handles strings, lists, tuples, blanks, non-strings, and case dedup.
    assert sub_mod._clean_entity_id_list(" sensor.a ") == ["sensor.a"]
    assert sub_mod._clean_entity_id_list("   ") == []
    assert sub_mod._clean_entity_id_list(123) == []
    assert sub_mod._clean_entity_id_list([" sensor.a ", "SENSOR.A", "", None, 42, "sensor.b"]) == [
        "sensor.a",
        "sensor.b",
    ]
    assert sub_mod._clean_entity_id_list(("sensor.x", "sensor.y")) == ["sensor.x", "sensor.y"]


def test_duplicate_name_and_default_numbering_helpers() -> None:
    """Verify unique_id scoping, exclude_subentry_id, and default sequential naming."""
    entry = make_growbox_entry(
        name="Naming Tent",
        subentries_data=[
            _make_subentry_dict(
                "z1",
                SUBENTRY_TYPE_IRRIGATION_ZONE,
                "Zone 1",
                {CONF_ZONE_NAME: "Zone 1"},
                unique_id="irrigation_zone:zone_1",
            ),
            _make_subentry_dict(
                "j1",
                SUBENTRY_TYPE_CURING_CONTAINER,
                "Zone 1",
                {CONF_CONTAINER_NAME: "Zone 1"},
                unique_id="curing_container:zone_1",
            ),
        ],
    )
    assert sub_mod._has_duplicate_subentry_name(entry, SUBENTRY_TYPE_IRRIGATION_ZONE, "Zone 1")
    assert not sub_mod._has_duplicate_subentry_name(
        entry,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        "Zone 1",
        exclude_subentry_id="z1",
    )
    assert not sub_mod._has_duplicate_subentry_name(entry, SUBENTRY_TYPE_PHASE_RECIPE, "Zone 1")
    assert sub_mod._next_default_subentry_name(entry, SUBENTRY_TYPE_IRRIGATION_ZONE, "Zone") == (
        "Zone 2"
    )
    assert sub_mod._next_default_subentry_name(entry, SUBENTRY_TYPE_CURING_CONTAINER, "Jar") == (
        "Jar 1"
    )


async def test_lung_room_user_abort_share_adoption_conflict_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room 1-per-tent abort, share discovery labels, adoption conflicts, and new-room route."""
    tent_a = make_growbox_entry(
        name="Tent Alpha",
        subentries_data=[
            _make_subentry_dict(
                "lr_a",
                SUBENTRY_TYPE_LUNG_ROOM,
                "Basement",
                {
                    CONF_ROOM_NAME: "Basement",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h"],
                    CONF_ROOM_DEHUMIDIFIER: "switch.shared_dehum",
                },
                unique_id="lung_room:basement",
            ),
        ],
    )
    # Tent B already uses switch.shared_dehum as its tent dehumidifier -> adoption must fail!
    tent_b = make_growbox_entry(
        name="Tent Beta",
        dehumidifier="switch.shared_dehum",
    )
    # Tent C has no colliding actuators -> adoption succeeds.
    tent_c = make_growbox_entry(name="Tent Gamma")
    # Tent D has a corrupted Lung Room with blank room_name and blank title to test fallbacks.
    tent_d = make_growbox_entry(
        name=" ",
        subentries_data=[
            _make_subentry_dict(
                "lr_d",
                SUBENTRY_TYPE_LUNG_ROOM,
                "   ",
                {
                    CONF_ROOM_NAME: None,
                    CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t2"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h2"],
                },
                unique_id="lung_room:growbox",
            ),
        ],
    )
    for entry in (tent_a, tent_b, tent_c, tent_d):
        entry.add_to_hass(hass)

    # 1) Adding a second Lung Room on Tent A aborts cleanly.
    abort_res = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert abort_res.get("type") is FlowResultType.ABORT
    assert abort_res.get("reason") == "already_configured"

    # 2) Share discovery falls back cleanly when room title or entry title is blank.
    shareable = sub_mod._discover_shareable_lung_rooms(hass, exclude_entry_id=tent_c.entry_id)
    corrupt_token = f"{tent_d.entry_id}:lr_d"
    assert shareable[corrupt_token][0] == f"{DEFAULT_LUNG_ROOM_NAME} ({tent_d.entry_id})"

    # 3) Tent B trying to adopt Tent A's room is blocked by actuator collision on user step.
    b_init = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert b_init.get("step_id") == "user"
    b_conflict = await hass.config_entries.subentries.async_configure(
        str(b_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:lr_a"},
    )
    assert b_conflict.get("type") is FlowResultType.FORM
    assert b_conflict.get("step_id") == "user"
    assert b_conflict.get("errors") == {"base": "actuator_already_assigned"}

    # Choosing SHARED_LUNG_ROOM_NEW moves Tent B to the details step.
    b_details = await hass.config_entries.subentries.async_configure(
        str(b_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    assert b_details.get("step_id") == "details"

    # Explicit None or unknown token in user_input also routes safely to details.
    direct_b = _bind_direct_flow(
        LungRoomSubentryFlow, hass, tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM
    )
    none_choice = await direct_b.async_step_user({CONF_SHARED_LUNG_ROOM_SOURCE: None})
    assert none_choice.get("step_id") == "details"
    unknown_choice = await direct_b.async_step_user({CONF_SHARED_LUNG_ROOM_SOURCE: "missing:id"})
    assert unknown_choice.get("step_id") == "details"

    # Direct helper guards: _live_coordinator and _copy_shared_room_calibrations no-op edges.
    assert sub_mod._live_coordinator(tent_c) is None
    tent_c.mock_state(hass, config_entries.ConfigEntryState.LOADED)
    assert sub_mod._live_coordinator(tent_c) is None
    tent_c.mock_state(hass, config_entries.ConfigEntryState.NOT_LOADED)
    sub_mod._copy_shared_room_calibrations(
        hass, tent_c, None, {CONF_ROOM_TEMP_SENSORS: ["sensor.x"]}
    )
    sub_mod._copy_shared_room_calibrations(hass, tent_c, tent_a, {})

    # 4) Tent C adopting Tent D's blank-name room falls back to DEFAULT_LUNG_ROOM_NAME (not "None").
    c_init = await hass.config_entries.subentries.async_init(
        (tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    c_adopted = await hass.config_entries.subentries.async_configure(
        str(c_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: corrupt_token},
    )
    assert c_adopted.get("type") is FlowResultType.CREATE_ENTRY
    c_sub = next(iter(tent_c.subentries.values()))
    assert c_sub.title == DEFAULT_LUNG_ROOM_NAME
    assert c_sub.data[CONF_ROOM_NAME] == DEFAULT_LUNG_ROOM_NAME


async def test_lung_room_validation_normalization_and_cross_entry_uniqueness(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room validation, strict bools, time/numeric normalization, and uniqueness checks."""
    tent_a = make_growbox_entry(
        name="LR Tent A",
        humidifier="switch.tent_a_hum",
    )
    tent_b = make_growbox_entry(
        name="LR Tent B",
        subentries_data=[
            _make_subentry_dict(
                "irr_b",
                SUBENTRY_TYPE_IRRIGATION_ZONE,
                "Pump B",
                {CONF_ZONE_NAME: "Pump B", CONF_IRRIGATION_ACTUATOR: "switch.pump_b"},
            ),
            _make_subentry_dict(
                "lr_b",
                SUBENTRY_TYPE_LUNG_ROOM,
                "Office",
                {
                    CONF_ROOM_NAME: "Office",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.ob_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ob_h"],
                    CONF_ROOM_VENTILATION_ENTITY: "select.office_hrv",
                },
                unique_id="lung_room:office",
            ),
        ],
    )
    tent_a.add_to_hass(hass)
    tent_b.add_to_hass(hass)

    flow = _bind_direct_flow(LungRoomSubentryFlow, hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM)

    # Explicit None name & whitespace-only sensor lists are rejected (None never becomes "None").
    err_basic = await flow.async_step_details(
        {
            CONF_ROOM_NAME: None,
            CONF_ROOM_TEMP_SENSORS: ["   ", None],
            CONF_ROOM_HUMIDITY_SENSORS: [],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_TEMP_C: 25.0,
                CONF_MAX_ROOM_TEMP_C: 20.0,
            },
        }
    )
    assert err_basic.get("errors") == {
        CONF_ROOM_NAME: "invalid_name",
        CONF_ROOM_TEMP_SENSORS: "sensors_required",
        CONF_ROOM_HUMIDITY_SENSORS: "sensors_required",
        "base": "invalid_range",
    }

    # Conflicting normalized room name on another tent is rejected.
    err_dup_name = await flow.async_step_details(
        {
            CONF_ROOM_NAME: "  OFFICE ",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
        }
    )
    assert err_dup_name.get("errors") == {CONF_ROOM_NAME: "name_already_exists"}

    # Ventilation min > max is rejected.
    err_vent = await flow.async_step_details(
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_VENTILATION_PCT: 80.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 40.0,
            },
        }
    )
    assert err_vent.get("errors") == {"base": "invalid_ventilation_range"}

    # Odor negative pressure rejects mixed-case identical vent & extract fans.
    err_neg = await flow.async_step_details(
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_main",
                CONF_ROOM_EXTRACT_FAN: "FAN.KWL_MAIN",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
            },
        }
    )
    assert err_neg.get("errors") == {"base": "extract_fan_required"}

    # Cross-entry irrigation pump collision is rejected.
    err_irr = await flow.async_step_details(
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {CONF_ROOM_HUMIDIFIER: "switch.pump_b"},
        }
    )
    assert err_irr.get("errors") == {"base": "actuator_already_assigned"}

    # Distinct sibling Lung Room actuator collision is rejected.
    err_other_lr = await flow.async_step_details(
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {CONF_ROOM_VENTILATION_ENTITY: "select.office_hrv"},
        }
    )
    assert err_other_lr.get("errors") == {"base": "actuator_already_assigned"}

    # Valid submission with odor negative pressure enabled + two distinct fans and omitted limits
    # section (covers distinct extract fan acceptance and omitted optional sections).
    neg_ok = await flow.async_step_details(
        {
            CONF_ROOM_NAME: "Clean Negative Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt_neg"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_neg"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.supply_main",
                CONF_ROOM_EXTRACT_FAN: "fan.extract_aux",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
            },
        }
    )
    assert neg_ok.get("type") is FlowResultType.CREATE_ENTRY
    assert neg_ok["data"][CONF_ODOR_NEGATIVE_PRESSURE_ENABLED] is True
    assert CONF_STANDBY_RELEASE_POLICY not in neg_ok["data"]

    # Valid submission with non-bool string "false", short HH:MM quiet hours, extreme numerics,
    # invalid enum values, blank optional entities, and dual-use climate.* split-AC succeeds and normalizes.
    created = await flow.async_step_details(
        {
            CONF_ROOM_NAME: "  Basement  ",
            CONF_ROOM_TEMP_SENSORS: [" sensor.rt ", "SENSOR.RT"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "   ",
                CONF_WINDOW_SENSORS: ["   "],
                CONF_VENTILATION_RECOVERY_TYPE: "invalid_recovery",
                CONF_VENTILATION_SUMMER_BYPASS: "true",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: "false",
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 99.0,
                CONF_WINDOW_OPEN_DELAY_SECONDS: 999,
            },
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_CLIMATE: "climate.basement_ac",
                CONF_ROOM_DEHUMIDIFIER: "climate.basement_ac",
                CONF_SHADING_COVERS: ["cover.west", "COVER.WEST"],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 95.0,
                CONF_MIN_ROOM_TEMP_C: 10.0,
                CONF_MAX_ROOM_TEMP_C: 40.0,
                CONF_STANDBY_RELEASE_POLICY: "invalid_policy",
            },
            SECTION_LUNG_ROOM_QUIET_HOURS: {
                CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True,
                CONF_LUNG_ROOM_QUIET_HOURS_START: "22:30",
                CONF_LUNG_ROOM_QUIET_HOURS_END: "bad-time",
                CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 150.0,
                CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: "true",
            },
        }
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    saved = created["data"]
    assert saved[CONF_ROOM_NAME] == "Basement"
    assert saved[CONF_ROOM_TEMP_SENSORS] == ["sensor.rt"]
    assert CONF_ROOM_VENTILATION_ENTITY not in saved
    assert CONF_WINDOW_SENSORS not in saved
    assert saved[CONF_VENTILATION_RECOVERY_TYPE] == "none"
    assert saved[CONF_VENTILATION_SUMMER_BYPASS] is False
    assert saved[CONF_ODOR_NEGATIVE_PRESSURE_ENABLED] is False
    assert saved[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT] == 20.0
    assert saved[CONF_WINDOW_OPEN_DELAY_SECONDS] == 300
    assert saved[CONF_SHADING_COVERS] == ["cover.west"]
    assert saved[CONF_MAX_ROOM_RH_PCT] == 75.0
    assert saved[CONF_MIN_ROOM_TEMP_C] == 12.0
    assert saved[CONF_MAX_ROOM_TEMP_C] == 32.0
    assert saved[CONF_STANDBY_RELEASE_POLICY] == "release_only"
    assert saved[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True
    assert saved[CONF_LUNG_ROOM_QUIET_HOURS_START] == "22:30:00"
    assert saved[CONF_LUNG_ROOM_QUIET_HOURS_END] == "07:00:00"
    assert saved[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 100.0
    assert saved[CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES] is False


async def test_lung_room_standby_step_and_shared_sibling_reconfigure_sync(
    hass: HomeAssistant,
) -> None:
    """Verify standby step validation/clamping, sibling conflict guard, and reconfigure sync."""
    hass.states.async_set("select.shared_hrv", "low", {"options": ["low", "medium", "high"]})
    hass.states.async_set(
        "fan.pct_hrv", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )

    shared_data: dict[str, object] = {
        CONF_ROOM_NAME: "Basement",
        CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
        CONF_ROOM_VENTILATION_ENTITY: "select.shared_hrv",
        CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
        CONF_STANDBY_BASELINE_PRESET: "low",
    }
    tent_a = make_growbox_entry(
        name="Sync Tent A",
        subentries_data=[
            _make_subentry_dict(
                "lr_a",
                SUBENTRY_TYPE_LUNG_ROOM,
                "Basement",
                shared_data,
                unique_id="lung_room:basement",
            ),
        ],
    )
    tent_b = make_growbox_entry(
        name="Sync Tent B",
        humidifier="switch.tent_b_hum",
        subentries_data=[
            _make_subentry_dict(
                "lr_b",
                SUBENTRY_TYPE_LUNG_ROOM,
                "Basement",
                shared_data,
                unique_id="lung_room:basement",
            ),
        ],
    )
    tent_c = make_growbox_entry(name="Fresh Tent C")
    for entry in (tent_a, tent_b, tent_c):
        entry.add_to_hass(hass)

    # 1) Create new room on Tent C with standby preset & test invalid/None/empty standby inputs.
    c_flow = _bind_direct_flow(LungRoomSubentryFlow, hass, tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM)
    # First without siblings? Actually Tent A/B exist, so test details directly -> standby_baseline.
    hass.states.async_set("select.c_hrv", "low", {"options": ["low", "eco"]})
    sb_form = await c_flow.async_step_details(
        {
            CONF_ROOM_NAME: "Attic",
            CONF_ROOM_TEMP_SENSORS: ["sensor.at"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ah"],
            SECTION_LUNG_ROOM_VENTILATION: {CONF_ROOM_VENTILATION_ENTITY: "select.c_hrv"},
            SECTION_LUNG_ROOM_LIMITS: {CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset"},
        }
    )
    assert sb_form.get("step_id") == "standby_baseline"

    for bad_input in (
        {CONF_STANDBY_BASELINE_PRESET: None},
        {CONF_STANDBY_BASELINE_PRESET: "   "},
        {},
    ):
        err_sb = await c_flow.async_step_standby_baseline(bad_input)
        assert err_sb.get("errors") == {CONF_STANDBY_BASELINE_PRESET: "invalid_preset"}

    created_c = await c_flow.async_step_standby_baseline({CONF_STANDBY_BASELINE_PRESET: " eco "})
    assert created_c.get("type") is FlowResultType.CREATE_ENTRY
    assert created_c["data"][CONF_STANDBY_BASELINE_PRESET] == "eco"
    assert CONF_STANDBY_BASELINE_FAN_PCT not in created_c["data"]

    # 2) Reconfigure Tent A: picking Tent B's tent humidifier MUST be rejected before syncing Tent B!
    rec_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": "lr_a"},
    )
    assert rec_init.get("step_id") == "reconfigure"
    rec_sib_conflict = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {CONF_ROOM_HUMIDIFIER: "switch.tent_b_hum"},
        },
    )
    assert rec_sib_conflict.get("errors") == {"base": "actuator_already_assigned"}
    assert CONF_ROOM_HUMIDIFIER not in tent_b.subentries["lr_b"].data

    # Reconfigure Tent A with percentage fan, rename room, and clamp out-of-range standby fan pct -> syncs Tent B!
    rec_sb = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {CONF_ROOM_VENTILATION_ENTITY: "fan.pct_hrv"},
            SECTION_LUNG_ROOM_LIMITS: {CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset"},
        },
    )
    assert rec_sb.get("step_id") == "standby_baseline"
    rec_done = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {CONF_STANDBY_BASELINE_FAN_PCT: 100.0},
    )
    assert rec_done.get("reason") == "reconfigure_successful"
    assert tent_a.subentries["lr_a"].title == "Cellar"
    assert tent_a.subentries["lr_a"].data[CONF_STANDBY_BASELINE_FAN_PCT] == 100.0
    assert CONF_STANDBY_BASELINE_PRESET not in tent_a.subentries["lr_a"].data
    assert tent_b.subentries["lr_b"].title == "Cellar"
    assert tent_b.subentries["lr_b"].data[CONF_STANDBY_BASELINE_FAN_PCT] == 100.0
    assert CONF_STANDBY_BASELINE_PRESET not in tent_b.subentries["lr_b"].data

    # Direct standby step test for non-finite fan pct fallback & clamping.
    direct_rec = _bind_direct_flow(
        LungRoomSubentryFlow, hass, tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM, subentry_id="lr_a"
    )
    direct_rec._is_reconfigure = True
    direct_rec._draft = {
        CONF_ROOM_NAME: "Cellar",
        CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
        CONF_ROOM_VENTILATION_ENTITY: "fan.pct_hrv",
        CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
    }
    nan_done = await direct_rec.async_step_standby_baseline(
        {CONF_STANDBY_BASELINE_FAN_PCT: float("nan")}
    )
    assert nan_done.get("reason") == "reconfigure_successful"
    assert tent_a.subentries["lr_a"].data[CONF_STANDBY_BASELINE_FAN_PCT] == (
        DEFAULT_STANDBY_BASELINE_FAN_PCT
    )

    # Switching back to release_only strips stale standby fan pct and syncs siblings.
    rec_rel = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": "lr_a"},
    )
    rel_done = await hass.config_entries.subentries.async_configure(
        str(rec_rel["flow_id"]),
        {
            CONF_ROOM_NAME: "Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {CONF_ROOM_VENTILATION_ENTITY: "fan.pct_hrv"},
            SECTION_LUNG_ROOM_LIMITS: {CONF_STANDBY_RELEASE_POLICY: "release_only"},
        },
    )
    assert rel_done.get("reason") == "reconfigure_successful"
    assert CONF_STANDBY_BASELINE_FAN_PCT not in tent_a.subentries["lr_a"].data
    assert CONF_STANDBY_BASELINE_FAN_PCT not in tent_b.subentries["lr_b"].data
    await hass.async_block_till_done()

    # Punctuation-only Lung Room name does not collide in _has_conflicting_lung_room_name.
    assert (
        sub_mod._has_conflicting_lung_room_name(
            hass,
            exclude_entry_id=tent_a.entry_id,
            room_name="!!!",
        )
        is False
    )
    # Non-conflicting unique room name returns False after checking existing siblings.
    assert (
        sub_mod._has_conflicting_lung_room_name(
            hass,
            exclude_entry_id=tent_a.entry_id,
            room_name="Garage",
            ignore_room_key="cellar",
        )
        is False
    )
    # Room with zero actuators passes _check_lung_room_uniqueness immediately.
    assert sub_mod._check_lung_room_uniqueness(hass, tent_a, {CONF_ROOM_NAME: "Empty"}) is True


async def test_lung_room_user_step_jumps_to_details_without_siblings(hass: HomeAssistant) -> None:
    """When no sibling growboxes have a Lung Room, async_step_user goes straight to details."""
    solo = make_growbox_entry(name="Only Tent")
    solo.add_to_hass(hass)
    res = await hass.config_entries.subentries.async_init(
        (solo.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert res.get("type") is FlowResultType.FORM
    assert res.get("step_id") == "details"


async def test_irrigation_zone_flow_validation_clamping_and_uniqueness(
    hass: HomeAssistant,
) -> None:
    """Verify Irrigation Zone validation, None/whitespace handling, clamping, and pump uniqueness."""
    tent_a = make_growbox_entry(name="Irr Tent A", humidifier="switch.tent_hum")
    tent_b = make_growbox_entry(
        name="Irr Tent B",
        subentries_data=[
            _make_subentry_dict(
                "z_b",
                SUBENTRY_TYPE_IRRIGATION_ZONE,
                "Bed B",
                {CONF_ZONE_NAME: "Bed B", CONF_IRRIGATION_ACTUATOR: "switch.pump_b"},
                unique_id="irrigation_zone:bed_b",
            )
        ],
    )
    tent_a.add_to_hass(hass)
    tent_b.add_to_hass(hass)

    assert (
        sub_mod._has_duplicate_irrigation_actuator(hass, "   ", exclude_entry_id=tent_a.entry_id)
        is False
    )

    # Initial form suggests "Zone 1".
    init_res = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    assert init_res.get("type") is FlowResultType.FORM
    schema = init_res["data_schema"]
    assert schema is not None
    assert {k.schema: k for k in schema.schema}[CONF_ZONE_NAME].default() == "Zone 1"

    # Direct flow tests for None/whitespace inputs, zero/negative safety caps, and VWC validation.
    flow = _bind_direct_flow(
        IrrigationZoneSubentryFlow, hass, tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE
    )
    err_none = await flow.async_step_user(
        {
            CONF_ZONE_NAME: None,
            CONF_IRRIGATION_ACTUATOR: None,
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "   ",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_PULSE_SECONDS: 0,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 0,
                CONF_DAILY_MAX_SECONDS: 0,
            },
        }
    )
    assert err_none.get("errors") == {
        CONF_ZONE_NAME: "invalid_name",
        CONF_IRRIGATION_ACTUATOR: "actuator_required",
        CONF_SOIL_MOISTURE_SENSOR: "moisture_sensor_required",
        "base": "watchdog_below_pulse",
    }

    err_daily = await flow.async_step_user(
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_1",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_PULSE_SECONDS: 30,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                CONF_DAILY_MAX_SECONDS: 15,
            },
        }
    )
    assert err_daily.get("errors") == {"base": "daily_cap_below_pulse"}

    # Custom VWC: one side set -> pair required; narrow/non-finite/out-of-range -> invalid range.
    err_vwc_pair = await flow.async_step_user(
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {CONF_CUSTOM_VWC_LOW_PCT: 30.0},
        }
    )
    assert err_vwc_pair.get("errors") == {"base": "custom_vwc_pair_required"}

    err_vwc_range = await flow.async_step_user(
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {
                CONF_CUSTOM_VWC_LOW_PCT: 45.0,
                CONF_CUSTOM_VWC_HIGH_PCT: 46.0,
            },
        }
    )
    assert err_vwc_range.get("errors") == {"base": "invalid_custom_vwc_range"}

    # Duplicate actuator against tent actuator & sibling irrigation pump (case-insensitive).
    for colliding in ("switch.tent_hum", "SWITCH.PUMP_B"):
        err_dup_act = await flow.async_step_user(
            {
                CONF_ZONE_NAME: "Pot 1",
                CONF_IRRIGATION_ACTUATOR: colliding,
            }
        )
        assert err_dup_act.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}

    # Valid creation normalizes float schedule to clamped ints, keeps None schedule keys seeded,
    # falls back invalid substrate/mode, trims entity IDs, and normalizes VWC strings to floats.
    created = await flow.async_step_user(
        {
            CONF_ZONE_NAME: "  Pot 1  ",
            CONF_IRRIGATION_ACTUATOR: "  switch.pump_1  ",
            CONF_SUBSTRATE_TYPE: "bogus_substrate",
            CONF_IRRIGATION_MODE: "bogus_mode",
            CONF_SOIL_MOISTURE_SENSOR: "   ",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: None,
                CONF_PULSE_SECONDS: 25.0,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 9999.0,
                CONF_DAILY_MAX_SECONDS: 180.0,
            },
            SECTION_IRRIGATION_CUSTOM_VWC: {
                CONF_CUSTOM_VWC_LOW_PCT: "28.5",
                CONF_CUSTOM_VWC_HIGH_PCT: "44.5",
            },
            SECTION_IRRIGATION_SENSORS: {
                CONF_EC_SENSOR: "  sensor.ec_1  ",
            },
        }
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    z1_data = created["data"]
    assert created["title"] == "Pot 1"
    assert z1_data[CONF_IRRIGATION_ACTUATOR] == "switch.pump_1"
    assert z1_data[CONF_SUBSTRATE_TYPE] == "standard_soil"
    assert z1_data[CONF_IRRIGATION_MODE] == IRRIGATION_MODE_INTERVAL
    assert CONF_SOIL_MOISTURE_SENSOR not in z1_data
    assert z1_data[CONF_INTERVAL_HOURS] == 24
    assert z1_data[CONF_PULSE_SECONDS] == 25
    assert isinstance(z1_data[CONF_PULSE_SECONDS], int)
    assert z1_data[CONF_MAX_PULSE_WATCHDOG_SECONDS] == 900
    assert z1_data[CONF_DAILY_MAX_SECONDS] == 180
    assert z1_data[CONF_CUSTOM_VWC_LOW_PCT] == 28.5
    assert z1_data[CONF_CUSTOM_VWC_HIGH_PCT] == 44.5
    assert z1_data[CONF_EC_SENSOR] == "sensor.ec_1"

    # Also test minimal submission without substrate_type/irrigation_mode keys and blank VWC.
    minimal = await flow.async_step_user(
        {
            CONF_ZONE_NAME: "Pot Minimal",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_minimal",
            SECTION_IRRIGATION_CUSTOM_VWC: {
                CONF_CUSTOM_VWC_LOW_PCT: "   ",
                CONF_CUSTOM_VWC_HIGH_PCT: None,
            },
        }
    )
    assert minimal.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_CUSTOM_VWC_LOW_PCT not in minimal["data"]
    assert CONF_CUSTOM_VWC_HIGH_PCT not in minimal["data"]

    # Real HA subentry create + duplicate name + reconfigure flow.
    z1_res = await hass.config_entries.subentries.async_configure(
        str(init_res["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone 1",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_real_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert z1_res.get("type") is FlowResultType.CREATE_ENTRY
    z1_sub = next(iter(tent_a.subentries.values()))

    dup_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    dup_err = await hass.config_entries.subentries.async_configure(
        str(dup_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone 1",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_real_2",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert dup_err.get("errors") == {CONF_ZONE_NAME: "name_already_exists"}

    # Reconfigure keeps own actuator and updates name cleanly.
    rec_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": z1_sub.subentry_id},
    )
    assert rec_init.get("step_id") == "reconfigure"
    rec_done = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone 1 Renamed",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_real_1",
            CONF_SUBSTRATE_TYPE: "living_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert rec_done.get("reason") == "reconfigure_successful"
    assert tent_a.subentries[z1_sub.subentry_id].title == "Zone 1 Renamed"
    await hass.async_block_till_done()


async def test_phase_recipe_flow_validation_clamping_and_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify Custom Phase Recipe bounds, None/nan resilience, optional fields, and reconfigure."""
    tent = make_growbox_entry(name="Recipe Tent")
    tent.add_to_hass(hass)

    # Initial GET returns empty defaults (no default_name_prefix).
    init_res = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    assert init_res.get("type") is FlowResultType.FORM

    flow = _bind_direct_flow(
        PhaseRecipeSubentryFlow, hass, tent.entry_id, SUBENTRY_TYPE_PHASE_RECIPE
    )

    # Explicit None name & reversed range fail cleanly (None never becomes "None").
    err_res = await flow.async_step_user(
        {
            CONF_RECIPE_NAME: None,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 26.0,
                CONF_DAY_TEMP_HIGH_C: 22.0,
            },
        }
    )
    assert err_res.get("errors") == {
        CONF_RECIPE_NAME: "invalid_name",
        "base": "min_above_max",
    }

    # Each of the 4 pairs rejects low > high.
    for low_key, high_key, low_val, high_val in (
        (CONF_DAY_TEMP_LOW_C, CONF_DAY_TEMP_HIGH_C, 25.0, 24.0),
        (CONF_NIGHT_TEMP_LOW_C, CONF_NIGHT_TEMP_HIGH_C, 21.0, 20.0),
        (CONF_TARGET_RH_LOW_PCT, CONF_TARGET_RH_HIGH_PCT, 55.0, 50.0),
        (CONF_TARGET_VPD_LOW_KPA, CONF_TARGET_VPD_HIGH_KPA, 1.5, 1.2),
    ):
        assert sub_mod._validate_phase_recipe(
            {CONF_RECIPE_NAME: "R", low_key: low_val, high_key: high_val}
        ) == {"base": "min_above_max"}

    # Equal low == high is valid; extreme numerics clamp; None target keys keep defaults;
    # non-finite optional photoperiod/intensity keys are dropped cleanly.
    created = await flow.async_step_user(
        {
            CONF_RECIPE_NAME: "  Terp Finish  ",
            CONF_BASE_PHASE: "unknown_phase",
            CONF_PHOTOPERIOD_HOURS_ON: 30.0,
            CONF_TARGET_LIGHT_INTENSITY_PCT: float("nan"),
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 5.0,
                CONF_DAY_TEMP_HIGH_C: 40.0,
                CONF_NIGHT_TEMP_LOW_C: None,
                CONF_NIGHT_TEMP_HIGH_C: 21.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 50.0,
                CONF_TARGET_RH_HIGH_PCT: 50.0,
                CONF_TARGET_VPD_LOW_KPA: 0.1,
                CONF_TARGET_VPD_HIGH_KPA: 3.5,
            },
        }
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    data = created["data"]
    assert created["title"] == "Terp Finish"
    assert data[CONF_BASE_PHASE] == "early_flower"
    assert data[CONF_PHOTOPERIOD_HOURS_ON] == 24.0
    assert CONF_TARGET_LIGHT_INTENSITY_PCT not in data
    assert data[CONF_DAY_TEMP_LOW_C] == 10.0
    assert data[CONF_DAY_TEMP_HIGH_C] == 35.0
    assert data[CONF_NIGHT_TEMP_LOW_C] == 19.0
    assert data[CONF_TARGET_RH_LOW_PCT] == 50.0
    assert data[CONF_TARGET_RH_HIGH_PCT] == 50.0
    assert data[CONF_TARGET_VPD_LOW_KPA] == 0.2
    assert data[CONF_TARGET_VPD_HIGH_KPA] == 2.5

    # Full HA flow create & reconfigure (preserving omitted section values).
    ok_res = await hass.config_entries.subentries.async_configure(
        str(init_res["flow_id"]),
        {
            CONF_RECIPE_NAME: "Custom Veg",
            CONF_BASE_PHASE: "early_veg",
            CONF_PHOTOPERIOD_HOURS_ON: 18.0,
            CONF_TARGET_LIGHT_INTENSITY_PCT: 75.0,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 24.0,
                CONF_DAY_TEMP_HIGH_C: 26.0,
                CONF_NIGHT_TEMP_LOW_C: 20.0,
                CONF_NIGHT_TEMP_HIGH_C: 22.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 60.0,
                CONF_TARGET_RH_HIGH_PCT: 65.0,
                CONF_TARGET_VPD_LOW_KPA: 0.8,
                CONF_TARGET_VPD_HIGH_KPA: 1.0,
            },
        },
    )
    assert ok_res.get("type") is FlowResultType.CREATE_ENTRY
    recipe_sub = next(iter(tent.subentries.values()))

    rec_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": recipe_sub.subentry_id,
        },
    )
    rec_done = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_RECIPE_NAME: "Custom Veg v2",
            CONF_BASE_PHASE: "late_veg",
            CONF_PHOTOPERIOD_HOURS_ON: 18.0,
        },
    )
    assert rec_done.get("reason") == "reconfigure_successful"
    assert tent.subentries[recipe_sub.subentry_id].data[CONF_DAY_TEMP_LOW_C] == 24.0
    await hass.async_block_till_done()


async def test_curing_container_flow_validation_clamping_and_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify Curing Container validation, sensor trimming, burp RH clamping, and reconfigure."""
    tent = make_growbox_entry(name="Curing Tent")
    tent.add_to_hass(hass)

    flow = _bind_direct_flow(
        CuringContainerSubentryFlow, hass, tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER
    )

    # Explicit None name & humidity sensor are rejected (never stringified to "None").
    err = await flow.async_step_user(
        {
            CONF_CONTAINER_NAME: None,
            CONF_CONTAINER_HUMIDITY_SENSOR: None,
        }
    )
    assert err.get("errors") == {
        CONF_CONTAINER_NAME: "invalid_name",
        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor_required",
    }

    # Trims sensors, drops blank optional temp sensor, clamps/falls back burp RH.
    res_no_temp = await flow.async_step_user(
        {
            CONF_CONTAINER_NAME: "  Jar Alpha  ",
            CONF_CONTAINER_HUMIDITY_SENSOR: "  sensor.jar_rh  ",
            CONF_CONTAINER_TEMP_SENSOR: "   ",
            CONF_BURP_ALERT_RH_PCT: 99.0,
        }
    )
    assert res_no_temp.get("type") is FlowResultType.CREATE_ENTRY
    assert res_no_temp["title"] == "Jar Alpha"
    assert res_no_temp["data"][CONF_CONTAINER_HUMIDITY_SENSOR] == "sensor.jar_rh"
    assert CONF_CONTAINER_TEMP_SENSOR not in res_no_temp["data"]
    assert res_no_temp["data"][CONF_BURP_ALERT_RH_PCT] == 75.0

    res_with_temp = await flow.async_step_user(
        {
            CONF_CONTAINER_NAME: "Jar Beta",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_b_rh",
            CONF_CONTAINER_TEMP_SENSOR: "  sensor.jar_b_t  ",
            CONF_BURP_ALERT_RH_PCT: float("nan"),
        }
    )
    assert res_with_temp.get("type") is FlowResultType.CREATE_ENTRY
    assert res_with_temp["data"][CONF_CONTAINER_TEMP_SENSOR] == "sensor.jar_b_t"
    assert res_with_temp["data"][CONF_BURP_ALERT_RH_PCT] == DEFAULT_CURING_JAR_BURP_RH_PCT

    # Full HA flow create & reconfigure.
    init_res = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    created = await hass.config_entries.subentries.async_configure(
        str(init_res["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.j1_rh",
            CONF_BURP_ALERT_RH_PCT: 62.5,
        },
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    jar_sub = next(iter(tent.subentries.values()))

    rec_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": jar_sub.subentry_id},
    )
    rec_done = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Grove Bag 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.j1_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.j1_t",
            CONF_BURP_ALERT_RH_PCT: 63.0,
        },
    )
    assert rec_done.get("reason") == "reconfigure_successful"
    assert tent.subentries[jar_sub.subentry_id].title == "Grove Bag 1"
    await hass.async_block_till_done()


async def test_device_binding_case_insensitive_matching_validation_and_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify Device Binding case-insensitive control matching, None safety, and aux uniqueness."""
    hass.states.async_set("fan.circ_left", "on", {"friendly_name": "Clip Fan Left"})
    hass.states.async_set("switch.plain_plug", "on")
    hass.states.async_set("select.circ_mode", "On", {"options": ["Off", "On", "Auto"]})
    hass.states.async_set("switch.circ_plug", "on")
    hass.states.async_set("sensor.circ_w", "14.2")

    # 1) Entry without actuators aborts with no_actuators_configured.
    empty_entry = make_growbox_entry(name="Empty Tent")
    empty_entry.add_to_hass(hass)
    abort_res = await hass.config_entries.subentries.async_init(
        (empty_entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    assert abort_res.get("type") is FlowResultType.ABORT
    assert abort_res.get("reason") == "no_actuators_configured"

    # 2) Rich entry with actuators, a non-binding subentry, a corrupt blank binding,
    # and a sibling entry owning an irrigation pump.
    entry = make_growbox_entry(
        name="Wired Tent",
        grow_light="number.led_dim",
        grow_light_power_switch="switch.led_plug",
        circulation_fans=("fan.circ_left", "switch.plain_plug"),
        subentries_data=[
            _make_subentry_dict(
                "irr_1",
                SUBENTRY_TYPE_IRRIGATION_ZONE,
                "Zone 1",
                {CONF_ZONE_NAME: "Zone 1", CONF_IRRIGATION_ACTUATOR: "valve.z1"},
            ),
            _make_subentry_dict(
                "bind_corrupt",
                SUBENTRY_TYPE_DEVICE_BINDING,
                "Corrupt",
                {CONF_BINDING_CONTROL_ENTITY: None},
            ),
        ],
    )
    sibling = make_growbox_entry(
        name="Sibling Tent",
        subentries_data=[
            _make_subentry_dict(
                "irr_sib",
                SUBENTRY_TYPE_IRRIGATION_ZONE,
                "Sib Pump",
                {CONF_ZONE_NAME: "Sib Pump", CONF_IRRIGATION_ACTUATOR: "switch.sib_pump"},
            ),
        ],
    )
    entry.add_to_hass(hass)
    sibling.add_to_hass(hass)

    flow = _bind_direct_flow(
        DeviceBindingSubentryFlow, hass, entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING
    )

    # Blank / None / unconfigured control entity is rejected with control_required.
    for bad_ctrl in (None, "   ", "light.not_configured"):
        bad_res = await flow.async_step_user(
            {
                CONF_BINDING_CONTROL_ENTITY: bad_ctrl,
                CONF_BINDING_POWER_SENSOR: "sensor.circ_w",
            }
        )
        assert bad_res.get("errors") == {CONF_BINDING_CONTROL_ENTITY: "control_required"}

    # Case-insensitive self-binding & switch-on-switch checks.
    assert sub_mod._validate_device_binding(
        entry,
        hass=hass,
        control="SELECT.MODE",
        mode_select="select.mode",
        power_switch="",
        power_sensor="",
    ) == {CONF_BINDING_MODE_SELECT: "self_binding_not_allowed"}
    assert sub_mod._validate_device_binding(
        entry,
        hass=hass,
        control="SWITCH.PLAIN_PLUG",
        mode_select="",
        power_switch="switch.plain_plug",
        power_sensor="",
    ) == {CONF_BINDING_POWER_SWITCH: "self_binding_not_allowed"}
    assert sub_mod._validate_device_binding(
        entry,
        hass=hass,
        control="SWITCH.PLAIN_PLUG",
        mode_select="",
        power_switch="switch.other_plug",
        power_sensor="",
    ) == {CONF_BINDING_POWER_SWITCH: "power_switch_on_switch_control"}
    assert sub_mod._validate_device_binding(
        entry,
        hass=hass,
        control="sensor.weird",
        mode_select="",
        power_switch="",
        power_sensor="SENSOR.WEIRD",
    ) == {CONF_BINDING_POWER_SENSOR: "self_binding_not_allowed"}
    assert sub_mod._validate_device_binding(
        entry,
        hass=hass,
        control="fan.circ_left",
        mode_select="",
        power_switch="",
        power_sensor="",
        allowed_controls=["fan.circ_left", "   "],
    ) == {"base": "wiring_slot_required"}

    # Aux uniqueness: sibling irrigation pump rejected; mirroring own tent switch with hass=None allowed.
    assert sub_mod._validate_device_binding(
        entry,
        hass=hass,
        control="number.led_dim",
        mode_select="",
        power_switch="switch.sib_pump",
        power_sensor="",
    ) == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}
    assert (
        sub_mod._validate_device_binding(
            entry,
            hass=None,
            control="number.led_dim",
            mode_select="",
            power_switch="switch.led_plug",
            power_sensor="",
        )
        == {}
    )

    # Mixed-case control entity canonicalizes to entry's canonical casing & drops explicit None slots!
    mixed_created = await flow.async_step_user(
        {
            CONF_BINDING_CONTROL_ENTITY: "  FAN.CIRC_LEFT  ",
            CONF_BINDING_NAME: None,
            CONF_BINDING_MODE_SELECT: None,
            CONF_BINDING_POWER_SWITCH: "  switch.circ_plug  ",
            CONF_BINDING_POWER_SENSOR: "  sensor.circ_w  ",
        }
    )
    assert mixed_created.get("type") is FlowResultType.CREATE_ENTRY
    assert mixed_created["title"] == "Clip Fan Left"
    assert mixed_created["data"] == {
        CONF_BINDING_CONTROL_ENTITY: "fan.circ_left",
        CONF_BINDING_POWER_SWITCH: "switch.circ_plug",
        CONF_BINDING_POWER_SENSOR: "sensor.circ_w",
    }

    # Real HA subentry create with custom binding_name, then mixed-case duplicate is blocked!
    init_res = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    assert init_res.get("type") is FlowResultType.FORM
    created = await hass.config_entries.subentries.async_configure(
        str(init_res["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "fan.circ_left",
            CONF_BINDING_NAME: "Left Canopy Fan",
            CONF_BINDING_MODE_SELECT: "select.circ_mode",
            CONF_BINDING_POWER_SWITCH: "switch.circ_plug",
            CONF_BINDING_POWER_SENSOR: "sensor.circ_w",
        },
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    bind_sub = next(
        s
        for s in entry.subentries.values()
        if s.subentry_type == SUBENTRY_TYPE_DEVICE_BINDING and s.subentry_id != "bind_corrupt"
    )

    # Mixed-case duplicate for already-bound fan.circ_left is rejected!
    dup_direct = _bind_direct_flow(
        DeviceBindingSubentryFlow, hass, entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING
    )
    dup_mixed = await dup_direct.async_step_user(
        {
            CONF_BINDING_CONTROL_ENTITY: "FAN.CIRC_LEFT",
            CONF_BINDING_POWER_SENSOR: "sensor.circ_w",
        }
    )
    assert dup_mixed.get("errors") == {CONF_BINDING_CONTROL_ENTITY: "control_already_bound"}

    # Reconfigure excludes itself so updating fan.circ_left succeeds.
    rec_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": bind_sub.subentry_id},
    )
    assert rec_init.get("type") is FlowResultType.FORM
    rec_done = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "fan.circ_left",
            CONF_BINDING_NAME: "Updated Canopy Fan",
            CONF_BINDING_POWER_SENSOR: "sensor.circ_w",
        },
    )
    assert rec_done.get("reason") == "reconfigure_successful"
    updated_sub = entry.subentries[bind_sub.subentry_id]
    assert updated_sub.title == "Updated Canopy Fan"
    assert CONF_BINDING_MODE_SELECT not in updated_sub.data
    assert CONF_BINDING_POWER_SWITCH not in updated_sub.data

    # Orphaned binding on an entry with zero configured actuators still allows reconfigure.
    orphan_entry = make_growbox_entry(
        name="Orphan Binding Tent",
        subentries_data=[
            _make_subentry_dict(
                "bind_orphan",
                SUBENTRY_TYPE_DEVICE_BINDING,
                "Removed Fan",
                {
                    CONF_BINDING_CONTROL_ENTITY: "fan.removed_fan",
                    CONF_BINDING_POWER_SENSOR: "sensor.circ_w",
                },
            ),
        ],
    )
    orphan_entry.add_to_hass(hass)
    orphan_rec = await hass.config_entries.subentries.async_init(
        (orphan_entry.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": "bind_orphan"},
    )
    assert orphan_rec.get("type") is FlowResultType.FORM
    await hass.async_block_till_done()


def test_device_binding_current_control_helper_edge_cases() -> None:
    """Verify DeviceBindingSubentryFlow._current_control handles None and blank values."""
    assert DeviceBindingSubentryFlow._current_control(None) is None
    sub_none = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Blank",
        unique_id="device_binding:blank",
        data=MappingProxyType({CONF_BINDING_CONTROL_ENTITY: None}),
    )
    assert DeviceBindingSubentryFlow._current_control(sub_none) is None
    sub_ok = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="OK",
        unique_id="device_binding:fan_ok",
        data=MappingProxyType({CONF_BINDING_CONTROL_ENTITY: " fan.ok "}),
    )
    assert DeviceBindingSubentryFlow._current_control(sub_ok) == "fan.ok"


@pytest.mark.parametrize(
    ("raw_val", "expected"),
    [
        ("23:15", "23:15:00"),
        ("06:00:00", "06:00:00"),
        (None, DEFAULT_QUIET_HOURS_START),
    ],
)
def test_normalize_time_value_cases(raw_val: object, expected: str) -> None:
    """Ensure time helper normalizes short/full times and falls back cleanly on None."""
    assert sub_mod._normalize_time_value(raw_val, DEFAULT_QUIET_HOURS_START) == expected
