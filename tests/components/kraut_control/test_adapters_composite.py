"""Tests for composite adapters (room ventilation, SwitchedDimmer, Select safety, override)."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from typing import Final

import pytest
from homeassistant.components.climate import ClimateEntityFeature, HVACMode
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import Context, CoreState, HomeAssistant, ServiceCall, State
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

import custom_components.kraut_control.adapters.base as adapters_base
import custom_components.kraut_control.adapters.composite as adapters_composite
from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    AdapterWriteResult,
    ClimateActuatorAdapter,
    FanActuatorAdapter,
    HardwareAdapter,
    LightActuatorAdapter,
    ManualOverrideTracker,
    ModeGuardedAdapter,
    NumberActuatorAdapter,
    RoomVentilationAdapter,
    SelectActuatorAdapter,
    StartupGraceTracker,
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
    WriteGuardConfig,
    build_tent_adapters,
)
from custom_components.kraut_control.adapters.override import _control_state_changed
from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS,
)
from custom_components.kraut_control.engine import (
    GrowthPhase,
    LungRoomDemand,
    OperatingMode,
    PriorityTier,
    SharedLungRoomTargets,
    arbitrate_lung_room,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    StandbyReleasePolicy,
)

from ._helpers import register_recording_services

_NO_GUARD: Final = WriteGuardConfig(min_command_interval_s=0.0)


async def test_composite_ac_infinity_uis_and_meltem_room_ventilation(
    hass: HomeAssistant,
) -> None:
    """Verify AC Infinity mode-conflict protection and Meltem two-tier state restore."""
    calls = register_recording_services(
        hass,
        {
            "number": ("set_value",),
            "select": ("select_option",),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
        },
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)

    # AC Infinity UIS port currently in internal "VPD" mode -> reports conflict without fighting!
    hass.states.async_set("number.uis_port1_speed", "3", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_port1_mode", "VPD")

    uis = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_port1_speed",
        mode_select_entity_id="select.uis_port1_mode",
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
    )
    hrv.capture_transient_snapshot()
    calls.clear()
    hrv_res = await hrv.async_apply(
        ActuatorCommand("hrv", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
        now_utc=now,
    )
    assert hrv_res.dispatched is True
    assert [(c.service, c.data["entity_id"], c.data["percentage"]) for c in calls] == [
        ("set_percentage", "fan.hrv_supply", 80),
        ("set_percentage", "fan.hrv_extract", 80),
    ]
    calls.clear()
    assert await hrv.async_restore_transient_snapshot() is True
    assert [(c.service, c.data["entity_id"], c.data["percentage"]) for c in calls] == [
        ("set_percentage", "fan.hrv_supply", 50),
        ("set_percentage", "fan.hrv_extract", 50),
    ]
    calls.clear()
    assert await hrv.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is True
    assert [(c.service, c.data["entity_id"]) for c in calls] == [
        ("turn_on", "fan.hrv_supply"),
        ("turn_on", "fan.hrv_extract"),
    ]


async def test_override_startup_settle_convergence_and_room_vent_number_and_meltem_throttle(
    hass: HomeAssistant,
) -> None:
    """Verify startup/convergence override guards, number KWL adapter, and Meltem throttle."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "number": ("set_value",),
            "select": ("select_option",),
        },
    )
    clock = [100.0]
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)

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
        write_guard=_NO_GUARD,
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

    # 3) Meltem quick-mode select: allow_full_off=False selects "low" (active[0]),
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
        write_guard=_NO_GUARD,
    )
    await meltem_qm.async_apply(
        ActuatorCommand(
            "meltem_qm",
            ActuatorRole.ROOM_VENTILATION,
            False,
            level_pct=0.0,
            reason_key="arbiter_throttle_for_humidification",
            allow_full_off=False,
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
        write_guard=_NO_GUARD,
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
        kwl_num.is_converged_with(ActuatorCommand("kwl_num", ActuatorRole.ROOM_VENTILATION, False))
        is False
    )
    kwl_num.capture_transient_snapshot()
    assert await kwl_num.async_restore_transient_snapshot() is False
    hass.states.async_set("number.kwl_level", "nan")
    assert kwl_num.read_snapshot(now_utc=now).is_on is False
    assert (
        kwl_num.is_converged_with(ActuatorCommand("kwl_num", ActuatorRole.ROOM_VENTILATION, False))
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
        write_guard=_NO_GUARD,
    )
    kwl_solo.capture_transient_snapshot()
    await kwl_solo.async_apply(
        ActuatorCommand("kwl_solo", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=now,
    )
    assert calls[-1].data["value"] == 0
    assert await kwl_solo.async_restore_transient_snapshot() is True
    assert await kwl_solo.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is True


async def test_select_safety_and_override_convergence_hardening(
    hass: HomeAssistant,
) -> None:
    """Verify SelectActuatorAdapter option resolution, already_converged & standby tracking."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    calls = register_recording_services(
        hass,
        {
            "select": ("select_option",),
            "light": ("turn_on", "turn_off"),
        },
    )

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
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
    )
    assert z2m_trv.read_snapshot(now_utc=now).is_on is True
    calls_trv = register_recording_services(hass, {"climate": ("set_hvac_mode", "set_temperature")})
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
        write_guard=_NO_GUARD,
    )
    assert no_off_ac.read_snapshot(now_utc=now).is_on is False


async def test_switched_power_adapter_and_factory_wiring(hass: HomeAssistant) -> None:
    """Verify SwitchedPowerAdapter coordinates relay + 0-10V dimmer for 0 W dark periods."""
    calls = register_recording_services(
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
            CONF_DEVICE_BINDINGS: [
                {
                    "role": "grow_light",
                    "control": "number.led_0_10v",
                    "power_switch": "switch.led_plug",
                }
            ]
        },
        options={},
        override_tracker=tracker,
    )
    ad = built["number.led_0_10v"]
    assert isinstance(ad, SwitchedPowerAdapter)
    assert ad.watched_entity_ids == ("switch.led_plug", "number.led_0_10v")

    # Unavailable power switch reports offline and is not converged
    assert ad.read_snapshot(now_utc=now).is_on is False
    assert (
        ad.is_converged_with(ActuatorCommand("number.led_0_10v", ActuatorRole.GROW_LIGHT, False))
        is False
    )

    # Switch OFF -> reports off/0% and coalesces repeated OFF commands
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
    ad._write_guard = _NO_GUARD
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


async def test_switched_dimmer_relay_off_select_no_off_and_service_not_found(
    hass: HomeAssistant,
) -> None:
    """Verify SwitchedDimmer relay-off resilience, Select no-off safety, and ServiceNotFound."""
    now = datetime(2026, 12, 12, 0, 0, tzinfo=UTC)
    relay_calls = register_recording_services(hass, {"switch": ("turn_off",)})

    async def _failing_dimmer(_call: ServiceCall) -> None:
        raise HomeAssistantError("dimmer offline")

    hass.services.async_register("light", "turn_off", _failing_dimmer)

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
        write_guard=_NO_GUARD,
    )
    switched = SwitchedPowerAdapter(
        hass,
        actuator_id="light.broken_dimmer",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.light_relay",
        control_adapter=dimmer,
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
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
        write_guard=_NO_GUARD,
    )
    res_missing = await sw_missing.async_apply(
        ActuatorCommand("switch.missing_srv", ActuatorRole.HEATER, True),
        now_utc=now,
    )
    assert res_missing.failed is True
    assert res_missing.reason == "service_not_ready"
    assert sw_missing.last_dispatch_failed is True


async def test_room_vent_asymmetric_restore_standby_echo_and_override_guards(
    hass: HomeAssistant,
) -> None:
    """Verify room-vent restore/standby/state, dimmer echo, and manual override guards."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "number": ("set_value",),
            "switch": ("turn_on", "turn_off"),
        },
    )
    now = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)

    # Asymmetric dual-fan HRV (supply=off/0%, extract=on/10%)
    hass.states.async_set(
        "fan.r3_supply",
        "off",
        {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.r3_extract",
        "on",
        {"percentage": 10, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_asym = RoomVentilationAdapter(
        hass,
        actuator_id="rv_asym",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.r3_supply",
        extract_fan_entity_id="fan.r3_extract",
        write_guard=_NO_GUARD,
    )
    # read_snapshot sees extract=on(10%) as ON, not False!
    snap_asym = rv_asym.read_snapshot(now_utc=now)
    assert snap_asym.is_on is True
    assert snap_asym.level_pct == pytest.approx(10.0)

    assert rv_asym.capture_transient_snapshot() is not None
    rv_asym._consecutive_dispatch_failures = 3
    rv_asym._last_dispatch_failed = True
    assert await rv_asym.async_restore_transient_snapshot() is True
    # Restored _last_applied_command converges with asymmetric live state (0% / 10%)!
    assert rv_asym.is_converged_with_last_command() is True
    # Failure counters cleared on restore
    assert rv_asym._consecutive_dispatch_failures == 0
    assert rv_asym.last_dispatch_failed is False

    # Also verify asymmetric 20% / 30% on fan.* + extract and 0 / 10% on number.* + extract
    hass.states.async_set(
        "fan.r3_supply",
        "on",
        {"percentage": 20, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.r3_extract",
        "on",
        {"percentage": 30, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert rv_asym.capture_transient_snapshot() is not None
    assert await rv_asym.async_restore_transient_snapshot() is True
    assert rv_asym.is_converged_with_last_command() is True

    hass.states.async_set("number.r3_kwl_sup", "0", {"min": 0, "max": 4, "step": 1})
    hass.states.async_set(
        "fan.r3_kwl_ext",
        "on",
        {"percentage": 10, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_num_asym = RoomVentilationAdapter(
        hass,
        actuator_id="rv_num_asym",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="number.r3_kwl_sup",
        extract_fan_entity_id="fan.r3_kwl_ext",
        write_guard=_NO_GUARD,
    )
    assert rv_num_asym.read_snapshot(now_utc=now).is_on is True
    assert rv_num_asym.capture_transient_snapshot() is not None
    assert await rv_num_asym.async_restore_transient_snapshot() is True
    assert rv_num_asym.is_converged_with_last_command() is True
    hass.states.async_set("fan.r3_kwl_ext", "unavailable")
    assert rv_num_asym.read_snapshot(now_utc=now).is_on is False
    hass.states.async_set(
        "fan.r3_kwl_ext",
        "on",
        {"percentage": 10, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )

    # number.* + SET_SPEED extract standby with default baseline_fan_pct=None sends 25%
    calls.clear()
    rv_num_asym._consecutive_dispatch_failures = 2
    assert await rv_num_asym.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is True
    assert calls[-1].domain == "fan"
    assert calls[-1].service == "set_percentage"
    assert calls[-1].data == {"entity_id": "fan.r3_kwl_ext", "percentage": 25}
    assert rv_num_asym._consecutive_dispatch_failures == 0

    # Invalid number snapshot does NOT fire before_dispatch; sub-1% fan clamps to 1
    before_fired: list[str] = []
    hass.states.async_set("number.r3_kwl_sup", "bad")
    rv_num_asym.capture_transient_snapshot()
    assert (
        await rv_num_asym.async_restore_transient_snapshot(
            before_dispatch=lambda ctx: before_fired.append(ctx.id)
        )
        is False
    )
    assert before_fired == []

    calls.clear()
    hass.states.async_set(
        "fan.r3_supply",
        "on",
        {"percentage": 0.4, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.r3_extract",
        "off",
        {"percentage": 0, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_asym.capture_transient_snapshot()
    assert await rv_asym.async_restore_transient_snapshot() is True
    supply_call = next(c for c in calls if c.data.get("entity_id") == "fan.r3_supply")
    assert supply_call.service == "set_percentage"
    assert supply_call.data["percentage"] == 1

    # SwitchedDimmerAdapter does NOT register expected_state="off" on number.* dimmer
    clock = [100.0]
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=10.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set("switch.r3_relay", "on")
    hass.states.async_set("number.r3_dimmer", "0", {"min": 0, "max": 100, "step": 1})
    dimmer_inner = NumberActuatorAdapter(
        hass,
        actuator_id="number.r3_dimmer",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="number.r3_dimmer",
        write_guard=_NO_GUARD,
    )
    switched_ad = SwitchedPowerAdapter(
        hass,
        actuator_id="number.r3_dimmer",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.r3_relay",
        control_adapter=dimmer_inner,
        override_tracker=tracker,
        write_guard=_NO_GUARD,
    )
    assert switched_ad.mode_entity_id is None
    assert switched_ad.has_controller_mode_conflict() is False
    tracker.async_start()
    try:
        # Dimmer is already 0, so SwitchedDimmer only turns off the relay switch
        res_sw_off = await switched_ad.async_apply(
            ActuatorCommand("number.r3_dimmer", ActuatorRole.GROW_LIGHT, False),
            now_utc=now,
        )
        assert res_sw_off.dispatched is True
        # Delayed uncontextualized numeric echo from dimmer inside echo window must not trigger hold
        clock[0] += 1.0
        hass.states.async_set("number.r3_dimmer", "1", {"min": 0, "max": 100, "step": 1})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("number.r3_dimmer", now_utc=now) is False
    finally:
        tracker.async_stop()

    # StartupGraceTracker.async_start() unsubscribes prior listener on repeated calls
    hass.set_state(CoreState.not_running)
    try:
        grace = StartupGraceTracker(hass, grace_seconds=float("inf"), monotonic_fn=lambda: clock[0])
        assert grace._grace_seconds == 0.0
        grace.async_start()
        first_unsub = grace._unsub_started
        assert first_unsub is not None
        grace.async_start()
        assert grace._unsub_started is not None
        assert grace._unsub_started is not first_unsub
        grace.async_stop()
        assert grace._unsub_started is None
    finally:
        hass.set_state(CoreState.running)

    # _control_state_changed treats NaN == NaN in attributes as unchanged
    st_old = State("climate.nan_trv", "heat", {"temperature": float("nan"), "power_w": 10.0})
    st_new = State("climate.nan_trv", "heat", {"temperature": float("nan"), "power_w": 12.5})
    assert _control_state_changed(st_old, st_new) is False

    # Non-finite hold_minutes/durations sanitize safely without OverflowError
    tracker_inf = ManualOverrideTracker(
        hass,
        hold_minutes=float("inf"),
        echo_suppression_seconds=float("nan"),
        settle_seconds=float("inf"),
    )
    assert tracker_inf.hold_minutes == 0.0
    assert tracker_inf.settle_seconds == 0.0
    tracker_inf.set_hold_minutes(float("nan"))
    assert tracker_inf.hold_minutes == 0.0


async def test_composite_adapters_execute_safety_fallbacks_when_best_effort_step_hangs(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Hung best-effort pre-steps time out locally so P0 relay/speed-0 shutoffs still execute."""
    # Verify default inner timeout is strictly shorter than the outer dispatch deadline, then
    # shorten only the inner best-effort budget so the test runs fast without racing under load.
    assert adapters_base.best_effort_step_timeout_seconds() < DEFAULT_SERVICE_CALL_TIMEOUT_SECONDS
    monkeypatch.setattr(adapters_composite, "best_effort_step_timeout_seconds", lambda: 0.02)
    now = datetime(2026, 6, 15, 22, 0, tzinfo=UTC)

    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_off",),
            "number": ("set_value",),
            "fan": ("turn_off",),
        },
    )

    async def _hang_forever(_call: ServiceCall) -> None:
        await asyncio.Event().wait()

    hass.services.async_register("light", "turn_off", _hang_forever)
    hass.services.async_register("select", "select_option", _hang_forever)

    # 1) SwitchedPowerAdapter: hanging inner dimmer must NOT prevent opening the mains relay.
    hass.states.async_set("switch.p0_mains", "on")
    hass.states.async_set(
        "light.p0_dimmer", "on", {"brightness": 200, "supported_color_modes": ["brightness"]}
    )
    inner_light = LightActuatorAdapter(
        hass,
        actuator_id="light.p0_dimmer",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.p0_dimmer",
        write_guard=_NO_GUARD,
    )
    switched = SwitchedPowerAdapter(
        hass,
        actuator_id="light.p0_dimmer",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.p0_mains",
        control_adapter=inner_light,
        write_guard=_NO_GUARD,
    )
    res_sw = await switched.async_apply(
        ActuatorCommand(
            "light.p0_dimmer",
            ActuatorRole.GROW_LIGHT,
            False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_thermal_cutoff",
        ),
        now_utc=now,
    )
    assert res_sw.dispatched is True
    assert [(c.domain, c.service, dict(c.data)) for c in calls] == [
        ("switch", "turn_off", {"entity_id": "switch.p0_mains"})
    ]

    # 2) AcInfinityUisAdapter: hanging mode select must NOT prevent zeroing UIS speed to 0.
    calls.clear()
    hass.states.async_set("number.p0_uis_speed", "8", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("select.p0_uis_mode", "On", {"options": ["Off", "On", "Auto"]})
    uis = AcInfinityUisAdapter(
        hass,
        actuator_id="number.p0_uis_speed",
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="number.p0_uis_speed",
        mode_select_entity_id="select.p0_uis_mode",
        write_guard=_NO_GUARD,
    )
    res_uis = await uis.async_apply(
        ActuatorCommand(
            "number.p0_uis_speed",
            ActuatorRole.GROW_LIGHT,
            False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_thermal_cutoff",
        ),
        now_utc=now,
    )
    assert res_uis.dispatched is True
    assert [(c.domain, c.service, dict(c.data)) for c in calls] == [
        ("number", "set_value", {"entity_id": "number.p0_uis_speed", "value": 0})
    ]

    # 3) ModeGuardedAdapter: hanging mode select must NOT prevent shutting down inner fan.
    calls.clear()
    hass.states.async_set("fan.p0_guarded", "on", {"percentage": 80})
    hass.states.async_set("select.p0_guarded_mode", "On", {"options": ["Off", "On", "Auto"]})
    inner_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.p0_guarded",
        role=ActuatorRole.CIRCULATION_FAN,
        entity_id="fan.p0_guarded",
        write_guard=_NO_GUARD,
    )
    guarded = ModeGuardedAdapter(
        hass,
        actuator_id="fan.p0_guarded",
        role=ActuatorRole.CIRCULATION_FAN,
        control_adapter=inner_fan,
        mode_select_entity_id="select.p0_guarded_mode",
        write_guard=_NO_GUARD,
    )
    res_mg = await guarded.async_apply(
        ActuatorCommand(
            "fan.p0_guarded",
            ActuatorRole.CIRCULATION_FAN,
            False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_leak_lockout",
        ),
        now_utc=now,
    )
    assert res_mg.dispatched is True
    assert [(c.domain, c.service, dict(c.data)) for c in calls] == [
        ("fan", "turn_off", {"entity_id": "fan.p0_guarded"})
    ]


async def test_room_vent_standby_snapshot_safety_select_extract_and_allow_full_off(
    hass: HomeAssistant,
) -> None:
    """Verify standby snapshot preservation, select+extract consistency, and semantic allow_full_off."""
    now = datetime(2026, 12, 21, 13, 0, tzinfo=UTC)
    calls = register_recording_services(
        hass,
        {
            "select": ("select_option",),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
        },
    )

    # 1) async_apply_standby preserves _transient_snapshot on validation/service error
    hass.states.async_set(
        "select.safe_hrv",
        "medium",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    rv_snap = RoomVentilationAdapter(
        hass,
        actuator_id="select.safe_hrv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.safe_hrv",
        write_guard=_NO_GUARD,
    )
    rv_snap.capture_transient_snapshot()
    assert rv_snap.has_transient_snapshot is True
    # Missing baseline preset -> returns False AND preserves snapshot
    assert (
        await rv_snap.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_preset="nonexistent",
        )
        is False
    )
    assert rv_snap.has_transient_snapshot is True

    # Failing service call -> returns False AND preserves snapshot
    async def _fail_select(_call: ServiceCall) -> None:
        raise HomeAssistantError("bus down")

    hass.services.async_register("select", "select_option", _fail_select)
    assert (
        await rv_snap.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_preset="low",
        )
        is False
    )
    assert rv_snap.has_transient_snapshot is True

    # Once service recovers, standby succeeds and clears snapshot
    calls = register_recording_services(
        hass,
        {
            "select": ("select_option",),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
        },
    )
    assert (
        await rv_snap.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_preset="low",
        )
        is True
    )
    assert rv_snap.has_transient_snapshot is False

    # 2) select.* + paired extract_fan: read, convergence, dispatch, restore, and standby
    hass.states.async_set(
        "select.combo_hrv",
        "inactive",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    hass.states.async_set(
        "fan.combo_extract",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_combo = RoomVentilationAdapter(
        hass,
        actuator_id="select.combo_hrv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.combo_hrv",
        extract_fan_entity_id="fan.combo_extract",
        write_guard=_NO_GUARD,
    )
    # Primary is inactive while extract fan is running -> honestly reads is_on=True, 40%
    snap_read = rv_combo.read_snapshot(now_utc=now)
    assert snap_read.is_on is True
    assert snap_read.level_pct == pytest.approx(40.0)

    rv_combo.capture_transient_snapshot()
    # Dispatch drives BOTH select and extract fan (asymmetric secondary_level_pct)
    calls.clear()
    cmd_combo = ActuatorCommand(
        "select.combo_hrv",
        ActuatorRole.ROOM_VENTILATION,
        True,
        level_pct=50.0,
        secondary_level_pct=70.0,
    )
    res_combo = await rv_combo.async_apply(cmd_combo, now_utc=now)
    assert res_combo.dispatched is True
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.combo_hrv", "option": "medium"}),
        ("fan", "set_percentage", {"entity_id": "fan.combo_extract", "percentage": 70}),
    ]

    # Convergence checks BOTH primary select AND extract fan
    hass.states.async_set(
        "select.combo_hrv",
        "medium",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    # Extract still at 40% -> not converged yet
    assert rv_combo.is_converged_with(cmd_combo) is False
    hass.states.async_set(
        "fan.combo_extract",
        "on",
        {"percentage": 70, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert rv_combo.is_converged_with(cmd_combo) is True

    # Restore restores BOTH primary select and extract fan
    calls.clear()
    assert await rv_combo.async_restore_transient_snapshot() is True
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.combo_hrv", "option": "inactive"}),
        ("fan", "set_percentage", {"entity_id": "fan.combo_extract", "percentage": 40}),
    ]

    # Standby baseline drives BOTH primary select and extract fan
    calls.clear()
    assert (
        await rv_combo.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET,
            baseline_preset="low",
            baseline_fan_pct=25.0,
        )
        is True
    )
    assert [(c.domain, c.service, c.data) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.combo_hrv", "option": "low"}),
        ("fan", "set_percentage", {"entity_id": "fan.combo_extract", "percentage": 25}),
    ]

    # 3) Semantic allow_full_off replaces reason_key sniffing (and arbiter sets allow_full_off=False)
    arb_res = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="box_hum",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.SEEDLING,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                throttle_ventilation=True,
                min_room_ventilation_pct=0.0,
            ),
        ),
        SharedLungRoomTargets(ventilation_id="select.safe_hrv"),
    )
    vent_cmd = next(c for c in arb_res.commands if c.actuator_id == "select.safe_hrv")
    assert vent_cmd.allow_full_off is False

    hass.states.async_set(
        "select.safe_hrv",
        "medium",
        {"options": ["inactive", "low", "medium", "high"]},
    )
    calls.clear()
    # allow_full_off=True selects "inactive" even with humidification reason_key
    await rv_snap.async_apply(
        ActuatorCommand(
            "select.safe_hrv",
            ActuatorRole.ROOM_VENTILATION,
            False,
            level_pct=0.0,
            reason_key="arbiter_throttle_for_humidification",
            allow_full_off=True,
        ),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "inactive"
    # allow_full_off=False selects lowest active step ("low") regardless of reason_key
    await rv_snap.async_apply(
        ActuatorCommand(
            "select.safe_hrv",
            ActuatorRole.ROOM_VENTILATION,
            False,
            level_pct=0.0,
            reason_key="custom_throttle",
            allow_full_off=False,
        ),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "low"


async def test_switched_power_booting_state_and_mode_conflict(
    hass: HomeAssistant,
) -> None:
    """Verify booting-inner SwitchedPowerAdapter state and UIS autonomous mode conflict guard."""
    now = datetime(2026, 12, 21, 14, 0, tzinfo=UTC)
    register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "select": ("select_option",),
            "number": ("set_value",),
        },
    )

    inner_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.boot_ctrl",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.boot_ctrl",
        write_guard=_NO_GUARD,
    )

    switched = SwitchedPowerAdapter(
        hass,
        actuator_id="fan.boot_ctrl",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.boot_mains",
        control_adapter=inner_fan,
        write_guard=_NO_GUARD,
    )

    # Mains switch ON while inner controller is still booting/unavailable -> is_on=True, level_pct=None
    hass.states.async_set("switch.boot_mains", "on")
    hass.states.async_set("fan.boot_ctrl", STATE_UNAVAILABLE)
    snap_boot = switched.read_snapshot(now_utc=now)
    assert snap_boot.is_on is True
    assert snap_boot.level_pct is None

    # Autonomous external controller mode blocks normal writes through SwitchedPowerAdapter
    uis_ctrl = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_tk",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_tk",
        mode_select_entity_id="select.uis_tk_mode",
        write_guard=_NO_GUARD,
    )
    guarded = ModeGuardedAdapter(
        hass,
        actuator_id="fan.boot_ctrl",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=inner_fan,
        mode_select_entity_id="select.uis_tk_mode",
        write_guard=_NO_GUARD,
    )
    switched_uis = SwitchedPowerAdapter(
        hass,
        actuator_id="number.uis_tk",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.boot_mains",
        control_adapter=uis_ctrl,
        write_guard=_NO_GUARD,
    )
    hass.states.async_set("select.uis_tk_mode", "Auto")
    hass.states.async_set("number.uis_tk", "0", {"min": 0, "max": 10})
    assert guarded.has_controller_mode_conflict() is True
    res = await switched_uis.async_apply(
        ActuatorCommand("number.uis_tk", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert res.dispatched is False
    assert res.mode_conflict is True


async def test_composite_outer_dispatch_promotes_coalesced_inner_and_preserves_failures(
    hass: HomeAssistant,
) -> None:
    """Promote dispatched=True when an outer step runs and inner converges; keep failures intact."""
    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "select": ("select_option",),
            "climate": ("set_hvac_mode", "set_temperature"),
        },
    )
    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    clock = [500.0]

    # 1) SwitchedPowerAdapter -> ClimateActuatorAdapter: switch turns ON, inner climate already
    #    in DRY mode returns already_converged -> composite returns dispatched=True, stamps
    #    _last_write_monotonic, syncs inner command, and clears active P1 emergency hold.
    tracker_sw = ManualOverrideTracker(hass, hold_minutes=30.0, monotonic_fn=lambda: clock[0])
    hass.states.async_set("switch.ac_dry_plug", "off")
    hass.states.async_set(
        "climate.ac_dry_unit",
        HVACMode.DRY,
        {"hvac_modes": [HVACMode.OFF, HVACMode.DRY], "supported_features": 0},
    )
    inner_climate = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.ac_dry_unit",
        role=ActuatorRole.DEHUMIDIFIER,
        entity_id="climate.ac_dry_unit",
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    switched_climate = SwitchedPowerAdapter(
        hass,
        actuator_id="climate.ac_dry_unit",
        role=ActuatorRole.DEHUMIDIFIER,
        power_switch_entity_id="switch.ac_dry_plug",
        control_adapter=inner_climate,
        override_tracker=tracker_sw,
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker_sw.restore_holds({"climate.ac_dry_unit": now + timedelta(minutes=20)}, now_utc=now)
    assert tracker_sw.is_on_hold("climate.ac_dry_unit", now_utc=now) is True

    p1_dry = ActuatorCommand(
        "climate.ac_dry_unit",
        ActuatorRole.DEHUMIDIFIER,
        True,
        preset_mode="dry",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="late_flower_mold_guard",
    )
    res_sw = await switched_climate.async_apply(p1_dry, now_utc=now)
    assert res_sw.dispatched is True
    assert res_sw.coalesced is False
    assert [(c.domain, c.service) for c in calls] == [("switch", "turn_on")]
    assert switched_climate._last_write_monotonic == pytest.approx(500.0)
    assert switched_climate._last_applied_command == p1_dry
    assert inner_climate._last_applied_command == p1_dry
    assert tracker_sw.is_on_hold("climate.ac_dry_unit", now_utc=now) is False

    # 2) ModeGuardedAdapter -> ClimateActuatorAdapter: mode switches Off -> On while inner
    #    climate already reports DRY -> promotes dispatched=True and clears P1 emergency hold.
    calls.clear()
    clock[0] = 600.0
    tracker_mg = ManualOverrideTracker(hass, hold_minutes=30.0, monotonic_fn=lambda: clock[0])
    hass.states.async_set("select.ac_dry_mode", "Off", {"options": ["Off", "On", "Auto"]})
    inner_climate_mg = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.ac_dry_unit",
        role=ActuatorRole.DEHUMIDIFIER,
        entity_id="climate.ac_dry_unit",
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    guarded_climate = ModeGuardedAdapter(
        hass,
        actuator_id="climate.ac_dry_unit",
        role=ActuatorRole.DEHUMIDIFIER,
        control_adapter=inner_climate_mg,
        mode_select_entity_id="select.ac_dry_mode",
        override_tracker=tracker_mg,
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker_mg.restore_holds({"climate.ac_dry_unit": now + timedelta(minutes=20)}, now_utc=now)
    res_mg = await guarded_climate.async_apply(p1_dry, now_utc=now)
    assert res_mg.dispatched is True
    assert [(c.domain, c.service, c.data["option"]) for c in calls] == [
        ("select", "select_option", "On")
    ]
    assert guarded_climate._last_write_monotonic == pytest.approx(600.0)
    assert inner_climate_mg._last_applied_command == p1_dry
    assert tracker_mg.is_on_hold("climate.ac_dry_unit", now_utc=now) is False

    # 3) Custom inner stub returning coalesced=True vs failed=True across ModeGuarded & Switched
    class _StubInnerAdapter(HardwareAdapter):
        def __init__(self, stub_result: AdapterWriteResult) -> None:
            self.stub_result = stub_result
            super().__init__(
                hass,
                actuator_id="stub.ctrl",
                role=ActuatorRole.EXHAUST_FAN,
                write_guard=_NO_GUARD,
            )

        @property
        def watched_entity_ids(self) -> tuple[str, ...]:
            return ("fan.stub_ctrl",)

        def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
            return True, 50.0, now

        def _is_already_converged(self, command: ActuatorCommand) -> bool:
            return False

        async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
            return self.stub_result

    # ModeGuarded want_off: mode=Off dispatches while inner returns coalesced=True -> dispatched=True
    calls.clear()
    clock[0] = 700.0
    tracker_off = ManualOverrideTracker(hass, hold_minutes=30.0, monotonic_fn=lambda: clock[0])
    hass.states.async_set("select.stub_mode", "On", {"options": ["Off", "On"]})
    stub_coalesced = _StubInnerAdapter(
        AdapterWriteResult(dispatched=False, coalesced=True, reason="already_converged")
    )
    guarded_off = ModeGuardedAdapter(
        hass,
        actuator_id="stub.ctrl",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=stub_coalesced,
        mode_select_entity_id="select.stub_mode",
        override_tracker=tracker_off,
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker_off.restore_holds({"stub.ctrl": now + timedelta(minutes=20)}, now_utc=now)
    p0_off = ActuatorCommand(
        "stub.ctrl",
        ActuatorRole.EXHAUST_FAN,
        False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    )
    res_mg_off = await guarded_off.async_apply(p0_off, now_utc=now)
    assert res_mg_off.dispatched is True
    assert guarded_off._last_write_monotonic == pytest.approx(700.0)
    assert tracker_off.is_on_hold("stub.ctrl", now_utc=now) is False

    # Outer switch turns ON while inner returns failed=True -> failure semantics preserved!
    hass.states.async_set("switch.stub_plug", "off")
    stub_failed = _StubInnerAdapter(
        AdapterWriteResult(dispatched=False, coalesced=True, failed=True, reason="dispatch_backoff")
    )
    switched_failed = SwitchedPowerAdapter(
        hass,
        actuator_id="stub.ctrl",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.stub_plug",
        control_adapter=stub_failed,
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    res_fail_preserved = await switched_failed.async_apply(
        ActuatorCommand("stub.ctrl", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
        now_utc=now,
    )
    assert res_fail_preserved.dispatched is False
    assert res_fail_preserved.failed is True
    assert res_fail_preserved.reason == "dispatch_backoff"
    assert stub_failed._last_applied_command is None

    # Outer switch turns ON while inner select is unavailable -> keeps entity_unavailable (no rate limit)
    hass.states.async_set("switch.boot_sel_plug", "off")
    inner_unavail_sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.boot_sel",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.boot_sel",
        write_guard=_NO_GUARD,
    )
    switched_sel = SwitchedPowerAdapter(
        hass,
        actuator_id="select.boot_sel",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.boot_sel_plug",
        control_adapter=inner_unavail_sel,
        write_guard=WriteGuardConfig(min_command_interval_s=30.0),
        monotonic_fn=lambda: clock[0],
    )
    res_boot = await switched_sel.async_apply(
        ActuatorCommand("select.boot_sel", ActuatorRole.EXHAUST_FAN, True, level_pct=80.0),
        now_utc=now,
    )
    assert res_boot.dispatched is False
    assert res_boot.reason == "entity_unavailable"
    assert switched_sel._last_write_monotonic is None

    # ModeGuarded want_off: if mode_select fails AND inner refuses (no_off_option), raise mode_err!
    async def _fail_select(_call: ServiceCall) -> None:
        raise HomeAssistantError("select offline")

    hass.services.async_register("select", "select_option", _fail_select)
    hass.states.async_set("select.inner_no_off", "high", {"options": ["low", "high"]})
    hass.states.async_set("select.outer_mode_fail", "On", {"options": ["Off", "On"]})
    inner_no_off = SelectActuatorAdapter(
        hass,
        actuator_id="select.inner_no_off",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.inner_no_off",
        write_guard=_NO_GUARD,
    )
    guarded_no_off = ModeGuardedAdapter(
        hass,
        actuator_id="select.inner_no_off",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=inner_no_off,
        mode_select_entity_id="select.outer_mode_fail",
        write_guard=_NO_GUARD,
    )
    res_mode_fail = await guarded_no_off.async_apply(
        ActuatorCommand("select.inner_no_off", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert res_mode_fail.failed is True
    assert res_mode_fail.reason == "service_call_failed"


async def test_composite_echo_windows_dispatch_hooks_and_cancellation_safety(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify precise per-entity echo windows, zero phantom hooks, cancellation, and error logs."""
    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "select": ("select_option",),
            "number": ("set_value",),
            "light": ("turn_on", "turn_off"),
            "climate": ("set_hvac_mode", "set_temperature"),
        },
    )
    now = dt_util.utcnow()
    clock = [100.0]

    # 1) ModeGuardedAdapter: routine speed change when mode is already On does NOT register a
    #    bogus echo window on mode_select, so a physical mode button press latches hold immediately.
    tracker = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=15.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set("number.uis_echo", "4", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_echo_mode", "On", {"options": ["Off", "On", "VPD"]})
    uis = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_echo",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_echo",
        mode_select_entity_id="select.uis_echo_mode",
        override_tracker=tracker,
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker.async_start()
    try:
        hook_ids: list[str] = []
        res_spd = await uis.async_apply(
            ActuatorCommand("number.uis_echo", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
            now_utc=now,
            before_dispatch=lambda ctx: hook_ids.append(ctx.id),
        )
        assert res_spd.dispatched is True
        assert len(hook_ids) == 1
        assert [(c.domain, c.service) for c in calls] == [("number", "set_value")]
        assert calls[0].context.id == hook_ids[0]

        # Physical controller mode change (user_id=None) 1s later latches Manual Hold!
        clock[0] += 1.0
        hass.states.async_set("select.uis_echo_mode", "VPD", {"options": ["Off", "On", "VPD"]})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("number.uis_echo", now_utc=now) is True
        tracker.clear_hold()

        # When mode switches Off -> On, uncontextualized "On" echo is suppressed,
        # while a physical press to "VPD" still latches hold immediately.
        hass.states.async_set("select.uis_echo_mode", "Off", {"options": ["Off", "On", "VPD"]})
        await hass.async_block_till_done()
        tracker.clear_hold()
        calls.clear()
        await uis.async_apply(
            ActuatorCommand("number.uis_echo", ActuatorRole.EXHAUST_FAN, True, level_pct=70.0),
            now_utc=now,
        )
        clock[0] += 1.0
        hass.states.async_set("select.uis_echo_mode", "On", {"options": ["Off", "On", "VPD"]})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("number.uis_echo", now_utc=now) is False

        clock[0] += 1.0
        hass.states.async_set("select.uis_echo_mode", "VPD", {"options": ["Off", "On", "VPD"]})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("number.uis_echo", now_utc=now) is True
    finally:
        tracker.async_stop()

    # 2) SwitchedPowerAdapter: dimming while relay is already ON does NOT mask physical relay flip;
    #    cutting mains refreshes downstream echo window so power-down dimmer bounce does NOT hold.
    tracker2 = ManualOverrideTracker(
        hass,
        hold_minutes=30.0,
        echo_suppression_seconds=15.0,
        monotonic_fn=lambda: clock[0],
    )
    hass.states.async_set("switch.dim_echo_relay", "on")
    hass.states.async_set(
        "light.dim_echo_bar",
        "on",
        {"brightness": 200, "supported_color_modes": ["brightness"]},
    )
    inner_light = LightActuatorAdapter(
        hass,
        actuator_id="light.dim_echo_bar",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.dim_echo_bar",
        write_guard=_NO_GUARD,
    )
    sw_light = SwitchedPowerAdapter(
        hass,
        actuator_id="light.dim_echo_bar",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.dim_echo_relay",
        control_adapter=inner_light,
        override_tracker=tracker2,
        write_guard=_NO_GUARD,
        monotonic_fn=lambda: clock[0],
    )
    tracker2.async_start()
    try:
        calls.clear()
        dim_hooks: list[str] = []
        await sw_light.async_apply(
            ActuatorCommand("light.dim_echo_bar", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=now,
            before_dispatch=lambda ctx: dim_hooks.append(ctx.id),
        )
        assert len(dim_hooks) == 1
        assert [(c.domain, c.service) for c in calls] == [("light", "turn_on")]
        assert calls[0].context.id == dim_hooks[0]

        # Physical toggle of relay switch off (user_id=None) latches Manual Hold immediately!
        clock[0] += 1.0
        hass.states.async_set("switch.dim_echo_relay", "off")
        await hass.async_block_till_done()
        assert tracker2.is_on_hold("light.dim_echo_bar", now_utc=now) is True
        tracker2.clear_hold()

        # Re-energize, then turn OFF: power-down bounce on light inside echo window does NOT hold.
        hass.states.async_set("switch.dim_echo_relay", "on")
        await hass.async_block_till_done()
        tracker2.clear_hold()
        await sw_light.async_apply(
            ActuatorCommand("light.dim_echo_bar", ActuatorRole.GROW_LIGHT, False),
            now_utc=now,
        )
        clock[0] += 1.0
        hass.states.async_set(
            "light.dim_echo_bar",
            "on",
            {"brightness": 1, "supported_color_modes": ["brightness"]},
        )
        await hass.async_block_till_done()
        assert tracker2.is_on_hold("light.dim_echo_bar", now_utc=now) is False
    finally:
        tracker2.async_stop()

    # 3) Zero phantom before_dispatch when outer step is skipped and inner refuses without dispatch
    hass.states.async_set("switch.refuse_relay", "on")
    hass.states.async_set(
        "climate.heat_only",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.OFF, HVACMode.HEAT], "supported_features": 0},
    )
    sw_refuse = SwitchedPowerAdapter(
        hass,
        actuator_id="climate.heat_only",
        role=ActuatorRole.HEATER,
        power_switch_entity_id="switch.refuse_relay",
        control_adapter=ClimateActuatorAdapter(
            hass,
            actuator_id="climate.heat_only",
            role=ActuatorRole.HEATER,
            entity_id="climate.heat_only",
            write_guard=_NO_GUARD,
        ),
        write_guard=_NO_GUARD,
    )
    phantom_hooks: list[str] = []
    calls.clear()
    res_refuse = await sw_refuse.async_apply(
        ActuatorCommand("climate.heat_only", ActuatorRole.HEATER, True, preset_mode="cool"),
        now_utc=now,
        before_dispatch=lambda ctx: phantom_hooks.append(ctx.id),
    )
    assert res_refuse.dispatched is False
    assert res_refuse.reason == "unsupported_hvac_mode"
    assert phantom_hooks == []
    assert calls == []

    # 4) Message-less TimeoutError includes best-effort timeout duration (never empty "()")
    async def _raise_empty_timeout(_call: ServiceCall) -> None:
        raise TimeoutError

    hass.services.async_register("select", "select_option", _raise_empty_timeout)
    hass.services.async_register("light", "turn_off", _raise_empty_timeout)
    hass.states.async_set("number.uis_timeout_log", "6", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_timeout_mode", "On", {"options": ["Off", "On"]})
    uis_tlog = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_timeout_log",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_timeout_log",
        mode_select_entity_id="select.uis_timeout_mode",
        write_guard=_NO_GUARD,
    )
    composite_logger = "custom_components.kraut_control.adapters.composite"
    with caplog.at_level(logging.WARNING, logger=composite_logger):
        res_t1 = await uis_tlog.async_apply(
            ActuatorCommand("number.uis_timeout_log", ActuatorRole.EXHAUST_FAN, False),
            now_utc=now,
        )
        assert res_t1.dispatched is True
        res_t2 = await sw_light.async_apply(
            ActuatorCommand("light.dim_echo_bar", ActuatorRole.GROW_LIGHT, False),
            now_utc=now,
        )
        assert res_t2.dispatched is True
    composite_messages = [
        rec.getMessage() for rec in caplog.records if rec.name == composite_logger
    ]
    assert len(composite_messages) == 2
    assert all("(TimeoutError (3s))" in msg and "()" not in msg for msg in composite_messages)

    # 5) External asyncio.CancelledError propagates cleanly (never swallowed by best-effort steps)
    entered = asyncio.Event()
    never_done = asyncio.Event()

    async def _wait_until_cancelled(_call: ServiceCall) -> None:
        entered.set()
        await never_done.wait()

    hass.services.async_register("select", "select_option", _wait_until_cancelled)
    hass.services.async_register("light", "turn_off", _wait_until_cancelled)

    task_mg = asyncio.create_task(
        uis_tlog.async_apply(
            ActuatorCommand("number.uis_timeout_log", ActuatorRole.EXHAUST_FAN, False),
            now_utc=now,
        )
    )
    await entered.wait()
    task_mg.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task_mg

    entered.clear()
    hass.states.async_set("switch.dim_echo_relay", "on")
    hass.states.async_set(
        "light.dim_echo_bar",
        "on",
        {"brightness": 120, "supported_color_modes": ["brightness"]},
    )
    task_sw = asyncio.create_task(
        sw_light.async_apply(
            ActuatorCommand("light.dim_echo_bar", ActuatorRole.GROW_LIGHT, False),
            now_utc=now,
        )
    )
    await entered.wait()
    task_sw.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task_sw


async def test_composite_validation_nesting_timestamps_presets_and_normalization(
    hass: HomeAssistant,
) -> None:
    """Verify composite validation, nesting delegation, timestamps, presets, and normalization."""
    now = datetime(2026, 12, 24, 12, 0, tzinfo=UTC)
    earlier = now - timedelta(hours=2)

    # 1) Blank entity IDs raise ValueError; AcInfinityUisAdapter defaults actuator_id & sanitizes NaN
    with pytest.raises(ValueError, match="speed_number_entity_id"):
        AcInfinityUisAdapter(
            hass,
            role=ActuatorRole.EXHAUST_FAN,
            speed_number_entity_id="   ",
        )
    with pytest.raises(ValueError, match="power_switch_entity_id"):
        SwitchedPowerAdapter(
            hass,
            actuator_id="fan.blank_sw",
            role=ActuatorRole.EXHAUST_FAN,
            power_switch_entity_id="   ",
            control_adapter=FanActuatorAdapter(
                hass,
                actuator_id="fan.blank_sw",
                role=ActuatorRole.EXHAUST_FAN,
                entity_id="fan.blank_sw",
            ),
        )

    uis_defaults = AcInfinityUisAdapter(
        hass,
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="  number.uis_clean  ",
        mode_select_entity_id="   ",
        min_dim_percent=float("nan"),
        write_guard=_NO_GUARD,
    )
    assert uis_defaults.actuator_id == "number.uis_clean"
    assert uis_defaults.mode_entity_id is None
    assert isinstance(uis_defaults.control_adapter, NumberActuatorAdapter)
    assert uis_defaults.control_adapter._min_dim_percent == 0.0

    # 2) Self-referencing mode select dropped; duplicate & blank watched IDs deduplicated
    class _WeirdWatchedAdapter(HardwareAdapter):
        def __init__(self, last_changed: datetime | None) -> None:
            self._last_changed = last_changed
            super().__init__(
                hass,
                actuator_id="weird.dev",
                role=ActuatorRole.EXHAUST_FAN,
                write_guard=_NO_GUARD,
            )

        @property
        def watched_entity_ids(self) -> tuple[str, ...]:
            return ("", "  ", "fan.dup", "FAN.DUP")

        def _read_hardware_state(self) -> tuple[bool, float | None, datetime | None]:
            return True, 50.0, self._last_changed

        async def _async_dispatch_command(self, command: ActuatorCommand) -> AdapterWriteResult:
            return AdapterWriteResult(dispatched=True)

    weird_inner = _WeirdWatchedAdapter(last_changed=None)
    self_ref_guarded = ModeGuardedAdapter(
        hass,
        actuator_id="weird.dev",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=weird_inner,
        mode_select_entity_id="FAN.DUP",
        write_guard=_NO_GUARD,
    )
    assert self_ref_guarded.mode_entity_id is None
    assert self_ref_guarded.watched_entity_ids == ("fan.dup",)

    # _latest_timestamp handles first=None when mode_state / switch_state is live
    hass.states.async_set("select.weird_mode", "On", {"options": ["Off", "On"]})
    hass.states.async_set("switch.weird_relay", "on")
    guarded_none_ts = ModeGuardedAdapter(
        hass,
        actuator_id="weird.dev",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=weird_inner,
        mode_select_entity_id="select.weird_mode",
        write_guard=_NO_GUARD,
    )
    snap_mg_ts = guarded_none_ts.read_snapshot(now_utc=now)
    assert snap_mg_ts.is_on is True
    assert snap_mg_ts.last_changed_at is not None

    # 3) Preset mode and latest timestamp on ModeGuarded & SwitchedPower wrapping Climate
    hass.states.async_set("select.clim_mode", " Off ", {"options": ["off", "on", "Timer to On"]})
    hass.states.async_set("switch.clim_relay", "off")
    hass.states.async_set(
        "climate.wrapped_heat",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.OFF, HVACMode.HEAT], "temperature": 22.0},
    )
    inner_clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.wrapped_heat",
        role=ActuatorRole.HEATER,
        entity_id="climate.wrapped_heat",
        write_guard=_NO_GUARD,
    )
    mg_clim = ModeGuardedAdapter(
        hass,
        actuator_id="climate.wrapped_heat",
        role=ActuatorRole.HEATER,
        control_adapter=inner_clim,
        mode_select_entity_id="select.clim_mode",
        on_mode_option=" On ",
        off_mode_option=" Off ",
        write_guard=_NO_GUARD,
    )
    # Mode is Off -> preset_mode is None (not stale "heat") and hardware output reads OFF/0%
    snap_mg_off = mg_clim.read_snapshot(now_utc=now)
    assert snap_mg_off.is_on is False
    assert snap_mg_off.level_pct == pytest.approx(0.0)
    assert snap_mg_off.preset_mode is None
    # Mode is unavailable -> _read_hardware_state returns inner reading, converged is False
    hass.states.async_set("select.clim_mode", STATE_UNAVAILABLE)
    assert mg_clim.read_snapshot(now_utc=now).is_on is True
    assert (
        mg_clim.is_converged_with(
            ActuatorCommand("climate.wrapped_heat", ActuatorRole.HEATER, True)
        )
        is False
    )
    # Whitespace around conflicting mode still detected
    hass.states.async_set("select.clim_mode", "  Timer to On  ")
    assert mg_clim.has_controller_mode_conflict() is True
    # Mode On -> preset_mode returns "heat"
    hass.states.async_set("select.clim_mode", "on", {"options": ["off", "on", "Timer to On"]})
    assert mg_clim.read_snapshot(now_utc=now).preset_mode == HVACMode.HEAT
    mg_clim.sync_sibling_command(ActuatorCommand("climate.wrapped_heat", ActuatorRole.HEATER, True))
    assert inner_clim._last_applied_command is not None

    sw_clim = SwitchedPowerAdapter(
        hass,
        actuator_id="climate.wrapped_heat",
        role=ActuatorRole.HEATER,
        power_switch_entity_id="switch.clim_relay",
        control_adapter=inner_clim,
        write_guard=_NO_GUARD,
    )
    assert sw_clim.control_adapter is inner_clim
    assert sw_clim.power_switch_entity_id == "switch.clim_relay"
    # Relay OFF -> preset_mode is None
    assert sw_clim.read_snapshot(now_utc=now).preset_mode is None
    # Relay ON -> preset_mode is "heat" and timestamp picks the newer of inner vs relay
    hass.states.async_set("switch.clim_relay", "on")
    assert sw_clim.read_snapshot(now_utc=now).preset_mode == HVACMode.HEAT
    inner_state = hass.states.get("climate.wrapped_heat")
    sw_state = hass.states.get("switch.clim_relay")
    assert inner_state is not None and sw_state is not None
    object.__setattr__(inner_state, "last_changed", earlier)
    object.__setattr__(sw_state, "last_changed", now)
    assert sw_clim.read_snapshot(now_utc=now).last_changed_at == now
    sw_clim.sync_sibling_command(
        ActuatorCommand("climate.wrapped_heat", ActuatorRole.HEATER, False)
    )
    assert inner_clim._last_applied_command == ActuatorCommand(
        "climate.wrapped_heat", ActuatorRole.HEATER, False
    )

    # 4) Deep nesting: ModeGuardedAdapter -> SwitchedPowerAdapter -> ModeGuardedAdapter -> leaf
    tracker_deep = ManualOverrideTracker(hass)
    leaf = FanActuatorAdapter(
        hass,
        actuator_id="fan.deep_leaf",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.deep_leaf",
        write_guard=_NO_GUARD,
    )
    inner_mg = ModeGuardedAdapter(
        hass,
        actuator_id="fan.deep_leaf",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=leaf,
        mode_select_entity_id="select.deep_mode",
        write_guard=_NO_GUARD,
    )
    mid_sw = SwitchedPowerAdapter(
        hass,
        actuator_id="fan.deep_leaf",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.deep_relay",
        control_adapter=inner_mg,
        write_guard=_NO_GUARD,
    )
    outer_mg = ModeGuardedAdapter(
        hass,
        actuator_id="fan.deep_leaf",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=mid_sw,
        mode_select_entity_id=None,
        override_tracker=tracker_deep,
        write_guard=_NO_GUARD,
    )
    assert outer_mg.power_switch_entity_id == "switch.deep_relay"
    assert outer_mg.mode_entity_id == "select.deep_mode"
    assert outer_mg.override_tracker is tracker_deep
    assert leaf.override_tracker is tracker_deep
    assert inner_mg.override_tracker is tracker_deep
    assert mid_sw.override_tracker is tracker_deep

    # Explicit bind_override_tracker propagates across arbitrarily nested composites and clears cleanly.
    other_tracker = ManualOverrideTracker(hass)
    outer_mg.bind_override_tracker(other_tracker)
    assert outer_mg.override_tracker is other_tracker
    assert mid_sw.override_tracker is other_tracker
    assert inner_mg.override_tracker is other_tracker
    assert leaf.override_tracker is other_tracker
    outer_mg.bind_override_tracker(None)
    assert outer_mg.override_tracker is None
    assert mid_sw.override_tracker is None
    assert inner_mg.override_tracker is None
    assert leaf.override_tracker is None

    # composite.py does not re-export RoomVentilationAdapter / RoomVentilationSnapshot.
    assert not hasattr(adapters_composite, "RoomVentilationAdapter")
    assert not hasattr(adapters_composite, "RoomVentilationSnapshot")

    hass.states.async_set("select.deep_mode", "Schedule")
    assert outer_mg.has_controller_mode_conflict() is True


async def test_composite_p0_cutoff_bypasses_autonomous_mode_conflict_while_p0_on_stays_blocked(
    hass: HomeAssistant,
) -> None:
    """P0 OFF safety cutoffs force shutdown despite autonomous UIS mode; P0 ON stays blocked."""
    calls = register_recording_services(
        hass,
        {
            "number": ("set_value",),
            "select": ("select_option",),
            "switch": ("turn_on", "turn_off"),
        },
    )
    now = datetime(2026, 12, 24, 15, 0, tzinfo=UTC)

    # 1) ModeGuardedAdapter / AcInfinityUisAdapter in autonomous VPD mode
    hass.states.async_set("number.p0_uis_port", "7", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("select.p0_uis_port_mode", "VPD", {"options": ["Off", "On", "VPD"]})
    uis = AcInfinityUisAdapter(
        hass,
        actuator_id="number.p0_uis_port",
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="number.p0_uis_port",
        mode_select_entity_id="select.p0_uis_port_mode",
        write_guard=_NO_GUARD,
    )

    p0_on = ActuatorCommand(
        "number.p0_uis_port",
        ActuatorRole.GROW_LIGHT,
        True,
        level_pct=100.0,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_override_on",
    )
    res_on = await uis.async_apply(p0_on, now_utc=now)
    assert res_on.dispatched is False
    assert res_on.mode_conflict is True
    assert res_on.reason == "ac_infinity_autonomous_mode_conflict"
    assert calls == []

    p0_off = ActuatorCommand(
        "number.p0_uis_port",
        ActuatorRole.GROW_LIGHT,
        False,
        level_pct=0.0,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    res_off = await uis.async_apply(p0_off, now_utc=now)
    assert res_off.dispatched is True
    assert res_off.mode_conflict is False
    assert [(c.domain, c.service, dict(c.data)) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.p0_uis_port_mode", "option": "Off"}),
        ("number", "set_value", {"entity_id": "number.p0_uis_port", "value": 0}),
    ]

    # 2) SwitchedPowerAdapter wrapping AcInfinityUisAdapter in autonomous Auto mode
    calls.clear()
    hass.states.async_set("switch.p0_uis_relay", "on")
    hass.states.async_set("select.p0_uis_port_mode", "Auto", {"options": ["Off", "On", "Auto"]})
    hass.states.async_set("number.p0_uis_port", "6", {"min": 0, "max": 10, "step": 1})
    switched_uis = SwitchedPowerAdapter(
        hass,
        actuator_id="number.p0_uis_port",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.p0_uis_relay",
        control_adapter=uis,
        write_guard=_NO_GUARD,
    )

    res_sw_on = await switched_uis.async_apply(p0_on, now_utc=now)
    assert res_sw_on.dispatched is False
    assert res_sw_on.mode_conflict is True
    assert res_sw_on.reason == "ac_infinity_autonomous_mode_conflict"
    assert calls == []

    res_sw_off = await switched_uis.async_apply(p0_off, now_utc=now)
    assert res_sw_off.dispatched is True
    assert res_sw_off.mode_conflict is False
    assert [(c.domain, c.service, dict(c.data)) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.p0_uis_port_mode", "option": "Off"}),
        ("number", "set_value", {"entity_id": "number.p0_uis_port", "value": 0}),
        ("switch", "turn_off", {"entity_id": "switch.p0_uis_relay"}),
    ]


async def test_mode_guarded_without_mode_select_inner_unavailable_and_ui_capability(
    hass: HomeAssistant,
) -> None:
    """Verify mode-less ModeGuardedAdapter pass-through, unavailable inner state, and UI capability."""
    calls = register_recording_services(
        hass,
        {
            "climate": ("set_hvac_mode", "set_temperature"),
            "number": ("set_value",),
            "switch": ("turn_on", "turn_off"),
        },
    )
    now = datetime(2026, 12, 24, 16, 0, tzinfo=UTC)

    # 1) Inner entity unavailable on ModeGuardedAdapter -> snapshot honestly reads OFF/None/None
    hass.states.async_set("select.unavail_mode", "On", {"options": ["Off", "On"]})
    hass.states.async_set("number.unavail_speed", STATE_UNAVAILABLE)
    uis_unavail = AcInfinityUisAdapter(
        hass,
        actuator_id="number.unavail_speed",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.unavail_speed",
        mode_select_entity_id="select.unavail_mode",
        write_guard=_NO_GUARD,
    )
    snap_unavail = uis_unavail.read_snapshot(now_utc=now)
    assert snap_unavail.is_on is False
    assert snap_unavail.level_pct is None
    assert snap_unavail.last_changed_at is None
    assert uis_unavail.ui_capability_kind() == "variable"

    # 2) ModeGuardedAdapter with mode_select_entity_id=None passes through state, preset,
    #    convergence, and ON/OFF dispatch directly to the inner adapter without select calls.
    hass.states.async_set(
        "climate.modeless_heater",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "temperature": 23.0,
        },
    )
    inner_heater = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.modeless_heater",
        role=ActuatorRole.HEATER,
        entity_id="climate.modeless_heater",
        write_guard=_NO_GUARD,
    )
    modeless = ModeGuardedAdapter(
        hass,
        actuator_id="climate.modeless_heater",
        role=ActuatorRole.HEATER,
        control_adapter=inner_heater,
        mode_select_entity_id=None,
        write_guard=_NO_GUARD,
    )
    snap_on = modeless.read_snapshot(now_utc=now)
    assert snap_on.is_on is True
    assert snap_on.preset_mode == HVACMode.HEAT
    assert snap_on.last_changed_at is not None
    assert modeless.ui_capability_kind() == "temperature"

    heat_cmd = ActuatorCommand("climate.modeless_heater", ActuatorRole.HEATER, True)
    off_cmd = ActuatorCommand("climate.modeless_heater", ActuatorRole.HEATER, False)
    assert modeless.is_converged_with(heat_cmd) is True
    assert modeless.is_converged_with(off_cmd) is False
    assert (await modeless.async_apply(heat_cmd, now_utc=now)).coalesced is True
    assert calls == []

    res_off = await modeless.async_apply(off_cmd, now_utc=now)
    assert res_off.dispatched is True
    assert [(c.domain, c.service, dict(c.data)) for c in calls] == [
        ("climate", "set_hvac_mode", {"entity_id": "climate.modeless_heater", "hvac_mode": "off"})
    ]

    # 3) SwitchedPowerAdapter delegates ui_capability_kind() to its inner control adapter
    binary_inner = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.binary_ctrl",
        role=ActuatorRole.HEATER,
        entity_id="switch.binary_ctrl",
        write_guard=_NO_GUARD,
    )
    sw_binary = SwitchedPowerAdapter(
        hass,
        actuator_id="switch.binary_ctrl",
        role=ActuatorRole.HEATER,
        power_switch_entity_id="switch.upstream_mains",
        control_adapter=binary_inner,
        write_guard=_NO_GUARD,
    )
    assert sw_binary.ui_capability_kind() == "binary"
    sw_temp = SwitchedPowerAdapter(
        hass,
        actuator_id="climate.modeless_heater",
        role=ActuatorRole.HEATER,
        power_switch_entity_id="switch.upstream_mains",
        control_adapter=modeless,
        write_guard=_NO_GUARD,
    )
    assert sw_temp.ui_capability_kind() == "temperature"


async def test_switched_power_offline_plug_p0_convergence_and_requires_p0_cutoff(
    hass: HomeAssistant,
) -> None:
    """Verify offline-plug inner detection, P0 convergence on live UIS, and requires_p0_cutoff."""
    from custom_components.kraut_control.adapters.entities import CoverActuatorAdapter

    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "light": ("turn_on", "turn_off"),
            "select": ("select_option",),
            "number": ("set_value",),
        },
    )
    now = datetime(2026, 12, 24, 18, 0, tzinfo=UTC)

    # 1) Offline smart plug with inner light ON still reports is_on=True so dark-period
    #    light-leak alarms & P0 guards are not blinded by an unavailable plug.
    hass.states.async_set("switch.offline_plug", STATE_UNAVAILABLE)
    hass.states.async_set(
        "light.inner_led",
        "on",
        {"brightness": 128, "supported_color_modes": ["brightness"]},
    )
    inner_light = LightActuatorAdapter(
        hass,
        actuator_id="light.inner_led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.inner_led",
        write_guard=_NO_GUARD,
    )
    sw_light = SwitchedPowerAdapter(
        hass,
        actuator_id="light.inner_led",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.offline_plug",
        control_adapter=inner_light,
        write_guard=_NO_GUARD,
    )
    snap_leak = sw_light.read_snapshot(now_utc=now)
    assert snap_leak.is_on is True
    assert snap_leak.level_pct == pytest.approx(50.2, abs=0.2)
    assert sw_light.requires_p0_cutoff() is True

    # When inner light is OFF and plug is offline, snapshot stays (False, None).
    hass.states.async_set("light.inner_led", "off")
    snap_off = sw_light.read_snapshot(now_utc=now)
    assert snap_off.is_on is False
    assert snap_off.level_pct is None

    # Backing smart plug flipped ON while inner light is OFF still requires P0 cutoff!
    hass.states.async_set("switch.offline_plug", "on")
    assert sw_light.read_snapshot(now_utc=now).is_on is False
    assert sw_light.requires_p0_cutoff() is True

    # 2) SwitchedPowerAdapter wrapping AcInfinityUisAdapter: P0 OFF must NOT short-circuit when
    #    relay is off while UIS controller is live in Auto with speed=0; must dispatch Off!
    hass.states.async_set("switch.uis_plug", "off")
    hass.states.async_set("select.uis_mode", "Auto", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("number.uis_speed", "0", {"min": 0, "max": 10, "step": 1})
    uis = AcInfinityUisAdapter(
        hass,
        actuator_id="number.uis_speed",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_speed",
        mode_select_entity_id="select.uis_mode",
        write_guard=_NO_GUARD,
    )
    sw_uis = SwitchedPowerAdapter(
        hass,
        actuator_id="number.uis_speed",
        role=ActuatorRole.EXHAUST_FAN,
        power_switch_entity_id="switch.uis_plug",
        control_adapter=uis,
        write_guard=_NO_GUARD,
    )
    p0_off = ActuatorCommand(
        "number.uis_speed",
        ActuatorRole.EXHAUST_FAN,
        False,
        level_pct=0.0,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_fire_shutdown",
        allow_full_off=True,
    )
    routine_off = ActuatorCommand(
        "number.uis_speed",
        ActuatorRole.EXHAUST_FAN,
        False,
        level_pct=0.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    assert sw_uis.is_converged_with(routine_off) is True
    assert sw_uis.is_converged_with(p0_off) is False
    assert sw_uis.requires_p0_cutoff() is True

    calls.clear()
    res_p0 = await sw_uis.async_apply(p0_off, now_utc=now)
    assert res_p0.dispatched is True
    assert [(c.domain, c.service, dict(c.data)) for c in calls] == [
        ("select", "select_option", {"entity_id": "select.uis_mode", "option": "Off"}),
        ("number", "set_value", {"entity_id": "number.uis_speed", "value": 0}),
        ("switch", "turn_off", {"entity_id": "switch.uis_plug"}),
    ]

    # Once UIS mode is Off and speed is 0, P0 OFF converges cleanly.
    hass.states.async_set("select.uis_mode", "Off", {"options": ["Off", "On", "Auto", "VPD"]})
    assert sw_uis.is_converged_with(p0_off) is True
    assert sw_uis.requires_p0_cutoff() is False

    # When relay is OFF and all inner UIS entities are unpowered/unavailable, P0 OFF converges.
    hass.states.async_set("select.uis_mode", STATE_UNAVAILABLE)
    hass.states.async_set("number.uis_speed", STATE_UNAVAILABLE)
    assert sw_uis.is_converged_with(p0_off) is True
    assert sw_uis.requires_p0_cutoff() is False

    # Mode-less ModeGuardedAdapter delegates off_mode_option to inner UIS, and unavailable mode
    # select on SwitchedPowerAdapter returns False from _mode_entity_requires_off().
    modeless_wrapper = ModeGuardedAdapter(
        hass,
        actuator_id="number.uis_speed",
        role=ActuatorRole.EXHAUST_FAN,
        control_adapter=uis,
        mode_select_entity_id=None,
        off_mode_option="Standby",
        write_guard=_NO_GUARD,
    )
    assert modeless_wrapper.off_mode_option == "Off"
    assert sw_uis._mode_entity_requires_off() is False

    # Routine OFF with relay ON, mode=On, and speed=0 still switches UIS mode to Off before relay.
    calls.clear()
    hass.states.async_set("switch.uis_plug", "on")
    hass.states.async_set("select.uis_mode", "On", {"options": ["Off", "On", "Auto", "VPD"]})
    hass.states.async_set("number.uis_speed", "0", {"min": 0, "max": 10, "step": 1})
    res_routine = await sw_uis.async_apply(routine_off, now_utc=now)
    assert res_routine.dispatched is True
    assert ("select", "select_option", {"entity_id": "select.uis_mode", "option": "Off"}) in [
        (c.domain, c.service, dict(c.data)) for c in calls
    ]

    # 3) Meltem KWL select: "off" is converged with P0, while "inactive" requires P0 cutoff!
    hass.states.async_set(
        "select.meltem_p0",
        "off",
        {"options": ["inactive", "off", "low", "medium", "high", "intensive"]},
    )
    meltem = RoomVentilationAdapter(
        hass,
        actuator_id="select.meltem_p0",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_p0",
        write_guard=_NO_GUARD,
    )
    assert meltem.requires_p0_cutoff() is False
    hass.states.async_set(
        "select.meltem_p0",
        "inactive",
        {"options": ["inactive", "off", "low", "medium", "high", "intensive"]},
    )
    assert meltem.read_snapshot(now_utc=now).is_on is False
    assert meltem.requires_p0_cutoff() is True

    # 4) Shading covers never trigger P0 cutoff, and fully unavailable actuators do not loop.
    hass.states.async_set("cover.room_blind", "closed", {"current_position": 0})
    cover = CoverActuatorAdapter(
        hass,
        actuator_id="cover.room_blind",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.room_blind",
        write_guard=_NO_GUARD,
    )
    assert cover.requires_p0_cutoff() is False
    hass.states.async_set("select.meltem_p0", STATE_UNAVAILABLE)
    assert meltem.requires_p0_cutoff() is False
