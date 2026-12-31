"""Tests for grace/override trackers, adapter factory, and standard entity-domain adapters."""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from typing import Final

import pytest
from homeassistant.components.climate import HVACMode
from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.humidifier import HumidifierEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import Context, CoreState, HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HardwareAdapter,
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
from custom_components.kraut_control.entity_state import supported_features

from ._helpers import register_recording_services

_STANDARD_DOMAIN_SERVICES: Final[dict[str, tuple[str, ...]]] = {
    "switch": ("turn_on", "turn_off"),
    "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
    "light": ("turn_on", "turn_off"),
    "number": ("set_value",),
    "select": ("select_option",),
    "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
    "climate": ("set_hvac_mode", "set_temperature"),
    "valve": ("open_valve", "close_valve", "set_valve_position"),
    "cover": ("open_cover", "close_cover", "set_cover_position"),
}


@dataclass(frozen=True, slots=True)
class _DispatchStep:
    """Single readback-and-dispatch verification step for a standard entity adapter."""

    state: str
    turn_on: bool
    expected_service: str
    attrs: Mapping[str, object] = field(default_factory=dict)
    level_pct: float | None = None
    preset_mode: str | None = None
    expected_data: Mapping[str, object] = field(default_factory=dict)
    expected_read_level: float | None = None
    expected_read_on: bool | None = None
    expected_preceding_hvac_mode: str | None = None


@dataclass(frozen=True, slots=True)
class _DomainAdapterCase:
    """Typed parametrized case exercising one standard entity-domain adapter."""

    entity_id: str
    role: ActuatorRole
    build_adapter: Callable[[HomeAssistant], HardwareAdapter]
    steps: tuple[_DispatchStep, ...]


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
    hold_until = tracker.hold_until("fan.exhaust")
    assert hold_until is not None
    assert tracker.is_on_hold("fan.exhaust", now_utc=hold_until + timedelta(seconds=1)) is False

    # 6) Unsolicited external change after echo window also activates hold; clear_hold resets
    clock[0] = 100.0
    hass.states.async_set("fan.exhaust", "off", {"percentage": 0})
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is True
    tracker.clear_hold()
    assert tracker.is_on_hold("fan.exhaust") is False

    # 7) Ring-buffer eviction (> 256 contexts) drops the oldest ID while keeping the newest
    evicted_ctx = tracker.create_command_context()
    latest_ctx = evicted_ctx
    for _ in range(256):
        latest_ctx = tracker.create_command_context()
    hass.states.async_set("fan.exhaust", "on", {"percentage": 70}, context=latest_ctx)
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False
    hass.states.async_set("fan.exhaust", "on", {"percentage": 75}, context=evicted_ctx)
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is True
    tracker.clear_hold()

    # 8) Disabled hold (0 min) suppresses new manual holds
    tracker.set_hold_minutes(0.0)
    hass.states.async_set("fan.exhaust", "on", {"percentage": 80}, context=user_ctx)
    await hass.async_block_till_done()
    assert tracker.is_on_hold("fan.exhaust") is False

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
    assert calls[-1].data["percentage"] == 100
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
        (float("nan"), 12.0, 100.0),
        (float("inf"), 12.0, 100.0),
        (float("-inf"), 12.0, 100.0),
        (0.0, 12.0, 0.0),
        (-0.0, 12.0, 0.0),
        (-5.0, 12.0, 0.0),
        (0.2, 0.0, 1.0),
        (4.0, 12.0, 12.0),
        (5.0, float("nan"), 5.0),
        (5.0, float("inf"), 5.0),
        (5.0, float("-inf"), 5.0),
        (5.0, -10.0, 5.0),
        (5.0, 150.0, 100.0),
    ],
)
def test_apply_min_dim_floor_bounds(
    requested_pct: float | None, min_dim: float, expected_pct: float
) -> None:
    """Verify minimum dimming floor clamps active levels and sanitizes non-finite/boundary inputs."""
    assert apply_min_dim_floor(requested_pct, min_dim_percent=min_dim) == expected_pct


_NO_GUARD: Final = WriteGuardConfig(min_command_interval_s=0.0)


@pytest.mark.parametrize(
    "case",
    [
        pytest.param(
            _DomainAdapterCase(
                entity_id="switch.plug",
                role=ActuatorRole.HEATER,
                build_adapter=lambda hass: SwitchActuatorAdapter(
                    hass,
                    actuator_id="switch.plug",
                    role=ActuatorRole.HEATER,
                    entity_id="switch.plug",
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(state="off", turn_on=True, expected_service="turn_on"),
                    _DispatchStep(state="on", turn_on=False, expected_service="turn_off"),
                ),
            ),
            id="switch",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="fan.clip",
                role=ActuatorRole.CIRCULATION_FAN,
                build_adapter=lambda hass: FanActuatorAdapter(
                    hass,
                    actuator_id="fan.clip",
                    role=ActuatorRole.CIRCULATION_FAN,
                    entity_id="fan.clip",
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state="off",
                        attrs={"supported_features": int(FanEntityFeature.PRESET_MODE)},
                        turn_on=True,
                        preset_mode="breeze",
                        expected_service="set_preset_mode",
                        expected_data={"preset_mode": "breeze"},
                    ),
                    _DispatchStep(
                        state="off",
                        attrs={"supported_features": 0},
                        turn_on=True,
                        expected_service="turn_on",
                    ),
                    _DispatchStep(
                        state="on",
                        attrs={"supported_features": 0},
                        turn_on=False,
                        expected_service="turn_off",
                    ),
                ),
            ),
            id="fan",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="light.led",
                role=ActuatorRole.GROW_LIGHT,
                build_adapter=lambda hass: LightActuatorAdapter(
                    hass,
                    actuator_id="light.led",
                    role=ActuatorRole.GROW_LIGHT,
                    entity_id="light.led",
                    min_dim_percent=12.0,
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state="off",
                        attrs={"supported_color_modes": ["brightness"]},
                        turn_on=True,
                        level_pct=4.0,
                        expected_service="turn_on",
                        expected_data={"brightness_pct": 12},
                    ),
                    _DispatchStep(
                        state="on",
                        attrs={"brightness": 128, "supported_color_modes": ["brightness"]},
                        turn_on=False,
                        expected_service="turn_off",
                        expected_read_level=50.2,
                    ),
                ),
            ),
            id="light",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="number.pwm",
                role=ActuatorRole.GROW_LIGHT,
                build_adapter=lambda hass: NumberActuatorAdapter(
                    hass,
                    actuator_id="number.pwm",
                    role=ActuatorRole.GROW_LIGHT,
                    entity_id="number.pwm",
                    min_dim_percent=10.0,
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state="0.0",
                        attrs={"min": 0.0, "max": 10.0, "step": 0.5},
                        turn_on=True,
                        level_pct=5.0,
                        expected_service="set_value",
                        expected_data={"value": 1.0},
                    ),
                    _DispatchStep(
                        state="5.0",
                        attrs={"min": 0.0, "max": 10.0, "step": 0.5},
                        turn_on=False,
                        expected_service="set_value",
                        expected_data={"value": 0.0},
                        expected_read_level=50.0,
                    ),
                ),
            ),
            id="number",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="select.vent",
                role=ActuatorRole.ROOM_VENTILATION,
                build_adapter=lambda hass: SelectActuatorAdapter(
                    hass,
                    actuator_id="select.vent",
                    role=ActuatorRole.ROOM_VENTILATION,
                    entity_id="select.vent",
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state="inactive",
                        turn_on=True,
                        level_pct=60.0,
                        expected_service="select_option",
                        expected_data={"option": "medium"},
                    ),
                    _DispatchStep(
                        state="medium",
                        turn_on=False,
                        expected_service="select_option",
                        expected_data={"option": "inactive"},
                        expected_read_on=True,
                    ),
                ),
            ),
            id="select",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="humidifier.mist",
                role=ActuatorRole.HUMIDIFIER,
                build_adapter=lambda hass: HumidifierActuatorAdapter(
                    hass,
                    actuator_id="humidifier.mist",
                    role=ActuatorRole.HUMIDIFIER,
                    entity_id="humidifier.mist",
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state="off",
                        attrs={"supported_features": int(HumidifierEntityFeature.MODES)},
                        turn_on=True,
                        level_pct=58.0,
                        preset_mode="normal",
                        expected_service="set_mode",
                        expected_data={"mode": "normal"},
                    ),
                    _DispatchStep(
                        state="on",
                        attrs={"humidity": 58},
                        turn_on=False,
                        expected_service="turn_off",
                    ),
                ),
            ),
            id="humidifier",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="climate.ac",
                role=ActuatorRole.COOLER,
                build_adapter=lambda hass: ClimateActuatorAdapter(
                    hass,
                    actuator_id="climate.ac",
                    role=ActuatorRole.COOLER,
                    entity_id="climate.ac",
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state=HVACMode.OFF,
                        turn_on=True,
                        level_pct=21.5,
                        expected_service="set_temperature",
                        expected_data={"temperature": 21.5},
                        expected_preceding_hvac_mode="cool",
                    ),
                    _DispatchStep(
                        state=HVACMode.COOL,
                        attrs={"temperature": 21.5},
                        turn_on=False,
                        expected_service="set_hvac_mode",
                        expected_data={"hvac_mode": HVACMode.OFF},
                    ),
                ),
            ),
            id="climate",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="valve.zone1",
                role=ActuatorRole.IRRIGATION_VALVE,
                build_adapter=lambda hass: ValveActuatorAdapter(
                    hass,
                    actuator_id="valve.zone1",
                    role=ActuatorRole.IRRIGATION_VALVE,
                    entity_id="valve.zone1",
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state="closed",
                        attrs={"supported_features": int(ValveEntityFeature.SET_POSITION)},
                        turn_on=True,
                        level_pct=80.0,
                        expected_service="set_valve_position",
                        expected_data={"position": 80},
                    ),
                    _DispatchStep(
                        state="closed",
                        attrs={"supported_features": 0},
                        turn_on=True,
                        expected_service="open_valve",
                    ),
                    _DispatchStep(
                        state="open",
                        attrs={"supported_features": 0},
                        turn_on=False,
                        expected_service="close_valve",
                    ),
                ),
            ),
            id="valve",
        ),
        pytest.param(
            _DomainAdapterCase(
                entity_id="cover.blinds",
                role=ActuatorRole.SHADING_COVER,
                build_adapter=lambda hass: CoverActuatorAdapter(
                    hass,
                    actuator_id="cover.blinds",
                    role=ActuatorRole.SHADING_COVER,
                    entity_id="cover.blinds",
                    write_guard=_NO_GUARD,
                ),
                steps=(
                    _DispatchStep(
                        state="open",
                        attrs={
                            "current_position": 100,
                            "supported_features": int(CoverEntityFeature.SET_POSITION),
                        },
                        turn_on=True,
                        level_pct=75.0,
                        expected_service="set_cover_position",
                        expected_data={"position": 25},
                    ),
                    _DispatchStep(
                        state="open",
                        attrs={"supported_features": 0},
                        turn_on=True,
                        expected_service="close_cover",
                    ),
                    _DispatchStep(
                        state="closed",
                        attrs={"supported_features": 0},
                        turn_on=False,
                        expected_service="open_cover",
                    ),
                ),
            ),
            id="cover",
        ),
    ],
)
async def test_standard_domain_adapter_dispatch_and_readback(
    hass: HomeAssistant,
    case: _DomainAdapterCase,
) -> None:
    """Exercise all nine standard entity domain adapters across turn-on, dimming/mode, readback, & off."""
    calls = register_recording_services(hass, _STANDARD_DOMAIN_SERVICES)
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    adapter = case.build_adapter(hass)

    for step in case.steps:
        hass.states.async_set(case.entity_id, step.state, step.attrs)
        snap = adapter.read_snapshot(now_utc=now)
        if step.expected_read_level is not None:
            assert snap.level_pct == pytest.approx(step.expected_read_level)
        if step.expected_read_on is not None:
            assert snap.is_on is step.expected_read_on
        calls.clear()
        result = await adapter.async_apply(
            ActuatorCommand(
                case.entity_id,
                case.role,
                step.turn_on,
                level_pct=step.level_pct,
                preset_mode=step.preset_mode,
            ),
            now_utc=now,
        )
        assert result.dispatched is True
        assert calls
        assert calls[-1].service == step.expected_service
        for key, expected_val in step.expected_data.items():
            if isinstance(expected_val, float):
                assert calls[-1].data[key] == pytest.approx(expected_val)
            else:
                assert calls[-1].data[key] == expected_val
        if step.expected_preceding_hvac_mode is not None:
            assert len(calls) >= 2
            assert calls[-2].data["hvac_mode"] == step.expected_preceding_hvac_mode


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
    hass: HomeAssistant, entity_id: str, expected_cls: type[HardwareAdapter]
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
    built = build_tent_adapters(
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
    assert built["light.sanlight"].power_sensor_entity_id == "sensor.light_w"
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
    calls = register_recording_services(hass, _STANDARD_DOMAIN_SERVICES)
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = _NO_GUARD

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
        snap = adapter.read_snapshot(now_utc=now)
        assert snap.actuator_id == adapter.actuator_id
        assert snap.role is adapter.role
        assert snap.is_on is False
        assert snap.level_pct is None
        assert snap.last_changed_at is None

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
    assert calls[-1].service == "turn_off"
    hass.states.async_set("fan.rv_bin", "on", {"supported_features": 0})
    rv_bin.capture_transient_snapshot()
    await rv_bin.async_apply(
        ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=now,
    )
    assert await rv_bin.async_restore_transient_snapshot() is True
    assert calls[-1].service == "turn_on"


async def test_adapter_catches_home_assistant_error_and_timeout_on_dispatch_and_standby(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Service-call errors and timeouts must be caught cleanly and tracked as dispatch faults."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    no_guard = _NO_GUARD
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
    calls = register_recording_services(hass, _STANDARD_DOMAIN_SERVICES)
    now = datetime(2026, 12, 21, 15, 0, tzinfo=UTC)
    no_guard = _NO_GUARD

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
        assert calls[-1].service == "turn_on"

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


async def test_light_dark_period_guards_and_convergence(
    hass: HomeAssistant,
) -> None:
    """Verify dimmer sanitization, zero-brightness guard, dark-period turn-off, convergence & cold boot."""
    calls = register_recording_services(hass, {"light": ("turn_on", "turn_off")})
    now = datetime(2026, 12, 22, 6, 0, tzinfo=UTC)
    no_guard = _NO_GUARD

    # Non-finite min_dim_percent in __init__ falls back safely to DEFAULT_MIN_DIM_PERCENT
    light_sanitized = LightActuatorAdapter(
        hass,
        actuator_id="light.sanitized",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.sanitized",
        min_dim_percent=float("nan"),
        write_guard=no_guard,
    )
    hass.states.async_set("light.sanitized", "off", {"supported_color_modes": ["brightness"]})
    await light_sanitized.async_apply(
        ActuatorCommand("light.sanitized", ActuatorRole.GROW_LIGHT, True, level_pct=2.0),
        now_utc=now,
    )
    assert calls[-1].service == "turn_on"
    assert calls[-1].data["brightness_pct"] == 10

    # Dark-period guard: turn_on=False or level_pct<=0 ALWAYS turns light OFF (never min_dim_percent)
    hass.states.async_set(
        "light.sanitized",
        "on",
        {"brightness": 128, "supported_color_modes": ["brightness"]},
    )
    for off_cmd in (
        ActuatorCommand("light.sanitized", ActuatorRole.GROW_LIGHT, False, level_pct=80.0),
        ActuatorCommand("light.sanitized", ActuatorRole.GROW_LIGHT, True, level_pct=0.0),
        ActuatorCommand("light.sanitized", ActuatorRole.GROW_LIGHT, True, level_pct=-0.0),
    ):
        calls.clear()
        res_off = await light_sanitized.async_apply(off_cmd, now_utc=now)
        assert res_off.dispatched is True
        assert calls[-1].service == "turn_off"

    # Zero-brightness trap: state="on" with brightness=0 must NOT converge to 1% active command
    light_low = LightActuatorAdapter(
        hass,
        actuator_id="light.low_dim",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.low_dim",
        min_dim_percent=0.0,
        write_guard=no_guard,
    )
    hass.states.async_set(
        "light.low_dim",
        "on",
        {"brightness": 0, "supported_color_modes": ["brightness"]},
    )
    calls.clear()
    res_low = await light_low.async_apply(
        ActuatorCommand("light.low_dim", ActuatorRole.GROW_LIGHT, True, level_pct=0.2),
        now_utc=now,
    )
    assert res_low.dispatched is True
    assert calls[-1].data == {"entity_id": "light.low_dim", "brightness_pct": 1}

    # Readback: stale brightness while OFF reads 0.0; missing brightness while ON reads 100.0;
    # out-of-range brightness > 255 clamps cleanly to 100.0
    hass.states.async_set("light.low_dim", "off", {"brightness": 200})
    snap_off = light_low.read_snapshot(now_utc=now)
    assert snap_off.is_on is False
    assert snap_off.level_pct == 0.0

    hass.states.async_set("light.low_dim", "on", {})
    snap_on_no_b = light_low.read_snapshot(now_utc=now)
    assert snap_on_no_b.is_on is True
    assert snap_on_no_b.level_pct == 100.0

    hass.states.async_set("light.low_dim", "on", {"brightness": 300})
    assert light_low.read_snapshot(now_utc=now).level_pct == 100.0

    # Non-dimmable / malformed color modes list does not pass brightness_pct
    hass.states.async_set(
        "light.malformed_modes",
        "off",
        {"supported_color_modes": [None, "", "OnOff", "UNKNOWN"]},
    )
    light_mal = LightActuatorAdapter(
        hass,
        actuator_id="light.malformed_modes",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.malformed_modes",
        write_guard=no_guard,
    )
    calls.clear()
    await light_mal.async_apply(
        ActuatorCommand("light.malformed_modes", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "light.malformed_modes"}

    # Unavailable light falls back to entity registry capabilities; unregistered missing light does not
    ent_reg = er.async_get(hass)
    ext = MockConfigEntry(domain="esphome", title="Light Reg")
    ext.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "light",
        "esphome",
        "unavail_dim_uid",
        suggested_object_id="unavail_dim",
        config_entry=ext,
        capabilities={"supported_color_modes": ["brightness"]},
    )
    hass.states.async_set("light.unavail_dim", "unavailable", {})
    unavail_dim = LightActuatorAdapter(
        hass,
        actuator_id="light.unavail_dim",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.unavail_dim",
        min_dim_percent=10.0,
        write_guard=no_guard,
    )
    calls.clear()
    await unavail_dim.async_apply(
        ActuatorCommand("light.unavail_dim", ActuatorRole.GROW_LIGHT, True, level_pct=45.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "light.unavail_dim", "brightness_pct": 45}

    unreg_light = LightActuatorAdapter(
        hass,
        actuator_id="light.unregistered_missing",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.unregistered_missing",
        write_guard=no_guard,
    )
    calls.clear()
    await unreg_light.async_apply(
        ActuatorCommand(
            "light.unregistered_missing", ActuatorRole.GROW_LIGHT, True, level_pct=45.0
        ),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "light.unregistered_missing"}

    # Convergence: dimmable light within 1% 8-bit brightness deadband coalesces; outside dispatches
    hass.states.async_set(
        "light.sanitized",
        "on",
        {"brightness": 128, "supported_color_modes": ["brightness"]},
    )
    assert (
        await light_sanitized.async_apply(
            ActuatorCommand("light.sanitized", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=now,
        )
    ).coalesced is True
    calls.clear()
    res_bright_change = await light_sanitized.async_apply(
        ActuatorCommand("light.sanitized", ActuatorRole.GROW_LIGHT, True, level_pct=80.0),
        now_utc=now,
    )
    assert res_bright_change.dispatched is True
    assert calls[-1].data == {"entity_id": "light.sanitized", "brightness_pct": 80}

    # ON dimmable light with missing brightness does not converge; ON non-dimmable light converges
    hass.states.async_set(
        "light.sanitized",
        "on",
        {"supported_color_modes": ["brightness"]},
    )
    assert (
        light_sanitized.is_converged_with(
            ActuatorCommand("light.sanitized", ActuatorRole.GROW_LIGHT, True, level_pct=50.0)
        )
        is False
    )
    hass.states.async_set("light.malformed_modes", "on", {"supported_color_modes": ["onoff"]})
    assert (
        await light_mal.async_apply(
            ActuatorCommand("light.malformed_modes", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=now,
        )
    ).coalesced is True


async def test_switch_and_fan_domain_adapter_edge_cases(hass: HomeAssistant) -> None:
    """Verify switch level_pct=0 cutoff and fan preset matching, clamping, and optimistic mode."""
    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
        },
    )
    now = datetime(2026, 12, 22, 6, 0, tzinfo=UTC)
    no_guard = _NO_GUARD

    # Switch: unavailable state is not converged; turn_on=True with level_pct=0 turns switch OFF
    sw = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.light_plug",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="switch.light_plug",
        write_guard=no_guard,
    )
    assert (
        sw.is_converged_with(ActuatorCommand("switch.light_plug", ActuatorRole.GROW_LIGHT, False))
        is False
    )

    hass.states.async_set("switch.light_plug", "on")
    res_sw_zero = await sw.async_apply(
        ActuatorCommand("switch.light_plug", ActuatorRole.GROW_LIGHT, True, level_pct=0.0),
        now_utc=now,
    )
    assert res_sw_zero.dispatched is True
    assert calls[-1].service == "turn_off"

    hass.states.async_set("switch.light_plug", "off")
    res_sw_conv = await sw.async_apply(
        ActuatorCommand("switch.light_plug", ActuatorRole.GROW_LIGHT, True, level_pct=0.0),
        now_utc=now,
    )
    assert res_sw_conv.coalesced is True

    # Fan: stale percentage while off reads 0.0; out-of-range percentage clamps; missing reads 100.0
    fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.edge",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.edge",
        write_guard=no_guard,
    )
    hass.states.async_set("fan.edge", "off", {"percentage": 75})
    assert fan.read_snapshot(now_utc=now).level_pct == 0.0
    hass.states.async_set("fan.edge", "on", {"percentage": 140})
    assert fan.read_snapshot(now_utc=now).level_pct == 100.0
    hass.states.async_set("fan.edge", "on", {})
    assert fan.read_snapshot(now_utc=now).level_pct == 100.0

    # Fan: zero-percentage ON trap does not converge on active low speed despite wide step deadband
    hass.states.async_set(
        "fan.edge",
        "on",
        {
            "percentage": 0,
            "percentage_step": 10.0,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    calls.clear()
    res_zero_fan = await fan.async_apply(
        ActuatorCommand("fan.edge", ActuatorRole.EXHAUST_FAN, True, level_pct=5.0),
        now_utc=now,
    )
    assert res_zero_fan.dispatched is True
    assert calls[-1].data == {"entity_id": "fan.edge", "percentage": 5}

    # Malformed percentage_step > 100 does not disable speed updates; tiny level floors at 1%
    hass.states.async_set(
        "fan.edge",
        "on",
        {
            "percentage": 10,
            "percentage_step": 200.0,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    calls.clear()
    res_mal_step = await fan.async_apply(
        ActuatorCommand("fan.edge", ActuatorRole.EXHAUST_FAN, True, level_pct=0.2),
        now_utc=now,
    )
    assert res_mal_step.dispatched is True
    assert calls[-1].data == {"entity_id": "fan.edge", "percentage": 1}

    # Fan preset matching: case-insensitive match succeeds; unsupported preset falls through to speed
    hass.states.async_set(
        "fan.edge",
        "on",
        {
            "preset_mode": "Eco",
            "preset_modes": ["Eco", "Boost"],
            "percentage": 40,
            "supported_features": int(FanEntityFeature.PRESET_MODE | FanEntityFeature.SET_SPEED),
        },
    )
    calls.clear()
    res_preset = await fan.async_apply(
        ActuatorCommand("fan.edge", ActuatorRole.EXHAUST_FAN, True, preset_mode="boost"),
        now_utc=now,
    )
    assert res_preset.dispatched is True
    assert calls[-1].service == "set_preset_mode"
    assert calls[-1].data == {"entity_id": "fan.edge", "preset_mode": "Boost"}

    hass.states.async_set(
        "fan.edge",
        "on",
        {
            "preset_mode": "Boost",
            "preset_modes": ["Eco", "Boost"],
            "percentage": 40,
            "supported_features": int(FanEntityFeature.PRESET_MODE | FanEntityFeature.SET_SPEED),
        },
    )
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.edge", ActuatorRole.EXHAUST_FAN, True, preset_mode="boost"),
            now_utc=now,
        )
    ).coalesced is True

    # Unsupported preset falls through to set_percentage (both convergence and dispatch)
    calls.clear()
    res_fallthrough = await fan.async_apply(
        ActuatorCommand(
            "fan.edge", ActuatorRole.EXHAUST_FAN, True, level_pct=70.0, preset_mode="turbo"
        ),
        now_utc=now,
    )
    assert res_fallthrough.dispatched is True
    assert calls[-1].service == "set_percentage"
    assert calls[-1].data == {"entity_id": "fan.edge", "percentage": 70}

    # Binary ON fan converges on active command without re-dispatching turn_on
    hass.states.async_set("fan.edge", "on", {"supported_features": 0})
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.edge", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
            now_utc=now,
        )
    ).coalesced is True

    # Stepped fan widens deadband to half a percentage_step so quantized values converge
    hass.states.async_set(
        "fan.edge",
        "on",
        {
            "percentage": 50,
            "percentage_step": 10.0,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.edge", ActuatorRole.EXHAUST_FAN, True, level_pct=54.0),
            now_utc=now,
        )
    ).coalesced is True

    # optimistic_features=True allows speed/preset dispatch when supported_features or state is missing
    hass.states.async_set("fan.opt", "off", {})
    fan_opt = FanActuatorAdapter(
        hass,
        actuator_id="fan.opt",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.opt",
        write_guard=no_guard,
    )
    calls.clear()
    await fan_opt._async_dispatch_command(
        ActuatorCommand("fan.opt", ActuatorRole.EXHAUST_FAN, True, level_pct=35.0),
        optimistic_features=True,
    )
    assert calls[-1].service == "set_percentage"
    assert calls[-1].data == {"entity_id": "fan.opt", "percentage": 35}

    fan_opt_missing = FanActuatorAdapter(
        hass,
        actuator_id="fan.opt_missing",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.opt_missing",
        write_guard=no_guard,
    )
    calls.clear()
    await fan_opt_missing._async_dispatch_command(
        ActuatorCommand("fan.opt_missing", ActuatorRole.EXHAUST_FAN, True, level_pct=45.0),
        optimistic_features=True,
    )
    assert calls[-1].service == "set_percentage"
    assert calls[-1].data == {"entity_id": "fan.opt_missing", "percentage": 45}


async def test_number_and_select_domain_adapter_edge_cases(hass: HomeAssistant) -> None:
    """Verify number inverted/equal/malformed bounds and select unavailable/localized/degenerate cases."""
    calls = register_recording_services(
        hass,
        {"number": ("set_value",), "select": ("select_option",)},
    )
    now = datetime(2026, 12, 22, 6, 0, tzinfo=UTC)
    no_guard = _NO_GUARD

    # Number: non-finite min_dim_percent & default_max sanitize safely in integer_steps mode
    num_int = NumberActuatorAdapter(
        hass,
        actuator_id="number.int_san",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="number.int_san",
        min_dim_percent=float("nan"),
        default_max=float("inf"),
        integer_steps=True,
        write_guard=no_guard,
    )
    # Inverted bounds on integer_steps fall back to (0, default_max) instead of exceeding max
    hass.states.async_set("number.int_san", "0", {"min": 10, "max": 2})
    await num_int.async_apply(
        ActuatorCommand("number.int_san", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "number.int_san", "value": 50}

    # Continuous number: inverted bounds, equal bounds (min == max), step <= 0, and step > span
    num_cont = NumberActuatorAdapter(
        hass,
        actuator_id="number.cont_edge",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.cont_edge",
        default_max=10.0,
        write_guard=no_guard,
    )
    hass.states.async_set("number.cont_edge", "0", {"min": 10.0, "max": 0.0, "step": -1.0})
    await num_cont.async_apply(
        ActuatorCommand("number.cont_edge", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "number.cont_edge", "value": 5.0}

    # Equal bounds min == max: readback returns 0.0% without ZeroDivisionError, dispatch sends min
    hass.states.async_set("number.cont_edge", "50", {"min": 50.0, "max": 50.0, "step": 1.0})
    assert num_cont.read_snapshot(now_utc=now).level_pct == 0.0
    calls.clear()
    assert num_cont._compute_target_value(
        hass.states.get("number.cont_edge"),
        ActuatorCommand("number.cont_edge", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
    ) == pytest.approx(50.0)

    # Oversized step > span caps to span so ON sends max and OFF sends min
    hass.states.async_set("number.cont_edge", "0", {"min": 0.0, "max": 0.5, "step": 5.0})
    await num_cont.async_apply(
        ActuatorCommand("number.cont_edge", ActuatorRole.EXHAUST_FAN, True, level_pct=40.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "number.cont_edge", "value": 0.5}

    # Negative min + dark-period OFF with min_dim_percent > 0 never clamps OFF upward
    num_dim = NumberActuatorAdapter(
        hass,
        actuator_id="number.dim_neg",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="number.dim_neg",
        min_dim_percent=20.0,
        write_guard=no_guard,
    )
    hass.states.async_set("number.dim_neg", "0.0", {"min": -10.0, "max": 10.0, "step": 1.0})
    assert num_dim.read_snapshot(now_utc=now).level_pct == pytest.approx(50.0)
    await num_dim.async_apply(
        ActuatorCommand("number.dim_neg", ActuatorRole.GROW_LIGHT, True, level_pct=0.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "number.dim_neg", "value": -10.0}

    # Number convergence: non-numeric & NaN are not converged; integer & continuous converge cleanly
    hass.states.async_set("number.dim_neg", "not_a_float", {"min": 0.0, "max": 10.0, "step": 1.0})
    assert (
        num_dim.is_converged_with(
            ActuatorCommand("number.dim_neg", ActuatorRole.GROW_LIGHT, True, level_pct=50.0)
        )
        is False
    )
    hass.states.async_set("number.dim_neg", "nan", {"min": 0.0, "max": 10.0, "step": 1.0})
    assert (
        num_dim.is_converged_with(
            ActuatorCommand("number.dim_neg", ActuatorRole.GROW_LIGHT, True, level_pct=50.0)
        )
        is False
    )
    hass.states.async_set("number.dim_neg", "5.0", {"min": 0.0, "max": 10.0, "step": 1.0})
    assert (
        num_dim.is_converged_with(
            ActuatorCommand("number.dim_neg", ActuatorRole.GROW_LIGHT, True, level_pct=50.0)
        )
        is True
    )
    hass.states.async_set("number.int_san", "5", {"min": 0, "max": 10})
    assert (
        num_int.is_converged_with(
            ActuatorCommand("number.int_san", ActuatorRole.GROW_LIGHT, True, level_pct=50.0)
        )
        is True
    )
    await num_int.async_apply(
        ActuatorCommand("number.int_san", ActuatorRole.GROW_LIGHT, False),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "number.int_san", "value": 0}
    # Tiny non-zero continuous command floors at min_v + step (never snaps down to off)
    hass.states.async_set("number.cont_edge", "0", {"min": 0.0, "max": 10.0, "step": 1.0})
    await num_cont.async_apply(
        ActuatorCommand("number.cont_edge", ActuatorRole.EXHAUST_FAN, True, level_pct=0.1),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "number.cont_edge", "value": 1.0}

    # Select: unavailable entity refuses guessed defaults and reports entity_unavailable
    hass.states.async_set("select.unavail_fan", "unavailable", {})
    sel_unavail = SelectActuatorAdapter(
        hass,
        actuator_id="select.unavail_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.unavail_fan",
        write_guard=no_guard,
    )
    res_unavail = await sel_unavail.async_apply(
        ActuatorCommand("select.unavail_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert res_unavail.dispatched is False
    assert res_unavail.reason == "entity_unavailable"

    # Meltem select with missing state resolves default options via _resolve_options(None)
    sel_meltem = SelectActuatorAdapter(
        hass,
        actuator_id="select.meltem_missing",
        role=ActuatorRole.ROOM_VENTILATION,
        entity_id="select.meltem_missing",
        meltem_inactive_semantics=True,
        write_guard=no_guard,
    )
    calls.clear()
    res_m = await sel_meltem.async_apply(
        ActuatorCommand("select.meltem_missing", ActuatorRole.ROOM_VENTILATION, False),
        now_utc=now,
    )
    assert res_m.dispatched is True
    assert calls[-1].data == {"entity_id": "select.meltem_missing", "option": "inactive"}

    # Select: case-insensitive default off_option match ("Inactive") & non-matching active options
    hass.states.async_set(
        "select.cased_inactive",
        "Boost",
        {"options": ["Inactive", "Eco", "Boost"]},
    )
    sel_cased = SelectActuatorAdapter(
        hass,
        actuator_id="select.cased_inactive",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.cased_inactive",
        write_guard=no_guard,
    )
    await sel_cased.async_apply(
        ActuatorCommand("select.cased_inactive", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "select.cased_inactive", "option": "Inactive"}

    hass.states.async_set(
        "select.default_off_custom_active",
        "inactive",
        {"options": ["inactive", "eco", "boost"]},
    )
    sel_custom_act = SelectActuatorAdapter(
        hass,
        actuator_id="select.default_off_custom_active",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.default_off_custom_active",
        write_guard=no_guard,
    )
    await sel_custom_act.async_apply(
        ActuatorCommand(
            "select.default_off_custom_active", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0
        ),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "select.default_off_custom_active", "option": "eco"}

    # Localized & slug numeric zero options ("Stufe 0", "level_0") map cleanly as OFF, not step 1
    hass.states.async_set(
        "select.stufe_fan",
        "Stufe 2",
        {"options": ["Stufe 3", "Stufe 1", "Stufe 0", "Stufe 2"]},
    )
    sel_stufe = SelectActuatorAdapter(
        hass,
        actuator_id="select.stufe_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.stufe_fan",
        write_guard=no_guard,
    )
    await sel_stufe.async_apply(
        ActuatorCommand("select.stufe_fan", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "select.stufe_fan", "option": "Stufe 0"}
    await sel_stufe.async_apply(
        ActuatorCommand("select.stufe_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=10.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "select.stufe_fan", "option": "Stufe 1"}
    hass.states.async_set(
        "select.stufe_fan",
        "Stufe 0",
        {"options": ["Stufe 3", "Stufe 1", "Stufe 0", "Stufe 2"]},
    )
    snap_stufe_off = sel_stufe.read_snapshot(now_utc=now)
    assert snap_stufe_off.is_on is False
    assert snap_stufe_off.level_pct == 0.0

    hass.states.async_set(
        "select.slug_fan",
        "level_2",
        {"options": ["level_2", "level_0", "level_1"]},
    )
    sel_slug = SelectActuatorAdapter(
        hass,
        actuator_id="select.slug_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.slug_fan",
        write_guard=no_guard,
    )
    await sel_slug.async_apply(
        ActuatorCommand("select.slug_fan", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "select.slug_fan", "option": "level_0"}

    # Degenerate all-off options list does not crash option ordering
    hass.states.async_set("select.only_off", "off", {"options": ["off", "off"]})
    sel_only_off = SelectActuatorAdapter(
        hass,
        actuator_id="select.only_off",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.only_off",
        write_guard=no_guard,
    )
    assert sel_only_off._resolve_options(hass.states.get("select.only_off")) == ("off", ())


async def test_select_meltem_and_option_ordering_edge_cases(hass: HomeAssistant) -> None:
    """Verify Meltem inactive semantics, preferred/auto ordering, and missing-off-option handling."""
    calls = register_recording_services(hass, {"select": ("select_option",)})
    now = datetime(2026, 12, 22, 6, 0, tzinfo=UTC)

    # Meltem KWL: "inactive" in options preserves preferred order, reports level_pct=None when
    # inactive, and keeps lowest active step when allow_full_off=False
    hass.states.async_set(
        "select.meltem_kwl",
        "inactive",
        {"options": ["inactive", "high", "low", "medium"]},
    )
    meltem = SelectActuatorAdapter(
        hass,
        actuator_id="select.meltem_kwl",
        role=ActuatorRole.ROOM_VENTILATION,
        entity_id="select.meltem_kwl",
        meltem_inactive_semantics=True,
        write_guard=_NO_GUARD,
    )
    snap_inactive = meltem.read_snapshot(now_utc=now)
    assert snap_inactive.is_on is False
    assert snap_inactive.level_pct is None

    res_throttle = await meltem.async_apply(
        ActuatorCommand(
            "select.meltem_kwl",
            ActuatorRole.ROOM_VENTILATION,
            False,
            allow_full_off=False,
        ),
        now_utc=now,
    )
    assert res_throttle.dispatched is True
    assert calls[-1].data == {"entity_id": "select.meltem_kwl", "option": "low"}

    # Meltem fallback when default active_options do not overlap live options
    hass.states.async_set(
        "select.meltem_custom",
        "eco",
        {"options": ["inactive", "eco", "boost"]},
    )
    meltem_custom = SelectActuatorAdapter(
        hass,
        actuator_id="select.meltem_custom",
        role=ActuatorRole.ROOM_VENTILATION,
        entity_id="select.meltem_custom",
        meltem_inactive_semantics=True,
        write_guard=_NO_GUARD,
    )
    assert meltem_custom.read_snapshot(now_utc=now).level_pct == pytest.approx(50.0)

    # Standard select: matching default off_option preserves preferred active_options order
    hass.states.async_set(
        "select.ordered",
        "inactive",
        {"options": ["inactive", "high", "low", "medium"]},
    )
    sel_ordered = SelectActuatorAdapter(
        hass,
        actuator_id="select.ordered",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.ordered",
        write_guard=_NO_GUARD,
    )
    await sel_ordered.async_apply(
        ActuatorCommand("select.ordered", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "select.ordered", "option": "low"}

    # Options without any OFF token return no_off_option instead of guessing an invalid option
    hass.states.async_set(
        "select.no_off",
        "medium",
        {"options": ["low", "medium", "high"]},
    )
    sel_no_off = SelectActuatorAdapter(
        hass,
        actuator_id="select.no_off",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.no_off",
        write_guard=_NO_GUARD,
    )
    res_no_off = await sel_no_off.async_apply(
        ActuatorCommand("select.no_off", ActuatorRole.EXHAUST_FAN, False),
        now_utc=now,
    )
    assert res_no_off.dispatched is False
    assert res_no_off.reason == "no_off_option"

    # Autonomous options (auto) are excluded from the speed ladder when manual speeds exist
    hass.states.async_set(
        "select.with_auto",
        "off",
        {"options": ["off", "auto", "quiet", "turbo"]},
    )
    sel_auto = SelectActuatorAdapter(
        hass,
        actuator_id="select.with_auto",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.with_auto",
        write_guard=_NO_GUARD,
    )
    await sel_auto.async_apply(
        ActuatorCommand("select.with_auto", ActuatorRole.EXHAUST_FAN, True, level_pct=10.0),
        now_utc=now,
    )
    assert calls[-1].data == {"entity_id": "select.with_auto", "option": "quiet"}


async def test_humidifier_valve_and_cover_domain_adapter_edge_cases(
    hass: HomeAssistant,
) -> None:
    """Verify humidifier bounds/modes, valve zero-position/states, and cover opening/clamping."""
    calls = register_recording_services(
        hass,
        {
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    now = datetime(2026, 12, 22, 6, 0, tzinfo=UTC)
    no_guard = _NO_GUARD

    # Humidifier: missing state convergence, ON without level_pct, out-of-range bounds, mode matching
    hum = HumidifierActuatorAdapter(
        hass,
        actuator_id="humidifier.edge",
        role=ActuatorRole.HUMIDIFIER,
        entity_id="humidifier.edge",
        write_guard=no_guard,
    )
    assert (
        hum.is_converged_with(ActuatorCommand("humidifier.edge", ActuatorRole.HUMIDIFIER, True))
        is False
    )
    hass.states.async_set("humidifier.edge", "on", {})
    assert (
        hum.is_converged_with(ActuatorCommand("humidifier.edge", ActuatorRole.HUMIDIFIER, True))
        is True
    )

    hass.states.async_set("humidifier.edge", "off", {"min_humidity": -10, "max_humidity": 150})
    assert hum._clamped_humidity(hass.states.get("humidifier.edge"), -25.0) == 0
    assert hum._clamped_humidity(hass.states.get("humidifier.edge"), 140.0) == 100
    hass.states.async_set("humidifier.edge", "off", {"min_humidity": 120, "max_humidity": 150})
    assert hum._clamped_humidity(hass.states.get("humidifier.edge"), 55.0) == 55

    # Case-insensitive available_modes matching and skipping unsupported modes safely
    hass.states.async_set(
        "humidifier.edge",
        "on",
        {
            "humidity": 55,
            "mode": "Eco",
            "available_modes": ["Eco", "Boost"],
            "supported_features": int(HumidifierEntityFeature.MODES),
        },
    )
    calls.clear()
    await hum.async_apply(
        ActuatorCommand(
            "humidifier.edge",
            ActuatorRole.HUMIDIFIER,
            True,
            level_pct=55.0,
            preset_mode="boost",
        ),
        now_utc=now,
    )
    assert calls[-1].service == "set_mode"
    assert calls[-1].data == {"entity_id": "humidifier.edge", "mode": "Boost"}

    # Unsupported preset_mode skips set_mode while still dispatching humidity update
    calls.clear()
    await hum.async_apply(
        ActuatorCommand(
            "humidifier.edge",
            ActuatorRole.HUMIDIFIER,
            True,
            level_pct=65.0,
            preset_mode="unsupported_mode",
        ),
        now_utc=now,
    )
    assert [c.service for c in calls] == ["turn_on", "set_humidity"]
    assert calls[-1].data == {"entity_id": "humidifier.edge", "humidity": 65}

    # ON humidifier without humidity attr converges on level_pct; OFF humidifier with level_pct=None
    # dispatches turn_on only (no set_humidity / set_mode)
    hass.states.async_set("humidifier.edge", "on", {})
    assert (
        hum.is_converged_with(
            ActuatorCommand("humidifier.edge", ActuatorRole.HUMIDIFIER, True, level_pct=60.0)
        )
        is True
    )
    hass.states.async_set("humidifier.edge", "off", {"supported_features": 0})
    calls.clear()
    await hum.async_apply(
        ActuatorCommand("humidifier.edge", ActuatorRole.HUMIDIFIER, True),
        now_utc=now,
    )
    assert [c.service for c in calls] == ["turn_on"]

    # Valve: missing state convergence, position clamping, closing/opening states, zero-pos guard
    valve = ValveActuatorAdapter(
        hass,
        actuator_id="valve.edge",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.edge",
        write_guard=no_guard,
    )
    assert (
        valve.is_converged_with(ActuatorCommand("valve.edge", ActuatorRole.IRRIGATION_VALVE, False))
        is False
    )
    hass.states.async_set("valve.edge", "open", {"current_position": 125})
    assert valve.read_snapshot(now_utc=now).level_pct == 100.0
    # Open binary valve converges on ON without re-dispatching open_valve
    assert (
        await valve.async_apply(
            ActuatorCommand("valve.edge", ActuatorRole.IRRIGATION_VALVE, True),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("valve.edge", "closing", {"current_position": 40})
    assert valve.read_snapshot(now_utc=now).is_on is False
    assert (
        valve.is_converged_with(ActuatorCommand("valve.edge", ActuatorRole.IRRIGATION_VALVE, False))
        is True
    )
    hass.states.async_set(
        "valve.edge",
        "open",
        {"current_position": 0, "supported_features": int(ValveEntityFeature.SET_POSITION)},
    )
    calls.clear()
    res_v_zero = await valve.async_apply(
        ActuatorCommand("valve.edge", ActuatorRole.IRRIGATION_VALVE, True, level_pct=0.2),
        now_utc=now,
    )
    assert res_v_zero.dispatched is True
    assert calls[-1].data == {"entity_id": "valve.edge", "position": 1}

    # Open positional valve within deadband converges
    hass.states.async_set(
        "valve.edge",
        "open",
        {"current_position": 80, "supported_features": int(ValveEntityFeature.SET_POSITION)},
    )
    assert (
        await valve.async_apply(
            ActuatorCommand("valve.edge", ActuatorRole.IRRIGATION_VALVE, True, level_pct=80.0),
            now_utc=now,
        )
    ).coalesced is True

    # Cover: missing state convergence, clamping, 1% shading floor, and opening-state OFF convergence
    cover = CoverActuatorAdapter(
        hass,
        actuator_id="cover.edge",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.edge",
        write_guard=no_guard,
    )
    assert (
        cover.is_converged_with(ActuatorCommand("cover.edge", ActuatorRole.SHADING_COVER, False))
        is False
    )
    hass.states.async_set("cover.edge", "open", {"current_position": 110})
    assert cover.read_snapshot(now_utc=now).level_pct == 0.0
    hass.states.async_set("cover.edge", "closed", {"current_position": -10})
    assert cover.read_snapshot(now_utc=now).level_pct == 100.0

    # Active shading convergence: positional within deadband coalesces, outside dispatches, and
    # binary closed cover converges on ON
    hass.states.async_set(
        "cover.edge",
        "open",
        {"current_position": 25, "supported_features": int(CoverEntityFeature.SET_POSITION)},
    )
    assert (
        await cover.async_apply(
            ActuatorCommand("cover.edge", ActuatorRole.SHADING_COVER, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    calls.clear()
    res_cov_move = await cover.async_apply(
        ActuatorCommand("cover.edge", ActuatorRole.SHADING_COVER, True, level_pct=50.0),
        now_utc=now,
    )
    assert res_cov_move.dispatched is True
    assert calls[-1].data == {"entity_id": "cover.edge", "position": 50}
    hass.states.async_set("cover.edge", "closed", {"supported_features": 0})
    assert (
        await cover.async_apply(
            ActuatorCommand("cover.edge", ActuatorRole.SHADING_COVER, True),
            now_utc=now,
        )
    ).coalesced is True

    # Active tiny shading command floors at 1% shading (position=99, never 100=open)
    hass.states.async_set(
        "cover.edge",
        "open",
        {"current_position": 100, "supported_features": int(CoverEntityFeature.SET_POSITION)},
    )
    calls.clear()
    res_cov_min = await cover.async_apply(
        ActuatorCommand("cover.edge", ActuatorRole.SHADING_COVER, True, level_pct=0.2),
        now_utc=now,
    )
    assert res_cov_min.dispatched is True
    assert calls[-1].data == {"entity_id": "cover.edge", "position": 99}

    # Actively opening shutter converges on OFF without re-dispatching open_cover
    hass.states.async_set(
        "cover.edge",
        "opening",
        {"current_position": 40, "supported_features": int(CoverEntityFeature.SET_POSITION)},
    )
    assert cover.read_snapshot(now_utc=now).level_pct == 60.0
    assert (
        await cover.async_apply(
            ActuatorCommand("cover.edge", ActuatorRole.SHADING_COVER, False),
            now_utc=now,
        )
    ).coalesced is True

    # Cold-boot entity-registry feature fallback for valve and cover
    ent_reg = er.async_get(hass)
    ext = MockConfigEntry(domain="esphome", title="Valve Cover Reg")
    ext.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "valve",
        "esphome",
        "cold_valve_uid",
        suggested_object_id="cold_valve",
        config_entry=ext,
        supported_features=int(ValveEntityFeature.SET_POSITION),
    )
    ent_reg.async_get_or_create(
        "cover",
        "esphome",
        "cold_cover_uid",
        suggested_object_id="cold_cover",
        config_entry=ext,
        supported_features=int(CoverEntityFeature.SET_POSITION),
    )
    cold_valve = ValveActuatorAdapter(
        hass,
        actuator_id="valve.cold_valve",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.cold_valve",
        write_guard=no_guard,
    )
    cold_cover = CoverActuatorAdapter(
        hass,
        actuator_id="cover.cold_cover",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.cold_cover",
        write_guard=no_guard,
    )
    calls.clear()
    await cold_valve.async_apply(
        ActuatorCommand("valve.cold_valve", ActuatorRole.IRRIGATION_VALVE, True, level_pct=60.0),
        now_utc=now,
    )
    assert calls[-1].service == "set_valve_position"
    assert calls[-1].data == {"entity_id": "valve.cold_valve", "position": 60}

    calls.clear()
    await cold_cover.async_apply(
        ActuatorCommand("cover.cold_cover", ActuatorRole.SHADING_COVER, True, level_pct=70.0),
        now_utc=now,
    )
    assert calls[-1].service == "set_cover_position"
    assert calls[-1].data == {"entity_id": "cover.cold_cover", "position": 30}


def test_entity_adapters_ui_capability_kinds(hass: HomeAssistant) -> None:
    """Verify UI capability classification across standard domain adapters."""
    sw = SwitchActuatorAdapter(
        hass, actuator_id="switch.cap", role=ActuatorRole.HEATER, entity_id="switch.cap"
    )
    assert sw.ui_capability_kind() == "binary"

    fan = FanActuatorAdapter(
        hass, actuator_id="fan.cap", role=ActuatorRole.EXHAUST_FAN, entity_id="fan.cap"
    )
    hass.states.async_set("fan.cap", "off", {"supported_features": 0})
    assert fan.ui_capability_kind() == "binary"
    hass.states.async_set("fan.cap", "off", {"supported_features": int(FanEntityFeature.SET_SPEED)})
    assert fan.ui_capability_kind() == "variable"

    light = LightActuatorAdapter(
        hass, actuator_id="light.cap", role=ActuatorRole.GROW_LIGHT, entity_id="light.cap"
    )
    hass.states.async_set("light.cap", "off", {"supported_color_modes": ["onoff"]})
    assert light.ui_capability_kind() == "binary"
    hass.states.async_set("light.cap", "off", {"supported_color_modes": ["brightness"]})
    assert light.ui_capability_kind() == "variable"

    hum = HumidifierActuatorAdapter(
        hass, actuator_id="humidifier.cap", role=ActuatorRole.HUMIDIFIER, entity_id="humidifier.cap"
    )
    assert hum.ui_capability_kind() == "humidity"

    valve = ValveActuatorAdapter(
        hass, actuator_id="valve.cap", role=ActuatorRole.IRRIGATION_VALVE, entity_id="valve.cap"
    )
    hass.states.async_set("valve.cap", "closed", {"supported_features": 0})
    assert valve.ui_capability_kind() == "binary"
    hass.states.async_set(
        "valve.cap", "closed", {"supported_features": int(ValveEntityFeature.SET_POSITION)}
    )
    assert valve.ui_capability_kind() == "variable"

    cover = CoverActuatorAdapter(
        hass, actuator_id="cover.cap", role=ActuatorRole.SHADING_COVER, entity_id="cover.cap"
    )
    hass.states.async_set("cover.cap", "open", {"supported_features": 0})
    assert cover.ui_capability_kind() == "binary"
    hass.states.async_set("cover.cap", "open", {"supported_features": 0, "current_position": 100})
    assert cover.ui_capability_kind() == "variable"


async def test_number_actuator_step_hysteresis_bands_bounds_and_min_dim(
    hass: HomeAssistant,
) -> None:
    """Verify NumberActuatorAdapter Schmitt step hysteresis across 0..10, 1..10, float, and fine."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)
    calls = register_recording_services(hass, {"number": ("set_value",)})

    # 1) 10-step integer actuator (0..10): holds step 1 across 13%..17%, switches at 18%.
    hass.states.async_set("number.ac_speed", "1", {"min": 0, "max": 10, "step": 1})
    num_int = NumberActuatorAdapter(
        hass,
        actuator_id="number.ac_speed",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ac_speed",
        default_max=10.0,
        integer_steps=True,
        write_guard=no_guard,
    )
    assert (
        await num_int.async_apply(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=10.0),
            now_utc=now,
        )
    ).reason == "already_converged"

    for pct in (15.0, 16.0, 17.0):
        res = await num_int.async_apply(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=pct),
            now_utc=now,
        )
        assert res.coalesced is True, pct
        assert res.reason == "step_hysteresis", pct
    assert calls == []

    # 18% crosses the +0.70 step hysteresis threshold and dispatches step 2.
    res_up = await num_int.async_apply(
        ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=18.0),
        now_utc=now,
    )
    assert res_up.dispatched is True
    assert calls[-1].data == {"entity_id": "number.ac_speed", "value": 2}

    # Simulate hardware settling at step 2: holds step 2 down to 13%, switches back to step 1 at 12%.
    hass.states.async_set("number.ac_speed", "2", {"min": 0, "max": 10, "step": 1})
    for pct in (14.0, 13.0):
        res_down_hold = await num_int.async_apply(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=pct),
            now_utc=now,
        )
        assert res_down_hold.coalesced is True, pct
        assert res_down_hold.reason == "step_hysteresis", pct

    res_down = await num_int.async_apply(
        ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=12.0),
        now_utc=now,
    )
    assert res_down.dispatched is True
    assert calls[-1].data == {"entity_id": "number.ac_speed", "value": 1}

    # Endpoint snap: >= 99.5% and <= 1.5% always dispatch immediately when not converged.
    hass.states.async_set("number.ac_speed", "9", {"min": 0, "max": 10, "step": 1})
    num_int._last_applied_command = None
    assert (
        await num_int.async_apply(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=99.5),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data["value"] == 10

    hass.states.async_set("number.ac_speed", "2", {"min": 0, "max": 10, "step": 1})
    num_int._last_applied_command = None
    assert (
        await num_int.async_apply(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=1.5),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data["value"] == 1

    # Step 0 (OFF) -> active 10% is NEVER coalesced.
    hass.states.async_set("number.ac_speed", "0", {"min": 0, "max": 10, "step": 1})
    num_int._last_applied_command = None
    assert (
        await num_int.async_apply(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=5.0),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data["value"] == 1

    # P1 emergency bypasses step hysteresis even inside 15%..17% band.
    hass.states.async_set("number.ac_speed", "1", {"min": 0, "max": 10, "step": 1})
    num_int._last_applied_command = None
    res_p1 = await num_int.async_apply(
        ActuatorCommand(
            "number.ac_speed",
            ActuatorRole.EXHAUST_FAN,
            True,
            level_pct=16.0,
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        ),
        now_utc=now,
    )
    assert res_p1.dispatched is True
    assert calls[-1].data["value"] == 2

    # 2) Non-zero min_v (1..10, span=9): raw_val=1 (OFF) never coalesces; raw_val=2 holds around 18%.
    hass.states.async_set("number.min1_speed", "1", {"min": 1, "max": 10, "step": 1})
    num_min1 = NumberActuatorAdapter(
        hass,
        actuator_id="number.min1_speed",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.min1_speed",
        default_max=10.0,
        integer_steps=True,
        write_guard=no_guard,
    )
    assert (
        await num_min1.async_apply(
            ActuatorCommand("number.min1_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=5.0),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data["value"] == 2

    hass.states.async_set("number.min1_speed", "2", {"min": 1, "max": 10, "step": 1})
    assert (
        await num_min1.async_apply(
            ActuatorCommand("number.min1_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=18.0),
            now_utc=now,
        )
    ).reason == "step_hysteresis"
    assert (
        await num_min1.async_apply(
            ActuatorCommand("number.min1_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data["value"] == 3

    # 3) Non-integer stepped number (0..10, step=1) + min_dim_percent applied before hysteresis.
    hass.states.async_set("number.float_step", "0.0", {"min": 0.0, "max": 10.0, "step": 1.0})
    num_float = NumberActuatorAdapter(
        hass,
        actuator_id="number.float_step",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.float_step",
        min_dim_percent=16.0,
        default_max=10.0,
        integer_steps=False,
        write_guard=no_guard,
    )
    # At 0.0 (OFF), active command never coalesces.
    assert (
        await num_float.async_apply(
            ActuatorCommand("number.float_step", ActuatorRole.EXHAUST_FAN, True, level_pct=5.0),
            now_utc=now,
        )
    ).dispatched is True
    # At 1.0 with min_dim_percent=16%, level_pct=5% becomes effective_pct=16% -> holds step 1.
    hass.states.async_set("number.float_step", "1.0", {"min": 0.0, "max": 10.0, "step": 1.0})
    num_float._last_applied_command = None
    assert (
        await num_float.async_apply(
            ActuatorCommand("number.float_step", ActuatorRole.EXHAUST_FAN, True, level_pct=5.0),
            now_utc=now,
        )
    ).reason == "step_hysteresis"
    # With min_dim_percent=18%, level_pct=5% becomes effective_pct=18% -> crosses hysteresis, dispatches 2.0.
    num_float_high = NumberActuatorAdapter(
        hass,
        actuator_id="number.float_step",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.float_step",
        min_dim_percent=18.0,
        default_max=10.0,
        integer_steps=False,
        write_guard=no_guard,
    )
    assert (
        await num_float_high.async_apply(
            ActuatorCommand("number.float_step", ActuatorRole.EXHAUST_FAN, True, level_pct=5.0),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data["value"] == 2.0

    # 4) Fine 1% dimmer (0..100, step=1) is bypassed (step_pct=1.0 < 5.0).
    hass.states.async_set("number.fine_dim", "10", {"min": 0, "max": 100, "step": 1})
    num_fine = NumberActuatorAdapter(
        hass,
        actuator_id="number.fine_dim",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="number.fine_dim",
        write_guard=no_guard,
    )
    assert (
        await num_fine.async_apply(
            ActuatorCommand("number.fine_dim", ActuatorRole.GROW_LIGHT, True, level_pct=11.0),
            now_utc=now,
        )
    ).dispatched is True

    # 5) Direct edge-case guards: OFF, unavailable/non-finite state, infinite/zero span.
    assert (
        num_int._is_within_step_hysteresis(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, False, level_pct=0.0)
        )
        is False
    )
    hass.states.async_set("number.ac_speed", "unavailable", {"min": 0, "max": 10, "step": 1})
    assert (
        num_int._is_within_step_hysteresis(
            ActuatorCommand("number.ac_speed", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0)
        )
        is False
    )
    hass.states.async_set("number.float_step", "1.0", {"min": -1e308, "max": 1e308, "step": 1.0})
    assert (
        num_float._is_within_step_hysteresis(
            ActuatorCommand("number.float_step", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0)
        )
        is False
    )


async def test_fan_actuator_step_hysteresis_coarse_capped_and_bypasses(
    hass: HomeAssistant,
) -> None:
    """Verify FanActuatorAdapter step hysteresis across 10%/25%/33%/50% steps and bypasses."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)
    calls = register_recording_services(
        hass, {"fan": ("set_percentage", "set_preset_mode", "turn_on", "turn_off")}
    )
    speed_feat = int(FanEntityFeature.SET_SPEED)
    both_feat = int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE)

    fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.step_hyst",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.step_hyst",
        write_guard=no_guard,
    )

    # 1) 10% step fan: holds 10% at 16%/17%, switches at 18%; holds 20% at 13%, switches at 12%.
    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 10, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=17.0),
            now_utc=now,
        )
    ).reason == "step_hysteresis"
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=18.0),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data == {"entity_id": "fan.step_hyst", "percentage": 18}

    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 20, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=13.0),
            now_utc=now,
        )
    ).reason == "step_hysteresis"
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=12.0),
            now_utc=now,
        )
    ).dispatched is True

    # 2) 25% 4-step fan: capped extra margin (+3% -> radius 15.5% around 50%).
    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 50, "percentage_step": 25.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=65.0),
            now_utc=now,
        )
    ).reason == "step_hysteresis"
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=66.0),
            now_utc=now,
        )
    ).dispatched is True

    # 3) 33.33% 3-step fan and 50% 2-step fan: capped ±3% margin ensures max_exhaust_pct=80%
    # reaches top speed cleanly without stalling below midpoint+margin.
    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 33, "percentage_step": 33.33, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=52.0),
            now_utc=now,
        )
    ).reason == "step_hysteresis"
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=53.0),
            now_utc=now,
        )
    ).dispatched is True

    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 50, "percentage_step": 50.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=77.0),
            now_utc=now,
        )
    ).reason == "step_hysteresis"
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=80.0),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-1].data == {"entity_id": "fan.step_hyst", "percentage": 80}

    # 4) Malformed percentage_step=200.0 and missing percentage_step are bypassed.
    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 10, "percentage_step": 200.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0),
            now_utc=now,
        )
    ).dispatched is True

    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 10, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0),
            now_utc=now,
        )
    ).dispatched is True

    # 5) Matched preset_mode command is ALWAYS bypassed; unmatched preset falls through to speed.
    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {
            "percentage": 10,
            "percentage_step": 10.0,
            "preset_mode": "Eco",
            "preset_modes": ["Eco", "Boost"],
            "supported_features": both_feat,
        },
    )
    fan._last_applied_command = None
    res_preset = await fan.async_apply(
        ActuatorCommand(
            "fan.step_hyst",
            ActuatorRole.EXHAUST_FAN,
            True,
            level_pct=16.0,
            preset_mode="boost",
        ),
        now_utc=now,
    )
    assert res_preset.dispatched is True
    assert calls[-1].service == "set_preset_mode"

    fan._last_applied_command = None
    res_unmatched = await fan.async_apply(
        ActuatorCommand(
            "fan.step_hyst",
            ActuatorRole.EXHAUST_FAN,
            True,
            level_pct=16.0,
            preset_mode="nonexistent",
        ),
        now_utc=now,
    )
    assert res_unmatched.reason == "step_hysteresis"

    # 6) OFF -> ON, percentage=0/None, endpoint snap (>=99.5 / <=1.5), and missing SET_SPEED/level.
    hass.states.async_set(
        "fan.step_hyst",
        "off",
        {"percentage": 10, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=16.0),
            now_utc=now,
        )
    ).dispatched is True

    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 0, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=5.0),
            now_utc=now,
        )
    ).dispatched is True

    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 93, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=99.5),
            now_utc=now,
        )
    ).dispatched is True

    hass.states.async_set(
        "fan.step_hyst",
        "on",
        {"percentage": 8, "percentage_step": 10.0, "supported_features": speed_feat},
    )
    fan._last_applied_command = None
    assert (
        await fan.async_apply(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=1.5),
            now_utc=now,
        )
    ).dispatched is True

    # Direct method checks for OFF command and missing level/SET_SPEED.
    assert (
        fan._is_within_step_hysteresis(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, False, level_pct=0.0)
        )
        is False
    )
    assert (
        fan._is_within_step_hysteresis(
            ActuatorCommand("fan.step_hyst", ActuatorRole.EXHAUST_FAN, True, level_pct=None)
        )
        is False
    )
