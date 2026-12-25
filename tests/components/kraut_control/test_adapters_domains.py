"""Tests for grace/override trackers, adapter factory, and standard entity-domain adapters."""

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
    CONF_DEVICE_BINDINGS,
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

from ._helpers import register_recording_services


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

    # Stopping before EVENT_HOMEASSISTANT_STARTED fires unsubscribes cleanly
    hass.set_state(CoreState.not_running)
    grace2 = StartupGraceTracker(hass, grace_seconds=30.0, monotonic_fn=lambda: clock[0])
    grace2.async_start()
    grace2.async_stop()
    assert grace2.in_grace_period() is True
    hass.set_state(CoreState.running)


async def test_manual_override_tracker_context_noise_and_echo_filtering(
    hass: HomeAssistant,
) -> None:
    """External edits trigger Manual Hold; own calls, echoes, and power noise do not."""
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
    calls = register_recording_services(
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


@pytest.mark.parametrize(
    ("requested_pct", "min_dim", "expected_pct"),
    [
        (None, 12.0, 100.0),
        (0.0, 12.0, 0.0),
        (4.0, 12.0, 12.0),
    ],
)
def test_apply_min_dim_floor_bounds(
    requested_pct: float | None, min_dim: float, expected_pct: float
) -> None:
    """Verify minimum dimming floor clamps low non-zero requests while preserving 0% and None."""
    assert apply_min_dim_floor(requested_pct, min_dim_percent=min_dim) == expected_pct


@pytest.mark.parametrize(
    (
        "adapter_cls",
        "entity_id",
        "role",
        "init_kwargs",
        "steps",
    ),
    [
        pytest.param(
            SwitchActuatorAdapter,
            "switch.plug",
            ActuatorRole.HEATER,
            {},
            [
                ("off", {}, True, None, None, "turn_on", {}, None, None),
            ],
            id="switch",
        ),
        pytest.param(
            FanActuatorAdapter,
            "fan.clip",
            ActuatorRole.CIRCULATION_FAN,
            {},
            [
                (
                    "off",
                    {"supported_features": int(FanEntityFeature.PRESET_MODE)},
                    True,
                    None,
                    "breeze",
                    "set_preset_mode",
                    {},
                    None,
                    None,
                ),
                ("off", {"supported_features": 0}, True, None, None, "turn_on", {}, None, None),
                ("on", {"supported_features": 0}, False, None, None, "turn_off", {}, None, None),
            ],
            id="fan",
        ),
        pytest.param(
            LightActuatorAdapter,
            "light.led",
            ActuatorRole.GROW_LIGHT,
            {"min_dim_percent": 12.0},
            [
                (
                    "off",
                    {"supported_color_modes": ["brightness"]},
                    True,
                    4.0,
                    None,
                    "turn_on",
                    {"brightness_pct": 12},
                    None,
                    None,
                ),
                (
                    "on",
                    {"brightness": 128, "supported_color_modes": ["brightness"]},
                    False,
                    None,
                    None,
                    "turn_off",
                    {},
                    50.2,
                    None,
                ),
            ],
            id="light",
        ),
        pytest.param(
            NumberActuatorAdapter,
            "number.pwm",
            ActuatorRole.GROW_LIGHT,
            {"min_dim_percent": 10.0},
            [
                (
                    "0.0",
                    {"min": 0.0, "max": 10.0, "step": 0.5},
                    True,
                    5.0,
                    None,
                    "set_value",
                    {"value": 1.0},
                    None,
                    None,
                ),
                (
                    "5.0",
                    {"min": 0.0, "max": 10.0, "step": 0.5},
                    False,
                    None,
                    None,
                    "set_value",
                    {"value": 0.0},
                    50.0,
                    None,
                ),
            ],
            id="number",
        ),
        pytest.param(
            SelectActuatorAdapter,
            "select.vent",
            ActuatorRole.ROOM_VENTILATION,
            {},
            [
                (
                    "inactive",
                    {},
                    True,
                    60.0,
                    None,
                    "select_option",
                    {"option": "medium"},
                    None,
                    None,
                ),
                (
                    "medium",
                    {},
                    False,
                    None,
                    None,
                    "select_option",
                    {"option": "inactive"},
                    None,
                    True,
                ),
            ],
            id="select",
        ),
        pytest.param(
            HumidifierActuatorAdapter,
            "humidifier.mist",
            ActuatorRole.HUMIDIFIER,
            {},
            [
                (
                    "off",
                    {"supported_features": int(HumidifierEntityFeature.MODES)},
                    True,
                    58.0,
                    "normal",
                    "set_mode",
                    {},
                    None,
                    None,
                ),
                ("on", {"humidity": 58}, False, None, None, "turn_off", {}, None, None),
            ],
            id="humidifier",
        ),
        pytest.param(
            ClimateActuatorAdapter,
            "climate.ac",
            ActuatorRole.COOLER,
            {},
            [
                (
                    HVACMode.OFF,
                    {},
                    True,
                    21.5,
                    None,
                    "set_temperature",
                    {"temperature": 21.5},
                    None,
                    None,
                ),
                (
                    HVACMode.COOL,
                    {"temperature": 21.5},
                    False,
                    None,
                    None,
                    "set_hvac_mode",
                    {"hvac_mode": HVACMode.OFF},
                    None,
                    None,
                ),
            ],
            id="climate",
        ),
        pytest.param(
            ValveActuatorAdapter,
            "valve.zone1",
            ActuatorRole.IRRIGATION_VALVE,
            {},
            [
                (
                    "closed",
                    {"supported_features": int(ValveEntityFeature.SET_POSITION)},
                    True,
                    80.0,
                    None,
                    "set_valve_position",
                    {},
                    None,
                    None,
                ),
                (
                    "closed",
                    {"supported_features": 0},
                    True,
                    None,
                    None,
                    "open_valve",
                    {},
                    None,
                    None,
                ),
                (
                    "open",
                    {"supported_features": 0},
                    False,
                    None,
                    None,
                    "close_valve",
                    {},
                    None,
                    None,
                ),
            ],
            id="valve",
        ),
        pytest.param(
            CoverActuatorAdapter,
            "cover.blinds",
            ActuatorRole.SHADING_COVER,
            {},
            [
                (
                    "open",
                    {
                        "current_position": 100,
                        "supported_features": int(CoverEntityFeature.SET_POSITION),
                    },
                    True,
                    75.0,
                    None,
                    "set_cover_position",
                    {"position": 25},
                    None,
                    None,
                ),
                (
                    "open",
                    {"supported_features": 0},
                    True,
                    None,
                    None,
                    "close_cover",
                    {},
                    None,
                    None,
                ),
                (
                    "closed",
                    {"supported_features": 0},
                    False,
                    None,
                    None,
                    "open_cover",
                    {},
                    None,
                    None,
                ),
            ],
            id="cover",
        ),
    ],
)
async def test_standard_domain_adapter_dispatch_and_readback(
    hass: HomeAssistant,
    adapter_cls: type[Any],
    entity_id: str,
    role: ActuatorRole,
    init_kwargs: dict[str, Any],
    steps: list[tuple[Any, ...]],
) -> None:
    """Exercise all nine standard entity domain adapters across turn-on, dimming/mode, readback, & off."""
    calls = register_recording_services(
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
    adapter = adapter_cls(
        hass,
        actuator_id=entity_id,
        role=role,
        entity_id=entity_id,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
        **init_kwargs,
    )

    for (
        state_val,
        attrs,
        turn_on,
        level_pct,
        preset_mode,
        expected_service,
        expected_data,
        expected_read_level,
        expected_read_on,
    ) in steps:
        hass.states.async_set(entity_id, state_val, attrs)
        snap = adapter.read_snapshot(now_utc=now)
        if expected_read_level is not None:
            assert snap.level_pct == pytest.approx(expected_read_level)
        if expected_read_on is not None:
            assert snap.is_on is expected_read_on
        await adapter.async_apply(
            ActuatorCommand(entity_id, role, turn_on, level_pct=level_pct, preset_mode=preset_mode),
            now_utc=now,
        )
        assert calls[-1].service == expected_service
        for key, expected_val in expected_data.items():
            if isinstance(expected_val, float):
                assert calls[-1].data[key] == pytest.approx(expected_val)
            else:
                assert calls[-1].data[key] == expected_val
        if adapter_cls is ClimateActuatorAdapter and turn_on:
            assert calls[-2].data["hvac_mode"] == "cool"


@pytest.mark.parametrize(
    ("entity_id", "expected_cls"),
    [
        ("light.l", LightActuatorAdapter),
        ("fan.f", FanActuatorAdapter),
        ("switch.s", SwitchActuatorAdapter),
        ("number.n", NumberActuatorAdapter),
        ("select.sel", SelectActuatorAdapter),
        ("humidifier.h", HumidifierActuatorAdapter),
        ("climate.c", ClimateActuatorAdapter),
        ("valve.v", ValveActuatorAdapter),
        ("cover.cov", CoverActuatorAdapter),
    ],
)
def test_adapter_factory_routes_every_supported_domain(
    hass: HomeAssistant, entity_id: str, expected_cls: type[Any]
) -> None:
    """Verify domain factory routes every supported entity domain to its concrete adapter."""
    inst = create_entity_adapter(hass, entity_id=entity_id, role=ActuatorRole.HEATER)
    assert isinstance(inst, expected_cls)


def test_adapter_factory_all_domains_and_tent_builder(hass: HomeAssistant) -> None:
    """Verify unsupported domain guard and tent adapter builder."""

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
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "light.sanlight"},
                {
                    "role": "exhaust_fan",
                    "control": "number.uis_speed",
                    "mode_select": "select.uis_mode",
                    "power_sensor": "sensor.uis_w",
                },
                {"role": "circulation_fan", "control": "fan.clip_upper"},
                {"role": "circulation_fan", "control": "fan.clip_lower"},
                {
                    "role": "humidifier",
                    "control": "humidifier.tent",
                    "power_sensor": "sensor.hum_w",
                },
                {
                    "role": "dehumidifier",
                    "control": "switch.dehum",
                    "power_sensor": "sensor.dehum_w",
                },
                {"role": "heater", "control": "climate.heater"},
                {"role": "cooler", "control": "climate.ac"},
            ]
        },
        options={
            CONF_POWER_SENSOR: "sensor.light_w",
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
        data={CONF_DEVICE_BINDINGS: [{"role": "exhaust_fan", "control": "fan.inline"}]},
        options={},
        override_tracker=empty_tracker,
    )
    assert isinstance(built_std["fan.inline"], FanActuatorAdapter)


async def test_standard_adapters_unavailable_fallbacks_and_edge_branches(
    hass: HomeAssistant,
) -> None:
    """Verify offline state handling, preset convergence, and standard adapter edge branches."""
    calls = register_recording_services(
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


async def test_composite_adapters_uis_and_room_ventilation_edge_branches(
    hass: HomeAssistant,
) -> None:
    """Verify UIS standalone/conflict and RoomVentilationAdapter select/fan edge branches."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "number": ("set_value",),
            "select": ("select_option",),
        },
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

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

    # UIS reports conflict in VPD mode and clears conflict when mode entity is unavailable
    hass.states.async_set("number.uis_takeover", "0", {"max": 10})
    hass.states.async_set("select.uis_takeover_mode", "VPD")
    uis_conflict = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_takeover",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_takeover",
        mode_select_entity_id="select.uis_takeover_mode",
        write_guard=no_guard,
    )
    res_conflict = await uis_conflict.async_apply(
        ActuatorCommand("uis_takeover", ActuatorRole.EXHAUST_FAN, True, level_pct=30.0),
        now_utc=now,
    )
    assert res_conflict.dispatched is False
    assert res_conflict.mode_conflict is True
    hass.states.async_set("select.uis_takeover_mode", "unavailable")
    assert uis_conflict.has_controller_mode_conflict() is False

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

    # Single fan with PRESET_MODE restore and standby baseline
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


async def test_supported_features_non_int_safety_and_cold_boot_registry_fallback(
    hass: HomeAssistant,
) -> None:
    """Non-int supported_features never crash adapters, and cold-boot light/fan use entity registry."""
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.entity_state import supported_features

    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "light": ("turn_on", "turn_off"),
            "climate": ("set_hvac_mode", "set_temperature"),
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    now = datetime(2026, 12, 21, 15, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Non-int supported_features (None, "abc", True, 3.5) resolve safely to 0 across adapters
    assert supported_features(None) == 0
    for bad_feat in (None, "abc", True, 3.5):
        hass.states.async_set("fan.bad_feat", "off", {"supported_features": bad_feat})
        assert supported_features(hass.states.get("fan.bad_feat")) == 0
        fan_ad = FanActuatorAdapter(
            hass,
            actuator_id="fan.bad_feat",
            role=ActuatorRole.EXHAUST_FAN,
            entity_id="fan.bad_feat",
            write_guard=no_guard,
        )
        assert (
            await fan_ad.async_apply(
                ActuatorCommand("fan.bad_feat", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
                now_utc=now,
            )
        ).dispatched is True

        hass.states.async_set(
            "climate.bad_feat",
            HVACMode.OFF,
            {"hvac_modes": [HVACMode.OFF, HVACMode.HEAT], "supported_features": bad_feat},
        )
        clim_ad = ClimateActuatorAdapter(
            hass,
            actuator_id="climate.bad_feat",
            role=ActuatorRole.HEATER,
            entity_id="climate.bad_feat",
            write_guard=no_guard,
        )
        assert (
            await clim_ad.async_apply(
                ActuatorCommand("climate.bad_feat", ActuatorRole.HEATER, True, level_pct=22.0),
                now_utc=now,
            )
        ).dispatched is True

        rv_ad = RoomVentilationAdapter(
            hass,
            actuator_id="fan.bad_feat",
            role=ActuatorRole.ROOM_VENTILATION,
            primary_entity_id="fan.bad_feat",
            write_guard=no_guard,
        )
        assert (
            await rv_ad.async_apply(
                ActuatorCommand(
                    "fan.bad_feat", ActuatorRole.ROOM_VENTILATION, True, level_pct=60.0
                ),
                now_utc=now,
            )
        ).dispatched is True
        assert await rv_ad.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is True

    # 2) Cold-boot entity-registry fallback when live state is None
    ent_reg = er.async_get(hass)
    ext = MockConfigEntry(domain="esphome", title="Cold Boot")
    ext.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "light",
        "esphome",
        "cold_led_uid",
        suggested_object_id="cold_led",
        config_entry=ext,
        capabilities={"supported_color_modes": ["brightness"]},
    )
    ent_reg.async_get_or_create(
        "fan",
        "esphome",
        "cold_fan_uid",
        suggested_object_id="cold_fan",
        config_entry=ext,
        supported_features=int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
    )

    assert hass.states.get("light.cold_led") is None
    assert hass.states.get("fan.cold_fan") is None

    cold_light = LightActuatorAdapter(
        hass,
        actuator_id="light.cold_led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.cold_led",
        min_dim_percent=10.0,
        write_guard=no_guard,
    )
    calls.clear()
    res_l = await cold_light.async_apply(
        ActuatorCommand("light.cold_led", ActuatorRole.GROW_LIGHT, True, level_pct=40.0),
        now_utc=now,
    )
    assert res_l.dispatched is True
    assert calls[-1].data == {"entity_id": "light.cold_led", "brightness_pct": 40}

    cold_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.cold_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.cold_fan",
        write_guard=no_guard,
    )
    calls.clear()
    res_f = await cold_fan.async_apply(
        ActuatorCommand("fan.cold_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=55.0),
        now_utc=now,
    )
    assert res_f.dispatched is True
    assert calls[-1].service == "set_percentage"
    assert calls[-1].data == {"entity_id": "fan.cold_fan", "percentage": 55}
