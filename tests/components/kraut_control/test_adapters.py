"""Tests for StartupGraceTracker, ManualOverrideTracker, and all hardware adapters."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from typing import Any

import pytest
from homeassistant.components.climate import HVACMode
from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.humidifier import HumidifierEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import Context, CoreState, HomeAssistant, ServiceCall
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    ManualOverrideTracker,
    NumberActuatorAdapter,
    RoomVentilationAdapter,
    SelectActuatorAdapter,
    StartupGraceTracker,
    SwitchActuatorAdapter,
    ValveActuatorAdapter,
    WriteGuardConfig,
    apply_min_dim_floor,
    build_tent_adapters,
    create_entity_adapter,
)
from custom_components.kraut_control.const import (
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_GROW_LIGHT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
    StandbyReleasePolicy,
)


def _register_recording_services(
    hass: HomeAssistant,
    domains_and_services: dict[str, tuple[str, ...]],
) -> list[ServiceCall]:
    calls: list[ServiceCall] = []

    async def _handler(call: ServiceCall) -> None:
        calls.append(call)

    for domain, services in domains_and_services.items():
        for srv in services:
            hass.services.async_register(domain, srv, _handler)
    return calls


async def test_startup_grace_tracker_boot_and_running_states(hass: HomeAssistant) -> None:
    """Grace tracker waits for EVENT_HOMEASSISTANT_STARTED and expires after grace_seconds."""
    clock = [100.0]
    hass.set_state(CoreState.not_running)
    grace = StartupGraceTracker(hass, grace_seconds=90.0, monotonic_fn=lambda: clock[0])
    grace.async_start()
    assert grace.in_grace_period() is True

    hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
    await hass.async_block_till_done()
    hass.set_state(CoreState.running)

    assert grace.in_grace_period(now_monotonic=150.0) is True
    assert grace.in_grace_period(now_monotonic=195.0) is False

    # Already-running HA starts the timer immediately
    grace_running = StartupGraceTracker(hass, grace_seconds=30.0, monotonic_fn=lambda: clock[0])
    grace_running.async_start()
    assert grace_running.in_grace_period(now_monotonic=110.0) is True
    assert grace_running.in_grace_period(now_monotonic=140.0) is False

    # Stopping an unstarted listener unsubscribes cleanly
    hass.set_state(CoreState.not_running)
    grace2 = StartupGraceTracker(hass, grace_seconds=30.0, monotonic_fn=lambda: clock[0])
    grace2.async_start()
    grace2.async_stop()
    assert grace2.in_grace_period() is True
    hass.set_state(CoreState.running)


async def test_manual_override_tracker_context_noise_and_echo_filtering(
    hass: HomeAssistant,
) -> None:
    """External user edits trigger Manual Hold while KrautControl calls, echoes, and W noise do not."""
    clock = [50.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=3.0,
        monotonic_fn=lambda: clock[0],
    )
    tracker.register_actuator("fan.exhaust", ["fan.exhaust"])
    hass.states.async_set("fan.exhaust", "on", {"percentage": 40, "power_w": 12.0})
    tracker.async_start()

    # 1) KrautControl's own context and child context do NOT trigger hold
    kc_ctx = tracker.create_command_context(["fan.exhaust"], expected_state="on")
    hass.states.async_set("fan.exhaust", "on", {"percentage": 60, "power_w": 18.0}, context=kc_ctx)
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False

    child_ctx = Context(parent_id=kc_ctx.id)
    hass.states.async_set(
        "fan.exhaust", "on", {"percentage": 65, "power_w": 19.0}, context=child_ctx
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False

    # 2) Pure power-attribute telemetry update does NOT trigger hold
    hass.states.async_set("fan.exhaust", "on", {"percentage": 65, "power_w": 19.4})
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False

    # 3) Expected hardware echo without context inside 3s suppression window is ignored
    tracker.create_command_context(["fan.exhaust"], expected_state="off")
    clock[0] = 51.0
    hass.states.async_set("fan.exhaust", "off", {"percentage": 0})
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False

    # 4) Availability transitions (unavailable/unknown) do NOT trigger hold
    hass.states.async_set("fan.exhaust", "unavailable")
    await hass.async_block_till_done()
    hass.states.async_set("fan.exhaust", "off", {"percentage": 0})
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False

    # 5) Human UI click (user_id set) immediately activates Manual Hold
    user_ctx = Context(user_id="grower_user_1")
    hass.states.async_set("fan.exhaust", "on", {"percentage": 25}, context=user_ctx)
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is True

    # Hold expires automatically after 30 minutes
    future = datetime.now(tz=UTC) + timedelta(minutes=31)
    assert tracker.is_on_hold("fan.exhaust", now_utc=future) is False

    # 6) Unsolicited external change after echo window also activates hold; clear_hold resets
    clock[0] = 100.0
    hass.states.async_set("fan.exhaust", "off", {"percentage": 0})
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is True
    tracker.clear_hold()
    assert tracker.is_on_hold("fan.exhaust") is False

    # 7) Disabled hold (0 min) and ring-buffer eviction (> 256 contexts)
    tracker.set_hold_minutes(0.0)
    hass.states.async_set("fan.exhaust", "on", {"percentage": 80}, context=user_ctx)
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False
    for _ in range(260):
        tracker.create_command_context()

    tracker.async_stop()


async def test_write_coalescing_rate_limiting_and_safety_override(hass: HomeAssistant) -> None:
    """Verify idempotent convergence, rate limiting, and P0/P1 safety override of Manual Hold."""
    calls = _register_recording_services(
        hass,
        {"fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode")},
    )
    clock = [10.0]
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)

    tracker = ManualOverrideTracker(hass, hold_minutes=30.0, monotonic_fn=lambda: clock[0])
    hass.states.async_set(
        "fan.tent",
        "on",
        {"percentage": 50, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set("sensor.fan_watts", "24.6")
    adapter = FanActuatorAdapter(
        hass,
        actuator_id="fan.tent",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.tent",
        override_tracker=tracker,
        power_sensor_entity_id="sensor.fan_watts",
        write_guard=WriteGuardConfig(min_command_interval_s=30.0, level_deadband_pct=1.0),
        monotonic_fn=lambda: clock[0],
    )
    tracker.async_start()

    snap = adapter.read_snapshot(now_utc=now)
    assert snap.is_on is True
    assert snap.level_pct == 50.0
    assert snap.power_w == pytest.approx(24.6)

    # Already within 1.0% deadband -> coalesced, zero service calls
    res_same = await adapter.async_apply(
        ActuatorCommand("fan.tent", ActuatorRole.EXHAUST_FAN, True, level_pct=50.5),
        now_utc=now,
    )
    assert res_same.coalesced is True
    assert len(calls) == 0

    # New target 70% dispatches
    res_70 = await adapter.async_apply(
        ActuatorCommand("fan.tent", ActuatorRole.EXHAUST_FAN, True, level_pct=70.0),
        now_utc=now,
    )
    assert res_70.dispatched is True
    assert calls[-1].data["percentage"] == 70

    # Immediate follow-up P3 adjustment 5s later is rate-limited
    clock[0] = 15.0
    res_rl = await adapter.async_apply(
        ActuatorCommand("fan.tent", ActuatorRole.EXHAUST_FAN, True, level_pct=80.0),
        now_utc=now,
    )
    assert res_rl.coalesced is True
    assert res_rl.reason == "rate_limited"

    # User overrides fan manually -> P3 skipped, but P1 Mold Guard overrides and clears hold!
    hass.states.async_set(
        "fan.tent",
        "on",
        {"percentage": 20, "supported_features": int(FanEntityFeature.SET_SPEED)},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()

    res_held = await adapter.async_apply(
        ActuatorCommand("fan.tent", ActuatorRole.EXHAUST_FAN, True, level_pct=75.0),
        now_utc=now,
    )
    assert res_held.skipped_manual_hold is True

    res_emergency = await adapter.async_apply(
        ActuatorCommand(
            "fan.tent",
            ActuatorRole.EXHAUST_FAN,
            True,
            level_pct=100.0,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        now_utc=now,
    )
    assert res_emergency.dispatched is True
    assert tracker.is_on_hold("fan.tent", now_utc=now) is False

    # Invalid/unavailable power sensor returns None cleanly
    hass.states.async_set("sensor.fan_watts", "not_a_number")
    assert adapter.read_snapshot(now_utc=now).power_w is None
    hass.states.async_set("sensor.fan_watts", "unavailable")
    assert adapter.read_snapshot(now_utc=now).power_w is None
    tracker.async_stop()


async def test_all_nine_standard_entity_domain_adapters(hass: HomeAssistant) -> None:
    """Exercise switch, fan, light, number, select, humidifier, climate, valve, and cover."""
    calls = _register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "light": ("turn_on", "turn_off"),
            "number": ("set_value",),
            "select": ("select_option",),
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "climate": ("set_hvac_mode", "set_temperature"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Switch
    hass.states.async_set("switch.plug", "off")
    sw = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.plug",
        role=ActuatorRole.HEATER,
        entity_id="switch.plug",
        write_guard=no_guard,
    )
    await sw.async_apply(ActuatorCommand("switch.plug", ActuatorRole.HEATER, True), now_utc=now)
    assert calls[-1].service == "turn_on"

    # 2) Fan (preset mode & simple binary fan & off)
    hass.states.async_set(
        "fan.clip",
        "off",
        {"supported_features": int(FanEntityFeature.PRESET_MODE)},
    )
    fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.clip",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="fan.clip",
        write_guard=no_guard,
    )
    await fan.async_apply(
        ActuatorCommand("fan.clip", ActuatorRole.CIRCULATION_FAN, True, preset_mode="breeze"),
        now_utc=now,
    )
    assert calls[-1].service == "set_preset_mode"
    hass.states.async_set("fan.clip", "off", {"supported_features": 0})
    await fan.async_apply(
        ActuatorCommand("fan.clip", ActuatorRole.CIRCULATION_FAN, True),
        now_utc=now,
    )
    assert calls[-1].service == "turn_on"
    hass.states.async_set("fan.clip", "on", {"supported_features": 0})
    await fan.async_apply(
        ActuatorCommand("fan.clip", ActuatorRole.CIRCULATION_FAN, False),
        now_utc=now,
    )
    assert calls[-1].service == "turn_off"

    # 3) Light (min_dim_percent floor 12% clamps 4% ramp request -> 12%)
    assert apply_min_dim_floor(None, min_dim_percent=12.0) == 100.0
    assert apply_min_dim_floor(0.0, min_dim_percent=12.0) == 0.0
    assert apply_min_dim_floor(4.0, min_dim_percent=12.0) == 12.0

    hass.states.async_set(
        "light.led",
        "off",
        {"supported_color_modes": ["brightness"]},
    )
    light = LightActuatorAdapter(
        hass,
        actuator_id="light.led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.led",
        min_dim_percent=12.0,
        write_guard=no_guard,
    )
    await light.async_apply(
        ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, True, level_pct=4.0),
        now_utc=now,
    )
    assert calls[-1].data["brightness_pct"] == 12
    hass.states.async_set(
        "light.led", "on", {"brightness": 128, "supported_color_modes": ["brightness"]}
    )
    assert light.read_snapshot(now_utc=now).level_pct == pytest.approx(50.2)
    await light.async_apply(
        ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert calls[-1].service == "turn_off"

    # 4) Number (0-10 V dimmer with step 0.5 and min_dim_percent 10%)
    hass.states.async_set("number.pwm", "0.0", {"min": 0.0, "max": 10.0, "step": 0.5})
    num = NumberActuatorAdapter(
        hass,
        actuator_id="number.pwm",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="number.pwm",
        min_dim_percent=10.0,
        write_guard=no_guard,
    )
    await num.async_apply(
        ActuatorCommand("number.pwm", ActuatorRole.GROW_LIGHT, True, level_pct=5.0),
        now_utc=now,
    )
    assert calls[-1].data["value"] == pytest.approx(1.0)
    hass.states.async_set("number.pwm", "5.0", {"min": 0.0, "max": 10.0, "step": 0.5})
    assert num.read_snapshot(now_utc=now).level_pct == pytest.approx(50.0)
    await num.async_apply(
        ActuatorCommand("number.pwm", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert calls[-1].data["value"] == 0.0

    # 5) Select
    hass.states.async_set("select.vent", "inactive")
    sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.vent",
        role=ActuatorRole.ROOM_VENTILATION,
        entity_id="select.vent",
        write_guard=no_guard,
    )
    await sel.async_apply(
        ActuatorCommand("select.vent", ActuatorRole.ROOM_VENTILATION, True, level_pct=60.0),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "medium"
    hass.states.async_set("select.vent", "medium")
    assert sel.read_snapshot(now_utc=now).is_on is True
    await sel.async_apply(
        ActuatorCommand("select.vent", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "inactive"

    # 6) Humidifier
    hass.states.async_set(
        "humidifier.mist",
        "off",
        {"supported_features": int(HumidifierEntityFeature.MODES)},
    )
    hum = HumidifierActuatorAdapter(
        hass,
        actuator_id="humidifier.mist",
        role=ActuatorRole.HUMIDIFIER,
        entity_id="humidifier.mist",
        write_guard=no_guard,
    )
    await hum.async_apply(
        ActuatorCommand(
            "humidifier.mist",
            ActuatorRole.HUMIDIFIER,
            True,
            level_pct=58.0,
            preset_mode="normal",
        ),
        now_utc=now,
    )
    assert calls[-1].service == "set_mode"
    hass.states.async_set("humidifier.mist", "on", {"humidity": 58})
    await hum.async_apply(
        ActuatorCommand("humidifier.mist", ActuatorRole.HUMIDIFIER, False),
        now_utc=now,
    )
    assert calls[-1].service == "turn_off"

    # 7) Climate (cooler, dehumidifier dry mode, heater, off)
    hass.states.async_set("climate.ac", HVACMode.OFF)
    clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.ac",
        write_guard=no_guard,
    )
    await clim.async_apply(
        ActuatorCommand("climate.ac", ActuatorRole.COOLER, True, level_pct=21.5),
        now_utc=now,
    )
    assert calls[-2].data["hvac_mode"] == "cool"
    assert calls[-1].data["temperature"] == 21.5
    hass.states.async_set("climate.ac", HVACMode.COOL, {"temperature": 21.5})
    await clim.async_apply(
        ActuatorCommand("climate.ac", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert calls[-1].data["hvac_mode"] == HVACMode.OFF

    # 8) Valve (positioned & binary)
    hass.states.async_set(
        "valve.zone1",
        "closed",
        {"supported_features": int(ValveEntityFeature.SET_POSITION)},
    )
    valve = ValveActuatorAdapter(
        hass,
        actuator_id="valve.zone1",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.zone1",
        write_guard=no_guard,
    )
    await valve.async_apply(
        ActuatorCommand("valve.zone1", ActuatorRole.IRRIGATION_VALVE, True, level_pct=80.0),
        now_utc=now,
    )
    assert calls[-1].service == "set_valve_position"
    hass.states.async_set("valve.zone1", "closed", {"supported_features": 0})
    await valve.async_apply(
        ActuatorCommand("valve.zone1", ActuatorRole.IRRIGATION_VALVE, True),
        now_utc=now,
    )
    assert calls[-1].service == "open_valve"
    hass.states.async_set("valve.zone1", "open", {"supported_features": 0})
    await valve.async_apply(
        ActuatorCommand("valve.zone1", ActuatorRole.IRRIGATION_VALVE, False),
        now_utc=now,
    )
    assert calls[-1].service == "close_valve"

    # 9) Cover (solar shading: 75% shading -> HA cover position 25)
    hass.states.async_set(
        "cover.blinds",
        "open",
        {"current_position": 100, "supported_features": int(CoverEntityFeature.SET_POSITION)},
    )
    cover = CoverActuatorAdapter(
        hass,
        actuator_id="cover.blinds",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.blinds",
        write_guard=no_guard,
    )
    await cover.async_apply(
        ActuatorCommand("cover.blinds", ActuatorRole.SHADING_COVER, True, level_pct=75.0),
        now_utc=now,
    )
    assert calls[-1].data["position"] == 25
    hass.states.async_set("cover.blinds", "open", {"supported_features": 0})
    await cover.async_apply(
        ActuatorCommand("cover.blinds", ActuatorRole.SHADING_COVER, True),
        now_utc=now,
    )
    assert calls[-1].service == "close_cover"
    hass.states.async_set("cover.blinds", "closed", {"supported_features": 0})
    await cover.async_apply(
        ActuatorCommand("cover.blinds", ActuatorRole.SHADING_COVER, False),
        now_utc=now,
    )
    assert calls[-1].service == "open_cover"


async def test_composite_ac_infinity_uis_and_meltem_room_ventilation(
    hass: HomeAssistant,
) -> None:
    """Verify AC Infinity mode-conflict protection and Meltem two-tier state restore."""
    calls = _register_recording_services(
        hass,
        {
            "number": ("set_value",),
            "select": ("select_option",),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
        },
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # AC Infinity UIS port currently in internal "VPD" mode -> reports conflict without fighting!
    hass.states.async_set("number.uis_port1_speed", "3", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_port1_mode", "VPD")

    uis = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_port1_speed",
        mode_select_entity_id="select.uis_port1_mode",
        write_guard=no_guard,
    )
    assert uis.has_controller_mode_conflict() is True
    conflict_res = await uis.async_apply(
        ActuatorCommand("uis_exhaust", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
        now_utc=now,
    )
    assert conflict_res.dispatched is False
    assert conflict_res.mode_conflict is True

    # Once switched to manual "Off" / "On", 64% scales cleanly to level 6
    hass.states.async_set("select.uis_port1_mode", "Off")
    assert uis.read_snapshot(now_utc=now).is_on is False
    ok_res = await uis.async_apply(
        ActuatorCommand("uis_exhaust", ActuatorRole.EXHAUST_FAN, True, level_pct=64.0),
        now_utc=now,
    )
    assert ok_res.dispatched is True
    assert calls[-2].data["option"] == "On"
    assert calls[-1].data["value"] == 6

    hass.states.async_set("select.uis_port1_mode", "On")
    hass.states.async_set("number.uis_port1_speed", "6", {"min": 0, "max": 10})
    off_res = await uis.async_apply(
        ActuatorCommand("uis_exhaust", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert off_res.dispatched is True
    assert calls[-1].data["value"] == 0

    # Meltem preset select: capture transient snapshot -> throttle -> restore -> standby policy
    hass.states.async_set("select.meltem_basement", "medium")
    meltem = RoomVentilationAdapter(
        hass,
        actuator_id="meltem",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_basement",
        write_guard=no_guard,
    )
    assert meltem.capture_transient_snapshot() is not None
    assert meltem.has_transient_snapshot is True

    await meltem.async_apply(
        ActuatorCommand("meltem", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "inactive"

    assert await meltem.async_restore_transient_snapshot() is True
    assert calls[-1].data["option"] == "medium"
    assert await meltem.async_restore_transient_snapshot() is False

    assert await meltem.async_apply_standby(StandbyReleasePolicy.RELEASE_ONLY) is False
    assert (
        await meltem.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_preset="low",
        )
        is True
    )
    assert calls[-1].data["option"] == "low"

    # Dual-fan HRV room ventilation pair
    hass.states.async_set(
        "fan.hrv_supply",
        "on",
        {"percentage": 50, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.hrv_extract",
        "on",
        {"percentage": 50, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hrv = RoomVentilationAdapter(
        hass,
        actuator_id="hrv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.hrv_supply",
        extract_fan_entity_id="fan.hrv_extract",
        write_guard=no_guard,
    )
    hrv.capture_transient_snapshot()
    await hrv.async_apply(
        ActuatorCommand("hrv", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
        now_utc=now,
    )
    assert await hrv.async_restore_transient_snapshot() is True
    assert await hrv.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is True


def test_adapter_factory_all_domains_and_tent_builder(hass: HomeAssistant) -> None:
    """Verify domain factory routing, unsupported domain guard, and tent builder."""
    for entity_id, expected_cls in (
        ("light.l", LightActuatorAdapter),
        ("fan.f", FanActuatorAdapter),
        ("switch.s", SwitchActuatorAdapter),
        ("number.n", NumberActuatorAdapter),
        ("select.sel", SelectActuatorAdapter),
        ("humidifier.h", HumidifierActuatorAdapter),
        ("climate.c", ClimateActuatorAdapter),
        ("valve.v", ValveActuatorAdapter),
        ("cover.cov", CoverActuatorAdapter),
    ):
        inst = create_entity_adapter(hass, entity_id=entity_id, role=ActuatorRole.HEATER)
        assert isinstance(inst, expected_cls)

    with pytest.raises(ValueError, match="Unsupported entity domain"):
        create_entity_adapter(hass, entity_id="media_player.tv", role=ActuatorRole.HEATER)

    tracker = ManualOverrideTracker(hass)
    irr_sub_with_power = ConfigSubentry(
        subentry_id="sub_irr_1",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 1",
        unique_id="zone_1",
        data=MappingProxyType(
            {
                CONF_IRRIGATION_ACTUATOR: "switch.shared_pump",
                CONF_PUMP_POWER_SENSOR: "sensor.pump_w",
            }
        ),
    )
    irr_sub_shared_no_power = ConfigSubentry(
        subentry_id="sub_irr_2",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 2",
        unique_id="zone_2",
        data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "switch.shared_pump"}),
    )
    built: dict[str, Any] = build_tent_adapters(
        hass,
        data={
            CONF_GROW_LIGHT: "light.sanlight",
            CONF_EXHAUST_FAN: "number.uis_speed",
            CONF_EXHAUST_MODE_SELECT: "select.uis_mode",
            CONF_EXHAUST_POWER_SENSOR: "sensor.uis_w",
            CONF_CIRCULATION_FANS: ["fan.clip_upper", "fan.clip_lower"],
            CONF_HUMIDIFIER: "humidifier.tent",
            CONF_DEHUMIDIFIER: "switch.dehum",
            CONF_HEATER: "climate.heater",
            CONF_COOLER: "climate.ac",
        },
        options={
            CONF_POWER_SENSOR: "sensor.light_w",
            CONF_HUMIDIFIER_POWER_SENSOR: "sensor.hum_w",
            CONF_DEHUMIDIFIER_POWER_SENSOR: "sensor.dehum_w",
        },
        override_tracker=tracker,
        subentries=(irr_sub_with_power, irr_sub_shared_no_power),
    )
    assert isinstance(built["number.uis_speed"], AcInfinityUisAdapter)
    assert built["humidifier.tent"].power_sensor_entity_id == "sensor.hum_w"
    assert built["switch.dehum"].power_sensor_entity_id == "sensor.dehum_w"
    assert built["switch.shared_pump"].power_sensor_entity_id == "sensor.pump_w"
    assert len(built) == 9

    # Standard non-UIS exhaust fan path in build_tent_adapters + empty override tracker start
    empty_tracker = ManualOverrideTracker(hass)
    empty_tracker.async_start()
    empty_tracker.clear_hold("fan.exhaust")
    built_std = build_tent_adapters(
        hass,
        data={CONF_EXHAUST_FAN: "fan.inline"},
        options={},
        override_tracker=empty_tracker,
    )
    assert isinstance(built_std["fan.inline"], FanActuatorAdapter)


async def test_adapter_unavailable_fallbacks_presets_and_edge_branches(
    hass: HomeAssistant,
) -> None:
    """Verify offline state handling, preset convergence, and composite edge branches."""
    calls = _register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "light": ("turn_on", "turn_off"),
            "number": ("set_value",),
            "select": ("select_option",),
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "climate": ("set_hvac_mode", "set_temperature"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # Unavailable entities across all 9 standard adapters return (False, None, None) safely
    for adapter in (
        SwitchActuatorAdapter(
            hass, actuator_id="s", role=ActuatorRole.HEATER, entity_id="switch.missing"
        ),
        FanActuatorAdapter(
            hass, actuator_id="f", role=ActuatorRole.EXHAUST_FAN, entity_id="fan.missing"
        ),
        LightActuatorAdapter(
            hass, actuator_id="l", role=ActuatorRole.GROW_LIGHT, entity_id="light.missing"
        ),
        NumberActuatorAdapter(
            hass, actuator_id="n", role=ActuatorRole.EXHAUST_FAN, entity_id="number.missing"
        ),
        SelectActuatorAdapter(
            hass, actuator_id="sel", role=ActuatorRole.EXHAUST_FAN, entity_id="select.missing"
        ),
        HumidifierActuatorAdapter(
            hass, actuator_id="h", role=ActuatorRole.HUMIDIFIER, entity_id="humidifier.missing"
        ),
        ClimateActuatorAdapter(
            hass, actuator_id="c", role=ActuatorRole.HEATER, entity_id="climate.missing"
        ),
        ValveActuatorAdapter(
            hass, actuator_id="v", role=ActuatorRole.IRRIGATION_VALVE, entity_id="valve.missing"
        ),
        CoverActuatorAdapter(
            hass, actuator_id="cov", role=ActuatorRole.SHADING_COVER, entity_id="cover.missing"
        ),
    ):
        assert adapter.actuator_id != ""
        assert adapter.role is not None
        snap = adapter.read_snapshot(now_utc=now)
        assert snap.is_on is False
        assert snap.level_pct is None

    # Number adapter: unbacked missing state bounds, non-numeric, NaN, and non-dimmer 0-100%
    num_plain = NumberActuatorAdapter(
        hass,
        actuator_id="number.fan_v",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.fan_v",
        min_dim_percent=0.0,
        write_guard=no_guard,
    )
    await num_plain.async_apply(
        ActuatorCommand("number.fan_v", ActuatorRole.EXHAUST_FAN, True, level_pct=55.0),
        now_utc=now,
    )
    assert calls[-1].data["value"] == 55.0
    hass.states.async_set("number.fan_v", "bad_float")
    assert num_plain.read_snapshot(now_utc=now).level_pct is None
    hass.states.async_set("number.fan_v", "nan")
    assert num_plain.read_snapshot(now_utc=now).level_pct is None

    # Select adapter: preset_mode, default active option, unknown custom option, preset convergence
    sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.mode",
        role=ActuatorRole.ROOM_VENTILATION,
        entity_id="select.mode",
        write_guard=no_guard,
    )
    hass.states.async_set("select.mode", "turbo_custom")
    assert sel.read_snapshot(now_utc=now).level_pct == 100.0
    # Already converged on preset "turbo_custom"
    conv = await sel.async_apply(
        ActuatorCommand(
            "select.mode",
            ActuatorRole.ROOM_VENTILATION,
            True,
            preset_mode="turbo_custom",
        ),
        now_utc=now,
    )
    assert conv.coalesced is True
    await sel.async_apply(
        ActuatorCommand("select.mode", ActuatorRole.ROOM_VENTILATION, True, preset_mode="high"),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "high"
    hass.states.async_set("select.mode", "inactive")
    await sel.async_apply(
        ActuatorCommand("select.mode", ActuatorRole.ROOM_VENTILATION, True),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "low"

    # Climate adapter: DEHUMIDIFIER -> DRY and HEATER -> HEAT without temperature
    hass.states.async_set("climate.dry", HVACMode.OFF)
    clim_dry = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.dry",
        role=ActuatorRole.DEHUMIDIFIER,
        entity_id="climate.dry",
        write_guard=no_guard,
    )
    await clim_dry.async_apply(
        ActuatorCommand("climate.dry", ActuatorRole.DEHUMIDIFIER, True),
        now_utc=now,
    )
    assert calls[-1].data["hvac_mode"] == "dry"

    hass.states.async_set("climate.heat", HVACMode.OFF)
    clim_heat = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.heat",
        role=ActuatorRole.HEATER,
        entity_id="climate.heat",
        write_guard=no_guard,
    )
    await clim_heat.async_apply(
        ActuatorCommand("climate.heat", ActuatorRole.HEATER, True),
        now_utc=now,
    )
    assert calls[-1].data["hvac_mode"] == "heat"

    # Cover binary state reading without current_position attribute
    hass.states.async_set("cover.simple", "closed")
    cov_simple = CoverActuatorAdapter(
        hass,
        actuator_id="cover.simple",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.simple",
        write_guard=no_guard,
    )
    assert cov_simple.read_snapshot(now_utc=now).level_pct == 100.0

    # AC Infinity UIS: standalone speed number (no mode select), invalid states, and auto_takeover
    uis_speed_only = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_simple",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_simple",
        mode_select_entity_id=None,
        write_guard=no_guard,
    )
    assert uis_speed_only.watched_entity_ids == ("number.uis_simple",)
    assert uis_speed_only.has_controller_mode_conflict() is False
    assert uis_speed_only.read_snapshot(now_utc=now).is_on is False
    await uis_speed_only.async_apply(
        ActuatorCommand("uis_simple", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert calls[-1].data["value"] == 5
    hass.states.async_set("number.uis_simple", "5", {"max": 10})
    await uis_speed_only.async_apply(
        ActuatorCommand("uis_simple", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert calls[-1].data["value"] == 0
    hass.states.async_set("number.uis_simple", "bad")
    assert uis_speed_only.read_snapshot(now_utc=now).is_on is False
    hass.states.async_set("number.uis_simple", "nan")
    assert uis_speed_only.read_snapshot(now_utc=now).is_on is False

    # UIS with auto_takeover_mode=True overrides VPD mode to On
    hass.states.async_set("number.uis_takeover", "0", {"max": 10})
    hass.states.async_set("select.uis_takeover_mode", "VPD")
    uis_takeover = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_takeover",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_takeover",
        mode_select_entity_id="select.uis_takeover_mode",
        auto_takeover_mode=True,
        write_guard=no_guard,
    )
    res_take = await uis_takeover.async_apply(
        ActuatorCommand("uis_takeover", ActuatorRole.EXHAUST_FAN, True, level_pct=30.0),
        now_utc=now,
    )
    assert res_take.dispatched is True
    hass.states.async_set("select.uis_takeover_mode", "unavailable")
    assert uis_takeover.has_controller_mode_conflict() is False

    # RoomVentilationAdapter: offline, select preset/level/default/custom, and fan preset/off/on
    rv_offline = RoomVentilationAdapter(
        hass,
        actuator_id="rv_off",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.rv_missing",
        write_guard=no_guard,
    )
    assert rv_offline.capture_transient_snapshot() is None
    assert rv_offline.read_snapshot(now_utc=now).is_on is False

    hass.states.async_set("select.rv_missing", "custom_boost")
    assert rv_offline.read_snapshot(now_utc=now).level_pct == 100.0
    await rv_offline.async_apply(
        ActuatorCommand("rv_off", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "high"
    await rv_offline.async_apply(
        ActuatorCommand("rv_off", ActuatorRole.ROOM_VENTILATION, True, preset_mode="intensive"),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "intensive"
    hass.states.async_set("select.rv_missing", "inactive")
    await rv_offline.async_apply(
        ActuatorCommand("rv_off", ActuatorRole.ROOM_VENTILATION, True),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "low"

    # Single fan with PRESET_MODE + off/preset/on restore
    hass.states.async_set(
        "fan.rv_preset",
        "on",
        {"preset_mode": "eco", "supported_features": int(FanEntityFeature.PRESET_MODE)},
    )
    rv_fan = RoomVentilationAdapter(
        hass,
        actuator_id="rv_fan",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.rv_preset",
        write_guard=no_guard,
    )
    rv_fan.capture_transient_snapshot()
    await rv_fan.async_apply(
        ActuatorCommand("rv_fan", ActuatorRole.ROOM_VENTILATION, True, preset_mode="boost"),
        now_utc=now,
    )
    assert calls[-1].service == "set_preset_mode"
    assert await rv_fan.async_restore_transient_snapshot() is True
    assert await rv_fan.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is True

    # Fan off & binary fan restore paths
    hass.states.async_set("fan.rv_bin", "off", {"supported_features": 0})
    rv_bin = RoomVentilationAdapter(
        hass,
        actuator_id="rv_bin",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.rv_bin",
        write_guard=no_guard,
    )
    rv_bin.capture_transient_snapshot()
    await rv_bin.async_apply(
        ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True),
        now_utc=now,
    )
    assert await rv_bin.async_restore_transient_snapshot() is True
    hass.states.async_set("fan.rv_bin", "on", {"supported_features": 0})
    rv_bin.capture_transient_snapshot()
    await rv_bin.async_apply(
        ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=now,
    )
    assert await rv_bin.async_restore_transient_snapshot() is True


async def test_quantized_and_binary_adapter_convergence_and_climate_dry_safety(
    hass: HomeAssistant,
) -> None:
    """Verify quantized/binary adapters coalesce without 30s write loops and DRY skips RH°C."""
    calls = _register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "light": ("turn_on", "turn_off"),
            "number": ("set_value",),
            "select": ("select_option",),
            "climate": ("set_hvac_mode", "set_temperature"),
        },
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Binary fan (no SET_SPEED): 45% command converges once ON instead of looping
    hass.states.async_set("fan.bin_exh", "on", {"supported_features": 0})
    bin_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.bin_exh",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.bin_exh",
        write_guard=no_guard,
    )
    assert (
        await bin_fan.async_apply(
            ActuatorCommand("fan.bin_exh", ActuatorRole.EXHAUST_FAN, True, level_pct=45.0),
            now_utc=now,
        )
    ).coalesced is True

    # 2) Non-dimmable onoff light + dimmable light clamped at min_dim_percent
    hass.states.async_set("light.onoff_led", "on", {"supported_color_modes": ["onoff"]})
    onoff_light = LightActuatorAdapter(
        hass,
        actuator_id="light.onoff_led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.onoff_led",
        write_guard=no_guard,
    )
    assert (
        await onoff_light.async_apply(
            ActuatorCommand("light.onoff_led", ActuatorRole.GROW_LIGHT, True, level_pct=35.0),
            now_utc=now,
        )
    ).coalesced is True

    # Dimmable light at brightness=31 (~12.16%) with min_dim=12% converges on 4% sunrise command
    hass.states.async_set(
        "light.dim_led",
        "on",
        {"brightness": 31, "supported_color_modes": ["brightness"]},
    )
    dim_light = LightActuatorAdapter(
        hass,
        actuator_id="light.dim_led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.dim_led",
        min_dim_percent=12.0,
        write_guard=no_guard,
    )
    assert (
        await dim_light.async_apply(
            ActuatorCommand("light.dim_led", ActuatorRole.GROW_LIGHT, True, level_pct=4.0),
            now_utc=now,
        )
    ).coalesced is True

    # 3) Number adapter with coarse step=1.0 (0..10): 25% -> 2.0 converges on repeat
    hass.states.async_set("number.ec_fan", "2.0", {"min": 0.0, "max": 10.0, "step": 1.0})
    num_fan = NumberActuatorAdapter(
        hass,
        actuator_id="number.ec_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ec_fan",
        write_guard=no_guard,
    )
    assert (
        await num_fan.async_apply(
            ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=24.0),
            now_utc=now,
        )
    ).coalesced is True

    # 4) Select adapter with custom non-Meltem options ["off", "eco", "boost"]: 75% -> "boost"
    hass.states.async_set("select.custom_fan", "off", {"options": ["off", "eco", "boost"]})
    custom_sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.custom_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.custom_fan",
        write_guard=no_guard,
    )
    assert custom_sel.read_snapshot(now_utc=now).is_on is False
    r_sel1 = await custom_sel.async_apply(
        ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=75.0),
        now_utc=now,
    )
    assert r_sel1.dispatched is True
    assert calls[-1].data["option"] == "boost"
    hass.states.async_set("select.custom_fan", "boost", {"options": ["off", "eco", "boost"]})
    assert (
        await custom_sel.async_apply(
            ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    # Select with Meltem-style options attribute containing "inactive"
    hass.states.async_set(
        "select.custom_fan",
        "low",
        {"options": ["inactive", "low", "high"]},
    )
    assert (
        await custom_sel.async_apply(
            ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=30.0),
            now_utc=now,
        )
    ).coalesced is True

    # 5) AC Infinity UIS at 25% (step 2 = 20%) converges on repeat without EEPROM spam!
    hass.states.async_set("number.uis_conv", "2", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_conv_mode", "On")
    uis_conv = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_conv",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_conv",
        mode_select_entity_id="select.uis_conv_mode",
        write_guard=no_guard,
    )
    assert (
        await uis_conv.async_apply(
            ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
            now_utc=now,
        )
    ).coalesced is True

    # 6) RoomVentilationAdapter select & fan convergence
    hass.states.async_set("select.meltem_conv", "high")
    rv_conv = RoomVentilationAdapter(
        hass,
        actuator_id="rv_conv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_conv",
        write_guard=no_guard,
    )
    assert (
        await rv_conv.async_apply(
            ActuatorCommand("rv_conv", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    assert (
        await rv_conv.async_apply(
            ActuatorCommand(
                "rv_conv",
                ActuatorRole.ROOM_VENTILATION,
                True,
                preset_mode="high",
            ),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set(
        "fan.rv_fan_conv",
        "on",
        {"percentage": 75, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_fan_conv = RoomVentilationAdapter(
        hass,
        actuator_id="rv_fan_conv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.rv_fan_conv",
        write_guard=no_guard,
    )
    assert (
        await rv_fan_conv.async_apply(
            ActuatorCommand("rv_fan_conv", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True

    # 7) ClimateActuatorAdapter: DEHUMIDIFIER never passes RH% to set_temperature,
    # and COOLER command detects when shared mini-split is currently in HEAT mode!
    before_len = len(calls)
    hass.states.async_set("climate.split", HVACMode.HEAT, {"temperature": 23.0})
    clim_split = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split",
        role=ActuatorRole.COOLER,
        entity_id="climate.split",
        write_guard=no_guard,
    )
    # Same temperature 23.0, but mode is HEAT instead of COOL -> must NOT coalesce!
    r_switch_cool = await clim_split.async_apply(
        ActuatorCommand("climate.split", ActuatorRole.COOLER, True, level_pct=23.0),
        now_utc=now,
    )
    assert r_switch_cool.dispatched is True
    assert calls[-2].data["hvac_mode"] == "cool"
    assert calls[-1].data["temperature"] == 23.0

    hass.states.async_set("climate.split", HVACMode.OFF)
    calls_before_dry = len(calls)
    await clim_split.async_apply(
        ActuatorCommand("climate.split", ActuatorRole.DEHUMIDIFIER, True, level_pct=52.0),
        now_utc=now,
    )
    dry_calls = calls[calls_before_dry:]
    assert [c.service for c in dry_calls] == ["set_hvac_mode"]
    assert dry_calls[0].data["hvac_mode"] == "dry"
    assert len(calls) > before_len

    # Shared CONF_HEATER == CONF_COOLER in build_tent_adapters creates two distinct logical IDs
    shared_built = build_tent_adapters(
        hass,
        data={CONF_HEATER: "climate.split", CONF_COOLER: "climate.split"},
        options={},
        override_tracker=ManualOverrideTracker(hass),
    )
    assert set(shared_built) == {"climate.split", "cooler:climate.split"}

    # Convergence edge branches: unavailable/bad-float states never falsely coalesce
    hass.states.async_set("climate.split", "cool", {"temperature": 23.0})
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.COOLER, True, level_pct=23.1),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("climate.split", "dry")
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.DEHUMIDIFIER, True, level_pct=52.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("climate.split", HVACMode.OFF)
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.COOLER, False),
            now_utc=now,
        )
    ).coalesced is True

    hass.states.async_set("number.uis_conv", "0", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_conv_mode", "Off")
    assert (
        await uis_conv.async_apply(
            ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("number.uis_conv", "bad")
    assert (
        uis_conv._is_already_converged(ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False))
        is False
    )
    hass.states.async_set("number.uis_conv", "nan")
    assert (
        uis_conv._is_already_converged(ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False))
        is False
    )
    hass.states.async_set("number.ec_fan", "bad")
    assert (
        num_fan._is_already_converged(
            ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0)
        )
        is False
    )
    hass.states.async_set("number.ec_fan", "nan")
    assert (
        num_fan._is_already_converged(
            ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0)
        )
        is False
    )
    hass.states.async_set("light.dim_no_attr", "on", {"supported_color_modes": ["brightness"]})
    dim_no_attr = LightActuatorAdapter(
        hass,
        actuator_id="light.dim_no_attr",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.dim_no_attr",
        write_guard=no_guard,
    )
    assert (
        await dim_no_attr.async_apply(
            ActuatorCommand("light.dim_no_attr", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=now,
        )
    ).dispatched is True


async def test_shared_climate_role_state_fahrenheit_units_convergence_and_composite_hardening(
    hass: HomeAssistant,
) -> None:
    """Verify kW/mW power scaling, role-aware Climate state, °F units, and adapter convergence."""
    from homeassistant.const import UnitOfTemperature
    from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM

    calls = _register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "number": ("set_value",),
            "select": ("select_option",),
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "climate": ("set_hvac_mode", "set_temperature"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Power sensor unit normalization (kW -> W, mW -> W) and deduplicated factory power sensor
    hass.states.async_set("switch.lamp", "on")
    hass.states.async_set("sensor.lamp_kw", "0.35", {"unit_of_measurement": "kW"})
    sw_kw = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.lamp",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="switch.lamp",
        power_sensor_entity_id="sensor.lamp_kw",
        write_guard=no_guard,
    )
    assert sw_kw.read_snapshot(now_utc=now).power_w == pytest.approx(350.0)
    hass.states.async_set("sensor.lamp_kw", "500", {"unit_of_measurement": "mW"})
    assert sw_kw.read_snapshot(now_utc=now).power_w == pytest.approx(0.5)
    # Binary switch converges cleanly even when controller attaches a target_level (e.g. 24.5 °C)
    assert (
        await sw_kw.async_apply(
            ActuatorCommand("switch.lamp", ActuatorRole.HEATER, True, level_pct=24.5),
            now_utc=now,
        )
    ).coalesced is True

    built_dedup = build_tent_adapters(
        hass,
        data={
            CONF_GROW_LIGHT: "switch.lamp",
            CONF_EXHAUST_FAN: "fan.exh",
            CONF_EXHAUST_POWER_SENSOR: "sensor.lamp_kw",
        },
        options={CONF_POWER_SENSOR: "sensor.lamp_kw"},
        override_tracker=ManualOverrideTracker(hass),
    )
    assert built_dedup["fan.exh"].read_snapshot(now_utc=now).power_w is None

    # 2) Role-aware ClimateActuatorAdapter._read_hardware_state prevents shared heater/cooler clash
    hass.states.async_set("climate.shared", HVACMode.HEAT, {"temperature": 24.0})
    clim_heat = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.shared",
        role=ActuatorRole.HEATER,
        entity_id="climate.shared",
        write_guard=no_guard,
    )
    clim_cool = ClimateActuatorAdapter(
        hass,
        actuator_id="cooler:climate.shared",
        role=ActuatorRole.COOLER,
        entity_id="climate.shared",
        write_guard=no_guard,
    )
    assert clim_heat.read_snapshot(now_utc=now).is_on is True
    assert clim_cool.read_snapshot(now_utc=now).is_on is False

    # Fahrenheit HA unit system converts °C <-> °F cleanly on climate read/write/convergence
    orig_units = hass.config.units
    try:
        hass.config.units = US_CUSTOMARY_SYSTEM
        assert hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT
        hass.states.async_set("climate.shared", HVACMode.OFF)
        await clim_heat.async_apply(
            ActuatorCommand("climate.shared", ActuatorRole.HEATER, True, level_pct=25.0),
            now_utc=now,
        )
        assert calls[-1].data["temperature"] == pytest.approx(77.0)
        hass.states.async_set("climate.shared", HVACMode.HEAT, {"temperature": 77.0})
        assert clim_heat.read_snapshot(now_utc=now).level_pct == pytest.approx(25.0)
        assert (
            await clim_heat.async_apply(
                ActuatorCommand("climate.shared", ActuatorRole.HEATER, True, level_pct=25.0),
                now_utc=now,
            )
        ).coalesced is True
    finally:
        hass.config.units = orig_units

    # 3) Humidifier min/max clamping & mode attribute convergence
    hass.states.async_set(
        "humidifier.clamp",
        "on",
        {
            "humidity": 40,
            "min_humidity": 40,
            "max_humidity": 70,
            "mode": "eco",
            "supported_features": int(HumidifierEntityFeature.MODES),
        },
    )
    hum_clamp = HumidifierActuatorAdapter(
        hass,
        actuator_id="humidifier.clamp",
        role=ActuatorRole.HUMIDIFIER,
        entity_id="humidifier.clamp",
        write_guard=no_guard,
    )
    # 30% clamps to min_humidity 40% and mode matches "eco" -> converged!
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand(
                "humidifier.clamp",
                ActuatorRole.HUMIDIFIER,
                True,
                level_pct=30.0,
                preset_mode="eco",
            ),
            now_utc=now,
        )
    ).coalesced is True
    # Different mode "boost" is NOT converged -> dispatches!
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand(
                "humidifier.clamp",
                ActuatorRole.HUMIDIFIER,
                True,
                level_pct=30.0,
                preset_mode="boost",
            ),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-2].data["humidity"] == 40
    # Inverted bounds fallback safely
    hass.states.async_set("humidifier.clamp", "off", {"min_humidity": 80, "max_humidity": 20})
    assert hum_clamp._clamped_humidity(hass.states.get("humidifier.clamp"), 55.0) == 55
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand("humidifier.clamp", ActuatorRole.HUMIDIFIER, False),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("humidifier.clamp", "on", {})
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand("humidifier.clamp", ActuatorRole.HUMIDIFIER, True, level_pct=55.0),
            now_utc=now,
        )
    ).coalesced is True

    # 4) Cover & Valve convergence for binary & positioned variants + nullable Number attributes
    hass.states.async_set("cover.bin", "closed", {"supported_features": 0})
    cov_bin = CoverActuatorAdapter(
        hass,
        actuator_id="cover.bin",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.bin",
        write_guard=no_guard,
    )
    assert (
        await cov_bin.async_apply(
            ActuatorCommand("cover.bin", ActuatorRole.SHADING_COVER, True, level_pct=85.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("cover.bin", "open", {"supported_features": 0})
    assert (
        await cov_bin.async_apply(
            ActuatorCommand("cover.bin", ActuatorRole.SHADING_COVER, True, level_pct=0.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set(
        "cover.pos",
        "open",
        {"current_position": 15, "supported_features": int(CoverEntityFeature.SET_POSITION)},
    )
    cov_pos = CoverActuatorAdapter(
        hass,
        actuator_id="cover.pos",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.pos",
        write_guard=no_guard,
    )
    assert (
        await cov_pos.async_apply(
            ActuatorCommand("cover.pos", ActuatorRole.SHADING_COVER, True, level_pct=85.0),
            now_utc=now,
        )
    ).coalesced is True

    hass.states.async_set("valve.bin", "open", {"supported_features": 0})
    val_bin = ValveActuatorAdapter(
        hass,
        actuator_id="valve.bin",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.bin",
        write_guard=no_guard,
    )
    assert (
        await val_bin.async_apply(
            ActuatorCommand("valve.bin", ActuatorRole.IRRIGATION_VALVE, True, level_pct=50.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set(
        "valve.pos",
        "open",
        {"current_position": 80, "supported_features": int(ValveEntityFeature.SET_POSITION)},
    )
    val_pos = ValveActuatorAdapter(
        hass,
        actuator_id="valve.pos",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.pos",
        write_guard=no_guard,
    )
    assert (
        await val_pos.async_apply(
            ActuatorCommand("valve.pos", ActuatorRole.IRRIGATION_VALVE, True, level_pct=80.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("valve.pos", "closed", {"supported_features": 0})
    assert (
        await val_pos.async_apply(
            ActuatorCommand("valve.pos", ActuatorRole.IRRIGATION_VALVE, False),
            now_utc=now,
        )
    ).coalesced is True

    hass.states.async_set("number.null_bounds", "50", {"min": None, "max": None, "step": None})
    num_null = NumberActuatorAdapter(
        hass,
        actuator_id="number.null_bounds",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.null_bounds",
        write_guard=no_guard,
    )
    assert num_null.read_snapshot(now_utc=now).level_pct == pytest.approx(50.0)

    # 5) AcInfinityUisAdapter lowercase option resolution & RoomVentilationAdapter hardening
    hass.states.async_set("number.uis_lc", "0", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_lc_mode", "off", {"options": ["off", "on", "auto"]})
    uis_lc = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_lc",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_lc",
        mode_select_entity_id="select.uis_lc_mode",
        write_guard=no_guard,
    )
    await uis_lc.async_apply(
        ActuatorCommand("uis_lc", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert calls[-2].data["option"] == "on"
    hass.states.async_set("select.uis_lc_mode", "on", {"options": ["off", "on", "auto"]})
    hass.states.async_set("number.uis_lc", "5", {"min": 0, "max": 10})
    assert (
        await uis_lc.async_apply(
            ActuatorCommand("uis_lc", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
            now_utc=now,
        )
    ).coalesced is True

    # RoomVentilationAdapter with custom non-Meltem options & RELEASE_ONLY snapshot restore
    hass.states.async_set(
        "select.custom_hrv", "eco", {"options": ["off", "eco", "normal", "boost"]}
    )
    rv_custom = RoomVentilationAdapter(
        hass,
        actuator_id="rv_custom",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.custom_hrv",
        write_guard=no_guard,
    )
    assert rv_custom.read_snapshot(now_utc=now).is_on is True
    assert rv_custom.capture_transient_snapshot() is not None
    await rv_custom.async_apply(
        ActuatorCommand("rv_custom", ActuatorRole.ROOM_VENTILATION, True, level_pct=100.0),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "boost"
    # RELEASE_ONLY restores captured transient snapshot ("eco") instead of leaving HRV on "boost"!
    assert await rv_custom.async_apply_standby(StandbyReleasePolicy.RELEASE_ONLY) is True
    assert calls[-1].data["option"] == "eco"
    assert rv_custom.has_transient_snapshot is False

    # Dual-fan convergence checks BOTH fans and APPLY_BASELINE_PRESET updates both fans
    hass.states.async_set(
        "fan.hrv_a",
        "on",
        {"percentage": 80, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.hrv_b",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_dual = RoomVentilationAdapter(
        hass,
        actuator_id="rv_dual",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.hrv_a",
        extract_fan_entity_id="fan.hrv_b",
        write_guard=no_guard,
    )
    # Extract fan is at 40% != 80% -> NOT converged!
    assert (
        await rv_dual.async_apply(
            ActuatorCommand("rv_dual", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
            now_utc=now,
        )
    ).dispatched is True
    hass.states.async_set(
        "fan.hrv_b",
        "on",
        {"percentage": 80, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert (
        await rv_dual.async_apply(
            ActuatorCommand("rv_dual", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
            now_utc=now,
        )
    ).coalesced is True
    # Binary fan & preset fan convergence + ServiceNotFound resilience on restore/standby
    hass.states.async_set(
        "select.meltem_opts",
        "eco",
        {"options": ["inactive", "eco", "boost"]},
    )
    rv_meltem_opts = RoomVentilationAdapter(
        hass,
        actuator_id="rv_meltem_opts",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_opts",
        write_guard=no_guard,
    )
    assert (
        await rv_meltem_opts.async_apply(
            ActuatorCommand("rv_meltem_opts", ActuatorRole.ROOM_VENTILATION, True, level_pct=40.0),
            now_utc=now,
        )
    ).coalesced is True

    hass.states.async_set(
        "fan.bin_hrv",
        "on",
        {"preset_mode": "auto", "supported_features": int(FanEntityFeature.PRESET_MODE)},
    )
    rv_bin = RoomVentilationAdapter(
        hass,
        actuator_id="rv_bin",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.bin_hrv",
        write_guard=no_guard,
    )
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, preset_mode="auto"),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("fan.bin_hrv", "on", {"supported_features": 0})
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("fan.bin_hrv", "off", {"supported_features": 0})
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=0.0),
            now_utc=now,
        )
    ).coalesced is True
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=50.0),
            now_utc=now,
        )
    ).dispatched is True

    hass.services.async_remove("select", "select_option")
    hass.states.async_set("select.custom_hrv", "eco", {"options": ["off", "eco", "boost"]})
    rv_custom.capture_transient_snapshot()
    assert await rv_custom.async_restore_transient_snapshot() is False
    assert rv_custom.has_transient_snapshot is True
    assert await rv_custom.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is False


async def test_stepped_fans_climate_bounds_hvac_modes_standby_options_and_transitional_echoes(
    hass: HomeAssistant,
) -> None:
    """Verify stepped fan deadband, climate bounds/modes, standby preset guard, & valve echoes."""
    calls = _register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "light": ("turn_on", "turn_off"),
            "climate": ("set_hvac_mode", "set_temperature"),
            "select": ("select_option",),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    clock = [100.0]
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) 10-speed fan (percentage_step=10.0) quantized to 30% converges on 25% target without spam!
    hass.states.async_set(
        "fan.stepped",
        "on",
        {
            "percentage": 30,
            "percentage_step": 10.0,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    stepped_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.stepped",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.stepped",
        write_guard=no_guard,
    )
    assert (
        await stepped_fan.async_apply(
            ActuatorCommand("fan.stepped", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
            now_utc=now,
        )
    ).coalesced is True

    # RoomVentilationAdapter stepped fan also converges on quantized percentage_step
    hass.states.async_set(
        "fan.room_stepped",
        "on",
        {
            "percentage": 66,
            "percentage_step": 33.33,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    rv_stepped = RoomVentilationAdapter(
        hass,
        actuator_id="rv_stepped",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.room_stepped",
        write_guard=no_guard,
    )
    assert (
        await rv_stepped.async_apply(
            ActuatorCommand("rv_stepped", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True

    # 2) Light with supported_color_modes=None does not raise TypeError
    hass.states.async_set("light.null_modes", "on", {"supported_color_modes": None})
    null_light = LightActuatorAdapter(
        hass,
        actuator_id="light.null_modes",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.null_modes",
        write_guard=no_guard,
    )
    assert (
        await null_light.async_apply(
            ActuatorCommand("light.null_modes", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=now,
        )
    ).coalesced is True

    # 3) ClimateActuatorAdapter: clamps temp to [min_temp, max_temp], handles missing temp, &
    # gracefully skips unsupported hvac_modes (e.g. cool on heat-only TRV or off unsupported)!
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.HEAT, HVACMode.OFF], "min_temp": 16.0, "max_temp": 26.0},
    )
    trv = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv",
        role=ActuatorRole.HEATER,
        entity_id="climate.trv",
        write_guard=no_guard,
    )
    # Missing temperature attribute when TARGET_TEMPERATURE is supported is NOT converged -> dispatches clamped!
    r_clamp = await trv.async_apply(
        ActuatorCommand("climate.trv", ActuatorRole.HEATER, True, level_pct=12.0),
        now_utc=now,
    )
    assert r_clamp.dispatched is True
    assert calls[-1].data["temperature"] == pytest.approx(16.0)
    # Now at clamped 16.0 -> repeat 12.0 converges without spamming!
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.OFF],
            "min_temp": 16.0,
            "max_temp": 26.0,
            "temperature": 16.0,
        },
    )
    assert (
        await trv.async_apply(
            ActuatorCommand("climate.trv", ActuatorRole.HEATER, True, level_pct=12.0),
            now_utc=now,
        )
    ).coalesced is True
    # Unsupported COOL request on heat-only TRV returns unsupported_hvac_mode cleanly (no crash!)
    r_unsup = await trv.async_apply(
        ActuatorCommand(
            "climate.trv", ActuatorRole.COOLER, True, level_pct=20.0, preset_mode="cool"
        ),
        now_utc=now,
    )
    assert r_unsup.dispatched is False
    assert r_unsup.reason == "unsupported_hvac_mode"
    # Unsupported OFF mode & inverted bounds fallback cleanly
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.HEAT], "min_temp": 30.0, "max_temp": 10.0},
    )
    assert trv._clamped_ha_temp(hass.states.get("climate.trv"), 22.0) == pytest.approx(22.0)
    assert trv._clamped_ha_temp(None, 22.0) == pytest.approx(22.0)
    r_unsup_off = await trv.async_apply(
        ActuatorCommand("climate.trv", ActuatorRole.HEATER, False),
        now_utc=now,
    )
    assert r_unsup_off.dispatched is False
    assert r_unsup_off.reason == "unsupported_hvac_mode"

    # 4) Rate-limiter allows preset_mode flips (heat -> cool) and P2 tending overrides immediately
    hass.states.async_set("climate.split_rl", HVACMode.OFF)
    split_rl = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split_rl",
        role=ActuatorRole.HEATER,
        entity_id="climate.split_rl",
        write_guard=WriteGuardConfig(min_command_interval_s=30.0),
        monotonic_fn=lambda: clock[0],
    )
    assert (
        await split_rl.async_apply(
            ActuatorCommand(
                "climate.split_rl", ActuatorRole.HEATER, True, level_pct=24.0, preset_mode="heat"
            ),
            now_utc=now,
        )
    ).dispatched is True
    clock[0] = 105.0
    hass.states.async_set("climate.split_rl", HVACMode.HEAT, {"temperature": 24.0})
    assert (
        await split_rl.async_apply(
            ActuatorCommand(
                "climate.split_rl", ActuatorRole.COOLER, True, level_pct=22.0, preset_mode="cool"
            ),
            now_utc=now,
        )
    ).dispatched is True

    # 5) RoomVentilationAdapter standby matches option case-insensitively and skips invalid presets
    hass.states.async_set("select.cased_hrv", "High", {"options": ["Off", "Low", "High"]})
    rv_cased = RoomVentilationAdapter(
        hass,
        actuator_id="rv_cased",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.cased_hrv",
        write_guard=no_guard,
    )
    assert (
        await rv_cased.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET, baseline_preset="low"
        )
        is True
    )
    assert calls[-1].data["option"] == "Low"
    assert (
        await rv_cased.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET, baseline_preset="nonexistent"
        )
        is False
    )
    hass.states.async_set(
        "fan.no_low_preset",
        "on",
        {
            "preset_modes": ["auto", "sleep"],
            "supported_features": int(FanEntityFeature.PRESET_MODE),
        },
    )
    rv_fallback = RoomVentilationAdapter(
        hass,
        actuator_id="rv_fallback",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.no_low_preset",
        write_guard=no_guard,
    )
    assert (
        await rv_fallback.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET, baseline_preset="low"
        )
        is True
    )
    assert calls[-1].service == "turn_on"
    rv_fallback.clear_transient_snapshot()

    # 6) Transitional valve/cover echoes ("opening"/"closing") do NOT trigger false Manual Hold!
    tracker = ManualOverrideTracker(
        hass, hold_minutes=30.0, echo_suppression_seconds=3.0, monotonic_fn=lambda: clock[0]
    )
    hass.states.async_set("valve.motor", "closed", {"supported_features": 0})
    valve_m = ValveActuatorAdapter(
        hass,
        actuator_id="valve.motor",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.motor",
        override_tracker=tracker,
        write_guard=no_guard,
    )
    tracker.async_start()
    await valve_m.async_apply(
        ActuatorCommand("valve.motor", ActuatorRole.IRRIGATION_VALVE, True),
        now_utc=now,
    )
    clock[0] = 106.0
    hass.states.async_set("valve.motor", "opening", {"supported_features": 0})
    await hass.async_block_till_done()
    assert tracker.is_on_hold("valve.motor") is False
    tracker.async_stop()


async def test_override_startup_settle_convergence_and_room_vent_number_and_meltem_throttle(
    hass: HomeAssistant,
) -> None:
    """Verify startup/convergence override guards, number KWL adapter, and Meltem throttle."""
    calls = _register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "number": ("set_value",),
            "select": ("select_option",),
        },
    )
    clock = [100.0]
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    grace = StartupGraceTracker(hass, grace_seconds=30.0, monotonic_fn=lambda: clock[0])
    grace.async_start()
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=15.0,
        settle_seconds=15.0,
        startup_grace=grace,
        monotonic_fn=lambda: clock[0],
    )
    assert tracker.settle_seconds == 15.0
    assert tracker.startup_grace is grace

    hass.states.async_set(
        "fan.conv_test",
        "on",
        {"percentage": 30, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    fan_ad = FanActuatorAdapter(
        hass,
        actuator_id="fan.conv_test",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.conv_test",
        override_tracker=tracker,
        write_guard=no_guard,
        monotonic_fn=lambda: clock[0],
    )
    assert fan_ad.is_converged_with_last_command() is False
    tracker.async_start()

    # 1) While HA is not_running, inside startup_grace, or inside settle_seconds,
    # uncontextualized (user_id=None) background updates do NOT trigger Manual Hold
    hass.set_state(CoreState.not_running)
    hass.states.async_set(
        "fan.conv_test",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.conv_test") is False

    hass.set_state(CoreState.running)
    clock[0] = 110.0  # Inside startup_grace (100..130)
    hass.states.async_set(
        "fan.conv_test",
        "on",
        {"percentage": 45, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.conv_test") is False

    # Restart tracker at t=200 (after startup_grace=130) to exercise settle_seconds (200..215)
    clock[0] = 200.0
    tracker.async_start()
    clock[0] = 205.0
    hass.states.async_set(
        "fan.conv_test",
        "on",
        {"percentage": 50, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.conv_test") is False

    # Explicit human UI click (user_id set) ALWAYS triggers hold even inside settle window!
    hass.states.async_set(
        "fan.conv_test",
        "on",
        {"percentage": 20, "supported_features": int(FanEntityFeature.SET_SPEED)},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.conv_test") is True
    tracker.clear_hold()

    # 2) Convergence guard: KrautControl dispatches 65%; a slow poll 40s later (past 15s echo)
    # reporting 65% with user_id=None is recognized as convergence, NOT an override!
    clock[0] = 250.0
    await fan_ad.async_apply(
        ActuatorCommand("fan.conv_test", ActuatorRole.EXHAUST_FAN, True, level_pct=65.0),
        now_utc=now,
    )
    clock[0] = 290.0
    hass.states.async_set(
        "fan.conv_test",
        "on",
        {"percentage": 65, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    await hass.async_block_till_done()
    assert fan_ad.is_converged_with_last_command() is True
    assert tracker.is_on_hold("fan.conv_test") is False

    # Physical button moving fan away from 65% -> 15% DOES trigger Manual Hold!
    hass.states.async_set(
        "fan.conv_test",
        "on",
        {"percentage": 15, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.conv_test") is True
    tracker.async_stop()

    # 3) Meltem quick-mode select: arbiter_throttle_for_humidification selects "low" (active[0]),
    # not "inactive" (which on Meltem means Individual rather than 0 m³/h)!
    hass.states.async_set(
        "select.meltem_qm",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    meltem_qm = RoomVentilationAdapter(
        hass,
        actuator_id="meltem_qm",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_qm",
        write_guard=no_guard,
    )
    await meltem_qm.async_apply(
        ActuatorCommand(
            "meltem_qm",
            ActuatorRole.ROOM_VENTILATION,
            False,
            level_pct=0.0,
            reason_key="arbiter_throttle_for_humidification",
        ),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "low"

    # 4) RoomVentilationAdapter with number.* KWL + paired extract fan + standby fan %
    hass.states.async_set("number.kwl_level", "2", {"min": 0, "max": 4, "step": 1})
    hass.states.async_set(
        "fan.kwl_extract",
        "on",
        {"percentage": 50, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    kwl_num = RoomVentilationAdapter(
        hass,
        actuator_id="kwl_num",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="number.kwl_level",
        extract_fan_entity_id="fan.kwl_extract",
        write_guard=no_guard,
    )
    assert kwl_num.read_snapshot(now_utc=now).level_pct == pytest.approx(50.0)
    kwl_num.capture_transient_snapshot()
    await kwl_num.async_apply(
        ActuatorCommand("kwl_num", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
        now_utc=now,
    )
    assert calls[-2].data["value"] == 3
    hass.states.async_set("number.kwl_level", "3", {"min": 0, "max": 4, "step": 1})
    hass.states.async_set(
        "fan.kwl_extract",
        "on",
        {"percentage": 75, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert (
        await kwl_num.async_apply(
            ActuatorCommand("kwl_num", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    assert await kwl_num.async_restore_transient_snapshot() is True
    assert calls[-2].data["value"] == 2.0

    # Bad / NaN number states & bad snapshot guard
    hass.states.async_set("number.kwl_level", "bad")
    assert kwl_num.read_snapshot(now_utc=now).is_on is False
    assert (
        kwl_num._is_already_converged(
            ActuatorCommand("kwl_num", ActuatorRole.ROOM_VENTILATION, False)
        )
        is False
    )
    kwl_num.capture_transient_snapshot()
    assert await kwl_num.async_restore_transient_snapshot() is False
    hass.states.async_set("number.kwl_level", "nan")
    assert kwl_num.read_snapshot(now_utc=now).is_on is False
    assert (
        kwl_num._is_already_converged(
            ActuatorCommand("kwl_num", ActuatorRole.ROOM_VENTILATION, False)
        )
        is False
    )
    kwl_num.capture_transient_snapshot()
    assert await kwl_num.async_restore_transient_snapshot() is False

    # Standby percentage on number.* and percentage fan.* (both >0% and 0% off)
    hass.states.async_set("number.kwl_level", "3", {"min": 0, "max": 4, "step": 1})
    assert (
        await kwl_num.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_fan_pct=25.0,
        )
        is True
    )
    assert (
        await kwl_num.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_fan_pct=0.0,
        )
        is True
    )
    assert calls[-1].service == "turn_off"

    # Number KWL without paired extract fan + command turn_off + default baseline_fan_pct
    hass.states.async_set("number.kwl_solo", "2", {"min": 0, "max": 4, "step": 1})
    kwl_solo = RoomVentilationAdapter(
        hass,
        actuator_id="kwl_solo",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="number.kwl_solo",
        write_guard=no_guard,
    )
    kwl_solo.capture_transient_snapshot()
    await kwl_solo.async_apply(
        ActuatorCommand("kwl_solo", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=now,
    )
    assert calls[-1].data["value"] == 0
    assert await kwl_solo.async_restore_transient_snapshot() is True
    assert await kwl_solo.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is True


async def test_v061_select_safety_and_override_convergence_hardening(
    hass: HomeAssistant,
) -> None:
    """Verify SelectActuatorAdapter option resolution, already_converged & standby tracking."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    calls = _register_recording_services(
        hass,
        {
            "select": ("select_option",),
            "light": ("turn_on", "turn_off"),
        },
    )
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Grow-light select with reversed percentage options ["100%", "50%", "25%", "off"]:
    # OFF must pick "off" (never "100%"), and 30% must pick "25%" (ascending numeric order)!
    hass.states.async_set(
        "select.led_steps",
        "100%",
        {"options": ["100%", "50%", "25%", "off"]},
    )
    led_sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.led_steps",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="select.led_steps",
        write_guard=no_guard,
    )
    res_off = await led_sel.async_apply(
        ActuatorCommand("select.led_steps", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert res_off.dispatched is True
    assert calls[-1].data["option"] == "off"

    res_low = await led_sel.async_apply(
        ActuatorCommand("select.led_steps", ActuatorRole.GROW_LIGHT, True, level_pct=30.0),
        now_utc=now,
    )
    assert res_low.dispatched is True
    assert calls[-1].data["option"] == "25%"

    # 2) Select with ["auto", "off", "low", "high"]: skips "auto" for OFF and speed steps
    hass.states.async_set(
        "select.fan_modes",
        "high",
        {"options": ["auto", "off", "low", "high"]},
    )
    fan_sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.fan_modes",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="select.fan_modes",
        write_guard=no_guard,
    )
    await fan_sel.async_apply(
        ActuatorCommand("select.fan_modes", ActuatorRole.CIRCULATION_FAN, False),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "off"
    await fan_sel.async_apply(
        ActuatorCommand("select.fan_modes", ActuatorRole.CIRCULATION_FAN, True, level_pct=20.0),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "low"

    # 3) Grow-light select with NO recognizable OFF option refuses to guess opts[0]
    hass.states.async_set("select.led_no_off", "high", {"options": ["low", "high"]})
    led_unsafe = SelectActuatorAdapter(
        hass,
        actuator_id="select.led_no_off",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="select.led_no_off",
        write_guard=no_guard,
    )
    res_refused = await led_unsafe.async_apply(
        ActuatorCommand("select.led_no_off", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert res_refused.dispatched is False
    assert res_refused.reason == "no_off_option"

    # Unavailable select entity refuses to dispatch guessed options
    sel_unavail = SelectActuatorAdapter(
        hass,
        actuator_id="select.not_loaded",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="select.not_loaded",
        write_guard=no_guard,
    )
    res_unavail = await sel_unavail.async_apply(
        ActuatorCommand("select.not_loaded", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert res_unavail.dispatched is False
    assert res_unavail.reason == "entity_unavailable"

    # 4) already_converged records _last_applied_command so later polling jitter != manual_override
    clock = [300.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=15.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set(
        "light.boot_on",
        "on",
        {"brightness": 254, "supported_color_modes": ["brightness"]},
    )
    light_ad = LightActuatorAdapter(
        hass,
        actuator_id="light.boot_on",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.boot_on",
        override_tracker=tracker,
    )
    tracker.async_start()
    conv_res = await light_ad.async_apply(
        ActuatorCommand("light.boot_on", ActuatorRole.GROW_LIGHT, True, level_pct=100.0),
        now_utc=now,
    )
    assert conv_res.coalesced is True
    assert light_ad.is_converged_with_last_command() is True
    clock[0] = 350.0
    hass.states.async_set(
        "light.boot_on",
        "on",
        {"brightness": 255, "supported_color_modes": ["brightness"]},
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("light.boot_on") is False

    # 5) RoomVentilationAdapter standby records _last_applied_command -> late echo != override
    hass.states.async_set(
        "select.kwl_standby",
        "high",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    kwl_ad = RoomVentilationAdapter(
        hass,
        actuator_id="select.kwl_standby",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.kwl_standby",
        override_tracker=tracker,
    )
    tracker.async_start()
    assert (
        await kwl_ad.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_preset="low",
        )
        is True
    )
    clock[0] = 400.0  # Past 15s echo suppression window
    hass.states.async_set(
        "select.kwl_standby",
        "low",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    await hass.async_block_till_done()
    assert tracker.is_on_hold("select.kwl_standby") is False

    # active_holds() returns active holds and prunes expired holds
    hass.states.async_set(
        "select.kwl_standby",
        "medium",
        {"options": ["inactive", "low", "medium", "high"]},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    assert "select.kwl_standby" in tracker.active_holds()
    assert tracker.active_holds(now_utc=dt_util.utcnow() + timedelta(hours=2)) == {}
    tracker.async_stop()

    # 6) TRV / AC without HVACMode.OFF falls back to temperature setback (15°C heat / 30°C cool)
    from homeassistant.components.climate import ClimateEntityFeature

    hass.states.async_set(
        "climate.z2m_trv",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.AUTO],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 5.0,
            "max_temp": 30.0,
            "temperature": 22.0,
        },
    )
    z2m_trv = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.z2m_trv",
        role=ActuatorRole.HEATER,
        entity_id="climate.z2m_trv",
        write_guard=no_guard,
    )
    assert z2m_trv.read_snapshot(now_utc=now).is_on is True
    calls_trv = _register_recording_services(
        hass, {"climate": ("set_hvac_mode", "set_temperature")}
    )
    res_setback = await z2m_trv.async_apply(
        ActuatorCommand("climate.z2m_trv", ActuatorRole.HEATER, False),
        now_utc=now,
    )
    assert res_setback.dispatched is True
    assert calls_trv[-1].service == "set_temperature"
    assert calls_trv[-1].data["temperature"] == pytest.approx(15.0)
    hass.states.async_set(
        "climate.z2m_trv",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.AUTO],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 5.0,
            "max_temp": 30.0,
            "temperature": 15.0,
        },
    )
    assert z2m_trv.read_snapshot(now_utc=now).is_on is False
    assert (
        await z2m_trv.async_apply(
            ActuatorCommand("climate.z2m_trv", ActuatorRole.HEATER, False),
            now_utc=now,
        )
    ).coalesced is True

    # Cooler without OFF sets idle ceiling setback 30.0°C
    hass.states.async_set(
        "climate.no_off_ac",
        HVACMode.COOL,
        {
            "hvac_modes": [HVACMode.COOL],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 16.0,
            "max_temp": 32.0,
            "temperature": 30.0,
        },
    )
    no_off_ac = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.no_off_ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.no_off_ac",
        write_guard=no_guard,
    )
    assert no_off_ac.read_snapshot(now_utc=now).is_on is False


async def test_switched_dimmer_adapter_and_factory_wiring(hass: HomeAssistant) -> None:
    """Verify SwitchedDimmerAdapter coordinates relay + 0-10V dimmer for 0 W dark periods."""
    from custom_components.kraut_control.adapters import SwitchedDimmerAdapter
    from custom_components.kraut_control.const import CONF_GROW_LIGHT_POWER_SWITCH

    calls = _register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "number": ("set_value",),
        },
    )
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    tracker = ManualOverrideTracker(hass)

    built = build_tent_adapters(
        hass,
        data={
            CONF_GROW_LIGHT: "number.led_0_10v",
            CONF_GROW_LIGHT_POWER_SWITCH: "switch.led_plug",
        },
        options={},
        override_tracker=tracker,
    )
    ad = built["number.led_0_10v"]
    assert isinstance(ad, SwitchedDimmerAdapter)
    assert ad.watched_entity_ids == ("switch.led_plug", "number.led_0_10v")

    # Unavailable power switch reports offline and is not converged
    assert ad.read_snapshot(now_utc=now).is_on is False
    assert (
        ad._is_already_converged(
            ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, False)
        )
        is False
    )

    # Switch OFF -> reports off/0%, converged on OFF, NOT converged on ON
    hass.states.async_set("switch.led_plug", "off")
    hass.states.async_set("number.led_0_10v", "0", {"min": 0, "max": 100, "step": 1})
    snap_off = ad.read_snapshot(now_utc=now)
    assert snap_off.is_on is False
    assert snap_off.level_pct == pytest.approx(0.0)
    assert (
        await ad.async_apply(
            ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, False),
            now_utc=now,
        )
    ).coalesced is True

    # Turning ON energizes switch first, then sets dimmer level
    ad._write_guard = WriteGuardConfig(min_command_interval_s=0.0)
    res_on = await ad.async_apply(
        ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, True, level_pct=75.0),
        now_utc=now,
    )
    assert res_on.dispatched is True
    assert [(c.domain, c.service) for c in calls[-2:]] == [
        ("switch", "turn_on"),
        ("number", "set_value"),
    ]
    assert calls[-1].data["value"] == 75.0

    # Once both switch and dimmer match target, read_snapshot reflects 75% and repeats coalesce
    hass.states.async_set("switch.led_plug", "on")
    hass.states.async_set("number.led_0_10v", "75", {"min": 0, "max": 100, "step": 1})
    snap_on = ad.read_snapshot(now_utc=now)
    assert snap_on.is_on is True
    assert snap_on.level_pct == pytest.approx(75.0)
    assert (
        await ad.async_apply(
            ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True

    # Dimming while switch is already ON skips redundant switch.turn_on
    calls.clear()
    await ad.async_apply(
        ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
        now_utc=now,
    )
    assert [(c.domain, c.service) for c in calls] == [("number", "set_value")]

    # Turning OFF lowers dimmer first, then cuts upstream power switch to 0 W
    calls.clear()
    hass.states.async_set("number.led_0_10v", "50", {"min": 0, "max": 100, "step": 1})
    await ad.async_apply(
        ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert [(c.domain, c.service) for c in calls] == [
        ("number", "set_value"),
        ("switch", "turn_off"),
    ]

    # Turning OFF when dimmer is already 0 only cuts the power switch
    calls.clear()
    hass.states.async_set("number.led_0_10v", "0", {"min": 0, "max": 100, "step": 1})
    await ad.async_apply(
        ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert [(c.domain, c.service) for c in calls] == [("switch", "turn_off")]


async def test_adapter_catches_home_assistant_error_and_timeout_on_dispatch_and_standby(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Service-call errors and timeouts must be caught cleanly and tracked as dispatch faults."""
    from homeassistant.exceptions import HomeAssistantError

    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)
    mode = {"err": "ha"}

    async def _flaky_switch(_call: ServiceCall) -> None:
        if mode["err"] == "ha":
            raise HomeAssistantError("zigbee timeout")
        if mode["err"] == "timeout":
            raise TimeoutError

    async def _flaky_select(_call: ServiceCall) -> None:
        raise HomeAssistantError("bus error")

    hass.services.async_register("switch", "turn_on", _flaky_switch)
    hass.services.async_register("switch", "turn_off", _flaky_switch)
    hass.services.async_register("select", "select_option", _flaky_select)

    hass.states.async_set("switch.flaky", "off")
    sw = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.flaky",
        role=ActuatorRole.HEATER,
        entity_id="switch.flaky",
        write_guard=no_guard,
    )
    res_ha = await sw.async_apply(
        ActuatorCommand("switch.flaky", ActuatorRole.HEATER, True),
        now_utc=now,
    )
    assert res_ha.dispatched is False
    assert res_ha.failed is True
    assert res_ha.reason == "service_call_failed"
    assert sw.last_dispatch_failed is True

    mode["err"] = "timeout"
    with caplog.at_level(logging.WARNING):
        caplog.clear()
        res_to = await sw.async_apply(
            ActuatorCommand("switch.flaky", ActuatorRole.HEATER, True),
            now_utc=now,
        )
    assert res_to.failed is True
    assert sw.last_dispatch_failed is True
    assert "TimeoutError (15s)" in caplog.text

    # Message-less HomeAssistantError logs its exception class name instead of trailing ': '
    async def _empty_ha_err(_call: ServiceCall) -> None:
        raise HomeAssistantError

    hass.services.async_register("switch", "turn_on", _empty_ha_err)
    with caplog.at_level(logging.WARNING):
        caplog.clear()
        res_empty = await sw.async_apply(
            ActuatorCommand("switch.flaky", ActuatorRole.HEATER, True),
            now_utc=now,
        )
    assert res_empty.failed is True
    assert "HomeAssistantError" in caplog.text
    hass.services.async_register("switch", "turn_on", _flaky_switch)

    # Succeeding dispatch clears last_dispatch_failed
    mode["err"] = "ok"
    res_ok = await sw.async_apply(
        ActuatorCommand("switch.flaky", ActuatorRole.HEATER, True),
        now_utc=now,
    )
    assert res_ok.dispatched is True
    assert sw.last_dispatch_failed is False

    # RoomVentilationAdapter restore & standby also isolate HomeAssistantError
    hass.states.async_set("select.flaky_hrv", "medium", {"options": ["off", "low", "medium"]})
    rv = RoomVentilationAdapter(
        hass,
        actuator_id="select.flaky_hrv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.flaky_hrv",
        write_guard=no_guard,
    )
    rv.capture_transient_snapshot()
    assert await rv.async_restore_transient_snapshot() is False
    assert rv.last_dispatch_failed is True
    assert await rv.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is False
    assert rv.last_dispatch_failed is True


async def test_switched_dimmer_relay_off_select_no_off_and_service_not_found(
    hass: HomeAssistant,
) -> None:
    """Verify SwitchedDimmer relay-off resilience, Select no-off safety, and ServiceNotFound."""
    from homeassistant.exceptions import HomeAssistantError

    from custom_components.kraut_control.adapters import SwitchedDimmerAdapter

    now = datetime(2026, 12, 12, 0, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)
    relay_calls: list[ServiceCall] = []

    async def _failing_dimmer(_call: ServiceCall) -> None:
        raise HomeAssistantError("dimmer offline")

    async def _ok_switch(call: ServiceCall) -> None:
        relay_calls.append(call)

    hass.services.async_register("light", "turn_off", _failing_dimmer)
    hass.services.async_register("switch", "turn_off", _ok_switch)

    hass.states.async_set(
        "light.broken_dimmer",
        "on",
        {"brightness": 180, "supported_color_modes": ["brightness"]},
    )
    hass.states.async_set("switch.light_relay", "on")

    dimmer = LightActuatorAdapter(
        hass,
        actuator_id="light.broken_dimmer",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.broken_dimmer",
        write_guard=no_guard,
    )
    switched = SwitchedDimmerAdapter(
        hass,
        actuator_id="light.broken_dimmer",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.light_relay",
        dimmer_adapter=dimmer,
        write_guard=no_guard,
    )
    res_off = await switched.async_apply(
        ActuatorCommand("light.broken_dimmer", ActuatorRole.GROW_LIGHT, False, level_pct=0.0),
        now_utc=now,
    )
    assert res_off.dispatched is True
    assert len(relay_calls) == 1
    assert relay_calls[0].data["entity_id"] == "switch.light_relay"

    # Non-light select without an OFF option refuses to select "low" on OFF command
    hass.states.async_set(
        "select.fan_no_off",
        "high",
        {"options": ["low", "medium", "high"]},
    )
    fan_no_off = SelectActuatorAdapter(
        hass,
        actuator_id="select.fan_no_off",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.fan_no_off",
        write_guard=no_guard,
    )
    res_no_off = await fan_no_off.async_apply(
        ActuatorCommand("select.fan_no_off", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert res_no_off.dispatched is False
    assert res_no_off.reason == "no_off_option"

    # ServiceNotFound sets last_dispatch_failed=True and failed=True
    hass.states.async_set("switch.missing_srv", "off")
    sw_missing = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.missing_srv",
        role=ActuatorRole.HEATER,
        entity_id="switch.missing_srv",
        write_guard=no_guard,
    )
    res_missing = await sw_missing.async_apply(
        ActuatorCommand("switch.missing_srv", ActuatorRole.HEATER, True),
        now_utc=now,
    )
    assert res_missing.failed is True
    assert res_missing.reason == "service_not_ready"
    assert sw_missing.last_dispatch_failed is True


async def test_ap4_uis_and_power_sensor_auto_discovery(hass: HomeAssistant) -> None:
    """Verify EntityRegistry auto-discovery for UIS mode selects and smart-plug power sensors."""
    from homeassistant.components.sensor import SensorDeviceClass
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.adapters import (
        discover_device_power_sensor,
        discover_uis_mode_select,
    )
    from custom_components.kraut_control.const import (
        CONF_CIRCULATION_FANS,
        CONF_COOLER,
        CONF_EXHAUST_FAN,
        CONF_EXHAUST_MODE_SELECT,
        CONF_GROW_LIGHT,
        CONF_GROW_LIGHT_POWER_SWITCH,
        CONF_HEATER,
        CONF_IRRIGATION_ACTUATOR,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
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

    # 5) Exhaust UIS device without matching select returns None when only non-UIS select exists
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

    # 6) Smart-plug power sensor discovery (unique match via original_device_class & state fallback)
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

    # 7) build_tent_adapters wires UIS circulation fans, explicit override priority, & power sensors
    from types import MappingProxyType

    from homeassistant.config_entries import ConfigSubentry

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
            CONF_GROW_LIGHT: "light.dimmer_bar",
            CONF_GROW_LIGHT_POWER_SWITCH: "switch.light_relay",
            CONF_EXHAUST_FAN: "number.hub_p1_on_power_level",
            CONF_EXHAUST_MODE_SELECT: "select.manual_override_mode",
            CONF_CIRCULATION_FANS: [
                "number.lower_fan_on_power_level",
                "number.upper_fan_on_power_level",
                "switch.shared_circ_a",
                "switch.shared_circ_b",
            ],
            CONF_HEATER: "climate.tent_ac_shared",
            CONF_COOLER: "climate.tent_ac_shared",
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


async def test_ap_r1_uis_p0_cutoff_min_dim_and_discovery_guards(hass: HomeAssistant) -> None:
    """Verify UIS P0 cutoff bypasses mode_conflict, UIS lights respect min_dim, and discovery guards."""
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.adapters.factory import discover_uis_mode_select
    from custom_components.kraut_control.const import CONF_MIN_DIM_PERCENT

    calls = _register_recording_services(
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

    # build_tent_adapters passes min_dim_percent to UIS grow light
    built = build_tent_adapters(
        hass,
        data={CONF_GROW_LIGHT: "number.grow_bar_dimmer"},
        options={CONF_MIN_DIM_PERCENT: 25.0},
        override_tracker=ManualOverrideTracker(hass),
    )
    built_light = built["number.grow_bar_dimmer"]
    assert isinstance(built_light, AcInfinityUisAdapter)
    assert built_light._min_dim_percent == 25.0


async def test_p1b_uis_german_suffixes_port_matching_and_exponential_backoff(
    hass: HomeAssistant,
) -> None:
    """Verify German UIS suffixes, unique_id/port matching, and safe cloud dispatch backoff (W-52)."""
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


async def test_p1b_climate_cold_boot_typing_dual_mode_and_safe_setback(
    hass: HomeAssistant,
) -> None:
    """Verify B-01 heat-only TRV typing, cold-boot entity registry fallback, and safe setback."""
    from homeassistant.components.climate import ClimateEntityFeature
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.lung_room import (
        LungRoomDomainCoordinator,
        resolve_climate_capabilities,
    )

    now = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    temp_calls: list[float] = []

    async def _set_temp(call: ServiceCall) -> None:
        temp_calls.append(float(call.data["temperature"]))

    async def _noop(_call: ServiceCall) -> None:
        return None

    hass.services.async_register("climate", "set_temperature", _set_temp)
    hass.services.async_register("climate", "set_hvac_mode", _noop)

    # 1) Safety check: heat-only TRV without HVACMode.OFF NEVER gets 30 °C setback even if role=COOLER
    hass.states.async_set(
        "climate.trv_heat_only",
        "heat",
        {
            "hvac_modes": ["heat"],
            "temperature": 22.0,
            "min_temp": 5.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    trv_misclassified = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv_heat_only",
        role=ActuatorRole.COOLER,
        entity_id="climate.trv_heat_only",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    res_off = await trv_misclassified.async_apply(
        ActuatorCommand("climate.trv_heat_only", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert res_off.dispatched is True
    assert temp_calls == [15.0]

    # When TRV is at 15.0 °C setback, _read_hardware_state reports is_on=False
    hass.states.async_set(
        "climate.trv_heat_only",
        "heat",
        {
            "hvac_modes": ["heat"],
            "temperature": 15.0,
            "min_temp": 5.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    trv_heater = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv_heat_only",
        role=ActuatorRole.HEATER,
        entity_id="climate.trv_heat_only",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    assert trv_heater.read_snapshot(now_utc=now).is_on is False

    # 2) Dual-mode adapter reports is_on=True for BOTH heat and cool, and uses safe setback direction
    hass.states.async_set(
        "climate.split_ac",
        "heat",
        {
            "hvac_modes": ["heat", "cool"],
            "temperature": 23.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    dual = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split_ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.split_ac",
        dual_mode=True,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    assert dual.is_dual_mode is True
    assert dual.read_snapshot(now_utc=now).is_on is True
    temp_calls.clear()
    # Turning off while state == "heat" uses 16.0 (clamped 15.0)
    await dual.async_apply(
        ActuatorCommand("climate.split_ac", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert temp_calls == [16.0]

    # Turning off while state == "cool" uses 30.0
    hass.states.async_set(
        "climate.split_ac",
        "cool",
        {
            "hvac_modes": ["heat", "cool"],
            "temperature": 21.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    assert dual.read_snapshot(now_utc=now).is_on is True
    temp_calls.clear()
    await dual.async_apply(
        ActuatorCommand("climate.split_ac", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert temp_calls == [30.0]

    # Ambiguous heat_cool with no prior command refuses blind setback cleanly
    hass.states.async_set(
        "climate.split_ac",
        "heat_cool",
        {
            "hvac_modes": ["heat", "cool", "heat_cool"],
            "temperature": 22.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    fresh_dual = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split_ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.split_ac",
        dual_mode=True,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    assert fresh_dual._idle_setback_ha_temp(hass.states.get("climate.split_ac")) is None
    # Explicit preset_mode on off command resolves direction cleanly
    assert (
        fresh_dual._idle_setback_ha_temp(
            hass.states.get("climate.split_ac"),
            command=ActuatorCommand(
                "climate.split_ac", ActuatorRole.HEATER, False, preset_mode="heat"
            ),
        )
        == 16.0
    )
    # Cool-only without OFF settles to 30.0 even if state is "auto"
    hass.states.async_set(
        "climate.cool_only",
        "auto",
        {
            "hvac_modes": ["cool", "auto"],
            "temperature": 22.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    cool_only_ad = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.cool_only",
        role=ActuatorRole.COOLER,
        entity_id="climate.cool_only",
    )
    assert cool_only_ad._idle_setback_ha_temp(hass.states.get("climate.cool_only")) == 30.0

    # 3) Cold-boot entity_registry capabilities fallback + dynamic runtime capability sync
    ent_reg = er.async_get(hass)
    ext_trv = MockConfigEntry(domain="homematic", title="TRV")
    ext_trv.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "climate",
        "homematic",
        "trv_cold_uid",
        suggested_object_id="cold_room_trv",
        config_entry=ext_trv,
        capabilities={"hvac_modes": ["off", "heat"]},
    )
    # State is None at cold boot -> registry capabilities still resolve heat-only (True, False)!
    assert resolve_climate_capabilities(hass, "climate.cold_room_trv") == (True, False)

    # Dynamic sync: starts unknown (None state, no registry caps) -> later live state arrives heat-only
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    sub = ConfigSubentry(
        data=MappingProxyType(
            {
                "room_name": "Dynamic Room",
                "room_climate": "climate.late_boot_trv",
            }
        ),
        subentry_type="lung_room",
        title="Dynamic Room",
        unique_id="dynamic_room_b01",
    )
    tracker = ManualOverrideTracker(hass)
    room_key = arbiter.register_growbox_room("entry_b01", sub, tracker)
    assert room_key is not None
    targets_before = arbiter.room_targets(room_key)
    assert targets_before is not None
    assert targets_before.heater_id == "climate.late_boot_trv"
    assert targets_before.cooler_id == "climate.late_boot_trv"
    ad_before = arbiter.room_adapters(room_key)["climate.late_boot_trv"]
    assert isinstance(ad_before, ClimateActuatorAdapter) and ad_before.is_dual_mode is True

    # Live state appears as heat-only -> next async_update_demand updates targets & adapter role!
    hass.states.async_set("climate.late_boot_trv", "heat", {"hvac_modes": ["off", "heat"]})
    await arbiter.async_update_demand(room_key, "entry_b01", None, now_utc=now)
    targets_after = arbiter.room_targets(room_key)
    assert targets_after is not None
    assert targets_after.heater_id == "climate.late_boot_trv"
    assert targets_after.cooler_id is None
    assert ad_before.role is ActuatorRole.HEATER
    assert ad_before.is_dual_mode is False

    # Cool-only live state resolves to COOLER / non-dual-mode
    hass.states.async_set("climate.late_boot_trv", "cool", {"hvac_modes": ["off", "cool"]})
    await arbiter.async_update_demand(room_key, "entry_b01", None, now_utc=now)
    targets_cool = arbiter.room_targets(room_key)
    assert targets_cool is not None
    assert targets_cool.cooler_id == "climate.late_boot_trv"
    assert targets_cool.heater_id is None
    assert ad_before.role is ActuatorRole.COOLER
    assert ad_before.is_dual_mode is False
    assert arbiter.room_targets(None) is None
    assert arbiter.unavailable_room_actuator_ids(None) == frozenset()
    await arbiter.async_unregister_growbox("entry_b01", room_key, now_utc=now)
