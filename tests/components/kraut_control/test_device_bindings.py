"""Tests for Unified Device Bindings (#22 Stages 1 & 2): model, grouping, and subentry."""

from __future__ import annotations

from datetime import UTC, datetime
from types import MappingProxyType
from typing import cast

import pytest
from homeassistant import config_entries
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    FanActuatorAdapter,
    ManualOverrideTracker,
    ModeGuardedAdapter,
    SwitchedDimmerAdapter,
    SwitchedPowerAdapter,
    WriteGuardConfig,
    build_adapter_from_binding,
    build_tent_adapters,
    discover_device_power_sensor,
    resolve_tent_bindings,
)
from custom_components.kraut_control.advisors.capabilities import has_configured_power_telemetry
from custom_components.kraut_control.advisors.setup import evaluate_setup_advisor
from custom_components.kraut_control.bindings import (
    DeviceBinding,
    collect_referenced_actuator_entities,
    collect_referenced_sensor_entities,
    form_draft_to_stored_bindings,
    get_role_binding,
    get_role_bindings,
    get_role_control,
    get_role_controls,
    get_role_power_sensor,
    has_role_binding,
    iter_stored_device_bindings,
    normalize_stored_device_bindings,
    serialize_device_binding,
    stored_bindings_to_form_defaults,
)
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_TEMP_SENSORS,
    DOMAIN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SUBENTRY_TYPE_DEVICE_BINDING,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    PriorityTier,
    UnmetDemandCounters,
)
from custom_components.kraut_control.flows.subentry import _validate_device_binding
from custom_components.kraut_control.flows.subentry_schemas import (
    collect_bindable_control_entities,
)
from custom_components.kraut_control.frontend.widgets.actuators import (
    build_actuator_overview_response,
)
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.repairs.flows import _can_unbind_entity

from ._helpers import register_recording_services


async def test_switched_power_adapter_for_fans_and_legacy_alias(hass: HomeAssistant) -> None:
    """Verify SwitchedPowerAdapter generalizes SwitchedDimmerAdapter to fans and appliances."""
    assert SwitchedDimmerAdapter is SwitchedPowerAdapter
    with pytest.raises(ValueError, match="requires control_adapter"):
        SwitchedPowerAdapter(
            hass,
            actuator_id="fan.clip_1",
            role=ActuatorRole.CIRCULATION_FAN,
            power_switch_entity_id="switch.clip_plug",
        )

    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "fan": ("turn_on", "turn_off", "set_percentage"),
        },
    )
    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    hass.states.async_set(
        "fan.clip_1",
        "off",
        {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set("switch.clip_plug", "off")
    hass.states.async_set("sensor.clip_watts", "14.5", {"unit_of_measurement": "W"})

    inner = FanActuatorAdapter(
        hass,
        actuator_id="fan.clip_1",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="fan.clip_1",
        write_guard=no_guard,
    )
    adapter = SwitchedPowerAdapter(
        hass,
        actuator_id="fan.clip_1",
        role=ActuatorRole.CIRCULATION_FAN,
        power_switch_entity_id="switch.clip_plug",
        control_adapter=inner,
        power_sensor_entity_id="sensor.clip_watts",
        display_name="Canopy Clip Left",
        write_guard=no_guard,
    )
    assert adapter.power_switch_entity_id == "switch.clip_plug"
    assert adapter.control_adapter is inner
    assert adapter.dimmer_adapter is inner
    assert adapter.display_name == "Canopy Clip Left"
    assert adapter.ui_capability_kind() == "variable"
    assert adapter.watched_entity_ids == ("switch.clip_plug", "fan.clip_1")
    assert adapter._read_preset_mode() is None

    # Turn on energizes smart plug BEFORE setting fan percentage
    on_cmd = ActuatorCommand("fan.clip_1", ActuatorRole.CIRCULATION_FAN, True, level_pct=60.0)
    res_on = await adapter.async_apply(on_cmd, now_utc=now)
    assert res_on.dispatched is True
    assert [(c.domain, c.service, c.data["entity_id"]) for c in calls] == [
        ("switch", "turn_on", "switch.clip_plug"),
        ("fan", "set_percentage", "fan.clip_1"),
    ]
    adapter.sync_sibling_command(on_cmd)
    assert inner._last_applied_command == on_cmd

    # Reflect live state -> converged
    hass.states.async_set("switch.clip_plug", "on")
    hass.states.async_set(
        "fan.clip_1",
        "on",
        {"percentage": 60, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert adapter.is_converged_with(on_cmd) is True

    # Commanding 0% / turn_off runs inner off then cuts smart plug completely
    calls.clear()
    off_cmd = ActuatorCommand("fan.clip_1", ActuatorRole.CIRCULATION_FAN, True, level_pct=0.0)
    res_off = await adapter.async_apply(off_cmd, now_utc=now)
    assert res_off.dispatched is True
    assert [(c.domain, c.service, c.data["entity_id"]) for c in calls] == [
        ("fan", "turn_off", "fan.clip_1"),
        ("switch", "turn_off", "switch.clip_plug"),
    ]

    # Even if inner fan.turn_off fails, upstream relay still shuts off safely
    async def _fail_fan_off(_call: ServiceCall) -> None:
        raise HomeAssistantError("fan offline")

    hass.services.async_register("fan", "turn_off", _fail_fan_off)
    calls.clear()
    res_fail_safe = await adapter.async_apply(
        ActuatorCommand("fan.clip_1", ActuatorRole.CIRCULATION_FAN, False),
        now_utc=now,
    )
    assert res_fail_safe.dispatched is True
    assert calls[-1].domain == "switch"
    assert calls[-1].service == "turn_off"


async def test_mode_guarded_adapter_and_switched_composition(hass: HomeAssistant) -> None:
    """Verify ModeGuardedAdapter guards non-number controls and composes with SwitchedPower."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "select": ("select_option",),
            "switch": ("turn_on", "turn_off"),
        },
    )
    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    hass.states.async_set(
        "fan.custom_exh",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "select.custom_exh_mode",
        "VPD",
        {"options": ["off", "on", "VPD", "Auto"]},
    )
    hass.states.async_set("switch.custom_exh_plug", "on")

    binding = DeviceBinding(
        role=ActuatorRole.EXHAUST_FAN,
        control="fan.custom_exh",
        mode_select="select.custom_exh_mode",
        power_switch="switch.custom_exh_plug",
        name="Exhaust Stack",
    )
    adapter = build_adapter_from_binding(hass, binding, write_guard=no_guard)
    assert isinstance(adapter, SwitchedPowerAdapter)
    assert isinstance(adapter.control_adapter, ModeGuardedAdapter)
    assert adapter.mode_entity_id == "select.custom_exh_mode"
    assert adapter.has_controller_mode_conflict() is True
    assert adapter.ui_capability_kind() == "variable"
    assert adapter.watched_entity_ids == (
        "switch.custom_exh_plug",
        "fan.custom_exh",
        "select.custom_exh_mode",
    )

    # Autonomous mode blocks normal P3 commands without fighting the external controller
    on_cmd = ActuatorCommand("fan.custom_exh", ActuatorRole.EXHAUST_FAN, True, level_pct=70.0)
    conflict = await adapter.async_apply(on_cmd, now_utc=now)
    assert conflict.dispatched is False
    assert conflict.mode_conflict is True
    assert not calls

    # P0 cutoff still overrides autonomous mode and opens the relay
    p0_off = ActuatorCommand(
        "fan.custom_exh",
        ActuatorRole.EXHAUST_FAN,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    )
    p0_res = await adapter.async_apply(p0_off, now_utc=now)
    assert p0_res.dispatched is True
    assert any(c.domain == "select" and c.data["option"] == "off" for c in calls)
    assert calls[-1].domain == "switch"
    assert calls[-1].service == "turn_off"

    # Standalone ModeGuardedAdapter: mode=Off overrides hardware readback, then On restores
    standalone = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.EXHAUST_FAN,
            control="fan.custom_exh",
            mode_select="select.custom_exh_mode",
        ),
        write_guard=no_guard,
    )
    assert isinstance(standalone, ModeGuardedAdapter)
    assert standalone.control_adapter.actuator_id == "fan.custom_exh"
    hass.states.async_set(
        "select.custom_exh_mode",
        "off",
        {"options": ["off", "on", "VPD"]},
    )
    snap_off = standalone.read_snapshot(now_utc=now)
    assert snap_off.is_on is False
    assert snap_off.level_pct == 0.0
    assert standalone.is_converged_with(on_cmd) is False

    calls.clear()
    ok_res = await standalone.async_apply(on_cmd, now_utc=now)
    assert ok_res.dispatched is True
    assert calls[0].domain == "select"
    assert calls[0].data["option"] == "on"
    assert calls[1].domain == "fan"
    assert calls[1].service == "set_percentage"

    # Mode conflict also blocked directly on ModeGuardedAdapter
    hass.states.async_set("select.custom_exh_mode", "Auto", {"options": ["off", "on", "Auto"]})
    direct_conflict = await standalone.async_apply(on_cmd, now_utc=now)
    assert direct_conflict.mode_conflict is True

    # Direct unit checks for ModeGuardedAdapter edge branches
    assert standalone._read_preset_mode() is None
    standalone.sync_sibling_command(on_cmd)
    assert standalone.control_adapter._last_applied_command == on_cmd
    hass.states.async_set("select.custom_exh_mode", "unavailable")
    assert standalone.has_controller_mode_conflict() is False
    assert standalone.is_converged_with(on_cmd) is False
    assert standalone._resolve_mode_option(None, "On") == "On"

    # Best-effort mode off tolerates select_option failure
    hass.states.async_set("select.custom_exh_mode", "on", {"options": ["off", "on", "Auto"]})
    hass.states.async_set(
        "fan.custom_exh",
        "on",
        {"percentage": 70, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert standalone.is_converged_with(on_cmd) is True

    async def _fail_select(_call: ServiceCall) -> None:
        raise HomeAssistantError("select offline")

    hass.services.async_register("select", "select_option", _fail_select)
    calls.clear()
    off_res = await standalone.async_apply(
        ActuatorCommand("fan.custom_exh", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert off_res.dispatched is True
    assert calls[-1].domain == "fan"
    assert calls[-1].service == "turn_off"


async def test_same_device_auto_grouping_duplicate_guard_and_multi_port_power(
    hass: HomeAssistant,
) -> None:
    """Verify multi-port grouping, fan+relay merge, duplicate-control guard, and ambiguity."""
    ext_entry = MockConfigEntry(domain="ac_infinity", title="Hardware Mock")
    ext_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # 1) Multi-port UIS hub with 2 circulation fans: selecting both speeds + both modes
    #    must group cleanly into 2 AcInfinityUisAdapters (NOT 4!)
    dev_hub = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "uis_hub_bind")},
        name="UIS Hub",
    )
    for port in (1, 2):
        ent_reg.async_get_or_create(
            "number",
            "ac_infinity",
            f"hub_p{port}_speed",
            suggested_object_id=f"clip_port{port}_on_power_level",
            device_id=dev_hub.id,
        )
        ent_reg.async_get_or_create(
            "select",
            "ac_infinity",
            f"hub_p{port}_mode",
            suggested_object_id=f"clip_port{port}_mode",
            device_id=dev_hub.id,
        )
        hass.states.async_set(
            f"select.clip_port{port}_mode",
            "On",
            {"options": ["Off", "On", "Auto", "VPD"]},
        )

    # 2) Same-device ESPHome fan + relay switch + power sensor -> 1 SwitchedPowerAdapter
    dev_esphome = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("esphome", "clip_unit_3")},
        name="ESPHome Clip 3",
    )
    ent_reg.async_get_or_create(
        "fan",
        "esphome",
        "esp_clip3_fan",
        suggested_object_id="esp_clip3",
        device_id=dev_esphome.id,
    )
    ent_reg.async_get_or_create(
        "switch",
        "esphome",
        "esp_clip3_sw",
        suggested_object_id="esp_clip3_power",
        device_id=dev_esphome.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "esphome",
        "esp_clip3_pw",
        suggested_object_id="esp_clip3_watt",
        device_id=dev_esphome.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    # 3) Multi-outlet smart strip with port-correlated power sensors -> independent switches
    dev_strip = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("shelly", "dual_strip")},
        name="Dual Strip",
    )
    for port in (1, 2):
        ent_reg.async_get_or_create(
            "switch",
            "shelly",
            f"strip_port{port}_sw",
            suggested_object_id=f"strip_port{port}_outlet",
            device_id=dev_strip.id,
        )
        ent_reg.async_get_or_create(
            "sensor",
            "shelly",
            f"strip_port{port}_pw",
            suggested_object_id=f"strip_port{port}_power",
            device_id=dev_strip.id,
            original_device_class=SensorDeviceClass.POWER,
        )
    assert discover_device_power_sensor(hass, "switch.strip_port1_outlet") == (
        "sensor.strip_port1_power"
    )
    assert discover_device_power_sensor(hass, "switch.strip_port2_outlet") == (
        "sensor.strip_port2_power"
    )

    # Duplicate-control guard: exhaust mode select + light power switch accidentally in circ list
    # AND light power switch also accidentally configured as heater -> suppressed globally!
    data = {
        CONF_GROW_LIGHT: "light.main_led",
        CONF_GROW_LIGHT_POWER_SWITCH: "switch.main_led_relay",
        CONF_EXHAUST_FAN: "number.exh_speed",
        CONF_EXHAUST_MODE_SELECT: "select.exh_mode",
        "heater": "switch.main_led_relay",
        CONF_CIRCULATION_FANS: [
            "number.clip_port1_on_power_level",
            "select.clip_port1_mode",
            "number.clip_port2_on_power_level",
            "select.clip_port2_mode",
            "fan.esp_clip3",
            "switch.esp_clip3_power",
            "switch.strip_port1_outlet",
            "switch.strip_port2_outlet",
            "select.exh_mode",
            "switch.main_led_relay",
        ],
    }
    resolution = resolve_tent_bindings(hass, data=data, options={})
    assert resolution.ambiguous_groups == ()
    assert "switch.main_led_relay" in resolution.suppressed_duplicate_controls
    circ_bindings = [b for b in resolution.bindings if b.role is ActuatorRole.CIRCULATION_FAN]
    assert len(circ_bindings) == 5
    by_ctrl = {b.control: b for b in circ_bindings}
    assert by_ctrl["number.clip_port1_on_power_level"].mode_select == "select.clip_port1_mode"
    assert by_ctrl["number.clip_port2_on_power_level"].mode_select == "select.clip_port2_mode"
    assert by_ctrl["fan.esp_clip3"].power_switch == "switch.esp_clip3_power"
    assert by_ctrl["fan.esp_clip3"].power_sensor == "sensor.esp_clip3_watt"
    assert by_ctrl["fan.esp_clip3"].power_sensor_shared is False
    assert by_ctrl["switch.strip_port1_outlet"].power_sensor == "sensor.strip_port1_power"
    assert by_ctrl["switch.strip_port2_outlet"].power_sensor == "sensor.strip_port2_power"
    assert "select.exh_mode" not in by_ctrl
    assert "switch.main_led_relay" not in by_ctrl

    tracker = ManualOverrideTracker(hass)
    adapters = build_tent_adapters(hass, data=data, options={}, override_tracker=tracker)
    assert isinstance(adapters["number.clip_port1_on_power_level"], AcInfinityUisAdapter)
    assert isinstance(adapters["fan.esp_clip3"], SwitchedPowerAdapter)
    assert "select.clip_port1_mode" not in adapters
    assert "switch.esp_clip3_power" not in adapters
    assert "select.exh_mode" not in adapters
    assert "switch.main_led_relay" not in adapters

    # 4) Ambiguous same-device grouping (2 fans + 1 uncorrelated switch on one device)
    dev_ambig = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("tuya", "ambig_dual_fan")},
        name="Dual Fan Box",
    )
    ent_reg.async_get_or_create(
        "fan", "tuya", "amb_a", suggested_object_id="box_alpha", device_id=dev_ambig.id
    )
    ent_reg.async_get_or_create(
        "fan", "tuya", "amb_b", suggested_object_id="box_beta", device_id=dev_ambig.id
    )
    ent_reg.async_get_or_create(
        "switch", "tuya", "amb_sw", suggested_object_id="box_master", device_id=dev_ambig.id
    )
    ambig_data = {
        CONF_NAME: "Ambig Tent",
        CONF_TEMP_SENSORS: ["sensor.t"],
        CONF_HUMIDITY_SENSORS: ["sensor.h"],
        CONF_CIRCULATION_FANS: ["fan.box_alpha", "fan.box_beta", "switch.box_master"],
    }
    ambig_res = resolve_tent_bindings(hass, data=ambig_data, options={})
    assert len(ambig_res.ambiguous_groups) == 1
    assert ambig_res.ambiguous_groups[0].reason == "multiple_controls"
    assert len(ambig_res.bindings) == 3

    # Setup Advisor immediately flags ambiguous_device_binding without waiting for 72h warmup
    ambig_entry = MockConfigEntry(domain=DOMAIN, title="Ambig Tent", data=ambig_data)
    ambig_entry.add_to_hass(hass)
    report = evaluate_setup_advisor(
        hass,
        ambig_entry,
        unmet_demand=UnmetDemandCounters(),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert any(r.code == "ambiguous_device_binding" for r in report.recommendations)

    # Adding an explicit device_binding subentry resolves the ambiguity immediately!
    sub = ConfigSubentry(
        subentry_id="01KRAUTBINDINGRESOLVE0000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Alpha Fan",
        unique_id="device_binding:fan_box_alpha",
        data=MappingProxyType(
            {
                CONF_BINDING_CONTROL_ENTITY: "fan.box_alpha",
                CONF_BINDING_NAME: "Alpha Fan",
                CONF_BINDING_POWER_SWITCH: "switch.box_master",
            }
        ),
    )
    resolved_res = resolve_tent_bindings(hass, data=ambig_data, options={}, subentries=(sub,))
    assert resolved_res.ambiguous_groups == ()
    assert len(resolved_res.bindings) == 2
    assert resolved_res.bindings[0].control == "fan.box_alpha"
    assert resolved_res.bindings[0].power_switch == "switch.box_master"
    assert resolved_res.bindings[0].name == "Alpha Fan"

    # 5) 1 control + 2 stem-matching switches on the same device -> ambiguous_auxiliaries
    dev_two_sw = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("tuya", "one_fan_two_sw")},
        name="Fan Two Switches",
    )
    ent_reg.async_get_or_create(
        "fan", "tuya", "f2s_fan", suggested_object_id="duo_clip", device_id=dev_two_sw.id
    )
    ent_reg.async_get_or_create(
        "switch", "tuya", "f2s_sw1", suggested_object_id="duo_clip_power", device_id=dev_two_sw.id
    )
    ent_reg.async_get_or_create(
        "switch", "tuya", "f2s_sw2", suggested_object_id="duo_clip_relay", device_id=dev_two_sw.id
    )
    two_sw_res = resolve_tent_bindings(
        hass,
        data={
            CONF_CIRCULATION_FANS: [
                "fan.duo_clip",
                "switch.duo_clip_power",
                "switch.duo_clip_relay",
            ]
        },
        options={},
    )
    assert len(two_sw_res.ambiguous_groups) == 1
    assert two_sw_res.ambiguous_groups[0].reason == "ambiguous_auxiliaries"
    assert len(two_sw_res.bindings) == 3

    # 6) Two irrigation zones sharing one pump where the second adds pump_power_sensor
    irr_z1 = ConfigSubentry(
        subentry_id="01KRAUTIRRZ1000000000000",
        subentry_type="irrigation_zone",
        title="Zone 1",
        unique_id="irrigation_zone:zone_1",
        data=MappingProxyType({"irrigation_actuator": "switch.shared_pump"}),
    )
    irr_z2 = ConfigSubentry(
        subentry_id="01KRAUTIRRZ2000000000000",
        subentry_type="irrigation_zone",
        title="Zone 2",
        unique_id="irrigation_zone:zone_2",
        data=MappingProxyType(
            {
                "irrigation_actuator": "switch.shared_pump",
                "pump_power_sensor": "sensor.shared_pump_w",
            }
        ),
    )
    irr_res = resolve_tent_bindings(hass, data={}, options={}, subentries=(irr_z1, irr_z2))
    assert len(irr_res.bindings) == 1
    assert irr_res.bindings[0].power_sensor == "sensor.shared_pump_w"
    assert irr_res.bindings[0].power_sensor_shared is False

    # 7) Edge cases: empty control in device_binding / irrigation subentry + single-device mode
    bad_bind_sub = ConfigSubentry(
        subentry_id="01KRAUTBADBIND0000000000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Empty",
        unique_id="device_binding:empty",
        data=MappingProxyType({CONF_BINDING_POWER_SENSOR: "sensor.unused_w"}),
    )
    bad_irr_sub = ConfigSubentry(
        subentry_id="01KRAUTBADIRR00000000000",
        subentry_type="irrigation_zone",
        title="Empty Zone",
        unique_id="irrigation_zone:empty",
        data=MappingProxyType({}),
    )
    dev_single_uis = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "single_uis_fallback")},
        name="Single UIS",
    )
    ent_reg.async_get_or_create(
        "fan",
        "ac_infinity",
        "su_fan",
        suggested_object_id="single_fan_a",
        device_id=dev_single_uis.id,
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "su_mode",
        suggested_object_id="unrelated_mode_sel",
        device_id=dev_single_uis.id,
    )
    hass.states.async_set(
        "select.unrelated_mode_sel",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    single_res = resolve_tent_bindings(
        hass,
        data={CONF_CIRCULATION_FANS: ["fan.single_fan_a", "select.unrelated_mode_sel"]},
        options={},
        subentries=(bad_bind_sub, bad_irr_sub),
    )
    assert len(single_res.bindings) == 1
    assert single_res.bindings[0].mode_select == "select.unrelated_mode_sel"

    # Non-select sibling + 2 fans + 1 uncorrelated mode select -> ambiguous multiple_controls
    dev_two_fans_mode = dev_reg.async_get_or_create(
        config_entry_id=ext_entry.entry_id,
        identifiers={("ac_infinity", "two_fans_one_mode")},
        name="Two Fans Mode",
    )
    ent_reg.async_get_or_create(
        "fan", "ac_infinity", "tf_1", suggested_object_id="tf_one", device_id=dev_two_fans_mode.id
    )
    ent_reg.async_get_or_create(
        "fan", "ac_infinity", "tf_2", suggested_object_id="tf_two", device_id=dev_two_fans_mode.id
    )
    ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "tf_mode",
        suggested_object_id="tf_shared_mode",
        device_id=dev_two_fans_mode.id,
    )
    hass.states.async_set(
        "select.tf_shared_mode",
        "On",
        {"options": ["Off", "On", "Auto"]},
    )
    tf_res = resolve_tent_bindings(
        hass,
        data={CONF_CIRCULATION_FANS: ["fan.tf_one", "fan.tf_two", "select.tf_shared_mode"]},
        options={},
    )
    assert len(tf_res.ambiguous_groups) == 1
    assert tf_res.ambiguous_groups[0].reason == "multiple_controls"


async def test_device_binding_subentry_flow_no_extra_device_and_widget_integration(
    hass: HomeAssistant,
) -> None:
    """Verify device_binding subentry lifecycle, zero HA devices, Repairs, and Actuators card."""
    register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "switch": ("turn_on", "turn_off"),
            "light": ("turn_on", "turn_off"),
        },
    )
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set(
        "fan.circ_left",
        "on",
        {
            "friendly_name": "Raw Clip Fan",
            "percentage": 50,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    hass.states.async_set("switch.circ_left_plug", "on")
    hass.states.async_set("switch.plain_plug", "on")
    hass.states.async_set("sensor.circ_left_watts", "12.4", {"unit_of_measurement": "W"})

    # 1) Tent without actuators aborts with no_actuators_configured
    empty_tent = MockConfigEntry(
        domain=DOMAIN,
        title="Monitor Only",
        data={
            CONF_NAME: "Monitor Only",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "advisor",
        },
    )
    empty_tent.add_to_hass(hass)
    assert await hass.config_entries.async_setup(empty_tent.entry_id)
    await hass.async_block_till_done()
    empty_init = await hass.config_entries.subentries.async_init(
        (empty_tent.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    assert empty_init["type"] is FlowResultType.ABORT
    assert empty_init["reason"] == "no_actuators_configured"

    # 2) Tent with a circulation fan + binary switch fan
    raw_tent = MockConfigEntry(
        domain=DOMAIN,
        title="Wired Tent",
        data={
            CONF_NAME: "Wired Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CIRCULATION_FANS: ["fan.circ_left", "switch.plain_plug"],
            CONF_OPERATING_MODE: "advisor",
        },
    )
    raw_tent.add_to_hass(hass)
    assert await hass.config_entries.async_setup(raw_tent.entry_id)
    await hass.async_block_till_done()
    tent = cast(KrautControlConfigEntry, raw_tent)
    dev_reg = dr.async_get(hass)
    devices_before = len(dr.async_entries_for_config_entry(dev_reg, tent.entry_id))

    # Validation checks in add flow
    init_res = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    assert init_res["type"] is FlowResultType.FORM
    flow_id = str(init_res["flow_id"])

    no_slot = await hass.config_entries.subentries.async_configure(
        flow_id,
        {CONF_BINDING_CONTROL_ENTITY: "fan.circ_left"},
    )
    assert no_slot.get("errors") == {"base": "wiring_slot_required"}

    sw_on_sw = await hass.config_entries.subentries.async_configure(
        flow_id,
        {
            CONF_BINDING_CONTROL_ENTITY: "switch.plain_plug",
            CONF_BINDING_POWER_SWITCH: "switch.circ_left_plug",
        },
    )
    assert sw_on_sw.get("errors") == {CONF_BINDING_POWER_SWITCH: "power_switch_on_switch_control"}

    self_bind = await hass.config_entries.subentries.async_configure(
        flow_id,
        {
            CONF_BINDING_CONTROL_ENTITY: "switch.plain_plug",
            CONF_BINDING_POWER_SWITCH: "switch.plain_plug",
        },
    )
    assert self_bind.get("errors") == {CONF_BINDING_POWER_SWITCH: "self_binding_not_allowed"}

    hass.states.async_set(
        "select.circ_left_mode",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    # Create valid cross-device wiring subentry (mode_select + power_switch + power_sensor)
    created = await hass.config_entries.subentries.async_configure(
        flow_id,
        {
            CONF_BINDING_CONTROL_ENTITY: "fan.circ_left",
            CONF_BINDING_NAME: "Clip Fan Left",
            CONF_BINDING_MODE_SELECT: "select.circ_left_mode",
            CONF_BINDING_POWER_SWITCH: "switch.circ_left_plug",
            CONF_BINDING_POWER_SENSOR: "sensor.circ_left_watts",
        },
    )
    assert created["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Duplicate binding for the same control_entity is rejected
    dup_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    dup_res = await hass.config_entries.subentries.async_configure(
        str(dup_init["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "fan.circ_left",
            CONF_BINDING_POWER_SENSOR: "sensor.circ_left_watts",
        },
    )
    assert dup_res.get("errors") == {CONF_BINDING_CONTROL_ENTITY: "control_already_bound"}

    # Zero extra HA devices created!
    devices_after = len(dr.async_entries_for_config_entry(dev_reg, tent.entry_id))
    assert devices_after == devices_before

    # Reload picks up enriched adapter, power telemetry, references, and Actuators widget name
    coord = tent.runtime_data.coordinator
    assert len(coord.device_binding_subentries) == 1
    assert isinstance(coord.adapters["fan.circ_left"], SwitchedPowerAdapter)
    assert coord.adapters["fan.circ_left"].display_name == "Clip Fan Left"
    assert coord.adapters["fan.circ_left"].power_sensor_entity_id == "sensor.circ_left_watts"
    assert has_configured_power_telemetry(coord) is True
    assert "sensor.circ_left_watts" in collect_referenced_sensor_entities(tent)
    assert "switch.circ_left_plug" in collect_referenced_actuator_entities(tent)

    # Repairs unbind rules: control_entity is required (False), optional slots can unbind (True)
    assert _can_unbind_entity(tent, "fan.circ_left", hass=hass) is False
    assert _can_unbind_entity(tent, "switch.circ_left_plug", hass=hass) is True
    assert _can_unbind_entity(tent, "sensor.circ_left_watts", hass=hass) is True

    # Regulated Devices widget displays ONE physical actuator with custom name + live power
    overview = build_actuator_overview_response(hass, growbox="Wired Tent")
    assert overview["found"] is True
    clip_rows = [d for d in overview["devices"] if d["actuator_id"] == "fan.circ_left"]
    assert len(clip_rows) == 1
    assert clip_rows[0]["name"] == "Clip Fan Left"
    assert clip_rows[0]["power_w"] == 12.4
    assert clip_rows[0]["power_sensor_entity_id"] == "sensor.circ_left_watts"

    # Reconfigure subentry to update display name
    sub_id = coord.device_binding_subentries[0].subentry_id
    reconf = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": sub_id},
    )
    assert reconf["type"] is FlowResultType.FORM
    updated = await hass.config_entries.subentries.async_configure(
        str(reconf["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "fan.circ_left",
            CONF_BINDING_NAME: "Upper Canopy Fan",
            CONF_BINDING_POWER_SWITCH: "switch.circ_left_plug",
            CONF_BINDING_POWER_SENSOR: "sensor.circ_left_watts",
        },
    )
    assert updated["type"] is FlowResultType.ABORT
    assert updated["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()
    assert tent.runtime_data.coordinator.adapters["fan.circ_left"].display_name == (
        "Upper Canopy Fan"
    )

    # Second binding on plain_plug with only power_sensor (no custom name / no switch / no mode)
    # plus direct validation checks for empty control and self-bound mode_select
    assert _validate_device_binding(
        tent, control="", mode_select="", power_switch="", power_sensor="sensor.w"
    ) == {CONF_BINDING_CONTROL_ENTITY: "control_required"}
    assert _validate_device_binding(
        tent,
        control="select.step_fan",
        mode_select="select.step_fan",
        power_switch="",
        power_sensor="",
    ) == {CONF_BINDING_MODE_SELECT: "self_binding_not_allowed"}

    init2 = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_DEVICE_BINDING),
        context={"source": config_entries.SOURCE_USER},
    )
    created2 = await hass.config_entries.subentries.async_configure(
        str(init2["flow_id"]),
        {
            CONF_BINDING_CONTROL_ENTITY: "switch.plain_plug",
            CONF_BINDING_POWER_SENSOR: "sensor.circ_left_watts",
        },
    )
    assert created2["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # collect_bindable_control_entities covers grow_light, exhaust, and irrigation zones
    rich_entry = MockConfigEntry(
        domain=DOMAIN,
        title="Rich Entry",
        data={
            CONF_GROW_LIGHT: "light.main",
            CONF_EXHAUST_FAN: "fan.exh",
            CONF_CIRCULATION_FANS: ["fan.circ_1"],
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTRICHIRR0000000000",
                "subentry_type": "irrigation_zone",
                "title": "Zone 1",
                "unique_id": "irrigation_zone:z1",
                "data": MappingProxyType({"irrigation_actuator": "valve.z1"}),
            }
        ],
    )
    rich_entry.add_to_hass(hass)
    assert collect_bindable_control_entities(rich_entry) == [
        "light.main",
        "fan.exh",
        "fan.circ_1",
        "valve.z1",
    ]
    assert (
        _validate_device_binding(
            rich_entry,
            control="light.main",
            mode_select="",
            power_switch="",
            power_sensor="sensor.p",
        )
        == {}
    )


async def test_config_flow_harmonized_advanced_light_and_exhaust_slots(
    hass: HomeAssistant,
) -> None:
    """Verify harmonized advanced_light (mode+switch) and advanced_exhaust (mode+switch+power)."""
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set("number.led_dim", "5", {"min": 0, "max": 10})
    hass.states.async_set("select.led_mode", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("switch.led_relay", "on")
    hass.states.async_set("number.exh_lvl", "4", {"min": 0, "max": 10})
    hass.states.async_set("select.exh_mode", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("switch.exh_relay", "on")

    step1 = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    step2 = await hass.config_entries.flow.async_configure(
        str(step1["flow_id"]),
        {
            CONF_NAME: "Harmonized Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    step3 = await hass.config_entries.flow.async_configure(
        str(step2["flow_id"]),
        {
            CONF_GROW_LIGHT: "number.led_dim",
            SECTION_ADVANCED_LIGHT: {
                CONF_GROW_LIGHT_MODE_SELECT: "select.led_mode",
                CONF_GROW_LIGHT_POWER_SWITCH: "switch.led_relay",
            },
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "number.exh_lvl",
            SECTION_ADVANCED_EXHAUST: {
                CONF_EXHAUST_MODE_SELECT: "select.exh_mode",
                CONF_EXHAUST_POWER_SWITCH: "switch.exh_relay",
            },
        },
    )
    done = await hass.config_entries.flow.async_configure(
        str(step3["flow_id"]),
        {CONF_OPERATING_MODE: "advisor"},
    )
    assert done["type"] is FlowResultType.CREATE_ENTRY
    entry = done["result"]
    assert entry is not None
    await hass.async_block_till_done()

    light_binding = get_role_binding(entry.data, ActuatorRole.GROW_LIGHT)
    exh_binding = get_role_binding(entry.data, ActuatorRole.EXHAUST_FAN)
    assert light_binding is not None
    assert light_binding.mode_select == "select.led_mode"
    assert light_binding.power_switch == "switch.led_relay"
    assert exh_binding is not None
    assert exh_binding.mode_select == "select.exh_mode"
    assert exh_binding.power_switch == "switch.exh_relay"
    assert CONF_GROW_LIGHT_MODE_SELECT not in entry.data
    assert CONF_EXHAUST_POWER_SWITCH not in entry.data

    adapters = entry.runtime_data.coordinator.adapters
    light_ad = adapters["number.led_dim"]
    exh_ad = adapters["number.exh_lvl"]
    assert isinstance(light_ad, SwitchedPowerAdapter)
    assert isinstance(light_ad.control_adapter, AcInfinityUisAdapter)
    assert light_ad.mode_entity_id == "select.led_mode"
    assert isinstance(exh_ad, SwitchedPowerAdapter)
    assert isinstance(exh_ad.control_adapter, AcInfinityUisAdapter)
    assert exh_ad.power_switch_entity_id == "switch.exh_relay"

    # Setup Advisor reflects controller_guard + zero_watt_relay on both light and exhaust
    rep = evaluate_setup_advisor(
        hass,
        entry,
        unmet_demand=UnmetDemandCounters(),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    cap_map = {c.key: c for c in rep.capabilities}
    light_detail_keys = {d.key for d in cap_map["light"].details}
    exh_detail_keys = {d.key for d in cap_map["exhaust"].details}
    assert {"zero_watt_relay", "controller_guard"} <= light_detail_keys
    assert {"zero_watt_relay", "controller_guard"} <= exh_detail_keys


def test_canonical_stored_device_bindings_api_and_fallbacks() -> None:
    """Verify canonical device_bindings normalization, role helpers, and form round-trips."""
    # 1) Serialization sanitizes whitespace and drops self-referencing / switch-on-switch aux
    assert serialize_device_binding(
        DeviceBinding(
            role=ActuatorRole.GROW_LIGHT,
            control=" light.led ",
            name="  Main Bar  ",
            mode_select=" select.led_mode ",
            power_switch=" switch.led_plug ",
            power_sensor=" sensor.led_w ",
        )
    ) == {
        "role": "grow_light",
        "control": "light.led",
        "name": "Main Bar",
        "mode_select": "select.led_mode",
        "power_switch": "switch.led_plug",
        "power_sensor": "sensor.led_w",
    }
    assert serialize_device_binding(
        DeviceBinding(
            role=ActuatorRole.HEATER,
            control="switch.heater",
            mode_select="switch.heater",
            power_switch="switch.other_plug",
        )
    ) == {"role": "heater", "control": "switch.heater"}

    # 2) Normalization filters malformed entries & deduplicates single vs multi-instance roles
    normalized = normalize_stored_device_bindings(
        [
            "not-a-mapping",
            {"role": "", "control": "light.skip"},
            {"role": "grow_light", "control": "  "},
            {"role": "unknown_role", "control": "switch.skip"},
            {"role": "irrigation_valve", "control": "valve.skip"},
            {
                "role": "grow_light",
                "control": " light.first ",
                "mode_select": "select.led_mode",
                "power_switch": "switch.led_plug",
                "name": "Primary LED",
            },
            {"role": "grow_light", "control": "light.duplicate_ignored"},
            {"role": "circulation_fan", "control": "fan.clip_1"},
            {"role": "circulation_fan", "control": "fan.clip_1"},
            {"role": "circulation_fan", "control": "fan.clip_2"},
            {
                "role": "exhaust_fan",
                "control": "fan.exh",
                "power_sensor": "sensor.exh_w",
            },
            {"role": "humidifier", "control": "humidifier.tent"},
            {"role": "dehumidifier", "control": "humidifier.dehum"},
            {"role": "heater", "control": "climate.heater", "power_sensor": "sensor.heat_w"},
            {"role": "cooler", "control": "climate.cooler"},
        ]
    )
    assert [b["control"] for b in normalized] == [
        "light.first",
        "fan.clip_1",
        "fan.clip_2",
        "fan.exh",
        "humidifier.tent",
        "humidifier.dehum",
        "climate.heater",
        "climate.cooler",
    ]
    assert normalize_stored_device_bindings(None) == []

    # 3) Empty canonical list never falls back to legacy flat keys; absent key falls back cleanly
    assert (
        iter_stored_device_bindings({CONF_DEVICE_BINDINGS: [], CONF_GROW_LIGHT: "light.stale"})
        == ()
    )
    legacy_data = {
        CONF_GROW_LIGHT: "light.legacy",
        CONF_GROW_LIGHT_MODE_SELECT: "select.legacy_mode",
        CONF_GROW_LIGHT_POWER_SWITCH: "switch.legacy_plug",
        CONF_EXHAUST_FAN: "fan.legacy_exh",
        CONF_EXHAUST_MODE_SELECT: "select.legacy_exh_mode",
        CONF_EXHAUST_POWER_SWITCH: "switch.legacy_exh_plug",
        CONF_EXHAUST_POWER_SENSOR: "sensor.legacy_exh_w",
        CONF_CIRCULATION_FANS: ["fan.c1", " ", "fan.c1", "fan.c2"],
        CONF_HUMIDIFIER: "humidifier.leg",
        CONF_DEHUMIDIFIER: "switch.leg_dehum",
        CONF_HEATER: "switch.leg_heat",
        CONF_COOLER: "climate.leg_cool",
    }
    legacy_normalized = normalize_stored_device_bindings(None, legacy_data=legacy_data)
    assert len(legacy_normalized) == 8
    assert get_role_control(legacy_data, ActuatorRole.GROW_LIGHT) == "light.legacy"
    assert get_role_controls(legacy_data, ActuatorRole.CIRCULATION_FAN) == ("fan.c1", "fan.c2")
    assert len(get_role_bindings(legacy_data, ActuatorRole.CIRCULATION_FAN)) == 2
    assert has_role_binding(legacy_data, ActuatorRole.COOLER) is True
    assert has_role_binding({CONF_DEVICE_BINDINGS: []}, ActuatorRole.COOLER) is False
    assert get_role_control({CONF_DEVICE_BINDINGS: []}, ActuatorRole.GROW_LIGHT) is None

    # 4) Power sensor resolution checks binding first, then role option fallback
    canonical_data = {CONF_DEVICE_BINDINGS: normalized}
    options = {
        CONF_POWER_SENSOR: "sensor.opt_light_w",
        CONF_HUMIDIFIER_POWER_SENSOR: "sensor.opt_hum_w",
        CONF_DEHUMIDIFIER_POWER_SENSOR: "sensor.opt_dehum_w",
    }
    assert (
        get_role_power_sensor(canonical_data, ActuatorRole.EXHAUST_FAN, options) == "sensor.exh_w"
    )
    assert get_role_power_sensor(canonical_data, ActuatorRole.HEATER, options) == "sensor.heat_w"
    assert (
        get_role_power_sensor(canonical_data, ActuatorRole.GROW_LIGHT, options)
        == "sensor.opt_light_w"
    )
    assert (
        get_role_power_sensor(canonical_data, ActuatorRole.HUMIDIFIER, options)
        == "sensor.opt_hum_w"
    )
    assert (
        get_role_power_sensor(canonical_data, ActuatorRole.DEHUMIDIFIER, options)
        == "sensor.opt_dehum_w"
    )
    assert get_role_power_sensor(canonical_data, ActuatorRole.COOLER, options) is None
    assert get_role_power_sensor(canonical_data, ActuatorRole.HUMIDIFIER) is None

    # 5) Form projection round-trip + metadata preservation on reconfigure
    projected = stored_bindings_to_form_defaults(canonical_data)
    assert projected == {
        CONF_GROW_LIGHT: "light.first",
        CONF_GROW_LIGHT_MODE_SELECT: "select.led_mode",
        CONF_GROW_LIGHT_POWER_SWITCH: "switch.led_plug",
        CONF_EXHAUST_FAN: "fan.exh",
        CONF_EXHAUST_POWER_SENSOR: "sensor.exh_w",
        CONF_CIRCULATION_FANS: ["fan.clip_1", "fan.clip_2"],
        CONF_HUMIDIFIER: "humidifier.tent",
        CONF_DEHUMIDIFIER: "humidifier.dehum",
        CONF_HEATER: "climate.heater",
        CONF_COOLER: "climate.cooler",
    }
    assert stored_bindings_to_form_defaults({CONF_DEVICE_BINDINGS: []}) == {}

    reconf_draft = {
        CONF_GROW_LIGHT: "light.first",
        # Explicitly cleared mode_select & power_switch on light in Step 2
        CONF_EXHAUST_FAN: "fan.exh",
        CONF_EXHAUST_MODE_SELECT: "select.new_exh_mode",
        CONF_EXHAUST_POWER_SWITCH: "switch.new_exh_plug",
        CONF_EXHAUST_POWER_SENSOR: "sensor.new_exh_w",
        CONF_HEATER: "climate.heater",
        CONF_COOLER: "climate.cooler_replaced",
    }
    existing_with_meta = [
        *normalized,
    ]
    rebuilt = form_draft_to_stored_bindings(reconf_draft, existing_bindings=existing_with_meta)
    rebuilt_by_role = {b["role"]: b for b in rebuilt}
    # Light preserves custom name, but honors explicit Step 2 clearing of mode/switch
    assert rebuilt_by_role["grow_light"] == {
        "role": "grow_light",
        "control": "light.first",
        "name": "Primary LED",
    }
    # Exhaust honors Step 2 updates
    assert rebuilt_by_role["exhaust_fan"] == {
        "role": "exhaust_fan",
        "control": "fan.exh",
        "mode_select": "select.new_exh_mode",
        "power_switch": "switch.new_exh_plug",
        "power_sensor": "sensor.new_exh_w",
    }
    # Heater preserves non-form power_sensor because control entity stayed climate.heater
    assert rebuilt_by_role["heater"] == {
        "role": "heater",
        "control": "climate.heater",
        "power_sensor": "sensor.heat_w",
    }
    # Replaced cooler starts fresh
    assert rebuilt_by_role["cooler"] == {
        "role": "cooler",
        "control": "climate.cooler_replaced",
    }
    # Form projection includes exhaust mode/switch when present
    exh_projected = stored_bindings_to_form_defaults({CONF_DEVICE_BINDINGS: rebuilt})
    assert exh_projected[CONF_EXHAUST_MODE_SELECT] == "select.new_exh_mode"
    assert exh_projected[CONF_EXHAUST_POWER_SWITCH] == "switch.new_exh_plug"

    # 6) Referenced-entity collectors work directly on canonical-only device_bindings entries
    canonical_entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_DEVICE_BINDINGS: normalized,
        },
    )
    assert collect_referenced_actuator_entities(canonical_entry) == {
        "light.first",
        "select.led_mode",
        "switch.led_plug",
        "fan.clip_1",
        "fan.clip_2",
        "fan.exh",
        "humidifier.tent",
        "humidifier.dehum",
        "climate.heater",
        "climate.cooler",
    }
    assert collect_referenced_sensor_entities(canonical_entry) == {
        "sensor.t1",
        "sensor.h1",
        "sensor.exh_w",
        "sensor.heat_w",
    }
    assert get_role_binding(canonical_data, ActuatorRole.HEATER) == DeviceBinding(
        role=ActuatorRole.HEATER,
        control="climate.heater",
        power_sensor="sensor.heat_w",
    )


async def test_config_flow_writes_and_reconfigures_canonical_device_bindings(
    hass: HomeAssistant,
) -> None:
    """Verify 3-step ConfigFlow & Reconfigure write canonical device_bindings and preserve meta."""
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set("light.main", "on", {"brightness": 180})
    hass.states.async_set("fan.exh", "on", {"percentage": 40})
    hass.states.async_set("fan.clip", "on", {"percentage": 50})
    hass.states.async_set("climate.heater", "heat")

    s1 = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    s2 = await hass.config_entries.flow.async_configure(
        str(s1["flow_id"]),
        {
            CONF_NAME: "Binding Flow Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    s3 = await hass.config_entries.flow.async_configure(
        str(s2["flow_id"]),
        {
            CONF_GROW_LIGHT: "light.main",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "fan.exh",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.clip"],
            SECTION_ADVANCED_EXHAUST: {
                CONF_EXHAUST_POWER_SENSOR: "sensor.exh_w",
            },
        },
    )
    done = await hass.config_entries.flow.async_configure(
        str(s3["flow_id"]),
        {CONF_HEATER: "climate.heater", CONF_OPERATING_MODE: "advisor"},
    )
    assert done["type"] is FlowResultType.CREATE_ENTRY
    entry = done["result"]
    assert entry is not None
    await hass.async_block_till_done()

    assert entry.data[CONF_DEVICE_BINDINGS] == [
        {"role": "grow_light", "control": "light.main"},
        {"role": "exhaust_fan", "control": "fan.exh", "power_sensor": "sensor.exh_w"},
        {"role": "circulation_fan", "control": "fan.clip"},
        {"role": "heater", "control": "climate.heater"},
    ]

    # Attach non-form metadata (custom name & heater power sensor) directly to stored binding,
    # then run Reconfigure and verify it survives while Step 2/3 changes take effect.
    updated_bindings = [
        {"role": "grow_light", "control": "light.main", "name": "Top LED"},
        {"role": "exhaust_fan", "control": "fan.exh", "power_sensor": "sensor.exh_w"},
        {"role": "circulation_fan", "control": "fan.clip"},
        {
            "role": "heater",
            "control": "climate.heater",
            "name": "Oil Radiator",
            "power_sensor": "sensor.heat_w",
        },
    ]
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_DEVICE_BINDINGS: updated_bindings},
    )
    await hass.async_block_till_done()

    r1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    r2 = await hass.config_entries.flow.async_configure(
        str(r1["flow_id"]),
        {
            CONF_NAME: "Binding Flow Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    r3 = await hass.config_entries.flow.async_configure(
        str(r2["flow_id"]),
        {
            CONF_GROW_LIGHT: "light.main",
            CONF_LIGHTS_ON_TIME: "07:00:00",
            CONF_EXHAUST_FAN: "fan.exh",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    rdone = await hass.config_entries.flow.async_configure(
        str(r3["flow_id"]),
        {CONF_HEATER: "climate.heater", CONF_OPERATING_MODE: "advisor"},
    )
    assert rdone.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()

    assert entry.data[CONF_DEVICE_BINDINGS] == [
        {"role": "grow_light", "control": "light.main", "name": "Top LED"},
        {"role": "exhaust_fan", "control": "fan.exh"},
        {
            "role": "heater",
            "control": "climate.heater",
            "name": "Oil Radiator",
            "power_sensor": "sensor.heat_w",
        },
    ]
    assert CONF_GROW_LIGHT not in entry.data
    assert CONF_EXHAUST_FAN not in entry.data
    assert CONF_HEATER not in entry.data


async def test_resolve_tent_bindings_and_repair_flows_on_canonical_v9_bindings(
    hass: HomeAssistant,
) -> None:
    """Verify factory resolution & repair rebind/unbind on canonical v9 device_bindings."""
    from custom_components.kraut_control.repairs.flows import (
        _remove_entity_in_mapping,
        _replace_entity_in_mapping,
        _resolve_allowed_domains,
    )

    hass.states.async_set("fan.circ_explicit", "on", {"percentage": 40})
    hass.states.async_set("select.circ_mode", "On", {"options": ["Off", "On", "Auto"]})
    hass.states.async_set("switch.circ_plug", "on")
    hass.states.async_set("fan.circ_plain", "on", {"percentage": 30})
    hass.states.async_set("light.main", "on", {"brightness": 180})
    hass.states.async_set("sensor.circ_w", "12.0", {"unit_of_measurement": "W"})

    canonical_data: dict[str, object] = {
        CONF_NAME: "V9 Tent",
        CONF_TEMP_SENSORS: ["sensor.t1"],
        CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        CONF_DEVICE_BINDINGS: [
            {
                "role": "grow_light",
                "control": "light.main",
                "name": "Main Bar",
                "mode_select": "select.led_mode",
                "power_switch": "switch.led_plug",
                "power_sensor": "sensor.led_w",
            },
            {
                "role": "circulation_fan",
                "control": "fan.circ_explicit",
                "name": "Left Clip",
                "mode_select": "select.circ_mode",
                "power_switch": "switch.circ_plug",
                "power_sensor": "sensor.circ_w",
            },
            {
                "role": "circulation_fan",
                "control": "fan.circ_plain",
                "name": "Right Clip",
            },
        ],
    }

    res = resolve_tent_bindings(hass, data=canonical_data, options={})
    by_ctrl = {b.control: b for b in res.bindings}
    assert by_ctrl["light.main"].name == "Main Bar"
    assert by_ctrl["light.main"].power_sensor == "sensor.led_w"
    assert by_ctrl["fan.circ_explicit"].name == "Left Clip"
    assert by_ctrl["fan.circ_explicit"].mode_select == "select.circ_mode"
    assert by_ctrl["fan.circ_explicit"].power_switch == "switch.circ_plug"
    assert by_ctrl["fan.circ_explicit"].power_sensor == "sensor.circ_w"
    assert by_ctrl["fan.circ_plain"].name == "Right Clip"

    entry = MockConfigEntry(domain=DOMAIN, data=canonical_data)
    assert _resolve_allowed_domains(entry, "light.main") == ["light", "switch", "number", "select"]
    assert _resolve_allowed_domains(entry, "select.led_mode") == ["select"]
    assert _resolve_allowed_domains(entry, "switch.led_plug") == ["switch"]
    assert _resolve_allowed_domains(entry, "sensor.led_w") == ["sensor"]

    # Replace control and aux entities inside canonical device_bindings
    mut_data = dict(canonical_data)
    assert _replace_entity_in_mapping(mut_data, "light.main", "light.new_bar") is True
    assert _replace_entity_in_mapping(mut_data, "switch.led_plug", "switch.new_plug") is True
    assert _replace_entity_in_mapping(mut_data, "sensor.nonexistent", "sensor.other") is False
    light_after = get_role_binding(mut_data, ActuatorRole.GROW_LIGHT)
    assert light_after is not None
    assert light_after.control == "light.new_bar"
    assert light_after.power_switch == "switch.new_plug"
    assert light_after.name == "Main Bar"

    # Remove auxiliary field keeps binding; removing control deletes that binding cleanly
    assert _remove_entity_in_mapping(mut_data, "switch.new_plug") is True
    light_no_sw = get_role_binding(mut_data, ActuatorRole.GROW_LIGHT)
    assert light_no_sw is not None and light_no_sw.power_switch is None
    assert _remove_entity_in_mapping(mut_data, "light.new_bar") is True
    assert get_role_binding(mut_data, ActuatorRole.GROW_LIGHT) is None
    assert _remove_entity_in_mapping(mut_data, "fan.circ_explicit") is True
    assert _remove_entity_in_mapping(mut_data, "fan.circ_plain") is True
    assert mut_data[CONF_DEVICE_BINDINGS] == []
    assert _remove_entity_in_mapping(mut_data, "sensor.nonexistent") is False
