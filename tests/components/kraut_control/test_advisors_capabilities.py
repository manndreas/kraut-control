"""Unit tests for hardware capability inspection and live growbox power aggregation."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from enum import Enum, StrEnum
from types import MappingProxyType
from typing import Any

import pytest
from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.advisors.capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_STEPPED,
    TIER_VARIABLE,
    LiveGrowboxPower,
    circulation_fans_variable_status,
    compute_live_growbox_power_watts,
    fan_variable_speed_status,
    grow_light_dimmable_status,
    has_configured_power_sensors,
    has_configured_power_telemetry,
    has_dimmable_grow_light,
    has_energy_data,
    has_variable_circulation_fan,
    has_variable_exhaust_fan,
    inspect_entity_control_tier,
    is_grow_light_dimmable,
    registry_capability,
    resolve_entity_features,
    resolve_entity_modes,
)
from custom_components.kraut_control.const import (
    CONF_BINDING_POWER_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
)


class _LegacyStrMode(str, Enum):  # noqa: UP042
    """Legacy (str, Enum) whose ``str()`` yields ``Class.MEMBER`` in Python 3.11+."""

    ONOFF = "onoff"
    BRIGHTNESS = "brightness"
    HEAT = "heat"


class _ModernStrMode(StrEnum):
    """Modern StrEnum matching Home Assistant ColorMode / HVACMode."""

    COOL = "cool"
    ONOFF = "onoff"


@dataclass(frozen=True)
class _FakeSubentry:
    data: dict[str, object]


@dataclass(frozen=True)
class _FakeEntry:
    data: dict[str, object] = field(default_factory=dict)
    options: dict[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class _FakeAdapter:
    power_sensor_entity_id: str | None = None


@dataclass(frozen=True)
class _FakeActuatorSnapshot:
    power_sensor_id: str | None = None
    power_w: Any = None


@dataclass(frozen=True)
class _FakeTickSnapshot:
    actuators: tuple[_FakeActuatorSnapshot, ...] = ()


@dataclass(frozen=True)
class _FakeCoordData:
    snapshot: _FakeTickSnapshot = field(default_factory=_FakeTickSnapshot)


@dataclass(frozen=True)
class _FakeEnergy:
    energy_kwh_current_run: Any = 0.0
    lifetime_energy_kwh: Any = 0.0


@dataclass(frozen=True)
class _FakeCounters:
    energy: _FakeEnergy = field(default_factory=_FakeEnergy)


@dataclass
class _FakeCoordinator:
    hass: HomeAssistant
    entry: _FakeEntry = field(default_factory=_FakeEntry)
    adapters: dict[str, _FakeAdapter] = field(default_factory=dict)
    irrigation_zone_subentries: tuple[_FakeSubentry, ...] = ()
    device_binding_subentries: tuple[_FakeSubentry, ...] = ()


@dataclass
class _MinimalPowerCoordinator:
    """Coordinator double omitting ``device_binding_subentries``."""

    entry: _FakeEntry = field(default_factory=_FakeEntry)
    adapters: dict[str, _FakeAdapter] = field(default_factory=dict)
    irrigation_zone_subentries: tuple[_FakeSubentry, ...] = ()


def test_registry_capability_normalization_and_missing_entries(hass: HomeAssistant) -> None:
    """Lookup normalizes entity IDs and handles invalid IDs or missing capability mappings."""
    reg = er.async_get(hass)
    reg.async_get_or_create(
        "climate",
        "test",
        "cap_trv",
        suggested_object_id="cap_trv",
        capabilities={"hvac_modes": ["off", "heat"]},
    )
    reg.async_get_or_create(
        "climate",
        "test",
        "cap_empty",
        suggested_object_id="cap_empty",
        capabilities=None,
    )

    assert registry_capability(hass, "  CLIMATE.CAP_TRV  ", "hvac_modes") == ["off", "heat"]
    assert registry_capability(hass, "climate.cap_trv", "missing_key") is None
    assert registry_capability(hass, "climate.cap_empty", "hvac_modes") is None
    assert registry_capability(hass, "climate.not_registered", "hvac_modes") is None
    assert registry_capability(hass, "   ", "hvac_modes") is None
    assert registry_capability(hass, "malformed_entity_id", "hvac_modes") is None


def test_resolve_entity_features_strict_mask_validation_and_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Feature mask parsing rejects negatives, bools, floats, strings, and oversized ints."""
    reg = er.async_get(hass)
    reg.async_get_or_create(
        "fan",
        "test",
        "cold_ec",
        suggested_object_id="cold_ec",
        supported_features=int(FanEntityFeature.SET_SPEED),
    )
    reg.async_get_or_create(
        "fan",
        "test",
        "reg_rescued",
        suggested_object_id="reg_rescued",
        supported_features=int(FanEntityFeature.PRESET_MODE),
    )
    reg.async_get_or_create(
        "fan",
        "test",
        "reg_corrupt",
        suggested_object_id="reg_corrupt",
        supported_features=-1,
    )

    # Valid online masks including IntFlag and 63-bit boundary
    hass.states.async_set("fan.ok_zero", "on", {"supported_features": 0})
    hass.states.async_set("fan.ok_flag", "on", {"supported_features": FanEntityFeature.SET_SPEED})
    max_63bit = (1 << 63) - 1
    hass.states.async_set("fan.ok_max63", "on", {"supported_features": max_63bit})
    assert resolve_entity_features(hass, "FAN.OK_ZERO") == 0
    assert resolve_entity_features(hass, "  fan.ok_flag  ") == int(FanEntityFeature.SET_SPEED)
    assert type(resolve_entity_features(hass, "fan.ok_flag")) is int
    assert resolve_entity_features(hass, "fan.ok_max63") == max_63bit

    # Invalid live values must all be rejected (no int() coercion or OverflowError)
    for idx, bad_val in enumerate(
        (None, True, False, -1, -999, 1.0, 1.9, float("inf"), float("nan"), "1", "bad", 1 << 63)
    ):
        eid = f"fan.bad_{idx}"
        hass.states.async_set(eid, "on", {"supported_features": bad_val})
        assert resolve_entity_features(hass, eid) is None, f"Expected None for {bad_val!r}"

    # Invalid live attribute falls back to valid registry features
    hass.states.async_set("fan.reg_rescued", "on", {"supported_features": -1})
    assert resolve_entity_features(hass, "FAN.REG_RESCUED") == int(FanEntityFeature.PRESET_MODE)

    # Unavailable / unknown states ignore placeholder live attributes in favor of registry
    hass.states.async_set("fan.cold_ec", STATE_UNAVAILABLE, {"supported_features": 0})
    assert resolve_entity_features(hass, "  FAN.COLD_EC  ") == int(FanEntityFeature.SET_SPEED)
    hass.states.async_set("fan.cold_ec", STATE_UNKNOWN, {"supported_features": 0})
    assert resolve_entity_features(hass, "fan.cold_ec") == int(FanEntityFeature.SET_SPEED)

    # Negative registry sentinel is also rejected
    assert resolve_entity_features(hass, "fan.reg_corrupt") is None
    assert resolve_entity_features(hass, "fan.missing_everywhere") is None
    assert resolve_entity_features(hass, "not_valid") is None
    assert resolve_entity_features(hass, "") is None


def test_resolve_entity_modes_sanitizes_items_and_preserves_legacy_str_enums(
    hass: HomeAssistant,
) -> None:
    """Mode normalization drops non-strings/blanks, unwraps (str, Enum), and falls back cleanly."""
    reg = er.async_get(hass)
    reg.async_get_or_create(
        "light",
        "test",
        "cold_led",
        suggested_object_id="cold_led",
        capabilities={"supported_color_modes": ["Brightness", "onoff"]},
    )

    # Filters None/non-strings/blanks, deduplicates preserving order for lists/tuples
    hass.states.async_set(
        "climate.mixed",
        "heat",
        {
            "hvac_modes": [
                None,
                "",
                "  ",
                123,
                True,
                _LegacyStrMode.HEAT,
                " HEAT ",
                _ModernStrMode.COOL,
            ]
        },
    )
    assert resolve_entity_modes(hass, "  CLIMATE.MIXED  ", "hvac_modes") == ("heat", "cool")

    # Sets and frozensets are normalized deterministically (sorted)
    hass.states.async_set(
        "light.set_modes",
        "on",
        {"supported_color_modes": frozenset({_LegacyStrMode.ONOFF, "Brightness", None, ""})},
    )
    assert resolve_entity_modes(hass, "light.set_modes", "supported_color_modes") == (
        "brightness",
        "onoff",
    )

    # All-invalid or non-collection live attributes fall back to entity registry
    hass.states.async_set("light.cold_led", "on", {"supported_color_modes": [None, "", 42]})
    assert resolve_entity_modes(hass, "LIGHT.COLD_LED", "supported_color_modes") == (
        "brightness",
        "onoff",
    )
    hass.states.async_set("light.cold_led", "on", {"supported_color_modes": "brightness"})
    assert resolve_entity_modes(hass, "light.cold_led", "supported_color_modes") == (
        "brightness",
        "onoff",
    )

    # Unavailable live state ignores placeholder attributes and reads entity registry
    hass.states.async_set("light.cold_led", STATE_UNAVAILABLE, {"supported_color_modes": ["onoff"]})
    assert resolve_entity_modes(hass, "light.cold_led", "supported_color_modes") == (
        "brightness",
        "onoff",
    )

    # Invalid / empty / unregistered entities return None
    hass.states.async_set("light.empty_modes", "on", {"supported_color_modes": []})
    assert resolve_entity_modes(hass, "light.empty_modes", "supported_color_modes") is None
    assert resolve_entity_modes(hass, "light.", "supported_color_modes") is None
    assert resolve_entity_modes(hass, "", "supported_color_modes") is None


def test_inspect_entity_control_tier_across_all_domains_and_edge_cases(
    hass: HomeAssistant,
) -> None:
    """Every HA actuator domain and malformed/uppercase/cold-boot input classifies accurately."""
    reg = er.async_get(hass)

    # Malformed / empty / None entity IDs -> TIER_NONE
    for bad in (None, "", "   ", "no_dot", "light.", ".foo", "a.b.c", "light.a__b"):
        assert inspect_entity_control_tier(hass, bad) == TIER_NONE

    # Static domains (including uppercase & whitespace)
    assert inspect_entity_control_tier(hass, "  SWITCH.PLUG  ") == TIER_ON_OFF
    assert inspect_entity_control_tier(hass, "SELECT.MODE") == TIER_STEPPED
    assert inspect_entity_control_tier(hass, "climate.room_ac") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "HUMIDIFIER.TENT") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "input_boolean.aux") == TIER_ON_OFF

    # Number domain: stepped (<= 12 integer steps), variable, malformed, and cold-boot registry
    hass.states.async_set("number.uis_10", "5", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("number.uis_12", "6", {"min": 0, "max": 12, "step": 1})
    hass.states.async_set("number.cont_13", "6", {"min": 0, "max": 13, "step": 1})
    hass.states.async_set("number.half_step", "5", {"min": 0, "max": 10, "step": 0.5})
    hass.states.async_set("number.zero_step", "5", {"min": 0, "max": 10, "step": 0})
    hass.states.async_set("number.inverted", "5", {"min": 10, "max": 0, "step": 1})
    hass.states.async_set("number.overflow_span", "0", {"min": -1e308, "max": 1e308, "step": 1})
    hass.states.async_set("number.bool_bounds", "0", {"min": False, "max": True, "step": True})
    hass.states.async_set("number.huge_max", "0", {"min": 0, "max": 10**400, "step": 1})
    hass.states.async_set("number.nan_min", "0", {"min": float("nan"), "max": 10, "step": 1})
    hass.states.async_set("number.bad_str", "0", {"min": "bad", "max": 10, "step": 1})
    assert inspect_entity_control_tier(hass, "NUMBER.UIS_10") == TIER_STEPPED
    assert inspect_entity_control_tier(hass, "number.uis_12") == TIER_STEPPED
    assert inspect_entity_control_tier(hass, "number.cont_13") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.half_step") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.zero_step") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.inverted") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.overflow_span") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.bool_bounds") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.huge_max") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.nan_min") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.bad_str") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "number.absent") == TIER_VARIABLE

    # Number cold-boot & online empty-attr fallback to entity registry capabilities
    reg.async_get_or_create(
        "number",
        "ac_infinity",
        "uis_cold_stepped",
        suggested_object_id="uis_cold_stepped",
        capabilities={"min": 0, "max": 10, "step": 1},
    )
    reg.async_get_or_create(
        "number",
        "ac_infinity",
        "uis_cold_no_caps",
        suggested_object_id="uis_cold_no_caps",
        capabilities=None,
    )
    assert inspect_entity_control_tier(hass, "number.uis_cold_stepped") == TIER_STEPPED
    hass.states.async_set("number.uis_cold_stepped", STATE_UNAVAILABLE, {})
    assert inspect_entity_control_tier(hass, "number.uis_cold_stepped") == TIER_STEPPED
    hass.states.async_set("number.uis_cold_stepped", "4", {})
    assert inspect_entity_control_tier(hass, "number.uis_cold_stepped") == TIER_STEPPED
    assert inspect_entity_control_tier(hass, "number.uis_cold_no_caps") == TIER_VARIABLE

    # Light domain
    hass.states.async_set(
        "light.legacy_onoff", "on", {"supported_color_modes": [_LegacyStrMode.ONOFF, None, ""]}
    )
    hass.states.async_set("light.dim", "on", {"supported_color_modes": ["brightness"]})
    assert inspect_entity_control_tier(hass, "LIGHT.LEGACY_ONOFF") == TIER_ON_OFF
    assert inspect_entity_control_tier(hass, "light.dim") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "light.cold_unknown") == TIER_VARIABLE

    # Fan domain
    hass.states.async_set(
        "fan.speed", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )
    hass.states.async_set(
        "fan.preset", "on", {"supported_features": int(FanEntityFeature.PRESET_MODE)}
    )
    hass.states.async_set(
        "fan.oscillate_only", "on", {"supported_features": int(FanEntityFeature.OSCILLATE)}
    )
    hass.states.async_set("fan.neg_sentinel", "on", {"supported_features": -1})
    assert inspect_entity_control_tier(hass, "FAN.SPEED") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "fan.preset") == TIER_STEPPED
    assert inspect_entity_control_tier(hass, "fan.oscillate_only") == TIER_ON_OFF
    assert inspect_entity_control_tier(hass, "fan.neg_sentinel") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "fan.cold_unknown") == TIER_VARIABLE

    # Cover domain (feature flag, current_position fallback, invalid attr, cold-boot registry)
    hass.states.async_set(
        "cover.pos_flag", "open", {"supported_features": int(CoverEntityFeature.SET_POSITION)}
    )
    hass.states.async_set(
        "cover.pos_attr", "open", {"supported_features": 0, "current_position": 40}
    )
    hass.states.async_set(
        "cover.bad_pos", "open", {"supported_features": 0, "current_position": True}
    )
    hass.states.async_set("cover.binary", "open", {"supported_features": 0})
    hass.states.async_set("cover.unavail_pos", STATE_UNAVAILABLE, {"current_position": 40})
    reg.async_get_or_create(
        "cover",
        "test",
        "cold_pos_cover",
        suggested_object_id="cold_pos_cover",
        supported_features=int(CoverEntityFeature.SET_POSITION),
    )
    assert inspect_entity_control_tier(hass, "COVER.POS_FLAG") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "cover.pos_attr") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "cover.bad_pos") == TIER_ON_OFF
    assert inspect_entity_control_tier(hass, "cover.binary") == TIER_ON_OFF
    assert inspect_entity_control_tier(hass, "cover.unavail_pos") == TIER_ON_OFF
    assert inspect_entity_control_tier(hass, "cover.cold_pos_cover") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "cover.absent") == TIER_ON_OFF

    # Valve domain (feature flag, binary, cold-boot registry)
    hass.states.async_set(
        "valve.prop", "open", {"supported_features": int(ValveEntityFeature.SET_POSITION)}
    )
    hass.states.async_set("valve.solenoid", "closed", {"supported_features": 0})
    reg.async_get_or_create(
        "valve",
        "test",
        "cold_prop_valve",
        suggested_object_id="cold_prop_valve",
        supported_features=int(ValveEntityFeature.SET_POSITION),
    )
    assert inspect_entity_control_tier(hass, "VALVE.PROP") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "valve.solenoid") == TIER_ON_OFF
    assert inspect_entity_control_tier(hass, "valve.cold_prop_valve") == TIER_VARIABLE
    assert inspect_entity_control_tier(hass, "valve.absent") == TIER_ON_OFF


def test_grow_light_dimmable_and_coordinator_helpers(hass: HomeAssistant) -> None:
    """Grow-light dimmability handles domains, legacy enums, cold boot, and malformed IDs."""
    reg = er.async_get(hass)
    reg.async_get_or_create(
        "light",
        "test",
        "cold_onoff",
        suggested_object_id="cold_onoff",
        capabilities={"supported_color_modes": ["unknown"]},
    )
    reg.async_get_or_create(
        "light",
        "test",
        "cold_dim",
        suggested_object_id="cold_dim",
        capabilities={"supported_color_modes": [_LegacyStrMode.BRIGHTNESS]},
    )

    assert grow_light_dimmable_status(hass, None) is False
    assert grow_light_dimmable_status(hass, 123) is False
    assert grow_light_dimmable_status(hass, "   ") is False
    assert grow_light_dimmable_status(hass, "light.") is False
    assert grow_light_dimmable_status(hass, "SWITCH.PLUG") is False
    assert grow_light_dimmable_status(hass, "NUMBER.DIMMER") is True
    assert grow_light_dimmable_status(hass, "SELECT.DIMMER") is True
    assert grow_light_dimmable_status(hass, "fan.not_light") is False

    hass.states.async_set("light.online_legacy", "on", {"supported_color_modes": [None, "   "]})
    assert grow_light_dimmable_status(hass, "light.online_legacy") is True
    assert grow_light_dimmable_status(hass, "LIGHT.COLD_ONOFF") is False
    assert grow_light_dimmable_status(hass, "LIGHT.COLD_DIM") is True
    assert grow_light_dimmable_status(hass, "light.unregistered_offline") is None

    assert is_grow_light_dimmable(hass, "light.unregistered_offline") is True
    assert is_grow_light_dimmable(hass, "light.cold_onoff") is False
    assert is_grow_light_dimmable(hass, None) is False

    coord_unknown = _FakeCoordinator(
        hass=hass,
        entry=_FakeEntry(
            data={
                CONF_DEVICE_BINDINGS: [
                    {"role": "grow_light", "control": "light.unregistered_offline"}
                ]
            }
        ),
    )
    coord_binary = _FakeCoordinator(
        hass=hass,
        entry=_FakeEntry(
            data={CONF_DEVICE_BINDINGS: [{"role": "grow_light", "control": "light.cold_onoff"}]}
        ),
    )
    assert has_dimmable_grow_light(coord_unknown) is True
    assert has_dimmable_grow_light(coord_binary) is False


def test_fan_variable_speed_and_circulation_helpers(hass: HomeAssistant) -> None:
    """Fan capability checks distinguish binary, variable, legacy online, and cold-boot unknown."""
    hass.states.async_set("fan.legacy_online", "on", {})
    hass.states.async_set("fan.neg_features", "on", {"supported_features": -1})
    hass.states.async_set("fan.binary_only", "on", {"supported_features": 0})
    hass.states.async_set(
        "fan.preset_fan", "on", {"supported_features": int(FanEntityFeature.PRESET_MODE)}
    )

    assert fan_variable_speed_status(hass, None) is False
    assert fan_variable_speed_status(hass, "fan.") is False
    assert fan_variable_speed_status(hass, "SWITCH.EXH") is False
    assert fan_variable_speed_status(hass, "NUMBER.EXH") is True
    assert fan_variable_speed_status(hass, "SELECT.EXH") is True
    assert fan_variable_speed_status(hass, "sensor.not_a_fan") is False
    assert fan_variable_speed_status(hass, "FAN.LEGACY_ONLINE") is True
    assert fan_variable_speed_status(hass, "fan.neg_features") is None
    assert fan_variable_speed_status(hass, "fan.binary_only") is False
    assert fan_variable_speed_status(hass, "FAN.PRESET_FAN") is True
    assert fan_variable_speed_status(hass, "fan.offline_unregistered") is None

    assert circulation_fans_variable_status(hass, "fan.preset_fan") is False
    assert circulation_fans_variable_status(hass, []) is False
    assert circulation_fans_variable_status(hass, ["switch.a", "fan.binary_only"]) is False
    assert circulation_fans_variable_status(hass, ["switch.a", "fan.offline_unregistered"]) is None
    assert (
        circulation_fans_variable_status(hass, ["fan.offline_unregistered", "fan.preset_fan"])
        is True
    )

    coord_exh_unknown = _FakeCoordinator(
        hass=hass,
        entry=_FakeEntry(
            data={
                CONF_DEVICE_BINDINGS: [
                    {"role": "exhaust_fan", "control": "fan.offline_unregistered"},
                    {"role": "circulation_fan", "control": "switch.circ_bin"},
                ]
            }
        ),
    )
    coord_exh_bin = _FakeCoordinator(
        hass=hass,
        entry=_FakeEntry(
            data={
                CONF_DEVICE_BINDINGS: [
                    {"role": "exhaust_fan", "control": "fan.binary_only"},
                    {"role": "circulation_fan", "control": "fan.offline_unregistered"},
                ]
            }
        ),
    )
    assert has_variable_exhaust_fan(coord_exh_unknown) is True
    assert has_variable_circulation_fan(coord_exh_unknown) is False
    assert has_variable_exhaust_fan(coord_exh_bin) is False
    assert has_variable_circulation_fan(coord_exh_bin) is True


def test_power_sensor_configuration_and_energy_data_checks(hass: HomeAssistant) -> None:
    """Power telemetry and energy-data predicates cover every configuration source and edge case."""
    assert has_configured_power_sensors({}, {}) is False
    assert has_configured_power_sensors({}, {CONF_POWER_SENSOR: "   "}) is False
    assert has_configured_power_sensors({}, {CONF_POWER_SENSOR: "sensor.tent_w"}) is True
    assert (
        has_configured_power_sensors(
            {
                CONF_DEVICE_BINDINGS: [
                    {
                        "role": "exhaust_fan",
                        "control": "fan.exh",
                        "power_sensor": "sensor.exh_w",
                    }
                ]
            },
            {},
        )
        is True
    )
    assert (
        has_configured_power_sensors(
            {},
            {},
            irr_subs=(_FakeSubentry({CONF_PUMP_POWER_SENSOR: "sensor.pump_w"}),),
        )
        is True
    )
    assert (
        has_configured_power_sensors(
            {},
            {},
            binding_subs=(_FakeSubentry({CONF_BINDING_POWER_SENSOR: "sensor.bind_w"}),),
        )
        is True
    )

    # Adapter-attached power sensor vs blank adapter sensor and missing device_binding_subentries
    minimal_blank = _MinimalPowerCoordinator(
        adapters={"light.a": _FakeAdapter(power_sensor_entity_id="   ")}
    )
    assert has_configured_power_telemetry(minimal_blank) is False

    minimal_live = _MinimalPowerCoordinator(
        adapters={"light.a": _FakeAdapter(power_sensor_entity_id="sensor.auto_w")}
    )
    assert has_configured_power_telemetry(minimal_live) is True

    # has_energy_data accepts finite positive kWh, rejects NaN/inf/bool, and falls back to telemetry
    empty_coord = _FakeCoordinator(hass=hass)
    assert has_energy_data(empty_coord, _FakeCounters(_FakeEnergy(0.0, 0.0))) is False
    assert has_energy_data(empty_coord, _FakeCounters(_FakeEnergy(0.01, 0.0))) is True
    assert has_energy_data(empty_coord, _FakeCounters(_FakeEnergy(0.0, 1.5))) is True
    assert has_energy_data(empty_coord, _FakeCounters(_FakeEnergy(float("inf"), float("nan")))) is (
        False
    )
    assert has_energy_data(empty_coord, _FakeCounters(_FakeEnergy(True, -5.0))) is False
    assert has_energy_data(minimal_live, _FakeCounters(_FakeEnergy(0.0, 0.0))) is True


def test_compute_live_growbox_power_dedup_normalization_and_cold_boot(
    hass: HomeAssistant,
) -> None:
    """Live power deduplicates case-insensitively across standalone, adapters, and snapshots."""
    # 1) Standalone sensor owned by adapter with different case/padding: no double-count!
    hass.states.async_set("sensor.shared_w", "250.0", {"unit_of_measurement": "W"})
    coord_owned = _FakeCoordinator(
        hass=hass,
        adapters={
            "light.led": _FakeAdapter(power_sensor_entity_id="sensor.shared_w"),
            "fan.exh": _FakeAdapter(power_sensor_entity_id="  SENSOR.SHARED_W  "),
        },
    )
    snap_shared = _FakeCoordData(
        snapshot=_FakeTickSnapshot(
            actuators=(
                _FakeActuatorSnapshot(power_sensor_id="SENSOR.SHARED_W", power_w=240.0),
                _FakeActuatorSnapshot(power_sensor_id="sensor.shared_w", power_w=240.0),
            )
        )
    )
    res_steady = compute_live_growbox_power_watts(
        hass,
        coord=coord_owned,
        power_sensor_eid="  Sensor.Shared_W  ",
        data=snap_shared,
    )
    assert res_steady == LiveGrowboxPower(
        total_w=240.0,
        clickable_entity_id="sensor.shared_w",
        is_unavailable=False,
        configured_sensor_ids=["sensor.shared_w"],
    )

    # Cold boot (data=None) reads live state once and deduplicates across adapters + standalone
    res_cold = compute_live_growbox_power_watts(
        hass,
        coord=coord_owned,
        power_sensor_eid="SENSOR.SHARED_W",
        data=None,
    )
    assert res_cold == LiveGrowboxPower(
        total_w=250.0,
        clickable_entity_id="sensor.shared_w",
        is_unavailable=False,
        configured_sensor_ids=["sensor.shared_w"],
    )

    # 2) Cold boot with multiple adapters, mixed units (kW + mW), and one unavailable sensor
    hass.states.async_set("sensor.plug_kw", "0.15", {"unit_of_measurement": "kW"})
    hass.states.async_set("sensor.plug_mw", "500", {"unit_of_measurement": "mW"})
    hass.states.async_set("sensor.plug_off", STATE_UNAVAILABLE, {"unit_of_measurement": "W"})
    coord_multi = _FakeCoordinator(
        hass=hass,
        adapters={
            "light.led": _FakeAdapter(power_sensor_entity_id="sensor.plug_kw"),
            "fan.circ": _FakeAdapter(power_sensor_entity_id="sensor.plug_mw"),
            "fan.off": _FakeAdapter(power_sensor_entity_id="sensor.plug_off"),
        },
    )
    res_cold_multi = compute_live_growbox_power_watts(
        hass,
        coord=coord_multi,
        power_sensor_eid="   ",
        data=None,
    )
    assert res_cold_multi.total_w == pytest.approx(150.5)
    assert res_cold_multi.clickable_entity_id is None
    assert res_cold_multi.is_unavailable is False
    assert res_cold_multi.configured_sensor_ids == [
        "sensor.plug_kw",
        "sensor.plug_mw",
        "sensor.plug_off",
    ]

    # 3) Standalone unowned sensor + snapshot actuator sharing same ID (case-insensitive dedup)
    hass.states.async_set("sensor.tent_main", "120", {"unit_of_measurement": "W"})
    coord_empty = _FakeCoordinator(hass=hass)
    snap_same = _FakeCoordData(
        snapshot=_FakeTickSnapshot(
            actuators=(
                _FakeActuatorSnapshot(power_sensor_id="SENSOR.TENT_MAIN", power_w=120.0),
                _FakeActuatorSnapshot(power_sensor_id="sensor.pump_w", power_w=15.0),
            )
        )
    )
    res_unowned = compute_live_growbox_power_watts(
        hass,
        coord=coord_empty,
        power_sensor_eid="sensor.tent_main",
        data=snap_same,
    )
    assert res_unowned == LiveGrowboxPower(
        total_w=135.0,
        clickable_entity_id=None,
        is_unavailable=False,
        configured_sensor_ids=["sensor.pump_w", "sensor.tent_main"],
    )


def test_compute_live_growbox_power_sanitizes_numeric_anomalies_and_anonymous_readings(
    hass: HomeAssistant,
) -> None:
    """Power aggregation guards against negatives, -0.0, non-finite values, overflow, and misattribution."""
    coord_empty = _FakeCoordinator(hass=hass)

    # Negative snapshot reading clamps to +0.0; non-finite and bool readings are skipped;
    # a prior None reading on the same sensor does not block a later valid reading.
    snap_anomalies = _FakeCoordData(
        snapshot=_FakeTickSnapshot(
            actuators=(
                _FakeActuatorSnapshot(power_sensor_id="sensor.clamp", power_w=None),
                _FakeActuatorSnapshot(power_sensor_id="sensor.clamp", power_w=-12.5),
                _FakeActuatorSnapshot(power_sensor_id="sensor.neg_zero", power_w=-0.0),
                _FakeActuatorSnapshot(power_sensor_id="sensor.nan_w", power_w=float("nan")),
                _FakeActuatorSnapshot(power_sensor_id="sensor.inf_w", power_w=float("inf")),
                _FakeActuatorSnapshot(power_sensor_id="sensor.bool_w", power_w=True),
            )
        )
    )
    res_zero = compute_live_growbox_power_watts(
        hass,
        coord=coord_empty,
        power_sensor_eid=None,
        data=snap_anomalies,
    )
    assert res_zero.total_w == 0.0
    assert math.copysign(1.0, res_zero.total_w) == 1.0
    assert res_zero.is_unavailable is False
    assert res_zero.clickable_entity_id is None

    # Anonymous actuator reading (power_sensor_id=None) prevents single-sensor misattribution
    snap_mixed_anon = _FakeCoordData(
        snapshot=_FakeTickSnapshot(
            actuators=(
                _FakeActuatorSnapshot(power_sensor_id=None, power_w=50.0),
                _FakeActuatorSnapshot(power_sensor_id="sensor.only_named", power_w=30.0),
            )
        )
    )
    res_anon = compute_live_growbox_power_watts(
        hass,
        coord=coord_empty,
        power_sensor_eid=None,
        data=snap_mixed_anon,
    )
    assert res_anon == LiveGrowboxPower(
        total_w=80.0,
        clickable_entity_id=None,
        is_unavailable=False,
        configured_sensor_ids=["sensor.only_named"],
    )

    # Overflowing readings (math.fsum OverflowError) degrade cleanly to unavailable
    snap_overflow = _FakeCoordData(
        snapshot=_FakeTickSnapshot(
            actuators=(
                _FakeActuatorSnapshot(power_sensor_id="sensor.big_1", power_w=1e308),
                _FakeActuatorSnapshot(power_sensor_id="sensor.big_2", power_w=1e308),
            )
        )
    )
    res_overflow = compute_live_growbox_power_watts(
        hass,
        coord=coord_empty,
        power_sensor_eid=None,
        data=snap_overflow,
    )
    assert res_overflow == LiveGrowboxPower(
        total_w=None,
        clickable_entity_id=None,
        is_unavailable=True,
        configured_sensor_ids=["sensor.big_1", "sensor.big_2"],
    )

    # Negative live HA sensor reading is rejected -> single configured sensor marked unavailable
    hass.states.async_set("sensor.neg_ct", "-15.0", {"unit_of_measurement": "W"})
    res_neg_live = compute_live_growbox_power_watts(
        hass,
        coord=coord_empty,
        power_sensor_eid="sensor.neg_ct",
        data=None,
    )
    assert res_neg_live == LiveGrowboxPower(
        total_w=None,
        clickable_entity_id="sensor.neg_ct",
        is_unavailable=True,
        configured_sensor_ids=["sensor.neg_ct"],
    )

    # Live "-0.0" CT reading normalizes to +0.0 and remains available
    hass.states.async_set("sensor.zero_ct", "-0.0", {"unit_of_measurement": "W"})
    res_zero_live = compute_live_growbox_power_watts(
        hass,
        coord=coord_empty,
        power_sensor_eid="sensor.zero_ct",
        data=None,
    )
    assert res_zero_live.total_w == 0.0
    assert math.copysign(1.0, res_zero_live.total_w) == 1.0
    assert res_zero_live.clickable_entity_id == "sensor.zero_ct"
    assert res_zero_live.is_unavailable is False

    # No configured sensors and no readings -> not unavailable
    assert compute_live_growbox_power_watts(
        hass, coord=coord_empty, power_sensor_eid=None, data=None
    ) == LiveGrowboxPower(
        total_w=None,
        clickable_entity_id=None,
        is_unavailable=False,
        configured_sensor_ids=[],
    )

    # MappingProxyType compatibility smoke check for has_configured_power_sensors
    assert has_configured_power_sensors(MappingProxyType({}), MappingProxyType({})) is False
