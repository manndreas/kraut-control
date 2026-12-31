"""Tests for UIS auto-discovery, composite wiring, P0 cutoff, and dispatch backoff."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from types import MappingProxyType

import pytest
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError, ServiceNotFound
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    AdapterWriteResult,
    HardwareAdapter,
    ManualOverrideTracker,
    NumberActuatorAdapter,
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
    WriteGuardConfig,
    build_tent_adapters,
    discover_device_power_sensor,
    discover_uis_mode_select,
)
from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_MIN_DIM_PERCENT,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
)

from ._helpers import register_recording_services

_NOW = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
_NO_GUARD = WriteGuardConfig(min_command_interval_s=0.0)
_UIS_MODE_OPTIONS: tuple[str, ...] = ("Off", "On", "Auto", "VPD", "Cycle", "Schedule")


def _make_entry(
    hass: HomeAssistant,
    *,
    domain: str = "ac_infinity",
    title: str = "AC Infinity Mock",
) -> MockConfigEntry:
    entry = MockConfigEntry(domain=domain, title=title)
    entry.add_to_hass(hass)
    return entry


def _make_device(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    *,
    platform: str,
    ident: str,
    name: str,
) -> dr.DeviceEntry:
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={(platform, ident)},
        name=name,
    )


def _make_entity(
    hass: HomeAssistant,
    *,
    domain: str,
    platform: str,
    unique_id: str,
    object_id: str,
    device_id: str | None = None,
    original_device_class: SensorDeviceClass | None = None,
    capabilities: dict[str, object] | None = None,
) -> er.RegistryEntry:
    return er.async_get(hass).async_get_or_create(
        domain,
        platform,
        unique_id,
        suggested_object_id=object_id,
        device_id=device_id,
        original_device_class=original_device_class,
        capabilities=capabilities,
    )


def _register_uis_port_device(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    *,
    ident: str,
    name: str,
    unique_prefix: str,
    speed_object_id: str,
    mode_object_id: str,
    mode_state: str | None = None,
    mode_options: tuple[str, ...] = _UIS_MODE_OPTIONS,
    platform: str = "ac_infinity",
) -> dr.DeviceEntry:
    dev = _make_device(hass, entry, platform=platform, ident=ident, name=name)
    _make_entity(
        hass,
        domain="number",
        platform=platform,
        unique_id=f"{unique_prefix}_speed",
        object_id=speed_object_id,
        device_id=dev.id,
    )
    _make_entity(
        hass,
        domain="select",
        platform=platform,
        unique_id=f"{unique_prefix}_mode",
        object_id=mode_object_id,
        device_id=dev.id,
    )
    if mode_state is not None:
        hass.states.async_set(
            f"select.{mode_object_id}",
            mode_state,
            {"options": list(mode_options)},
        )
    return dev


async def test_uis_mode_select_auto_discovery_single_and_multi_port_hub(
    hass: HomeAssistant,
) -> None:
    """Verify UIS EntityRegistry auto-discovery for single devices, fallbacks, and hubs."""
    entry = _make_entry(hass)

    # 1) Non-number or unregistered entity returns None
    assert discover_uis_mode_select(hass, "fan.circ_1") is None
    assert discover_uis_mode_select(hass, "number.unregistered") is None
    assert discover_device_power_sensor(hass, "switch.unregistered") is None

    # 2) Single UIS circulation fan device with live UIS mode options
    dev_circ1 = _register_uis_port_device(
        hass,
        entry,
        ident="port_circ_1",
        name="Umluft Unten",
        unique_prefix="circ1",
        speed_object_id="lower_fan_on_power_level",
        mode_object_id="lower_fan_mode",
        mode_state="On",
    )
    # Non-UIS sibling select on same device is ignored
    _make_entity(
        hass,
        domain="select",
        platform="ac_infinity",
        unique_id="circ1_unit",
        object_id="lower_fan_temp_unit",
        device_id=dev_circ1.id,
    )
    hass.states.async_set("select.lower_fan_temp_unit", "C", {"options": ["C", "F"]})
    assert discover_uis_mode_select(hass, "number.lower_fan_on_power_level") == (
        "select.lower_fan_mode"
    )

    # 3) Second UIS circulation fan with unloaded state -> platform ac_infinity *_mode fallback
    _register_uis_port_device(
        hass,
        entry,
        ident="port_circ_2",
        name="Umluft Oben",
        unique_prefix="circ2",
        speed_object_id="upper_fan_on_power_level",
        mode_object_id="upper_fan_mode",
        mode_state=None,
    )
    assert discover_uis_mode_select(hass, "number.upper_fan_on_power_level") == (
        "select.upper_fan_mode"
    )

    # 4) Cold-boot capabilities fallback works without live state even on non-ac_infinity platforms
    dev_cap = _make_device(hass, entry, platform="mqtt", ident="mqtt_uis", name="MQTT UIS")
    _make_entity(
        hass,
        domain="number",
        platform="mqtt",
        unique_id="mqtt_spd",
        object_id="mqtt_fan_speed",
        device_id=dev_cap.id,
    )
    _make_entity(
        hass,
        domain="select",
        platform="mqtt",
        unique_id="mqtt_mod",
        object_id="mqtt_fan_mode",
        device_id=dev_cap.id,
        capabilities={"options": ["Off", "On", "Schedule"]},
    )
    assert discover_uis_mode_select(hass, "number.mqtt_fan_speed") == "select.mqtt_fan_mode"

    # 5) Multi-port hub device with two UIS mode selects -> prefix match resolves unambiguously
    dev_hub = _make_device(hass, entry, platform="ac_infinity", ident="multi_hub", name="UIS Hub")
    _make_entity(
        hass,
        domain="number",
        platform="ac_infinity",
        unique_id="hub_p1_speed",
        object_id="hub_p1_on_power_level",
        device_id=dev_hub.id,
    )
    _make_entity(
        hass,
        domain="number",
        platform="ac_infinity",
        unique_id="hub_ambig",
        object_id="hub_other",
        device_id=dev_hub.id,
    )
    _make_entity(
        hass,
        domain="select",
        platform="ac_infinity",
        unique_id="hub_p1_mode",
        object_id="hub_p1_mode",
        device_id=dev_hub.id,
    )
    _make_entity(
        hass,
        domain="select",
        platform="ac_infinity",
        unique_id="hub_p2_mode",
        object_id="hub_p2_mode",
        device_id=dev_hub.id,
    )
    for mid in ("select.hub_p1_mode", "select.hub_p2_mode"):
        hass.states.async_set(mid, "On", {"options": ["Off", "On", "Auto", "VPD"]})
    assert discover_uis_mode_select(hass, "number.hub_p1_on_power_level") == "select.hub_p1_mode"
    assert discover_uis_mode_select(hass, "number.hub_other") is None

    # 6) Non-UIS device (ESPHome PWM number with no mode select) returns None
    dev_plain = _make_device(hass, entry, platform="esphome", ident="plain_pwm", name="Plain PWM")
    _make_entity(
        hass,
        domain="number",
        platform="esphome",
        unique_id="plain_speed",
        object_id="plain_fan_speed",
        device_id=dev_plain.id,
    )
    _make_entity(
        hass,
        domain="sensor",
        platform="esphome",
        unique_id="plain_temp",
        object_id="plain_temp",
        device_id=dev_plain.id,
        original_device_class=SensorDeviceClass.TEMPERATURE,
    )
    assert discover_uis_mode_select(hass, "number.plain_fan_speed") is None


async def test_uis_discovery_dalinicus_suffixes_german_names_and_port_matching(
    hass: HomeAssistant,
) -> None:
    """Verify _on_power/_active_mode guards, German UIS suffixes, unique_id, and port matching."""
    entry = _make_entry(hass, title="AC Infinity Multi")

    # 1) _on_power + _active_mode discovery and multi-number device single-candidate guard
    dev_dal = _make_device(
        hass, entry, platform="ac_infinity", ident="dalinicus_hub", name="Dalinicus Hub"
    )
    _make_entity(
        hass,
        domain="number",
        platform="ac_infinity",
        unique_id="dal_p1",
        object_id="controller_port_1_on_power",
        device_id=dev_dal.id,
    )
    _make_entity(
        hass,
        domain="number",
        platform="ac_infinity",
        unique_id="dal_p2",
        object_id="controller_port_2_on_power",
        device_id=dev_dal.id,
    )
    _make_entity(
        hass,
        domain="select",
        platform="ac_infinity",
        unique_id="dal_p1_mode",
        object_id="controller_port_1_active_mode",
        device_id=dev_dal.id,
    )
    # Port 2 has no active_mode select enabled -> must NOT false-match port 1's select!
    assert (
        discover_uis_mode_select(hass, "number.controller_port_1_on_power")
        == "select.controller_port_1_active_mode"
    )
    assert discover_uis_mode_select(hass, "number.controller_port_2_on_power") is None

    # 2) Single-port device with non-prefix-matching names still matches when only 1 number exists
    _register_uis_port_device(
        hass,
        entry,
        ident="single_port",
        name="Single Port",
        unique_prefix="sp",
        speed_object_id="grow_bar_dimmer",
        mode_object_id="controller_port_mode",
        mode_state="On",
        mode_options=("Off", "On", "Auto", "VPD"),
    )
    assert discover_uis_mode_select(hass, "number.grow_bar_dimmer") == "select.controller_port_mode"

    # 3) Conflicting explicit port tokens never cross-wire even on a single-number device
    _register_uis_port_device(
        hass,
        entry,
        ident="conflict_port",
        name="Conflicting Port Tokens",
        unique_prefix="cp",
        speed_object_id="ctrl_port_1_speed",
        mode_object_id="ctrl_port_2_mode",
        mode_state="On",
        mode_options=("Off", "On", "Auto", "VPD"),
    )
    assert discover_uis_mode_select(hass, "number.ctrl_port_1_speed") is None

    # 4) Multi-port controller with German entity names (*_einschaltstufe, *_leistungsstufe)
    dev_de = _make_device(
        hass, entry, platform="ac_infinity", ident="ctrl_de_1", name="Controller 69 Pro DE"
    )
    for uid_prefix, spd_obj, mod_obj in (
        ("de_p1", "abluft_einschaltstufe", "abluft_betriebsmodus"),
        ("de_p2", "umluft_leistungsstufe", "umluft_modus"),
        ("de_p3", "zuluft_geschwindigkeit", "zuluft_aktiver_modus"),
    ):
        _make_entity(
            hass,
            domain="number",
            platform="ac_infinity",
            unique_id=f"{uid_prefix}_spd",
            object_id=spd_obj,
            device_id=dev_de.id,
        )
        _make_entity(
            hass,
            domain="select",
            platform="ac_infinity",
            unique_id=f"{uid_prefix}_mod",
            object_id=mod_obj,
            device_id=dev_de.id,
        )
    assert discover_uis_mode_select(hass, "number.abluft_einschaltstufe") == (
        "select.abluft_betriebsmodus"
    )
    assert discover_uis_mode_select(hass, "number.umluft_leistungsstufe") == "select.umluft_modus"
    assert discover_uis_mode_select(hass, "number.zuluft_geschwindigkeit") == (
        "select.zuluft_aktiver_modus"
    )

    # 5) Renamed entities matched via unique_id stem & explicit port token
    dev_uid = _make_device(
        hass, entry, platform="ac_infinity", ident="ctrl_uid_2", name="Controller Renamed"
    )
    _make_entity(
        hass,
        domain="number",
        platform="ac_infinity",
        unique_id="ctrl42_port_1_on_power_level",
        object_id="zelt_oben_power",
        device_id=dev_uid.id,
    )
    _make_entity(
        hass,
        domain="select",
        platform="ac_infinity",
        unique_id="ctrl42_port_1_active_mode",
        object_id="custom_mode_a",
        device_id=dev_uid.id,
    )
    _make_entity(
        hass,
        domain="number",
        platform="ac_infinity",
        unique_id="ctrl42_port_2_custom_speed",
        object_id="zelt_unten_x",
        device_id=dev_uid.id,
    )
    _make_entity(
        hass,
        domain="select",
        platform="ac_infinity",
        unique_id="ctrl42_port_2_custom_sel",
        object_id="custom_mode_b",
        device_id=dev_uid.id,
    )
    hass.states.async_set("select.custom_mode_a", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("select.custom_mode_b", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    assert discover_uis_mode_select(hass, "number.zelt_oben_power") == "select.custom_mode_a"
    assert discover_uis_mode_select(hass, "number.zelt_unten_x") == "select.custom_mode_b"


async def test_power_sensor_auto_discovery_and_tent_adapter_uis_wiring(
    hass: HomeAssistant,
) -> None:
    """Verify power-sensor auto-discovery, shared-strip flagging, and UIS tent wiring."""
    entry = _make_entry(hass)

    # Register UIS circulation fans, hub, and UIS grow light so build_tent_adapters wires them
    _register_uis_port_device(
        hass,
        entry,
        ident="port_circ_1",
        name="lower_fan",
        unique_prefix="port_circ_1",
        speed_object_id="lower_fan_on_power_level",
        mode_object_id="lower_fan_mode",
        mode_state="On",
    )
    _register_uis_port_device(
        hass,
        entry,
        ident="port_circ_2",
        name="upper_fan",
        unique_prefix="port_circ_2",
        speed_object_id="upper_fan_on_power_level",
        mode_object_id="upper_fan_mode",
        mode_state=None,
    )
    _register_uis_port_device(
        hass,
        entry,
        ident="multi_hub",
        name="UIS Hub",
        unique_prefix="hub_p1",
        speed_object_id="hub_p1_on_power_level",
        mode_object_id="hub_p1_mode",
        mode_state="On",
        mode_options=("Off", "On", "Auto", "VPD"),
    )
    _register_uis_port_device(
        hass,
        entry,
        ident="uis_grow_bar",
        name="UIS Grow Bar",
        unique_prefix="bar",
        speed_object_id="grow_bar_dimmer",
        mode_object_id="grow_bar_mode",
        mode_state="On",
        mode_options=("Off", "On", "Auto", "VPD"),
    )

    # Smart-plug power sensor discovery (unique match via original_device_class & state fallback)
    dev_plug_relay = _make_device(
        hass, entry, platform="shelly", ident="plug_light", name="Light Relay Plug"
    )
    _make_entity(
        hass,
        domain="switch",
        platform="shelly",
        unique_id="light_relay_sw",
        object_id="light_relay",
        device_id=dev_plug_relay.id,
    )
    _make_entity(
        hass,
        domain="sensor",
        platform="shelly",
        unique_id="light_relay_pw",
        object_id="light_relay_power",
        device_id=dev_plug_relay.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    assert discover_device_power_sensor(hass, "switch.light_relay") == "sensor.light_relay_power"

    # State-attribute fallback when entity registry has no device_class
    dev_plug_heat = _make_device(
        hass, entry, platform="zigbee", ident="plug_heater", name="Heater Plug"
    )
    _make_entity(
        hass,
        domain="climate",
        platform="zigbee",
        unique_id="heater_clim",
        object_id="tent_ac_shared",
        device_id=dev_plug_heat.id,
    )
    _make_entity(
        hass,
        domain="sensor",
        platform="zigbee",
        unique_id="heater_pw",
        object_id="tent_ac_power",
        device_id=dev_plug_heat.id,
    )
    hass.states.async_set("sensor.tent_ac_power", "0.0", {"device_class": "power"})
    assert discover_device_power_sensor(hass, "climate.tent_ac_shared") == "sensor.tent_ac_power"

    # Ambiguous multi-power-sensor device returns None
    dev_strip = _make_device(
        hass, entry, platform="shelly", ident="multi_strip", name="Multi Strip"
    )
    _make_entity(
        hass,
        domain="switch",
        platform="shelly",
        unique_id="strip_sw1",
        object_id="strip_out1",
        device_id=dev_strip.id,
    )
    for idx in (1, 2):
        _make_entity(
            hass,
            domain="sensor",
            platform="shelly",
            unique_id=f"strip_pw{idx}",
            object_id=f"strip_pw{idx}",
            device_id=dev_strip.id,
            original_device_class=SensorDeviceClass.POWER,
        )
    assert discover_device_power_sensor(hass, "switch.strip_out1") is None

    # Shared single power sensor on a 2-outlet device marks power_sensor_shared=True
    dev_shared_strip = _make_device(
        hass, entry, platform="shelly", ident="shared_strip", name="Shared Strip"
    )
    for suffix in ("a", "b"):
        _make_entity(
            hass,
            domain="switch",
            platform="shelly",
            unique_id=f"shared_{suffix}",
            object_id=f"shared_circ_{suffix}",
            device_id=dev_shared_strip.id,
        )
    _make_entity(
        hass,
        domain="sensor",
        platform="shelly",
        unique_id="shared_total_pw",
        object_id="shared_strip_power",
        device_id=dev_shared_strip.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    irr_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="sub_irr_1",
        title="Zone 1",
        unique_id="irrigation_zone:zone_1",
        data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "switch.strip_out1"}),
    )

    built = build_tent_adapters(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "light.dimmer_bar",
                    "power_switch": "switch.light_relay",
                },
                {
                    "role": "exhaust_fan",
                    "control": "number.hub_p1_on_power_level",
                    "mode_select": "select.manual_override_mode",
                },
                {"role": "circulation_fan", "control": "number.lower_fan_on_power_level"},
                {"role": "circulation_fan", "control": "number.upper_fan_on_power_level"},
                {"role": "circulation_fan", "control": "switch.shared_circ_a"},
                {"role": "circulation_fan", "control": "switch.shared_circ_b"},
                {"role": "heater", "control": "climate.tent_ac_shared"},
                {"role": "cooler", "control": "climate.tent_ac_shared"},
            ]
        },
        options={},
        override_tracker=ManualOverrideTracker(hass),
        subentries=(irr_sub,),
    )

    # Explicit exhaust_mode_select wins over auto-discovered hub mode
    exh_adapter = built["number.hub_p1_on_power_level"]
    assert isinstance(exh_adapter, AcInfinityUisAdapter)
    assert exh_adapter.mode_entity_id == "select.manual_override_mode"

    # Both AC Infinity circulation fans automatically become AcInfinityUisAdapter
    circ1 = built["number.lower_fan_on_power_level"]
    circ2 = built["number.upper_fan_on_power_level"]
    assert isinstance(circ1, AcInfinityUisAdapter)
    assert circ1.mode_entity_id == "select.lower_fan_mode"
    assert isinstance(circ2, AcInfinityUisAdapter)
    assert circ2.mode_entity_id == "select.upper_fan_mode"

    # SwitchedPowerAdapter discovers power sensor from upstream relay switch
    light_adapter = built["light.dimmer_bar"]
    assert isinstance(light_adapter, SwitchedPowerAdapter)
    assert light_adapter.power_sensor_entity_id == "sensor.light_relay_power"

    # Same physical climate entity bound to heater + cooler is NOT marked shared
    now_snap = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    assert built["climate.tent_ac_shared"].power_sensor_entity_id == "sensor.tent_ac_power"
    assert built["climate.tent_ac_shared"].read_snapshot(now_utc=now_snap).power_sensor_shared is (
        False
    )
    assert built["cooler:climate.tent_ac_shared"].power_sensor_entity_id == "sensor.tent_ac_power"

    # Two distinct actuators sharing 1 power sensor ARE marked power_sensor_shared=True
    assert built["switch.shared_circ_a"].read_snapshot(now_utc=now_snap).power_sensor_shared is True
    assert built["switch.shared_circ_b"].read_snapshot(now_utc=now_snap).power_sensor_shared is True

    # Irrigation subentry on ambiguous multi-power strip is wired without a guessed power sensor
    irr_adapter = built["switch.strip_out1"]
    assert irr_adapter.role is ActuatorRole.IRRIGATION_VALVE
    assert irr_adapter.power_sensor_entity_id is None

    # build_tent_adapters propagates CONF_MIN_DIM_PERCENT to UIS grow light (verified behaviorally)
    calls = register_recording_services(hass, {"number": ("set_value",)})
    hass.states.async_set("number.grow_bar_dimmer", "0", {"min": 0, "max": 10})
    built_uis_light = build_tent_adapters(
        hass,
        data={CONF_DEVICE_BINDINGS: [{"role": "grow_light", "control": "number.grow_bar_dimmer"}]},
        options={CONF_MIN_DIM_PERCENT: 30.0},
        override_tracker=ManualOverrideTracker(hass),
    )
    uis_light = built_uis_light["number.grow_bar_dimmer"]
    assert isinstance(uis_light, AcInfinityUisAdapter)
    assert uis_light.mode_entity_id == "select.grow_bar_mode"
    dim_res = await uis_light.async_apply(
        ActuatorCommand(
            "number.grow_bar_dimmer",
            ActuatorRole.GROW_LIGHT,
            True,
            level_pct=5.0,
        ),
        now_utc=now_snap,
    )
    assert dim_res.dispatched is True
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("number", "set_value", {"entity_id": "number.grow_bar_dimmer", "value": 3}),
    ]


async def test_uis_adapter_validation_mode_conflicts_state_reading_and_convergence(
    hass: HomeAssistant,
) -> None:
    """Verify AcInfinityUisAdapter init guards, conflict matching, state reading, and convergence."""
    calls = register_recording_services(
        hass,
        {"select": ("select_option",), "number": ("set_value",)},
    )

    # 1) Blank speed_number_entity_id raises ValueError; whitespace actuator_id falls back cleanly
    with pytest.raises(ValueError, match="speed_number_entity_id"):
        AcInfinityUisAdapter(
            hass,
            role=ActuatorRole.EXHAUST_FAN,
            speed_number_entity_id="   ",
        )

    self_ref = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id=" number.uis_self ",
        actuator_id="   ",
        mode_select_entity_id="number.uis_self",
        write_guard=_NO_GUARD,
    )
    assert self_ref.actuator_id == "number.uis_self"
    assert self_ref.mode_entity_id is None
    assert self_ref.watched_entity_ids == ("number.uis_self",)

    # 2) min_dim_percent clamps >95% to 95% and NaN to 0%
    hass.states.async_set("number.uis_clamp", "0", {"min": 0, "max": 100})
    clamped_hi = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="number.uis_clamp",
        min_dim_percent=99.0,
        write_guard=_NO_GUARD,
    )
    res_hi = await clamped_hi.async_apply(
        ActuatorCommand("number.uis_clamp", ActuatorRole.GROW_LIGHT, True, level_pct=1.0),
        now_utc=_NOW,
    )
    assert res_hi.dispatched is True
    assert calls[-1].data == {"entity_id": "number.uis_clamp", "value": 95}

    calls.clear()
    hass.states.async_set("number.uis_clamp", "0", {"min": 0, "max": 10})
    clamped_nan = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="number.uis_clamp",
        min_dim_percent=float("nan"),
        write_guard=_NO_GUARD,
    )
    res_nan = await clamped_nan.async_apply(
        ActuatorCommand("number.uis_clamp", ActuatorRole.GROW_LIGHT, True, level_pct=10.0),
        now_utc=_NOW,
    )
    assert res_nan.dispatched is True
    assert calls[-1].data == {"entity_id": "number.uis_clamp", "value": 1}

    # 3) All autonomous UIS modes (case/whitespace insensitive) report mode conflict
    tracker = ManualOverrideTracker(hass, hold_minutes=30.0, echo_suppression_seconds=5.0)
    uis = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_fan",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_fan",
        mode_select_entity_id="select.uis_fan_mode",
        override_tracker=tracker,
        write_guard=_NO_GUARD,
    )
    for autonomous_mode in (" Auto ", "VPD", "Timer To On", "timer to off", "CYCLE", "Schedule"):
        hass.states.async_set("select.uis_fan_mode", autonomous_mode)
        assert uis.has_controller_mode_conflict() is True, autonomous_mode

    for non_conflict_mode in ("On", "Off", "on", "off", STATE_UNAVAILABLE):
        hass.states.async_set("select.uis_fan_mode", non_conflict_mode)
        assert uis.has_controller_mode_conflict() is False, non_conflict_mode

    # 4) State reading: mode=Off overrides cached non-zero speed; unavailable speed reports None
    hass.states.async_set("number.uis_fan", "7", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_fan_mode", "off", {"options": ["off", "on", "auto"]})
    mode_off_state = hass.states.get("select.uis_fan_mode")
    assert mode_off_state is not None
    snap_off = uis.read_snapshot(now_utc=_NOW)
    assert snap_off.is_on is False
    assert snap_off.level_pct == 0.0
    assert snap_off.last_changed_at == mode_off_state.last_changed

    hass.states.async_set("select.uis_fan_mode", "on", {"options": ["off", "on", "auto"]})
    snap_on = uis.read_snapshot(now_utc=_NOW)
    assert snap_on.is_on is True
    assert snap_on.level_pct == 70.0

    hass.states.async_set("number.uis_fan", STATE_UNAVAILABLE)
    snap_unavail = uis.read_snapshot(now_utc=_NOW)
    assert snap_unavail.is_on is False
    assert snap_unavail.level_pct is None
    assert snap_unavail.last_changed_at is None

    # Non-zero min_level (e.g. min=1, max=10) reports min as OFF / 0%
    hass.states.async_set("number.uis_min1", "1", {"min": 1, "max": 10})
    uis_min1 = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_min1",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_min1",
        write_guard=_NO_GUARD,
    )
    snap_min1 = uis_min1.read_snapshot(now_utc=_NOW)
    assert snap_min1.is_on is False
    assert snap_min1.level_pct == 0.0

    # 5) Convergence, case-insensitive option resolution, and shared Context across 2-step writes
    calls.clear()
    hass.states.async_set("number.uis_fan", "6", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_fan_mode", "on", {"options": ["off", "on", "auto"]})
    conv_on = await uis.async_apply(
        ActuatorCommand("number.uis_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
        now_utc=_NOW,
    )
    assert conv_on.coalesced is True
    assert conv_on.reason == "already_converged"
    assert calls == []

    # Cached speed=6 while mode=off is NOT converged -> resolves lowercase "on" & shares Context
    hass.states.async_set("select.uis_fan_mode", "off", {"options": ["off", "on", "auto"]})
    wake_res = await uis.async_apply(
        ActuatorCommand("number.uis_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
        now_utc=_NOW,
    )
    assert wake_res.dispatched is True
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.uis_fan_mode", "option": "on"}),
        ("number", "set_value", {"entity_id": "number.uis_fan", "value": 6}),
    ]
    assert calls[0].context.id == calls[1].context.id
    assert tracker.is_on_hold("number.uis_fan", now_utc=_NOW) is False

    # Mode=off + speed=0 is converged for OFF; mode=on + speed=0 is NOT converged for OFF
    calls.clear()
    hass.states.async_set("number.uis_fan", "0", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_fan_mode", "off", {"options": ["off", "on", "auto"]})
    conv_off = await uis.async_apply(
        ActuatorCommand("number.uis_fan", ActuatorRole.EXHAUST_FAN, False, level_pct=0.0),
        now_utc=_NOW,
    )
    assert conv_off.coalesced is True
    assert conv_off.reason == "already_converged"
    assert calls == []

    hass.states.async_set("select.uis_fan_mode", "on", {"options": ["off", "on", "auto"]})
    off_res = await uis.async_apply(
        ActuatorCommand("number.uis_fan", ActuatorRole.EXHAUST_FAN, False, level_pct=0.0),
        now_utc=_NOW,
    )
    assert off_res.dispatched is True
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.uis_fan_mode", "option": "off"}),
        ("number", "set_value", {"entity_id": "number.uis_fan", "value": 0}),
    ]
    assert calls[0].context.id == calls[1].context.id

    # Unavailable mode select is NOT converged and dispatches mode + speed cleanly
    calls.clear()
    hass.states.async_set("number.uis_fan", "6", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_fan_mode", STATE_UNAVAILABLE)
    unavail_res = await uis.async_apply(
        ActuatorCommand("number.uis_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
        now_utc=_NOW,
    )
    assert unavail_res.dispatched is True
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.uis_fan_mode", "option": "On"}),
        ("number", "set_value", {"entity_id": "number.uis_fan", "value": 6}),
    ]


async def test_uis_p0_cutoff_min_dim_and_fault_resilience(hass: HomeAssistant) -> None:
    """Verify UIS P0 cutoff bypasses mode conflict, respects min_dim, and survives select faults."""
    calls = register_recording_services(
        hass,
        {"select": ("select_option",), "number": ("set_value",)},
    )

    # 1) UIS grow light in autonomous Schedule mode: P3 command aborts, P0 cutoff forces Off
    hass.states.async_set("number.uis_light_on_power", "8", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.uis_light_active_mode",
        "Schedule",
        {"options": ["Off", "On", "Auto", "VPD", "Schedule"]},
    )
    uis_light = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_light_on_power",
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="number.uis_light_on_power",
        mode_select_entity_id="select.uis_light_active_mode",
        min_dim_percent=20.0,
        write_guard=_NO_GUARD,
    )
    p3_res = await uis_light.async_apply(
        ActuatorCommand(
            actuator_id="number.uis_light_on_power",
            role=ActuatorRole.GROW_LIGHT,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            turn_on=False,
            level_pct=0.0,
            reason_key="photoperiod_dark",
        ),
        now_utc=_NOW,
    )
    assert p3_res.dispatched is False
    assert p3_res.mode_conflict is True
    assert not calls

    p0_res = await uis_light.async_apply(
        ActuatorCommand(
            actuator_id="number.uis_light_on_power",
            role=ActuatorRole.GROW_LIGHT,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            turn_on=False,
            level_pct=0.0,
            reason_key="critical_over_temperature",
        ),
        now_utc=_NOW,
    )
    assert p0_res.dispatched is True
    assert p0_res.mode_conflict is False
    assert [(c.domain, c.service, c.data) for c in calls] == [
        (
            "select",
            "select_option",
            {"entity_id": "select.uis_light_active_mode", "option": "Off"},
        ),
        (
            "number",
            "set_value",
            {"entity_id": "number.uis_light_on_power", "value": 0},
        ),
    ]

    # 2) UIS grow light enforces min_dim_percent floor without redundant select call when already On
    calls.clear()
    hass.states.async_set(
        "select.uis_light_active_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD", "Schedule"]},
    )
    hass.states.async_set("number.uis_light_on_power", "0", {"min": 0, "max": 10})
    dim_res = await uis_light.async_apply(
        ActuatorCommand(
            actuator_id="number.uis_light_on_power",
            role=ActuatorRole.GROW_LIGHT,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            turn_on=True,
            level_pct=5.0,
            reason_key="sunrise_ramp",
        ),
        now_utc=_NOW + timedelta(seconds=10),
    )
    assert dim_res.dispatched is True
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("number", "set_value", {"entity_id": "number.uis_light_on_power", "value": 2}),
    ]

    # 3) P0 cutoff still zeros number.set_value even if select.select_option raises HA/timeout/SNF
    number_calls: list[ServiceCall] = []
    select_err: Exception = HomeAssistantError("select offline")

    async def _fail_select(_call: ServiceCall) -> None:
        raise select_err

    async def _ok_number(call: ServiceCall) -> None:
        number_calls.append(call)

    hass.services.async_register("select", "select_option", _fail_select)
    hass.services.async_register("number", "set_value", _ok_number)
    hass.states.async_set("number.uis_p0_light", "8", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.uis_p0_light_mode",
        "Schedule",
        {"options": ["Off", "On", "Schedule"]},
    )
    uis_p0 = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_p0_light",
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="number.uis_p0_light",
        mode_select_entity_id="select.uis_p0_light_mode",
        write_guard=_NO_GUARD,
    )
    p0_cmd = ActuatorCommand(
        "number.uis_p0_light",
        ActuatorRole.GROW_LIGHT,
        False,
        level_pct=0.0,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="critical_over_temperature",
    )
    for err in (
        HomeAssistantError("select offline"),
        TimeoutError("select hung"),
        ServiceNotFound("select", "select_option"),
    ):
        select_err = err
        number_calls.clear()
        res_p0 = await uis_p0.async_apply(p0_cmd, now_utc=_NOW)
        assert res_p0.dispatched is True
        assert [(c.domain, c.service, c.data) for c in number_calls] == [
            ("number", "set_value", {"entity_id": "number.uis_p0_light", "value": 0}),
        ]

    # 4) If BOTH select and number fail, error propagates cleanly
    async def _fail_number(_call: ServiceCall) -> None:
        raise HomeAssistantError("number offline")

    select_err = HomeAssistantError("select offline")
    hass.services.async_register("number", "set_value", _fail_number)
    res_both_fail = await uis_p0.async_apply(p0_cmd, now_utc=_NOW)
    assert res_both_fail.failed is True
    assert res_both_fail.reason == "service_call_failed"


async def test_build_tent_adapters_uis_switched_light_and_fan_deduplication(
    hass: HomeAssistant,
) -> None:
    """Verify UIS switched grow-light wrapping, conflict abort, P0 relay cutoff, and fan dedupe."""
    sw_calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "select": ("select_option",),
            "number": ("set_value",),
        },
    )
    entry = _make_entry(hass, title="UIS Light Hub")
    _register_uis_port_device(
        hass,
        entry,
        ident="uis_switched_light",
        name="UIS Light Port",
        unique_prefix="uis_sw",
        speed_object_id="uis_bar_on_power",
        mode_object_id="uis_bar_active_mode",
        mode_state="Schedule",
        mode_options=("Off", "On", "Auto", "Schedule"),
    )
    hass.states.async_set("switch.uis_bar_relay", STATE_OFF)
    hass.states.async_set("number.uis_bar_on_power", "0", {"min": 0, "max": 10})

    built_sw = build_tent_adapters(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "number.uis_bar_on_power",
                    "power_switch": "switch.uis_bar_relay",
                },
                {"role": "exhaust_fan", "control": "fan.shared_exh"},
                {"role": "circulation_fan", "control": "fan.circ_dup"},
                {"role": "circulation_fan", "control": "fan.circ_dup"},
                {"role": "circulation_fan", "control": "fan.shared_exh"},
            ]
        },
        options={},
        override_tracker=ManualOverrideTracker(hass),
    )
    sw_light = built_sw["number.uis_bar_on_power"]
    assert isinstance(sw_light, SwitchedPowerAdapter)
    assert isinstance(sw_light.control_adapter, AcInfinityUisAdapter)
    assert sw_light.has_controller_mode_conflict() is True
    assert sw_light.mode_entity_id == "select.uis_bar_active_mode"
    assert sw_light.power_switch_entity_id == "switch.uis_bar_relay"
    assert set(sw_light.watched_entity_ids) == {
        "switch.uis_bar_relay",
        "number.uis_bar_on_power",
        "select.uis_bar_active_mode",
    }

    # P3 ON must abort on mode conflict BEFORE turning on the mains relay!
    res_conflict = await sw_light.async_apply(
        ActuatorCommand("number.uis_bar_on_power", ActuatorRole.GROW_LIGHT, True, level_pct=60.0),
        now_utc=_NOW,
    )
    assert res_conflict.mode_conflict is True
    assert res_conflict.dispatched is False
    assert sw_calls == []

    # P0 OFF cutoff bypasses Schedule conflict, zeros UIS, and opens the mains relay
    hass.states.async_set("switch.uis_bar_relay", STATE_ON)
    hass.states.async_set("number.uis_bar_on_power", "8", {"min": 0, "max": 10})
    p0_off_cmd = ActuatorCommand(
        "number.uis_bar_on_power",
        ActuatorRole.GROW_LIGHT,
        False,
        level_pct=0.0,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="critical_over_temperature",
    )
    res_p0_off = await sw_light.async_apply(p0_off_cmd, now_utc=_NOW)
    assert res_p0_off.dispatched is True
    assert [(c.domain, c.service, c.data) for c in sw_calls] == [
        ("select", "select_option", {"entity_id": "select.uis_bar_active_mode", "option": "Off"}),
        ("number", "set_value", {"entity_id": "number.uis_bar_on_power", "value": 0}),
        ("switch", "turn_off", {"entity_id": "switch.uis_bar_relay"}),
    ]
    assert sw_calls[0].context.id == sw_calls[1].context.id == sw_calls[2].context.id

    # Normal P3 ON (once out of autonomous mode) energizes relay first, then UIS mode + level
    sw_calls.clear()
    hass.states.async_set("switch.uis_bar_relay", STATE_OFF)
    hass.states.async_set("number.uis_bar_on_power", "0", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.uis_bar_active_mode",
        "Off",
        {"options": ["Off", "On", "Auto", "Schedule"]},
    )
    res_p3_on = await sw_light.async_apply(
        ActuatorCommand("number.uis_bar_on_power", ActuatorRole.GROW_LIGHT, True, level_pct=60.0),
        now_utc=_NOW + timedelta(seconds=30),
    )
    assert res_p3_on.dispatched is True
    assert [(c.domain, c.service, c.data) for c in sw_calls] == [
        ("switch", "turn_on", {"entity_id": "switch.uis_bar_relay"}),
        ("select", "select_option", {"entity_id": "select.uis_bar_active_mode", "option": "On"}),
        ("number", "set_value", {"entity_id": "number.uis_bar_on_power", "value": 6}),
    ]
    assert sw_calls[0].context.id == sw_calls[1].context.id == sw_calls[2].context.id

    # P0 cutoff STILL opens mains relay even when both UIS select & number services fail
    sw_calls.clear()
    hass.states.async_set("switch.uis_bar_relay", STATE_ON)
    hass.states.async_set("number.uis_bar_on_power", "6", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.uis_bar_active_mode",
        "Schedule",
        {"options": ["Off", "On", "Auto", "Schedule"]},
    )

    async def _fail_uis(_call: ServiceCall) -> None:
        raise HomeAssistantError("UIS cloud unreachable")

    hass.services.async_register("select", "select_option", _fail_uis)
    hass.services.async_register("number", "set_value", _fail_uis)
    res_p0_relay = await sw_light.async_apply(p0_off_cmd, now_utc=_NOW + timedelta(seconds=60))
    assert res_p0_relay.dispatched is True
    assert [(c.domain, c.service, c.data) for c in sw_calls] == [
        ("switch", "turn_off", {"entity_id": "switch.uis_bar_relay"}),
    ]

    # Duplicate circ_ids deduplicated & exhaust_id NOT overwritten by circ fan collision
    assert built_sw["fan.shared_exh"].role is ActuatorRole.EXHAUST_FAN
    assert "circulation_fan:fan.shared_exh" in built_sw
    assert built_sw["circulation_fan:fan.shared_exh"].role is ActuatorRole.CIRCULATION_FAN
    assert list(built_sw).count("fan.circ_dup") == 1


async def test_dispatch_exponential_backoff_bypasses_and_overflow_guard(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify exponential dispatch backoff (30s->60s->120s), bypasses, recovery, and cap safety."""
    clock = [100.0]
    call_count = 0
    should_fail = True

    async def _cloud_switch(_call: ServiceCall) -> None:
        nonlocal call_count
        call_count += 1
        if should_fail:
            raise TimeoutError

    hass.services.async_register("switch", "turn_on", _cloud_switch)
    hass.services.async_register("switch", "turn_off", _cloud_switch)
    hass.states.async_set("switch.cloud_fan", STATE_OFF)

    sw = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.cloud_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="switch.cloud_fan",
        write_guard=WriteGuardConfig(min_command_interval_s=15.0),
        monotonic_fn=lambda: clock[0],
    )
    now = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    cmd_p3_on = ActuatorCommand(
        "switch.cloud_fan",
        ActuatorRole.EXHAUST_FAN,
        True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )

    # Failure #1 at t=100 -> backoff 30s
    r1 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r1.failed is True
    assert r1.reason == "service_call_failed"
    assert call_count == 1
    assert sw.last_dispatch_failed is True

    # t=120 (< 30s) -> skipped by backoff, last_dispatch_failed stays True (no fault flap)
    clock[0] = 120.0
    r2 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r2.reason == "dispatch_backoff"
    assert r2.failed is True
    assert call_count == 1
    assert sw.last_dispatch_failed is True

    # t=131 (>= 30s) -> retries and fails (#2 -> backoff 60s)
    clock[0] = 131.0
    r3 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r3.reason == "service_call_failed"
    assert call_count == 2

    # t=180 (49s < 60s) -> still in backoff
    clock[0] = 180.0
    r4 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r4.reason == "dispatch_backoff"
    assert call_count == 2

    # t=192 (>= 60s) -> retries and fails (#3 -> backoff 120s)
    clock[0] = 192.0
    r5 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r5.reason == "service_call_failed"
    assert call_count == 3

    # t=300 (108s < 120s) -> skipped by 120s cap
    clock[0] = 300.0
    r6 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r6.reason == "dispatch_backoff"
    assert call_count == 3

    # Bypass #1: priority escalates to P2 -> bypasses 120s backoff immediately
    clock[0] = 301.0
    cmd_p2_on = ActuatorCommand(
        "switch.cloud_fan",
        ActuatorRole.EXHAUST_FAN,
        True,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
    )
    r7 = await sw.async_apply(cmd_p2_on, now_utc=now)
    assert r7.reason == "service_call_failed"
    assert call_count == 4

    # Bypass #2: turn_on flips (True -> False) -> bypasses backoff immediately
    hass.states.async_set("switch.cloud_fan", STATE_ON)
    clock[0] = 302.0
    should_fail = False
    cmd_p3_off = ActuatorCommand(
        "switch.cloud_fan",
        ActuatorRole.EXHAUST_FAN,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    r8 = await sw.async_apply(cmd_p3_off, now_utc=now)
    assert r8.dispatched is True
    assert call_count == 5
    assert sw.last_dispatch_failed is False

    # Explicit failure_backoff_base_s=5.0 works even with min_command_interval_s=0.0
    should_fail = True
    hass.states.async_set("switch.cloud_fan", STATE_OFF)
    sw_custom = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.cloud_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="switch.cloud_fan",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0, failure_backoff_base_s=5.0),
        monotonic_fn=lambda: clock[0],
    )
    assert (await sw_custom.async_apply(cmd_p3_on, now_utc=now)).reason == "service_call_failed"
    clock[0] += 2.0
    assert (await sw_custom.async_apply(cmd_p3_on, now_utc=now)).reason == "dispatch_backoff"
    clock[0] += 4.0
    assert (await sw_custom.async_apply(cmd_p3_on, now_utc=now)).reason == "service_call_failed"

    # Convergence clears dispatch failure & backoff state
    hass.states.async_set("switch.cloud_fan", STATE_ON)
    conv = await sw_custom.async_apply(cmd_p3_on, now_utc=now)
    assert conv.reason == "already_converged"
    assert sw_custom.last_dispatch_failed is False

    # HomeAssistantError also engages backoff
    async def _ha_fail(_call: ServiceCall) -> None:
        raise HomeAssistantError("cloud 429")

    hass.services.async_register("switch", "turn_on", _ha_fail)
    hass.states.async_set("switch.cloud_fan", STATE_OFF)
    assert (await sw_custom.async_apply(cmd_p3_on, now_utc=now)).reason == "service_call_failed"
    clock[0] += 1.0
    assert (await sw_custom.async_apply(cmd_p3_on, now_utc=now)).reason == "dispatch_backoff"

    # Backoff exponent never overflows even after >1024 consecutive failures (no private-attr pokes)
    class _AlwaysFailAdapter(HardwareAdapter):
        @property
        def watched_entity_ids(self) -> tuple[str, ...]:
            return ("switch.long_outage",)

        def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
            return False, 0.0, None

        async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
            raise TimeoutError

    hass.states.async_set("switch.long_outage", STATE_OFF)
    outage_clock = [0.0]
    outage_ad = _AlwaysFailAdapter(
        hass,
        actuator_id="switch.long_outage",
        role=ActuatorRole.EXHAUST_FAN,
        write_guard=WriteGuardConfig(min_command_interval_s=15.0),
        monotonic_fn=lambda: outage_clock[0],
    )
    cmd_outage = ActuatorCommand("switch.long_outage", ActuatorRole.EXHAUST_FAN, True)
    with caplog.at_level(logging.CRITICAL, logger="custom_components.kraut_control.adapters.base"):
        for _ in range(1030):
            outage_clock[0] += 121.0
            res_fail = await outage_ad.async_apply(cmd_outage, now_utc=now)
            assert res_fail.reason == "service_call_failed"
    outage_clock[0] += 10.0
    res_overflow = await outage_ad.async_apply(cmd_outage, now_utc=now)
    assert res_overflow.reason == "dispatch_backoff"
    assert res_overflow.failed is True


async def test_effective_off_rate_limit_backoff_bypass_and_context_reuse(
    hass: HomeAssistant,
) -> None:
    """Verify effective-OFF bypasses rate-limit/backoff and single-dispatch Context reuse."""
    clock = [100.0]
    now = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)
    num_calls: list[ServiceCall] = []
    should_fail = False

    async def _rec_num(call: ServiceCall) -> None:
        if should_fail:
            raise HomeAssistantError("temp error")
        num_calls.append(call)

    hass.services.async_register("number", "set_value", _rec_num)
    hass.states.async_set("number.ec_rate", "20", {"min": 0, "max": 100, "step": 1})
    num_ad = NumberActuatorAdapter(
        hass,
        actuator_id="number.ec_rate",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ec_rate",
        write_guard=WriteGuardConfig(min_command_interval_s=30.0),
        monotonic_fn=lambda: clock[0],
    )

    # 1) (True, 50%) -> (True, 0%) effective-OFF bypasses min_command_interval_s rate-limit
    r_on = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert r_on.dispatched is True
    hass.states.async_set("number.ec_rate", "50", {"min": 0, "max": 100, "step": 1})
    clock[0] += 5.0  # Inside 30s min_command_interval_s
    r_eff_off = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=0.0),
        now_utc=now,
    )
    assert r_eff_off.dispatched is True
    assert num_calls[-1].data["value"] == 0.0

    # 2) Effective-OFF also bypasses backoff after a failed ON command
    hass.states.async_set("number.ec_rate", "50", {"min": 0, "max": 100, "step": 1})
    clock[0] += 40.0
    should_fail = True
    r_fail = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=80.0),
        now_utc=now,
    )
    assert r_fail.failed is True
    should_fail = False
    clock[0] += 2.0  # Inside 30s backoff
    r_bypass = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=0.0),
        now_utc=now,
    )
    assert r_bypass.dispatched is True
    assert num_calls[-1].data["value"] == 0.0

    # 3) AcInfinityUisAdapter effective-OFF (True, 0%) bypasses rate-limit and writes Off + 0
    sel_calls = register_recording_services(hass, {"select": ("select_option",)})
    num_calls.clear()
    hass.states.async_set("number.uis_rate", "4", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_rate_mode", "On", {"options": ["Off", "On", "Auto"]})
    uis_rate = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_rate",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_rate",
        mode_select_entity_id="select.uis_rate_mode",
        write_guard=WriteGuardConfig(min_command_interval_s=30.0),
        monotonic_fn=lambda: clock[0],
    )
    assert (
        await uis_rate.async_apply(
            ActuatorCommand("number.uis_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=70.0),
            now_utc=now,
        )
    ).dispatched is True
    hass.states.async_set("number.uis_rate", "7", {"min": 0, "max": 10})
    clock[0] += 3.0  # Inside 30s rate-limit
    uis_eff_off = await uis_rate.async_apply(
        ActuatorCommand("number.uis_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=0.0),
        now_utc=now,
    )
    assert uis_eff_off.dispatched is True
    assert [(c.domain, c.service, c.data) for c in sel_calls] == [
        ("select", "select_option", {"entity_id": "select.uis_rate_mode", "option": "Off"}),
    ]
    assert num_calls[-1].data == {"entity_id": "number.uis_rate", "value": 0}

    # 4) _new_context reuses the same Context within one dispatch even without before_dispatch
    hass.states.async_set("number.ec_rate", "0", {"min": 0, "max": 100, "step": 1})
    recorded_ctxs: list[str] = []

    class _TwoCallAdapter(NumberActuatorAdapter):
        async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
            c1 = self._new_context()
            c2 = self._new_context()
            recorded_ctxs.extend([c1.id, c2.id])
            return await super()._async_dispatch_command(command)

    two_ad = _TwoCallAdapter(
        hass,
        actuator_id="number.ec_rate",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ec_rate",
        write_guard=_NO_GUARD,
    )
    res_ctx = await two_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert res_ctx.dispatched is True
    assert len(recorded_ctxs) == 2
    assert recorded_ctxs[0] == recorded_ctxs[1]


async def test_switched_power_uis_chain_step_hysteresis_and_safety_bypasses(
    hass: HomeAssistant,
) -> None:
    """Verify full SwitchedPowerAdapter -> AcInfinityUisAdapter -> NumberActuatorAdapter hysteresis."""
    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "select": ("select_option",),
            "number": ("set_value",),
        },
    )
    hass.states.async_set("switch.uis_relay", STATE_ON)
    hass.states.async_set("select.uis_mode", "On", {"options": list(_UIS_MODE_OPTIONS)})
    hass.states.async_set("number.uis_speed", "1", {"min": 0, "max": 10, "step": 1})

    uis = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_speed",
        mode_select_entity_id="select.uis_mode",
        write_guard=_NO_GUARD,
    )
    chained = SwitchedPowerAdapter(
        hass,
        actuator_id="number.uis_speed",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.uis_relay",
        control_adapter=uis,
        write_guard=_NO_GUARD,
    )

    # 1) Relay ON + Mode On + speed 1 -> 16% coalesces via step_hysteresis with zero service calls.
    cmd_16 = ActuatorCommand("number.uis_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0)
    res_hyst = await chained.async_apply(cmd_16, now_utc=_NOW)
    assert res_hyst.dispatched is False
    assert res_hyst.coalesced is True
    assert res_hyst.reason == "step_hysteresis"
    assert calls == []

    # 2) Mode=Off bypasses step hysteresis so Mode is restored to On and speed is applied.
    hass.states.async_set("select.uis_mode", "Off", {"options": list(_UIS_MODE_OPTIONS)})
    res_mode_off = await chained.async_apply(cmd_16, now_utc=_NOW)
    assert res_mode_off.dispatched is True
    assert ("select", "select_option", {"entity_id": "select.uis_mode", "option": "On"}) in [
        (c.domain, c.service, c.data) for c in calls
    ]

    # 3) Mode=Auto / VPD bypasses step hysteresis and surfaces mode_conflict honestly.
    calls.clear()
    chained._last_applied_command = None
    hass.states.async_set("select.uis_mode", "VPD", {"options": list(_UIS_MODE_OPTIONS)})
    res_vpd = await chained.async_apply(cmd_16, now_utc=_NOW)
    assert res_vpd.mode_conflict is True
    assert res_vpd.reason == "ac_infinity_autonomous_mode_conflict"
    assert calls == []

    # 4) Unavailable mode_select bypasses step hysteresis.
    hass.states.async_set("select.uis_mode", STATE_UNAVAILABLE)
    assert chained._is_within_step_hysteresis(cmd_16) is False

    # 5) Relay switch=off or unavailable bypasses step hysteresis.
    hass.states.async_set("select.uis_mode", "On", {"options": list(_UIS_MODE_OPTIONS)})
    hass.states.async_set("switch.uis_relay", STATE_OFF)
    calls.clear()
    res_sw_off = await chained.async_apply(cmd_16, now_utc=_NOW)
    assert res_sw_off.dispatched is True
    assert ("switch", "turn_on", {"entity_id": "switch.uis_relay"}) in [
        (c.domain, c.service, c.data) for c in calls
    ]

    hass.states.async_set("switch.uis_relay", STATE_UNAVAILABLE)
    assert chained._is_within_step_hysteresis(cmd_16) is False

    # 6) Direct OFF checks and speed-only UIS adapter (mode_select_entity_id=None) delegation.
    cmd_off = ActuatorCommand("number.uis_speed", ActuatorRole.EXHAUST_FAN, False, level_pct=0.0)
    assert chained._is_within_step_hysteresis(cmd_off) is False
    assert uis._is_within_step_hysteresis(cmd_off) is False

    uis_no_mode = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_speed",
        mode_select_entity_id=None,
        write_guard=_NO_GUARD,
    )
    assert uis_no_mode._is_within_step_hysteresis(cmd_16) is True
