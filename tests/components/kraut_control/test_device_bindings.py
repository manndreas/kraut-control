"""Tests for Unified Device Bindings: model, grouping, and subentry."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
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
    SwitchedPowerAdapter,
    WriteGuardConfig,
    build_adapter_from_binding,
    build_tent_adapters,
    discover_device_power_sensor,
    resolve_tent_bindings,
)
from custom_components.kraut_control.advisors.capabilities import has_configured_power_telemetry
from custom_components.kraut_control.advisors.setup import evaluate_setup_advisor
from custom_components.kraut_control.binding_uniqueness import (
    check_rebind_actuator_uniqueness,
    collect_entry_actuator_slots,
)
from custom_components.kraut_control.bindings import (
    BINDING_ROLE_CONTROL_DOMAINS,
    ENTITY_BINDING_DOMAINS,
    TENT_BINDING_ROLES,
    TENT_FORM_ACTUATOR_KEYS,
    DeviceBinding,
    binding_domains,
    collect_entry_power_sensors,
    collect_referenced_actuator_entities,
    collect_referenced_sensor_entities,
    form_draft_to_stored_bindings,
    get_role_binding,
    get_role_control,
    get_role_controls,
    get_role_power_sensor,
    has_role_binding,
    iter_stored_device_bindings,
    normalize_stored_device_bindings,
    role_option_power_sensor,
    sanitize_aux_slots,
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
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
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
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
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
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_VENTILATION,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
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
from custom_components.kraut_control.repairs.flows import (
    RebindMissingEntityRepairFlow,
    _can_unbind_entity,
    _mutate_entity_in_mapping,
    _resolve_allowed_domains,
)
from custom_components.kraut_control.repairs.issues import CONF_REPLACEMENT_ENTITY

from ._helpers import make_growbox_entry, register_recording_services


def _tent_step1_payload(
    name: str,
    *,
    temp_sensor: str = "sensor.t1",
    humidity_sensor: str = "sensor.h1",
) -> dict[str, object]:
    """Return a valid Step 1 ConfigFlow / Reconfigure payload."""
    return {
        CONF_NAME: name,
        CONF_TEMP_SENSORS: [temp_sensor],
        CONF_HUMIDITY_SENSORS: [humidity_sensor],
        CONF_GENETICS_TYPE: "photoperiod",
        CONF_INITIAL_PHASE: "early_veg",
        CONF_PHASE_DAY: 1,
    }


def _make_subentry_dict(
    *,
    subentry_id: str,
    subentry_type: str,
    title: str,
    unique_id: str,
    data: Mapping[str, object],
) -> dict[str, object]:
    """Build a ``subentries_data`` dictionary for ``make_growbox_entry``."""
    return {
        "subentry_id": subentry_id,
        "subentry_type": subentry_type,
        "title": title,
        "unique_id": unique_id,
        "data": MappingProxyType(dict(data)),
    }


def _make_subentry(
    *,
    subentry_id: str,
    subentry_type: str,
    title: str,
    unique_id: str,
    data: Mapping[str, object],
) -> ConfigSubentry:
    """Build a ``ConfigSubentry`` for direct binding resolution tests."""
    return ConfigSubentry(
        subentry_id=subentry_id,
        subentry_type=subentry_type,
        title=title,
        unique_id=unique_id,
        data=MappingProxyType(dict(data)),
    )


def _register_device_entities(
    hass: HomeAssistant,
    *,
    config_entry_id: str,
    platform: str,
    device_key: str,
    device_name: str,
    entities: Sequence[tuple[str, str, str, SensorDeviceClass | None]],
) -> None:
    """Register a mock HA device and its entity-registry entries."""
    dev = dr.async_get(hass).async_get_or_create(
        config_entry_id=config_entry_id,
        identifiers={(platform, device_key)},
        name=device_name,
    )
    ent_reg = er.async_get(hass)
    for domain, unique_id, object_id, device_class in entities:
        ent_reg.async_get_or_create(
            domain,
            platform,
            unique_id,
            suggested_object_id=object_id,
            device_id=dev.id,
            original_device_class=device_class,
        )


async def test_switched_power_adapter_for_fans(hass: HomeAssistant) -> None:
    """Verify SwitchedPowerAdapter coordinates upstream power switches for fans and appliances."""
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
    assert [(c.domain, c.service, c.data["entity_id"]) for c in calls] == [
        ("switch", "turn_off", "switch.clip_plug"),
    ]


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
    mode_off_idx = next(
        idx for idx, c in enumerate(calls) if c.domain == "select" and c.data["option"] == "off"
    )
    assert calls[-1].domain == "switch"
    assert calls[-1].service == "turn_off"
    assert calls[-1].data["entity_id"] == "switch.custom_exh_plug"
    assert mode_off_idx < len(calls) - 1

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
    assert [(c.domain, c.service, c.data["entity_id"]) for c in calls] == [
        ("fan", "turn_off", "fan.custom_exh"),
    ]


async def test_same_device_auto_grouping_duplicate_guard_and_multi_port_power(
    hass: HomeAssistant,
) -> None:
    """Verify multi-port grouping, fan+relay merge, port-correlated power, and duplicate-control guard."""
    ext_entry = MockConfigEntry(domain="ac_infinity", title="Hardware Mock")
    ext_entry.add_to_hass(hass)

    # 1) Multi-port UIS hub with 2 circulation fans: selecting both speeds + both modes
    #    must group cleanly into 2 AcInfinityUisAdapters (NOT 4!)
    _register_device_entities(
        hass,
        config_entry_id=ext_entry.entry_id,
        platform="ac_infinity",
        device_key="uis_hub_bind",
        device_name="UIS Hub",
        entities=[
            entity
            for port in (1, 2)
            for entity in (
                ("number", f"hub_p{port}_speed", f"clip_port{port}_on_power_level", None),
                ("select", f"hub_p{port}_mode", f"clip_port{port}_mode", None),
            )
        ],
    )
    for port in (1, 2):
        hass.states.async_set(
            f"select.clip_port{port}_mode",
            "On",
            {"options": ["Off", "On", "Auto", "VPD"]},
        )

    # 2) Same-device ESPHome fan + relay switch + power sensor -> 1 SwitchedPowerAdapter
    _register_device_entities(
        hass,
        config_entry_id=ext_entry.entry_id,
        platform="esphome",
        device_key="clip_unit_3",
        device_name="ESPHome Clip 3",
        entities=(
            ("fan", "esp_clip3_fan", "esp_clip3", None),
            ("switch", "esp_clip3_sw", "esp_clip3_power", None),
            ("sensor", "esp_clip3_pw", "esp_clip3_watt", SensorDeviceClass.POWER),
        ),
    )

    # 3) Multi-outlet smart strip with port-correlated power sensors -> independent switches
    _register_device_entities(
        hass,
        config_entry_id=ext_entry.entry_id,
        platform="shelly",
        device_key="dual_strip",
        device_name="Dual Strip",
        entities=[
            entity
            for port in (1, 2)
            for entity in (
                ("switch", f"strip_port{port}_sw", f"strip_port{port}_outlet", None),
                (
                    "sensor",
                    f"strip_port{port}_pw",
                    f"strip_port{port}_power",
                    SensorDeviceClass.POWER,
                ),
            )
        ],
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
        CONF_DEVICE_BINDINGS: [
            {
                "role": "grow_light",
                "control": "light.main_led",
                "power_switch": "switch.main_led_relay",
            },
            {
                "role": "exhaust_fan",
                "control": "number.exh_speed",
                "mode_select": "select.exh_mode",
            },
            {"role": "heater", "control": "switch.main_led_relay"},
            {"role": "circulation_fan", "control": "number.clip_port1_on_power_level"},
            {"role": "circulation_fan", "control": "select.clip_port1_mode"},
            {"role": "circulation_fan", "control": "number.clip_port2_on_power_level"},
            {"role": "circulation_fan", "control": "select.clip_port2_mode"},
            {"role": "circulation_fan", "control": "fan.esp_clip3"},
            {"role": "circulation_fan", "control": "switch.esp_clip3_power"},
            {"role": "circulation_fan", "control": "switch.strip_port1_outlet"},
            {"role": "circulation_fan", "control": "switch.strip_port2_outlet"},
            {"role": "circulation_fan", "control": "select.exh_mode"},
            {"role": "circulation_fan", "control": "switch.main_led_relay"},
        ]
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


async def test_ambiguous_same_device_grouping_and_subentry_binding_edge_cases(
    hass: HomeAssistant,
) -> None:
    """Verify ambiguous same-device grouping, Setup Advisor flag, shared pump, and fallback edges."""
    ext_entry = MockConfigEntry(domain="ac_infinity", title="Hardware Mock")
    ext_entry.add_to_hass(hass)

    # 1) Ambiguous same-device grouping (2 fans + 1 uncorrelated switch on one device)
    _register_device_entities(
        hass,
        config_entry_id=ext_entry.entry_id,
        platform="tuya",
        device_key="ambig_dual_fan",
        device_name="Dual Fan Box",
        entities=(
            ("fan", "amb_a", "box_alpha", None),
            ("fan", "amb_b", "box_beta", None),
            ("switch", "amb_sw", "box_master", None),
        ),
    )
    ambig_data = {
        CONF_NAME: "Ambig Tent",
        CONF_TEMP_SENSORS: ["sensor.t"],
        CONF_HUMIDITY_SENSORS: ["sensor.h"],
        CONF_DEVICE_BINDINGS: [
            {"role": "circulation_fan", "control": "fan.box_alpha"},
            {"role": "circulation_fan", "control": "fan.box_beta"},
            {"role": "circulation_fan", "control": "switch.box_master"},
        ],
    }
    ambig_res = resolve_tent_bindings(hass, data=ambig_data, options={})
    assert len(ambig_res.ambiguous_groups) == 1
    assert ambig_res.ambiguous_groups[0].reason == "multiple_controls"
    assert len(ambig_res.bindings) == 3

    # Setup Advisor immediately flags ambiguous_device_binding without waiting for 72h warmup
    ambig_entry = make_growbox_entry(
        name="Ambig Tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        circulation_fans=("fan.box_alpha", "fan.box_beta", "switch.box_master"),
    )
    ambig_entry.add_to_hass(hass)
    report = evaluate_setup_advisor(
        hass,
        ambig_entry,
        unmet_demand=UnmetDemandCounters(),
        active_phase=GrowthPhase.EARLY_VEG,
    )
    assert any(r.code == "ambiguous_device_binding" for r in report.recommendations)

    # Adding an explicit device_binding subentry resolves the ambiguity immediately!
    sub = _make_subentry(
        subentry_id="01KRAUTBINDINGRESOLVE0000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Alpha Fan",
        unique_id="device_binding:fan_box_alpha",
        data={
            CONF_BINDING_CONTROL_ENTITY: "fan.box_alpha",
            CONF_BINDING_NAME: "Alpha Fan",
            CONF_BINDING_POWER_SWITCH: "switch.box_master",
        },
    )
    resolved_res = resolve_tent_bindings(hass, data=ambig_data, options={}, subentries=(sub,))
    assert resolved_res.ambiguous_groups == ()
    assert len(resolved_res.bindings) == 2
    assert resolved_res.bindings[0].control == "fan.box_alpha"
    assert resolved_res.bindings[0].power_switch == "switch.box_master"
    assert resolved_res.bindings[0].name == "Alpha Fan"

    # 2) 1 control + 2 stem-matching switches on the same device -> ambiguous_auxiliaries
    _register_device_entities(
        hass,
        config_entry_id=ext_entry.entry_id,
        platform="tuya",
        device_key="one_fan_two_sw",
        device_name="Fan Two Switches",
        entities=(
            ("fan", "f2s_fan", "duo_clip", None),
            ("switch", "f2s_sw1", "duo_clip_power", None),
            ("switch", "f2s_sw2", "duo_clip_relay", None),
        ),
    )
    two_sw_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "fan.duo_clip"},
                {"role": "circulation_fan", "control": "switch.duo_clip_power"},
                {"role": "circulation_fan", "control": "switch.duo_clip_relay"},
            ]
        },
        options={},
    )
    assert len(two_sw_res.ambiguous_groups) == 1
    assert two_sw_res.ambiguous_groups[0].reason == "ambiguous_auxiliaries"
    assert len(two_sw_res.bindings) == 3

    # 3) Two irrigation zones sharing one pump where the second adds pump_power_sensor
    irr_z1 = _make_subentry(
        subentry_id="01KRAUTIRRZ1000000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 1",
        unique_id="irrigation_zone:zone_1",
        data={CONF_IRRIGATION_ACTUATOR: "switch.shared_pump"},
    )
    irr_z2 = _make_subentry(
        subentry_id="01KRAUTIRRZ2000000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 2",
        unique_id="irrigation_zone:zone_2",
        data={
            CONF_IRRIGATION_ACTUATOR: "switch.shared_pump",
            CONF_PUMP_POWER_SENSOR: "sensor.shared_pump_w",
        },
    )
    irr_res = resolve_tent_bindings(hass, data={}, options={}, subentries=(irr_z1, irr_z2))
    assert len(irr_res.bindings) == 1
    assert irr_res.bindings[0].power_sensor == "sensor.shared_pump_w"
    assert irr_res.bindings[0].power_sensor_shared is False

    # 4) Empty control in device_binding / irrigation subentries + single-device mode pairing
    bad_bind_sub = _make_subentry(
        subentry_id="01KRAUTBADBIND0000000000",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Empty",
        unique_id="device_binding:empty",
        data={CONF_BINDING_POWER_SENSOR: "sensor.unused_w"},
    )
    bad_irr_sub = _make_subentry(
        subentry_id="01KRAUTBADIRR00000000000",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Empty Zone",
        unique_id="irrigation_zone:empty",
        data={},
    )
    _register_device_entities(
        hass,
        config_entry_id=ext_entry.entry_id,
        platform="ac_infinity",
        device_key="single_uis_fallback",
        device_name="Single UIS",
        entities=(
            ("fan", "su_fan", "single_fan_a", None),
            ("select", "su_mode", "unrelated_mode_sel", None),
        ),
    )
    hass.states.async_set(
        "select.unrelated_mode_sel",
        "On",
        {"options": ["Off", "On", "Auto", "VPD"]},
    )
    single_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "fan.single_fan_a"},
                {"role": "circulation_fan", "control": "select.unrelated_mode_sel"},
            ]
        },
        options={},
        subentries=(bad_bind_sub, bad_irr_sub),
    )
    assert len(single_res.bindings) == 1
    assert single_res.bindings[0].mode_select == "select.unrelated_mode_sel"

    # 5) 2 fans + 1 uncorrelated mode select on one device -> ambiguous multiple_controls
    _register_device_entities(
        hass,
        config_entry_id=ext_entry.entry_id,
        platform="ac_infinity",
        device_key="two_fans_one_mode",
        device_name="Two Fans Mode",
        entities=(
            ("fan", "tf_1", "tf_one", None),
            ("fan", "tf_2", "tf_two", None),
            ("select", "tf_mode", "tf_shared_mode", None),
        ),
    )
    hass.states.async_set(
        "select.tf_shared_mode",
        "On",
        {"options": ["Off", "On", "Auto"]},
    )
    tf_res = resolve_tent_bindings(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "circulation_fan", "control": "fan.tf_one"},
                {"role": "circulation_fan", "control": "fan.tf_two"},
                {"role": "circulation_fan", "control": "select.tf_shared_mode"},
            ]
        },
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
    empty_tent = make_growbox_entry(
        name="Monitor Only",
        operating_mode="advisor",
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
    raw_tent = make_growbox_entry(
        name="Wired Tent",
        circulation_fans=("fan.circ_left", "switch.plain_plug"),
        operating_mode="advisor",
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

    # Repairs unbind rules: optional tent actuators and device_binding slots can unbind cleanly
    assert _can_unbind_entity(tent, "fan.circ_left", hass=hass) is True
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
    assert len(tent.runtime_data.coordinator.device_binding_subentries) == 2
    assert (
        tent.runtime_data.coordinator.adapters["switch.plain_plug"].power_sensor_entity_id
        == "sensor.circ_left_watts"
    )

    # collect_bindable_control_entities covers grow_light, exhaust, and irrigation zones
    rich_entry = make_growbox_entry(
        name="Rich Entry",
        grow_light="light.main",
        exhaust_fan="fan.exh",
        circulation_fans=("fan.circ_1",),
        subentries_data=[
            _make_subentry_dict(
                subentry_id="01KRAUTRICHIRR0000000000",
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Zone 1",
                unique_id="irrigation_zone:z1",
                data={CONF_IRRIGATION_ACTUATOR: "valve.z1"},
            )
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
        _tent_step1_payload("Harmonized Tent"),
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
    assert CONF_GROW_LIGHT_POWER_SWITCH not in entry.data
    assert CONF_EXHAUST_MODE_SELECT not in entry.data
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

    # 3) Absent or empty CONF_DEVICE_BINDINGS returns () (no legacy flat-key fallback)
    assert (
        iter_stored_device_bindings({CONF_DEVICE_BINDINGS: [], CONF_GROW_LIGHT: "light.stale"})
        == ()
    )
    assert iter_stored_device_bindings({CONF_GROW_LIGHT: "light.stale"}) == ()
    assert has_role_binding({CONF_DEVICE_BINDINGS: []}, ActuatorRole.COOLER) is False
    assert get_role_control({CONF_DEVICE_BINDINGS: []}, ActuatorRole.GROW_LIGHT) is None

    canonical_data = {CONF_DEVICE_BINDINGS: normalized}
    assert get_role_control(canonical_data, ActuatorRole.GROW_LIGHT) == "light.first"
    assert get_role_controls(canonical_data, ActuatorRole.CIRCULATION_FAN) == (
        "fan.clip_1",
        "fan.clip_2",
    )
    assert has_role_binding(canonical_data, ActuatorRole.COOLER) is True

    # 4) Power sensor resolution checks binding first, then grow_light option fallback
    options = {CONF_POWER_SENSOR: "sensor.opt_light_w"}
    assert (
        get_role_power_sensor(canonical_data, ActuatorRole.EXHAUST_FAN, options) == "sensor.exh_w"
    )
    assert get_role_power_sensor(canonical_data, ActuatorRole.HEATER, options) == "sensor.heat_w"
    assert (
        get_role_power_sensor(canonical_data, ActuatorRole.GROW_LIGHT, options)
        == "sensor.opt_light_w"
    )
    assert get_role_power_sensor(canonical_data, ActuatorRole.HUMIDIFIER, options) is None
    assert get_role_power_sensor(canonical_data, ActuatorRole.DEHUMIDIFIER, options) is None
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
    rebuilt = form_draft_to_stored_bindings(reconf_draft, existing_bindings=normalized)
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
    canonical_entry = make_growbox_entry(
        name="Canonical Entry",
        device_bindings=normalized,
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
        _tent_step1_payload("Binding Flow Tent"),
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
        _tent_step1_payload("Binding Flow Tent"),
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


async def test_resolve_tent_bindings_and_repair_flows_on_canonical_bindings(
    hass: HomeAssistant,
) -> None:
    """Verify factory resolution and repair rebind/unbind on canonical device_bindings."""
    hass.states.async_set("fan.circ_explicit", "on", {"percentage": 40})
    hass.states.async_set("select.circ_mode", "On", {"options": ["Off", "On", "Auto"]})
    hass.states.async_set("switch.circ_plug", "on")
    hass.states.async_set("fan.circ_plain", "on", {"percentage": 30})
    hass.states.async_set("light.main", "on", {"brightness": 180})
    hass.states.async_set("sensor.circ_w", "12.0", {"unit_of_measurement": "W"})

    canonical_data: dict[str, object] = {
        CONF_NAME: "Canonical Tent",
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

    entry = make_growbox_entry(
        name="Canonical Repair Entry",
        extra_data=canonical_data,
    )
    assert _resolve_allowed_domains(entry, "light.main") == ["light", "switch", "number", "select"]
    assert _resolve_allowed_domains(entry, "select.led_mode") == ["select"]
    assert _resolve_allowed_domains(entry, "switch.led_plug") == ["switch"]
    assert _resolve_allowed_domains(entry, "sensor.led_w") == ["sensor"]

    # Replace control and aux entities inside canonical device_bindings
    mut_data = dict(canonical_data)
    assert _mutate_entity_in_mapping(mut_data, "light.main", "light.new_bar") is True
    assert _mutate_entity_in_mapping(mut_data, "switch.led_plug", "switch.new_plug") is True
    assert _mutate_entity_in_mapping(mut_data, "sensor.nonexistent", "sensor.other") is False
    light_after = get_role_binding(mut_data, ActuatorRole.GROW_LIGHT)
    assert light_after is not None
    assert light_after.control == "light.new_bar"
    assert light_after.power_switch == "switch.new_plug"
    assert light_after.name == "Main Bar"

    # Remove auxiliary field keeps binding; removing control deletes that binding cleanly
    assert _mutate_entity_in_mapping(mut_data, "switch.new_plug", None) is True
    light_no_sw = get_role_binding(mut_data, ActuatorRole.GROW_LIGHT)
    assert light_no_sw is not None and light_no_sw.power_switch is None
    assert _mutate_entity_in_mapping(mut_data, "light.new_bar", None) is True
    assert get_role_binding(mut_data, ActuatorRole.GROW_LIGHT) is None
    assert _mutate_entity_in_mapping(mut_data, "fan.circ_explicit", None) is True
    assert _mutate_entity_in_mapping(mut_data, "fan.circ_plain", None) is True
    assert mut_data[CONF_DEVICE_BINDINGS] == []
    assert _mutate_entity_in_mapping(mut_data, "sensor.nonexistent", None) is False


async def test_config_flow_and_reconfigure_actuator_uniqueness(
    hass: HomeAssistant,
) -> None:
    """ConfigFlow Step 2 & Step 3 reject duplicate actuators within the wizard and on reconfigure."""
    # 1) Fresh 3-step ConfigFlow rejects duplicates in Step 2 (top-level & collapsible sections)
    step1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(step1["flow_id"])
    step2 = await hass.config_entries.flow.async_configure(
        fid,
        _tent_step1_payload("Unique Tent", temp_sensor="sensor.u_t", humidity_sensor="sensor.u_h"),
    )
    assert step2.get("step_id") == "actuators"

    # Same entity as grow_light and exhaust_fan
    dup_exh = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "switch.shared_plug",
            CONF_EXHAUST_FAN: "switch.shared_plug",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    assert dup_exh.get("step_id") == "actuators"
    assert dup_exh.get("errors") == {CONF_EXHAUST_FAN: "actuator_already_assigned"}

    # Exhaust fan repeated inside circulation_fans
    dup_circ = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.u_led",
            CONF_EXHAUST_FAN: "fan.u_exh",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.u_exh"],
        },
    )
    assert dup_circ.get("step_id") == "actuators"
    assert dup_circ.get("errors") == {CONF_CIRCULATION_FANS: "actuator_already_assigned"}

    # Collapsible-section aux collision maps cleanly to "base"
    dup_aux = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "number.u_led_lvl",
            CONF_EXHAUST_FAN: "number.u_exh_lvl",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            SECTION_ADVANCED_LIGHT: {CONF_GROW_LIGHT_POWER_SWITCH: "switch.u_shared_relay"},
            SECTION_ADVANCED_EXHAUST: {CONF_EXHAUST_POWER_SWITCH: "switch.u_shared_relay"},
        },
    )
    assert dup_aux.get("step_id") == "actuators"
    assert dup_aux.get("errors") == {"base": "actuator_already_assigned"}

    # Valid Step 2 advances to Step 3
    step3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "number.u_led_lvl",
            CONF_EXHAUST_FAN: "number.u_exh_lvl",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.u_circ"],
            SECTION_ADVANCED_LIGHT: {CONF_GROW_LIGHT_POWER_SWITCH: "switch.u_led_relay"},
        },
    )
    assert step3.get("step_id") == "climate"

    # Step 3 rejects collision with Step 2 (aux switch or control) and non-climate heater==cooler
    dup_step3_cross = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HUMIDIFIER: "switch.u_led_relay",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    assert dup_step3_cross.get("step_id") == "climate"
    assert dup_step3_cross.get("errors") == {CONF_HUMIDIFIER: "actuator_already_assigned"}

    dup_step3_switch_pair = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HEATER: "switch.u_plug",
            CONF_COOLER: "switch.u_plug",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    assert dup_step3_switch_pair.get("step_id") == "climate"
    assert dup_step3_switch_pair.get("errors") == {CONF_COOLER: "actuator_already_assigned"}

    # Reversible split-AC climate.* serving both heater & cooler is allowed
    done = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HEATER: "climate.u_split_ac",
            CONF_COOLER: "climate.u_split_ac",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    assert done.get("type") is FlowResultType.CREATE_ENTRY

    # 2) Reconfigure rejects collisions against existing subentries (Lung Room, Irrigation, Wiring)
    reconf_entry = make_growbox_entry(
        name="Reconf Tent",
        temp_sensors=("sensor.r_t",),
        humidity_sensors=("sensor.r_h",),
        grow_light="number.r_led",
        exhaust_fan="number.r_exh",
        subentries_data=[
            _make_subentry_dict(
                subentry_id="sub_lr",
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Reconf Room",
                unique_id="lung_room:reconf_room",
                data={
                    CONF_ROOM_NAME: "Reconf Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.r_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.r_rh"],
                    CONF_ROOM_DEHUMIDIFIER: "switch.r_room_dehum",
                },
            ),
            _make_subentry_dict(
                subentry_id="sub_irr",
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Bed 1",
                unique_id="irrigation_zone:bed_1",
                data={
                    CONF_ZONE_NAME: "Bed 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.r_pump",
                },
            ),
            _make_subentry_dict(
                subentry_id="sub_bind",
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Exhaust Wiring",
                unique_id="device_binding:number_r_exh",
                data={
                    CONF_BINDING_CONTROL_ENTITY: "number.r_exh",
                    CONF_BINDING_MODE_SELECT: "select.r_exh_mode",
                    CONF_BINDING_POWER_SWITCH: "switch.r_exh_plug",
                },
            ),
        ],
    )
    reconf_entry.add_to_hass(hass)

    rc = await reconf_entry.start_reconfigure_flow(hass)
    rc_fid = str(rc["flow_id"])
    rc_s2 = await hass.config_entries.flow.async_configure(
        rc_fid,
        _tent_step1_payload("Reconf Tent", temp_sensor="sensor.r_t", humidity_sensor="sensor.r_h"),
    )
    assert rc_s2.get("step_id") == "actuators"

    # Step 2 rejects collision with existing irrigation pump and another actuator's wiring switch
    rc_dup_irr = await hass.config_entries.flow.async_configure(
        rc_fid,
        {
            CONF_GROW_LIGHT: "switch.r_pump",
            CONF_EXHAUST_FAN: "number.r_exh",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    assert rc_dup_irr.get("errors") == {CONF_GROW_LIGHT: "actuator_already_assigned"}

    rc_dup_wiring = await hass.config_entries.flow.async_configure(
        rc_fid,
        {
            CONF_GROW_LIGHT: "number.r_led",
            CONF_EXHAUST_FAN: "number.r_exh",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            SECTION_ADVANCED_LIGHT: {CONF_GROW_LIGHT_POWER_SWITCH: "switch.r_exh_plug"},
        },
    )
    assert rc_dup_wiring.get("errors") == {"base": "actuator_already_assigned"}

    # Mirroring the same control's own Device Wiring mode_select/power_switch is allowed
    rc_s3 = await hass.config_entries.flow.async_configure(
        rc_fid,
        {
            CONF_GROW_LIGHT: "number.r_led",
            CONF_EXHAUST_FAN: "number.r_exh",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            SECTION_ADVANCED_EXHAUST: {
                CONF_EXHAUST_MODE_SELECT: "select.r_exh_mode",
                CONF_EXHAUST_POWER_SWITCH: "switch.r_exh_plug",
            },
        },
    )
    assert rc_s3.get("step_id") == "climate"

    # Step 3 rejects collision with existing Lung Room dehumidifier
    rc_dup_lr = await hass.config_entries.flow.async_configure(
        rc_fid,
        {
            CONF_DEHUMIDIFIER: "switch.r_room_dehum",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    assert rc_dup_lr.get("errors") == {CONF_DEHUMIDIFIER: "actuator_already_assigned"}


def _setup_uniqueness_entries(
    hass: HomeAssistant,
    *,
    with_alpha_pump: bool = False,
) -> tuple[MockConfigEntry, MockConfigEntry]:
    """Create Tent Alpha and Tent Beta entries for subentry and repair uniqueness tests."""
    alpha_subentries: list[dict[str, object]] = [
        _make_subentry_dict(
            subentry_id="sub_a_bind",
            subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
            title="Exhaust Wiring",
            unique_id="device_binding:fan_a_exh",
            data={
                CONF_BINDING_CONTROL_ENTITY: "fan.a_exh",
                CONF_BINDING_MODE_SELECT: "select.a_exh_mode",
                CONF_BINDING_POWER_SWITCH: "switch.a_exh_plug",
            },
        ),
    ]
    if with_alpha_pump:
        alpha_subentries.append(
            _make_subentry_dict(
                subentry_id="sub_a_irr",
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Alpha Bed",
                unique_id="irrigation_zone:alpha_bed",
                data={
                    CONF_ZONE_NAME: "Alpha Bed",
                    CONF_IRRIGATION_ACTUATOR: "switch.a_pump",
                    CONF_SUBSTRATE_TYPE: "standard_soil",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                },
            )
        )
    entry_a = make_growbox_entry(
        name="Tent Alpha",
        temp_sensors=("sensor.a_t",),
        humidity_sensors=("sensor.a_h",),
        grow_light="number.a_led",
        grow_light_power_switch="switch.a_led_plug",
        exhaust_fan="fan.a_exh",
        humidifier="switch.a_hum",
        heater="climate.a_split",
        cooler="climate.a_split",
        subentries_data=alpha_subentries,
    )
    entry_b = make_growbox_entry(
        name="Tent Beta",
        temp_sensors=("sensor.b_t",),
        humidity_sensors=("sensor.b_h",),
        grow_light="switch.b_led",
        subentries_data=[
            _make_subentry_dict(
                subentry_id="sub_b_irr",
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Beta Bed",
                unique_id="irrigation_zone:beta_bed",
                data={
                    CONF_ZONE_NAME: "Beta Bed",
                    CONF_IRRIGATION_ACTUATOR: "switch.b_pump",
                    CONF_SUBSTRATE_TYPE: "standard_soil",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                },
            ),
        ],
    )
    entry_a.add_to_hass(hass)
    entry_b.add_to_hass(hass)
    return entry_a, entry_b


async def test_lung_room_and_irrigation_subentry_actuator_uniqueness_guards(
    hass: HomeAssistant,
) -> None:
    """Lung Room and Irrigation subentry flows enforce cross-tent and internal actuator uniqueness."""
    entry_a, entry_b = _setup_uniqueness_entries(hass)

    # 1) LungRoomSubentryFlow: rejects tent collisions & internal duplicates, allows split-AC combo
    lr_init = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_fid = str(lr_init["flow_id"])

    lr_dup_tent = await hass.config_entries.subentries.async_configure(
        lr_fid,
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h"],
            SECTION_LUNG_ROOM_APPLIANCES: {CONF_ROOM_DEHUMIDIFIER: "switch.a_hum"},
        },
    )
    assert lr_dup_tent.get("errors") == {"base": "actuator_already_assigned"}

    lr_dup_internal = await hass.config_entries.subentries.async_configure(
        lr_fid,
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_DEHUMIDIFIER: "humidifier.lr_dup",
                CONF_ROOM_HUMIDIFIER: "humidifier.lr_dup",
            },
        },
    )
    assert lr_dup_internal.get("errors") == {"base": "actuator_already_assigned"}

    lr_dup_vent = await hass.config_entries.subentries.async_configure(
        lr_fid,
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.lr_dup_v",
                CONF_ROOM_EXTRACT_FAN: "fan.lr_dup_v",
            },
        },
    )
    assert lr_dup_vent.get("errors") == {"base": "actuator_already_assigned"}

    # Intentional dual-use split-AC (room_climate == room_dehumidifier) succeeds
    lr_ok = await hass.config_entries.subentries.async_configure(
        lr_fid,
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_h"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_ROOM_CLIMATE: "climate.lr_split",
                CONF_ROOM_DEHUMIDIFIER: "climate.lr_split",
                CONF_ROOM_HUMIDIFIER: "switch.lr_hum",
            },
        },
    )
    assert lr_ok.get("type") is FlowResultType.CREATE_ENTRY

    # Sibling growbox sharing the same Lung Room is allowed
    lr_sub_id = next(
        s.subentry_id
        for s in entry_a.subentries.values()
        if s.subentry_type == SUBENTRY_TYPE_LUNG_ROOM
    )
    lr_share = await hass.config_entries.subentries.async_init(
        (entry_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_share_done = await hass.config_entries.subentries.async_configure(
        str(lr_share["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{entry_a.entry_id}:{lr_sub_id}"},
    )
    assert lr_share_done.get("type") is FlowResultType.CREATE_ENTRY

    # 2) IrrigationZoneSubentryFlow rejects collisions with tent, wiring aux, lung room, & sibling
    irr_init = await hass.config_entries.subentries.async_init(
        (entry_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    irr_fid = str(irr_init["flow_id"])
    for colliding_actuator in (
        "switch.a_hum",  # tent actuator
        "switch.a_led_plug",  # tent power_switch
        "switch.a_exh_plug",  # device_binding aux power_switch
        "switch.lr_hum",  # lung room actuator
        "switch.b_pump",  # sibling irrigation zone
    ):
        irr_err = await hass.config_entries.subentries.async_configure(
            irr_fid,
            {
                CONF_ZONE_NAME: "Alpha Bed",
                CONF_IRRIGATION_ACTUATOR: colliding_actuator,
                CONF_SUBSTRATE_TYPE: "standard_soil",
                CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            },
        )
        assert irr_err.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}, (
            f"Expected collision for {colliding_actuator}"
        )

    irr_ok = await hass.config_entries.subentries.async_configure(
        irr_fid,
        {
            CONF_ZONE_NAME: "Alpha Bed",
            CONF_IRRIGATION_ACTUATOR: "switch.a_pump",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert irr_ok.get("type") is FlowResultType.CREATE_ENTRY


async def test_device_binding_and_repair_rebind_actuator_uniqueness_guards(
    hass: HomeAssistant,
) -> None:
    """Device Wiring validation and Repair rebind enforce cross-slot actuator uniqueness."""
    entry_a, _entry_b = _setup_uniqueness_entries(hass, with_alpha_pump=True)

    # 1) DeviceBindingSubentryFlow rejects aux collisions (self-pair, tent, wiring, irrigation)
    db_err_other_aux = _validate_device_binding(
        entry_a,
        hass=hass,
        control="number.a_led",
        mode_select="select.a_exh_mode",
        power_switch="switch.a_exh_plug",
        power_sensor="",
    )
    assert db_err_other_aux == {
        CONF_BINDING_MODE_SELECT: "actuator_already_assigned",
        CONF_BINDING_POWER_SWITCH: "actuator_already_assigned",
    }

    db_err_pair = _validate_device_binding(
        entry_a,
        hass=hass,
        control="number.a_led",
        mode_select="switch.same_aux",
        power_switch="switch.same_aux",
        power_sensor="",
    )
    assert db_err_pair == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}

    db_err_sibling_irr = _validate_device_binding(
        entry_a,
        hass=hass,
        control="number.a_led",
        mode_select="",
        power_switch="switch.b_pump",
        power_sensor="",
    )
    assert db_err_sibling_irr == {CONF_BINDING_POWER_SWITCH: "actuator_already_assigned"}

    # Mirroring number.a_led's own tent power_switch is allowed (including when hass=None)
    assert (
        _validate_device_binding(
            entry_a,
            hass=None,
            control="number.a_led",
            mode_select="",
            power_switch="switch.a_led_plug",
            power_sensor="",
        )
        == {}
    )

    # 2) RebindMissingEntityRepairFlow & check_rebind_actuator_uniqueness guards
    assert check_rebind_actuator_uniqueness(hass, entry_a, old_entity_id="", new_entity_id="a.b")
    assert check_rebind_actuator_uniqueness(
        hass, entry_a, old_entity_id="sensor.a_t", new_entity_id="sensor.other"
    )
    # Rebinding an irrigation pump checks sibling entries' tent actuators too
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="switch.a_pump", new_entity_id="switch.b_led"
        )
        is False
    )
    # Rebinding dual-role climate.* split-AC onto a free climate.* entity succeeds
    assert (
        check_rebind_actuator_uniqueness(
            hass, entry_a, old_entity_id="climate.a_split", new_entity_id="climate.a_split_new"
        )
        is True
    )
    # Slot collection includes tent power_switch and device_binding subentry aux slots
    slot_eids = {s.entity_id for s in collect_entry_actuator_slots(entry_a)}
    assert {"switch.a_led_plug", "select.a_exh_mode", "switch.a_exh_plug"} <= slot_eids

    rebind_flow = RebindMissingEntityRepairFlow(
        {"entry_id": entry_a.entry_id, "missing_entity_id": "switch.a_hum"}
    )
    rebind_flow.hass = hass
    rebind_dup = await rebind_flow.async_step_init({CONF_REPLACEMENT_ENTITY: "switch.b_pump"})
    assert rebind_dup.get("type") is FlowResultType.FORM
    assert rebind_dup.get("errors") == {CONF_REPLACEMENT_ENTITY: "actuator_already_assigned"}

    rebind_ok = await rebind_flow.async_step_init({CONF_REPLACEMENT_ENTITY: "switch.a_hum_new"})
    assert rebind_ok.get("type") is FlowResultType.CREATE_ENTRY
    assert get_role_control(entry_a.data, ActuatorRole.HUMIDIFIER) == "switch.a_hum_new"


def test_bindings_immutability_sanitization_and_collector_edge_cases() -> None:
    """Verify immutable domain maps, slot sanitization, draft dedup, and corrupt-data safety."""
    # 1) Read-only domain mappings, role-domain parity, and shared power_sensor key
    assert isinstance(ENTITY_BINDING_DOMAINS, MappingProxyType)
    assert isinstance(BINDING_ROLE_CONTROL_DOMAINS, MappingProxyType)
    assert tuple(BINDING_ROLE_CONTROL_DOMAINS) == TENT_BINDING_ROLES
    assert all(len(domains) > 0 for domains in BINDING_ROLE_CONTROL_DOMAINS.values())
    assert ENTITY_BINDING_DOMAINS[CONF_POWER_SENSOR] == ("sensor",)
    assert ENTITY_BINDING_DOMAINS[CONF_BINDING_POWER_SENSOR] == ("sensor",)
    assert set(TENT_FORM_ACTUATOR_KEYS) <= set(ENTITY_BINDING_DOMAINS)
    light_domains = binding_domains(CONF_GROW_LIGHT)
    light_domains.append("custom_mutated")
    assert "custom_mutated" not in ENTITY_BINDING_DOMAINS[CONF_GROW_LIGHT]
    with pytest.raises(KeyError):
        binding_domains("nonexistent_binding_key")

    # 2) Auxiliary slot sanitization trims whitespace and drops blank / case-colliding entries
    assert sanitize_aux_slots(
        " light.led ",
        mode_select=" select.led_mode ",
        power_switch=" switch.led_plug ",
    ) == ("select.led_mode", "switch.led_plug")
    assert sanitize_aux_slots(
        "light.led",
        mode_select=" LIGHT.LED ",
        power_switch=" LIGHT.LED ",
    ) == (None, None)
    assert sanitize_aux_slots(
        "light.led",
        mode_select=None,
        power_switch="   ",
    ) == (None, None)
    assert sanitize_aux_slots(
        "  Switch.heater  ",
        mode_select="select.heater_mode",
        power_switch="switch.other_plug",
    ) == ("select.heater_mode", None)

    # 3) Draft conversion & normalization filter corrupt items and deduplicate case-insensitively
    assert (
        form_draft_to_stored_bindings(
            {CONF_CIRCULATION_FANS: "fan.not_a_list"},
            existing_bindings="corrupt",
        )
        == []
    )
    assert normalize_stored_device_bindings({"role": "grow_light", "control": "light.dict"}) == []
    assert iter_stored_device_bindings({CONF_DEVICE_BINDINGS: "not-a-list"}) == ()
    assert normalize_stored_device_bindings(
        ({"role": "grow_light", "control": "light.from_tuple"},)
    ) == [{"role": "grow_light", "control": "light.from_tuple"}]

    rebuilt = form_draft_to_stored_bindings(
        {
            CONF_GROW_LIGHT: "light.main",
            CONF_CIRCULATION_FANS: ("", "  ", 42, " fan.clip_1 ", "FAN.CLIP_1", "fan.clip_2"),
        },
        existing_bindings=(
            {
                "role": "grow_light",
                "control": "LIGHT.MAIN",
                "name": "Main LED",
                "mode_select": "select.old_mode",
                "power_sensor": "sensor.led_w",
            },
            {
                "role": "circulation_fan",
                "control": "fan.clip_1",
                "name": "Left Clip",
                "mode_select": "select.clip_mode",
                "power_switch": "switch.clip_plug",
                "power_sensor": "sensor.clip_w",
            },
        ),
    )
    assert rebuilt == [
        {
            "role": "grow_light",
            "control": "light.main",
            "name": "Main LED",
            "power_sensor": "sensor.led_w",
        },
        {
            "role": "circulation_fan",
            "control": "fan.clip_1",
            "name": "Left Clip",
            "mode_select": "select.clip_mode",
            "power_switch": "switch.clip_plug",
            "power_sensor": "sensor.clip_w",
        },
        {"role": "circulation_fan", "control": "fan.clip_2"},
    ]
    assert normalize_stored_device_bindings(
        [
            {"role": "circulation_fan", "control": "fan.a"},
            {"role": "circulation_fan", "control": "FAN.A"},
        ]
    ) == [{"role": "circulation_fan", "control": "fan.a"}]

    # 4) Collectors tolerate corrupt non-list / whitespace values and keep deterministic power order
    corrupt_entry = MockConfigEntry(
        domain=DOMAIN,
        title="Edge Case Tent",
        data={
            CONF_TEMP_SENSORS: [" sensor.t1 ", "  ", 123],
            CONF_HUMIDITY_SENSORS: "sensor.bare_string_not_list",
            CONF_DEVICE_BINDINGS: [
                {"role": "exhaust_fan", "control": "fan.exh", "power_sensor": "sensor.exh_w"},
                {"role": "heater", "control": "climate.heat", "power_sensor": "SENSOR.OPT_W"},
            ],
        },
        options={
            CONF_POWER_SENSOR: " sensor.opt_w ",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_top"}],
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Wiring",
                "unique_id": "db_1",
                "data": {
                    CONF_BINDING_CONTROL_ENTITY: " fan.exh ",
                    CONF_BINDING_POWER_SENSOR: "sensor.sub_bind_w",
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": "irr_1",
                "data": {
                    CONF_PUMP_POWER_SENSOR: "sensor.pump_w",
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Room",
                "unique_id": "lr_1",
                "data": {
                    CONF_ROOM_TEMP_SENSORS: None,
                    CONF_SHADING_COVERS: [" cover.west ", "  ", None],
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "jar_1",
                "data": {
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
                },
            },
        ],
    )

    assert collect_referenced_sensor_entities(corrupt_entry, include_optional_auxiliary=True) == {
        "sensor.t1",
        "sensor.exh_w",
        "SENSOR.OPT_W",
        "sensor.opt_w",
        "weather.home",
        "camera.tent_top",
        "sensor.sub_bind_w",
        "sensor.pump_w",
        "sensor.jar_rh",
    }
    assert collect_referenced_sensor_entities(corrupt_entry, include_optional_auxiliary=False) == {
        "sensor.t1",
        "sensor.exh_w",
        "SENSOR.OPT_W",
        "sensor.opt_w",
        "sensor.sub_bind_w",
        "sensor.pump_w",
    }
    assert collect_referenced_actuator_entities(corrupt_entry) == {
        "fan.exh",
        "climate.heat",
        "cover.west",
    }
    # Deterministic order: options -> bindings -> irrigation zones -> device_binding subentries
    assert collect_entry_power_sensors(corrupt_entry) == [
        "sensor.opt_w",
        "sensor.exh_w",
        "sensor.pump_w",
        "sensor.sub_bind_w",
    ]


def test_role_power_sensor_precedence_and_form_defaults_non_leakage() -> None:
    """Verify binding power_sensor beats option fallback and non-form metadata stays out of defaults."""
    # Direct role_option_power_sensor contract
    assert (
        role_option_power_sensor(ActuatorRole.GROW_LIGHT, {CONF_POWER_SENSOR: " sensor.opt_w "})
        == "sensor.opt_w"
    )
    assert role_option_power_sensor(ActuatorRole.GROW_LIGHT, {CONF_POWER_SENSOR: "   "}) is None
    assert role_option_power_sensor(ActuatorRole.GROW_LIGHT, None) is None
    assert (
        role_option_power_sensor(ActuatorRole.EXHAUST_FAN, {CONF_POWER_SENSOR: "sensor.opt_w"})
        is None
    )

    # Binding-level power_sensor overrides option-level CONF_POWER_SENSOR for GROW_LIGHT
    data = {
        CONF_DEVICE_BINDINGS: [
            {
                "role": "grow_light",
                "control": "light.main",
                "name": "Top Bar",
                "power_sensor": "sensor.binding_led_w",
            },
            {
                "role": "heater",
                "control": "climate.heat",
                "name": "Heater",
                "mode_select": "select.heat_mode",
                "power_switch": "switch.heat_plug",
                "power_sensor": "sensor.heat_w",
            },
        ]
    }
    options = {CONF_POWER_SENSOR: "sensor.option_led_w"}
    assert get_role_power_sensor(data, ActuatorRole.GROW_LIGHT, options) == "sensor.binding_led_w"
    assert get_role_control(data, ActuatorRole.CIRCULATION_FAN) is None

    # Non-form metadata (name, grow_light.power_sensor, heater aux) must not leak into form defaults
    assert stored_bindings_to_form_defaults(data) == {
        CONF_GROW_LIGHT: "light.main",
        CONF_HEATER: "climate.heat",
    }

    # Rebuilding from flat draft preserves heater's non-form aux slots (mode/switch/power/name)
    rebuilt = form_draft_to_stored_bindings(
        {CONF_GROW_LIGHT: "light.main", CONF_HEATER: "climate.heat"},
        existing_bindings=data[CONF_DEVICE_BINDINGS],
    )
    assert rebuilt == [
        {
            "role": "grow_light",
            "control": "light.main",
            "name": "Top Bar",
            "power_sensor": "sensor.binding_led_w",
        },
        {
            "role": "heater",
            "control": "climate.heat",
            "name": "Heater",
            "mode_select": "select.heat_mode",
            "power_switch": "switch.heat_plug",
            "power_sensor": "sensor.heat_w",
        },
    ]


def test_referenced_entity_collectors_cover_all_critical_optional_and_subentry_keys() -> None:
    """Verify full critical/optional sensor split, actuator collection, and subentry power isolation."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Full Collector Tent",
        data={
            CONF_TEMP_SENSORS: ["sensor.tent_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.tent_rh"],
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "light.tent",
                    "mode_select": "select.tent_led_mode",
                    "power_switch": "switch.tent_led_plug",
                    "power_sensor": "sensor.tent_led_w",
                }
            ],
        },
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.leaf_t",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door",
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_PPFD_SENSOR: "sensor.ppfd",
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_POWER_SENSOR: "sensor.opt_power",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.outside",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.outside_rh",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.main"}, {"entity_id": "image.side"}],
        },
        subentries_data=[
            _make_subentry_dict(
                subentry_id="sub_lr",
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Lung Room",
                unique_id="lung_room:main",
                data={
                    CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.lr_win"],
                    CONF_ROOM_VENTILATION_ENTITY: "select.lr_vent",
                    CONF_ROOM_EXTRACT_FAN: "fan.lr_extract",
                    CONF_ROOM_DEHUMIDIFIER: "humidifier.lr_dehum",
                    CONF_ROOM_HUMIDIFIER: "humidifier.lr_hum",
                    CONF_ROOM_CLIMATE: "climate.lr_ac",
                    CONF_SHADING_COVERS: ["cover.lr_south"],
                    # Stray power keys on lung_room must be ignored by collect_entry_power_sensors
                    CONF_PUMP_POWER_SENSOR: "sensor.stray_pump_w",
                    CONF_BINDING_POWER_SENSOR: "sensor.stray_bind_w",
                },
            ),
            _make_subentry_dict(
                subentry_id="sub_irr",
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Zone 1",
                unique_id="irrigation_zone:z1",
                data={
                    CONF_IRRIGATION_ACTUATOR: "valve.z1",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.z1_vwc",
                    CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.res_empty",
                    CONF_PUMP_POWER_SENSOR: "sensor.z1_pump_w",
                    CONF_EC_SENSOR: "sensor.z1_ec",
                    CONF_PH_SENSOR: "sensor.z1_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.z1_water_t",
                },
            ),
            _make_subentry_dict(
                subentry_id="sub_bind",
                subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
                title="Wiring",
                unique_id="device_binding:light_tent",
                data={
                    CONF_BINDING_CONTROL_ENTITY: "light.tent",
                    CONF_BINDING_MODE_SELECT: "select.sub_mode",
                    CONF_BINDING_POWER_SWITCH: "switch.sub_plug",
                    CONF_BINDING_POWER_SENSOR: "SENSOR.Z1_PUMP_W",
                },
            ),
            _make_subentry_dict(
                subentry_id="sub_jar",
                subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
                title="Jar 1",
                unique_id="curing_container:jar_1",
                data={
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
                    CONF_CONTAINER_TEMP_SENSOR: "sensor.jar_t",
                },
            ),
        ],
    )

    critical_sensors = {
        "sensor.tent_t",
        "sensor.tent_rh",
        "sensor.tent_led_w",
        "sensor.leaf_t",
        "binary_sensor.door",
        "binary_sensor.leak",
        "sensor.ppfd",
        "sensor.co2",
        "sensor.opt_power",
        "sensor.lr_t",
        "sensor.lr_rh",
        "binary_sensor.lr_win",
        "sensor.stray_pump_w",
        "sensor.stray_bind_w",
        "sensor.z1_vwc",
        "binary_sensor.res_empty",
        "sensor.z1_pump_w",
        "sensor.z1_ec",
        "sensor.z1_ph",
        "sensor.z1_water_t",
        "SENSOR.Z1_PUMP_W",
    }
    optional_sensors = {
        "weather.outside",
        "sensor.outside_rh",
        "camera.main",
        "image.side",
        "sensor.jar_rh",
        "sensor.jar_t",
    }
    assert collect_referenced_sensor_entities(entry, include_optional_auxiliary=False) == (
        critical_sensors
    )
    assert collect_referenced_sensor_entities(entry, include_optional_auxiliary=True) == (
        critical_sensors | optional_sensors
    )

    assert collect_referenced_actuator_entities(entry) == {
        "light.tent",
        "select.tent_led_mode",
        "switch.tent_led_plug",
        "select.lr_vent",
        "fan.lr_extract",
        "humidifier.lr_dehum",
        "humidifier.lr_hum",
        "climate.lr_ac",
        "cover.lr_south",
        "valve.z1",
        "select.sub_mode",
        "switch.sub_plug",
    }

    # Precedence order & case-insensitive dedup; stray power keys on non-matching subentries skipped
    assert collect_entry_power_sensors(entry) == [
        "sensor.opt_power",
        "sensor.tent_led_w",
        "sensor.z1_pump_w",
    ]
