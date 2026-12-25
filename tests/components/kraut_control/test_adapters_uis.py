"""Tests for UIS auto-discovery, power sensors, P0 cutoff, German suffixes, and backoff."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import MappingProxyType

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, ServiceCall

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    ManualOverrideTracker,
    NumberActuatorAdapter,
    SwitchActuatorAdapter,
    WriteGuardConfig,
    build_tent_adapters,
)
from custom_components.kraut_control.const import (
    CONF_IRRIGATION_ACTUATOR,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
)

from ._helpers import register_recording_services


async def test_uis_mode_select_auto_discovery_single_and_multi_port_hub(
    hass: HomeAssistant,
) -> None:
    """Verify UIS EntityRegistry auto-discovery for single devices, fallbacks, and hubs."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.adapters import (
        discover_device_power_sensor,
        discover_uis_mode_select,
    )

    entry = MockConfigEntry(domain="ac_infinity", title="AC Infinity Mock")
    entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # 1) Non-number or unregistered entity returns None
    assert discover_uis_mode_select(hass, "fan.circ_1") is None
    assert discover_uis_mode_select(hass, "number.unregistered") is None
    assert discover_device_power_sensor(hass, "switch.unregistered") is None

    # 2) Single UIS circulation fan device with live UIS mode options
    dev_circ1 = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("ac_infinity", "port_circ_1")},
        name="Umluft Unten",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "circ1_speed",
        suggested_object_id="lower_fan_on_power_level",
        device_id=dev_circ1.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "circ1_mode",
        suggested_object_id="lower_fan_mode",
        device_id=dev_circ1.id,
    )
    # Non-UIS sibling select on same device is ignored
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "circ1_unit",
        suggested_object_id="lower_fan_temp_unit",
        device_id=dev_circ1.id,
    )
    hass.states.async_set(
        "select.lower_fan_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD", "Cycle", "Schedule"]},
    )
    hass.states.async_set(
        "select.lower_fan_temp_unit",
        "C",
        {"options": ["C", "F"]},
    )
    assert discover_uis_mode_select(hass, "number.lower_fan_on_power_level") == (
        "select.lower_fan_mode"
    )

    # 3) Second UIS circulation fan with unloaded state -> platform ac_infinity *_mode fallback
    dev_circ2 = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("ac_infinity", "port_circ_2")},
        name="Umluft Oben",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "circ2_speed",
        suggested_object_id="upper_fan_on_power_level",
        device_id=dev_circ2.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "circ2_mode",
        suggested_object_id="upper_fan_mode",
        device_id=dev_circ2.id,
    )
    assert discover_uis_mode_select(hass, "number.upper_fan_on_power_level") == (
        "select.upper_fan_mode"
    )

    # 4) Multi-port hub device with two UIS mode selects -> prefix match resolves unambiguously
    dev_hub = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("ac_infinity", "multi_hub")},
        name="UIS Hub",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "hub_p1_speed",
        suggested_object_id="hub_p1_on_power_level",
        device_id=dev_hub.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "hub_ambig",
        suggested_object_id="hub_other",
        device_id=dev_hub.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "hub_p1_mode",
        suggested_object_id="hub_p1_mode",
        device_id=dev_hub.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "hub_p2_mode",
        suggested_object_id="hub_p2_mode",
        device_id=dev_hub.id,
    )
    for mid in ("select.hub_p1_mode", "select.hub_p2_mode"):
        hass.states.async_set(mid, "On", {"options": ["Off", "On", "Auto", "VPD"]})
    assert discover_uis_mode_select(hass, "number.hub_p1_on_power_level") == "select.hub_p1_mode"
    assert discover_uis_mode_select(hass, "number.hub_other") is None

    # 5) Non-UIS device (ESPHome PWM number with no mode select) returns None
    dev_plain = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("esphome", "plain_pwm")},
        name="Plain PWM",
    )
    ent_reg.async_get_or_create(
        "number",
        "esphome",
        "plain_speed",
        suggested_object_id="plain_fan_speed",
        device_id=dev_plain.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "esphome",
        "plain_temp",
        suggested_object_id="plain_temp",
        device_id=dev_plain.id,
        original_device_class=SensorDeviceClass.TEMPERATURE,
    )
    assert discover_uis_mode_select(hass, "number.plain_fan_speed") is None


async def test_power_sensor_auto_discovery_and_tent_adapter_uis_wiring(
    hass: HomeAssistant,
) -> None:
    """Verify power-sensor auto-discovery, shared-strip flagging, and UIS tent wiring."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.adapters import discover_device_power_sensor

    entry = MockConfigEntry(domain="ac_infinity", title="AC Infinity Mock")
    entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # Register UIS circulation fans & hub so build_tent_adapters wires them automatically
    for key, obj_prefix, with_state in (
        ("port_circ_1", "lower_fan", True),
        ("port_circ_2", "upper_fan", False),
    ):
        dev = dev_reg.async_get_or_create(
            config_entry_id=entry.entry_id,
            identifiers={("ac_infinity", key)},
            name=obj_prefix,
        )
        ent_reg.async_get_or_create(
            "number",
            "ac_infinity",
            f"{key}_speed",
            suggested_object_id=f"{obj_prefix}_on_power_level",
            device_id=dev.id,
        )
        ent_reg.async_get_or_create(
            "select",
            "ac_infinity",
            f"{key}_mode",
            suggested_object_id=f"{obj_prefix}_mode",
            device_id=dev.id,
        )
        if with_state:
            hass.states.async_set(
                f"select.{obj_prefix}_mode",
                "On",
                {"options": ["Off", "On", "Auto", "VPD", "Cycle", "Schedule"]},
            )

    dev_hub = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("ac_infinity", "multi_hub")},
        name="UIS Hub",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "hub_p1_speed",
        suggested_object_id="hub_p1_on_power_level",
        device_id=dev_hub.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "hub_p1_mode",
        suggested_object_id="hub_p1_mode",
        device_id=dev_hub.id,
    )
    hass.states.async_set("select.hub_p1_mode", "On", {"options": ["Off", "On", "Auto", "VPD"]})

    # Smart-plug power sensor discovery (unique match via original_device_class & state fallback)
    dev_plug_relay = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("shelly", "plug_light")},
        name="Light Relay Plug",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "light_relay_sw",
        suggested_object_id="light_relay",
        device_id=dev_plug_relay.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "light_relay_pw",
        suggested_object_id="light_relay_power",
        device_id=dev_plug_relay.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    assert discover_device_power_sensor(hass, "switch.light_relay") == "sensor.light_relay_power"

    # State-attribute fallback when entity registry has no device_class
    dev_plug_heat = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("zigbee", "plug_heater")},
        name="Heater Plug",
    )
    ent_reg.async_get_or_create(
        "climate",
        "zigbee",
        "heater_clim",
        suggested_object_id="tent_ac_shared",
        device_id=dev_plug_heat.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "zigbee",
        "heater_pw",
        suggested_object_id="tent_ac_power",
        device_id=dev_plug_heat.id,
    )
    hass.states.async_set("sensor.tent_ac_power", "0.0", {"device_class": "power"})
    assert discover_device_power_sensor(hass, "climate.tent_ac_shared") == "sensor.tent_ac_power"

    # Ambiguous multi-power-sensor device returns None
    dev_strip = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("shelly", "multi_strip")},
        name="Multi Strip",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "strip_sw1",
        suggested_object_id="strip_out1",
        device_id=dev_strip.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "strip_pw1",
        suggested_object_id="strip_pw1",
        device_id=dev_strip.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "strip_pw2",
        suggested_object_id="strip_pw2",
        device_id=dev_strip.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    assert discover_device_power_sensor(hass, "switch.strip_out1") is None

    # Shared single power sensor on a 2-outlet device marks power_sensor_shared=True
    dev_shared_strip = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("shelly", "shared_strip")},
        name="Shared Strip",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "shared_a",
        suggested_object_id="shared_circ_a",
        device_id=dev_shared_strip.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "shared_b",
        suggested_object_id="shared_circ_b",
        device_id=dev_shared_strip.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "shared_total_pw",
        suggested_object_id="shared_strip_power",
        device_id=dev_shared_strip.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    # build_tent_adapters wires UIS circulation fans, explicit mode priority, and power sensors

    irr_sub = ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        subentry_id="sub_irr_1",
        title="Zone 1",
        unique_id="irrigation_zone:zone_1",
        data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "switch.strip_out1"}),
    )
    from custom_components.kraut_control.const import CONF_DEVICE_BINDINGS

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

    # Both AC Infinity circulation fans automatically become AcInfinityUisAdapter!
    circ1 = built["number.lower_fan_on_power_level"]
    circ2 = built["number.upper_fan_on_power_level"]
    assert isinstance(circ1, AcInfinityUisAdapter)
    assert circ1.mode_entity_id == "select.lower_fan_mode"
    assert isinstance(circ2, AcInfinityUisAdapter)
    assert circ2.mode_entity_id == "select.upper_fan_mode"

    # SwitchedDimmerAdapter discovers power sensor from upstream relay switch
    assert built["light.dimmer_bar"].power_sensor_entity_id == "sensor.light_relay_power"

    # Same physical climate entity bound to heater + cooler is NOT marked shared
    assert built["climate.tent_ac_shared"].power_sensor_entity_id == "sensor.tent_ac_power"
    assert (
        built["climate.tent_ac_shared"]
        .read_snapshot(now_utc=datetime(2026, 6, 1, 12, 0, tzinfo=UTC))
        .power_sensor_shared
        is False
    )
    assert built["cooler:climate.tent_ac_shared"].power_sensor_entity_id == "sensor.tent_ac_power"

    # Two distinct actuators sharing 1 power sensor ARE marked power_sensor_shared=True
    now_snap = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    assert built["switch.shared_circ_a"].read_snapshot(now_utc=now_snap).power_sensor_shared is True
    assert built["switch.shared_circ_b"].read_snapshot(now_utc=now_snap).power_sensor_shared is True


async def test_uis_p0_cutoff_min_dim_and_discovery_guards(hass: HomeAssistant) -> None:
    """Verify UIS P0 cutoff bypasses mode conflict, respects min_dim, and discovery guards."""
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.adapters.discovery import discover_uis_mode_select
    from custom_components.kraut_control.const import CONF_MIN_DIM_PERCENT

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
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    p3_res = await uis_light.async_apply(
        ActuatorCommand(
            actuator_id="number.uis_light_on_power",
            role=ActuatorRole.GROW_LIGHT,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            turn_on=False,
            level_pct=0.0,
            reason_key="photoperiod_dark",
        ),
        now_utc=now,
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
        now_utc=now,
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

    # 2) UIS grow light enforces min_dim_percent floor when turning on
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
        now_utc=now + timedelta(seconds=10),
    )
    assert dim_res.dispatched is True
    assert calls[-1].data == {"entity_id": "number.uis_light_on_power", "value": 2}

    # 3) _on_power + _active_mode discovery and multi-number device single-candidate guard
    ext_entry = MockConfigEntry(domain="ac_infinity", title="UIS Dalinicus")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    dev_dal = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "dalinicus_hub")},
        name="Dalinicus Hub",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "dal_p1",
        suggested_object_id="controller_port_1_on_power",
        device_id=dev_dal.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "dal_p2",
        suggested_object_id="controller_port_2_on_power",
        device_id=dev_dal.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "dal_p1_mode",
        suggested_object_id="controller_port_1_active_mode",
        device_id=dev_dal.id,
    )
    # Port 2 has no active_mode select enabled -> must NOT false-match port 1's select!
    assert (
        discover_uis_mode_select(hass, "number.controller_port_1_on_power")
        == "select.controller_port_1_active_mode"
    )
    assert discover_uis_mode_select(hass, "number.controller_port_2_on_power") is None

    # Single-port device with non-prefix-matching names still matches when only 1 number exists
    dev_single = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "single_port")},
        name="Single Port",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "sp_dim",
        suggested_object_id="grow_bar_dimmer",
        device_id=dev_single.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "sp_mode",
        suggested_object_id="controller_port_mode",
        device_id=dev_single.id,
    )
    hass.states.async_set(
        "select.controller_port_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    assert discover_uis_mode_select(hass, "number.grow_bar_dimmer") == "select.controller_port_mode"

    from custom_components.kraut_control.const import CONF_DEVICE_BINDINGS

    # build_tent_adapters passes min_dim_percent to UIS grow light
    built = build_tent_adapters(
        hass,
        data={CONF_DEVICE_BINDINGS: [{"role": "grow_light", "control": "number.grow_bar_dimmer"}]},
        options={CONF_MIN_DIM_PERCENT: 25.0},
        override_tracker=ManualOverrideTracker(hass),
    )
    built_light = built["number.grow_bar_dimmer"]
    assert isinstance(built_light, AcInfinityUisAdapter)
    assert isinstance(built_light.control_adapter, NumberActuatorAdapter)
    assert built_light.control_adapter._min_dim_percent == 25.0


async def test_uis_german_suffixes_port_matching_and_exponential_backoff(
    hass: HomeAssistant,
) -> None:
    """Verify German UIS suffixes, unique_id/port matching, and safe cloud dispatch backoff."""
    from homeassistant.exceptions import HomeAssistantError
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.adapters import discover_uis_mode_select

    ext_entry = MockConfigEntry(domain="ac_infinity", title="AC Infinity DE")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # 1) Multi-port controller with German entity names (*_einschaltstufe, *_leistungsstufe)
    dev_de = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "ctrl_de_1")},
        name="Controller 69 Pro DE",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "de_p1_spd",
        suggested_object_id="abluft_einschaltstufe",
        device_id=dev_de.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "de_p1_mod",
        suggested_object_id="abluft_betriebsmodus",
        device_id=dev_de.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "de_p2_spd",
        suggested_object_id="umluft_leistungsstufe",
        device_id=dev_de.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "de_p2_mod",
        suggested_object_id="umluft_modus",
        device_id=dev_de.id,
    )
    assert discover_uis_mode_select(hass, "number.abluft_einschaltstufe") == (
        "select.abluft_betriebsmodus"
    )
    assert discover_uis_mode_select(hass, "number.umluft_leistungsstufe") == "select.umluft_modus"

    # 2) Renamed entities matched via unique_id stem & explicit port token
    dev_uid = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "ctrl_uid_2")},
        name="Controller Renamed",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "ctrl42_port_1_on_power_level",
        suggested_object_id="zelt_oben_power",
        device_id=dev_uid.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "ctrl42_port_1_active_mode",
        suggested_object_id="custom_mode_a",
        device_id=dev_uid.id,
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "ctrl42_port_2_custom_speed",
        suggested_object_id="zelt_unten_x",
        device_id=dev_uid.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "ctrl42_port_2_custom_sel",
        suggested_object_id="custom_mode_b",
        device_id=dev_uid.id,
    )
    hass.states.async_set("select.custom_mode_a", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("select.custom_mode_b", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    assert discover_uis_mode_select(hass, "number.zelt_oben_power") == "select.custom_mode_a"
    assert discover_uis_mode_select(hass, "number.zelt_unten_x") == "select.custom_mode_b"

    # 3) Exponential dispatch backoff (30s -> 60s -> 120s) with immediate turn_on & P0-P2 bypass
    clock = [100.0]
    calls = {"count": 0, "fail": True}

    async def _cloud_switch(_call: ServiceCall) -> None:
        calls["count"] += 1
        if calls["fail"]:
            raise TimeoutError

    hass.services.async_register("switch", "turn_on", _cloud_switch)
    hass.services.async_register("switch", "turn_off", _cloud_switch)
    hass.states.async_set("switch.cloud_fan", "off")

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
    assert r1.failed is True and r1.reason == "service_call_failed"
    assert calls["count"] == 1 and sw.last_dispatch_failed is True

    # t=120 (< 30s) -> skipped by backoff, last_dispatch_failed stays True (no fault flap)
    clock[0] = 120.0
    r2 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r2.reason == "dispatch_backoff" and r2.failed is True
    assert calls["count"] == 1 and sw.last_dispatch_failed is True

    # t=131 (>= 30s) -> retries and fails (#2 -> backoff 60s)
    clock[0] = 131.0
    r3 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r3.reason == "service_call_failed" and calls["count"] == 2

    # t=180 (49s < 60s) -> still in backoff
    clock[0] = 180.0
    r4 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r4.reason == "dispatch_backoff" and calls["count"] == 2

    # t=192 (>= 60s) -> retries and fails (#3 -> backoff 120s)
    clock[0] = 192.0
    r5 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r5.reason == "service_call_failed" and calls["count"] == 3

    # t=300 (108s < 120s) -> skipped by 120s cap
    clock[0] = 300.0
    r6 = await sw.async_apply(cmd_p3_on, now_utc=now)
    assert r6.reason == "dispatch_backoff" and calls["count"] == 3

    # Bypass #1: priority escalates to P2 -> bypasses 120s backoff immediately!
    clock[0] = 301.0
    cmd_p2_on = ActuatorCommand(
        "switch.cloud_fan",
        ActuatorRole.EXHAUST_FAN,
        True,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
    )
    r7 = await sw.async_apply(cmd_p2_on, now_utc=now)
    assert r7.reason == "service_call_failed" and calls["count"] == 4

    # Bypass #2: turn_on flips (True -> False) -> bypasses backoff immediately!
    hass.states.async_set("switch.cloud_fan", "on")
    clock[0] = 302.0
    calls["fail"] = False
    cmd_p3_off = ActuatorCommand(
        "switch.cloud_fan",
        ActuatorRole.EXHAUST_FAN,
        False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    r8 = await sw.async_apply(cmd_p3_off, now_utc=now)
    assert r8.dispatched is True
    assert calls["count"] == 5 and sw.last_dispatch_failed is False

    # Explicit failure_backoff_base_s=5.0 works even with min_command_interval_s=0.0
    calls["fail"] = True
    hass.states.async_set("switch.cloud_fan", "off")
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

    # Convergence clears dispatch failure & backoff state
    hass.states.async_set("switch.cloud_fan", "on")
    conv = await sw_custom.async_apply(cmd_p3_on, now_utc=now)
    assert conv.reason == "already_converged" and sw_custom.last_dispatch_failed is False

    # Ensure HomeAssistantError also engages backoff
    async def _ha_fail(_call: ServiceCall) -> None:
        raise HomeAssistantError("cloud 429")

    hass.services.async_register("switch", "turn_on", _ha_fail)
    hass.states.async_set("switch.cloud_fan", "off")
    assert (await sw_custom.async_apply(cmd_p3_on, now_utc=now)).reason == "service_call_failed"
    clock[0] += 1.0
    assert (await sw_custom.async_apply(cmd_p3_on, now_utc=now)).reason == "dispatch_backoff"


async def test_uis_cutoff_resilience_backoff_overflow_and_effective_off_bypass(
    hass: HomeAssistant,
) -> None:
    """Verify UIS cutoff resilience, backoff overflow, effective OFF bypass, and context reuse."""
    from homeassistant.exceptions import HomeAssistantError

    from custom_components.kraut_control.adapters import (
        AdapterWriteResult,
        NumberActuatorAdapter,
    )

    now = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # UIS P0 cutoff still zeros number.set_value even if select.select_option fails
    number_calls: list[ServiceCall] = []

    async def _fail_select(_call: ServiceCall) -> None:
        raise HomeAssistantError("select offline")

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
        write_guard=no_guard,
    )
    res_p0 = await uis_p0.async_apply(
        ActuatorCommand(
            "number.uis_p0_light",
            ActuatorRole.GROW_LIGHT,
            False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="critical_over_temperature",
        ),
        now_utc=now,
    )
    assert res_p0.dispatched is True
    assert len(number_calls) == 1
    assert number_calls[0].data == {"entity_id": "number.uis_p0_light", "value": 0}

    # If BOTH select and number fail, error propagates cleanly
    async def _fail_number(_call: ServiceCall) -> None:
        raise HomeAssistantError("number offline")

    hass.services.async_register("number", "set_value", _fail_number)
    res_both_fail = await uis_p0.async_apply(
        ActuatorCommand(
            "number.uis_p0_light",
            ActuatorRole.GROW_LIGHT,
            False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        ),
        now_utc=now,
    )
    assert res_both_fail.failed is True
    assert res_both_fail.reason == "service_call_failed"

    # UIS _read_hardware_state respects non-zero min_level
    hass.states.async_set("number.uis_min1", "1", {"min": 1, "max": 10})
    uis_min1 = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_min1",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_min1",
        write_guard=no_guard,
    )
    snap_min1 = uis_min1.read_snapshot(now_utc=now)
    assert snap_min1.is_on is False
    assert snap_min1.level_pct == 0.0

    # Backoff exponent never overflows even after >1024 consecutive failures
    clock = [100.0]
    hass.states.async_set("switch.long_outage", "off")
    sw_outage = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.long_outage",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="switch.long_outage",
        write_guard=WriteGuardConfig(min_command_interval_s=15.0),
        monotonic_fn=lambda: clock[0],
    )
    cmd_on = ActuatorCommand("switch.long_outage", ActuatorRole.EXHAUST_FAN, True)
    sw_outage._consecutive_dispatch_failures = 2000
    sw_outage._last_failed_monotonic = 90.0
    sw_outage._last_failed_command = cmd_on
    res_overflow = await sw_outage.async_apply(cmd_on, now_utc=now)
    assert res_overflow.reason == "dispatch_backoff"
    assert res_overflow.failed is True

    # (True, 50%) -> (True, 0%) effective-OFF bypasses rate-limit and backoff
    num_calls: list[ServiceCall] = []
    fail_num = {"flag": False}

    async def _rec_num(call: ServiceCall) -> None:
        if fail_num["flag"]:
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
    r_on = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert r_on.dispatched is True
    hass.states.async_set("number.ec_rate", "50", {"min": 0, "max": 100, "step": 1})
    clock[0] += 5.0  # Inside 30s min_command_interval_s!
    r_eff_off = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=0.0),
        now_utc=now,
    )
    assert r_eff_off.dispatched is True
    assert num_calls[-1].data["value"] == 0.0

    # Also bypasses backoff when transitioning from failed (True, 80%) to (True, 0%)
    hass.states.async_set("number.ec_rate", "50", {"min": 0, "max": 100, "step": 1})
    clock[0] += 40.0
    fail_num["flag"] = True
    r_fail = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=80.0),
        now_utc=now,
    )
    assert r_fail.failed is True
    fail_num["flag"] = False
    clock[0] += 2.0  # Inside 30s backoff!
    r_bypass = await num_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=0.0),
        now_utc=now,
    )
    assert r_bypass.dispatched is True
    assert num_calls[-1].data["value"] == 0.0

    # _new_context reuses the same Context within one dispatch even without before_dispatch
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
        write_guard=no_guard,
    )
    await two_ad.async_apply(
        ActuatorCommand("number.ec_rate", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert len(recorded_ctxs) == 2
    assert recorded_ctxs[0] == recorded_ctxs[1]


async def test_build_tent_adapters_uis_switched_light_and_fan_deduplication(
    hass: HomeAssistant,
) -> None:
    """Verify UIS switched grow-light wrapping, mode-conflict abort, and fan deduplication."""
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.adapters import SwitchedPowerAdapter
    from custom_components.kraut_control.const import CONF_DEVICE_BINDINGS

    now = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)
    sw_calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "select": ("select_option",),
            "number": ("set_value",),
        },
    )
    ext_entry = MockConfigEntry(domain="ac_infinity", title="UIS Light Hub")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev_uis = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "uis_switched_light")},
        name="UIS Light Port",
    )
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "uis_sw_spd",
        suggested_object_id="uis_bar_on_power",
        device_id=dev_uis.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "uis_sw_mod",
        suggested_object_id="uis_bar_active_mode",
        device_id=dev_uis.id,
    )
    hass.states.async_set("switch.uis_bar_relay", "off")
    hass.states.async_set("number.uis_bar_on_power", "0", {"min": 0, "max": 10})
    hass.states.async_set(
        "select.uis_bar_active_mode",
        "Schedule",
        {"options": ["Off", "On", "Auto", "Schedule"]},
    )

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
    assert sw_light.has_controller_mode_conflict() is True
    assert sw_light.mode_entity_id == "select.uis_bar_active_mode"
    assert "select.uis_bar_active_mode" in sw_light.watched_entity_ids

    # P3 ON must abort on mode conflict BEFORE turning on the mains relay!
    res_conflict = await sw_light.async_apply(
        ActuatorCommand("number.uis_bar_on_power", ActuatorRole.GROW_LIGHT, True, level_pct=60.0),
        now_utc=now,
    )
    assert res_conflict.mode_conflict is True
    assert res_conflict.dispatched is False
    assert sw_calls == []

    # duplicate circ_ids deduplicated & exhaust_id NOT overwritten by circ fan collision
    assert built_sw["fan.shared_exh"].role is ActuatorRole.EXHAUST_FAN
    assert "circulation_fan:fan.shared_exh" in built_sw
    assert built_sw["circulation_fan:fan.shared_exh"].role is ActuatorRole.CIRCULATION_FAN
    assert list(built_sw).count("fan.circ_dup") == 1
