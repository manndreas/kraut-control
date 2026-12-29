"""Deterministic unit and Home Assistant integration tests for Modular Irrigation."""

from __future__ import annotations

import math
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import ATTR_ENTITY_ID, CONF_NAME
from homeassistant.core import HomeAssistant, ServiceCall, State
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.kraut_control.coercion import opt_float
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_OPERATING_MODE,
    CONF_PH_SENSOR,
    CONF_PHASE_DAY,
    CONF_PULSE_SECONDS,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine import (
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
    OperatingMode,
    PhotoperiodWindow,
    PriorityTier,
    SubstrateType,
    evaluate_irrigation_zone,
    has_custom_vwc_band,
    resolve_zone_vwc_band,
)
from custom_components.kraut_control.engine.irrigation import (
    effective_pulse_seconds,
    next_eligible_interval_utc,
)
from custom_components.kraut_control.engine.profiles import get_substrate_profile
from custom_components.kraut_control.frontend.widgets.irrigation import (
    build_irrigation_overview_response,
)
from custom_components.kraut_control.persistence import StoredGrowboxState

from ._helpers import make_growbox_entry


def _require_state(hass: HomeAssistant, entity_id: str) -> State:
    """Return the Home Assistant state for ``entity_id``, asserting it exists."""
    state = hass.states.get(entity_id)
    assert state is not None, f"Expected state for {entity_id}"
    return state


def _register_valve_and_light_services(hass: HomeAssistant) -> list[ServiceCall]:
    """Register recording stub services for valve and light domains if not already present."""
    calls: list[ServiceCall] = []

    async def _record(call: ServiceCall) -> None:
        calls.append(call)

    for srv in ("open_valve", "close_valve", "set_valve_position"):
        if not hass.services.has_service("valve", srv):
            hass.services.async_register("valve", srv, _record)
    for srv in ("turn_on", "turn_off"):
        if not hass.services.has_service("light", srv):
            hass.services.async_register("light", srv, _record)
    return calls


def _midday_window() -> PhotoperiodWindow:
    return PhotoperiodWindow(
        is_lights_on=True,
        minutes_into_period=240.0,
        minutes_until_transition=360.0,
        in_pre_dark_purge=False,
    )


def _dark_window() -> PhotoperiodWindow:
    return PhotoperiodWindow(
        is_lights_on=False,
        minutes_into_period=120.0,
        minutes_until_transition=480.0,
        in_pre_dark_purge=False,
    )


def test_five_layer_flood_and_hardware_safety_interlocks() -> None:
    """Verify Leak, Empty-Reservoir/Dry-Run, Pulse-Watchdog, Daily-Cap, and closed-loop dVWC."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z1",
        name="Coco Bed",
        actuator_id="valve.coco",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=90.0,
    )

    # Layer 1: Leak sensor triggers immediate P0 lockout
    r_leak = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, leak_detected=True),
        state=IrrigationZonePersistentState(pulse_started_at=now - timedelta(seconds=4)),
    )
    assert r_leak.status is IrrigationZoneStatus.LOCKED_LEAK
    assert r_leak.command.turn_on is False
    assert r_leak.command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert r_leak.command.level_pct == 0.0
    assert r_leak.state.locked_status is IrrigationZoneStatus.LOCKED_LEAK
    assert any(
        ev.code == "irrigation_leak_lockout" and ev.target_id == "z1" for ev in r_leak.safety_events
    )

    # Layer 2: Dry-run wattage (< 3 W after 5 s startup grace) & float-switch empty reservoir.
    # During the 5 s startup grace window, low pump wattage must not falsely lock out.
    r_grace = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, pump_power_w=0.8),
        state=IrrigationZonePersistentState(pulse_started_at=now - timedelta(seconds=4.9)),
    )
    assert r_grace.status is IrrigationZoneStatus.PULSING
    assert r_grace.command.turn_on is True

    # At exact 3.0 W load threshold or non-finite power reading after grace, pulse continues.
    for safe_watts in (3.0, math.nan):
        r_loaded = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(
                soil_moisture_vwc_pct=30.0,
                pump_power_w=safe_watts,
            ),
            state=IrrigationZonePersistentState(pulse_started_at=now - timedelta(seconds=7)),
        )
        assert r_loaded.status is IrrigationZoneStatus.PULSING
        assert r_loaded.command.turn_on is True

    # At exact 5.0 s elapsed with < 3.0 W, dry-run trips LOCKED_EMPTY_RESERVOIR.
    r_dry = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, pump_power_w=2.9),
        state=IrrigationZonePersistentState(pulse_started_at=now - timedelta(seconds=5)),
    )
    assert r_dry.status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    assert r_dry.command.turn_on is False
    assert r_dry.command.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD

    # Float switch reporting empty reservoir trips lockout even while idle (no active pulse).
    r_float = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, reservoir_empty=True),
    )
    assert r_float.status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
    assert r_float.command.turn_on is False

    # Layer 3: Max-pulse runtime watchdog trips at >= 30s
    r_wd = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
        state=IrrigationZonePersistentState(pulse_started_at=now - timedelta(seconds=31)),
    )
    assert r_wd.status is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
    assert r_wd.command.turn_on is False

    # Layer 4: Reboot-persisted daily runtime cap trips at >= 90s
    r_cap = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, actuator_is_on=True),
        state=IrrigationZonePersistentState(daily_runtime_seconds=85.0),
        dt_seconds=6.0,
    )
    assert r_cap.status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    assert r_cap.command.turn_on is False

    # Layer 5: Closed-loop dVWC response watchdog catches dislodged dripper / dead probe
    # Coco requires >= 2.0% rise after 2 pulses; probe stays flat at 34.0% -> LOCKED
    st = IrrigationZonePersistentState()
    for _ in range(2):
        p_start = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.0),
            state=st,
        )
        assert p_start.status is IrrigationZoneStatus.PULSING
        assert p_start.command.turn_on is True
        now += timedelta(seconds=12)

        p_soak = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.0),
            state=p_start.state,
            dt_seconds=12.0,
        )
        assert p_soak.status is IrrigationZoneStatus.SOAKING
        assert p_soak.command.turn_on is False

        now += timedelta(minutes=2)
        mid_soak = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.2),
            state=p_soak.state,
            dt_seconds=120.0,
        )
        assert mid_soak.status is IrrigationZoneStatus.SOAKING

        now += timedelta(minutes=3)
        after_soak = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.2),
            state=mid_soak.state,
            dt_seconds=180.0,
        )
        st = after_soak.state

    assert st.locked_status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE

    # Latched NO_MOISTURE_RESPONSE stays locked on subsequent ticks + survives Store serialization
    still_locked = evaluate_irrigation_zone(
        now_utc=now + timedelta(minutes=1),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.2),
        state=st,
    )
    assert still_locked.status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE

    env = StoredGrowboxState(irrigation_zones={"z1": st})
    restored = StoredGrowboxState.from_dict(env.to_dict())
    assert (
        restored.irrigation_zones["z1"].locked_status
        is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE
    )
    bad_lock = StoredGrowboxState.from_dict(
        {"irrigation_zones": {"z1": {"locked_status": "bogus_status"}}}
    )
    assert bad_lock.irrigation_zones["z1"].locked_status is None


def test_crop_steering_saturation_interval_advisor_standby_and_drift() -> None:
    """Verify Pulse & Soak completion, daytime guard, interval mode, Advisor, and EC/pH drift."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    assert resolve_zone_vwc_band(SubstrateType.LIVING_SOIL, GrowthPhase.EARLY_VEG).low == 48.0
    assert resolve_zone_vwc_band(SubstrateType.LIVING_SOIL, GrowthPhase.LATE_FLOWER).low == 45.0

    coco_cfg = IrrigationZoneConfig(
        zone_id="z1",
        name="Pot 1",
        actuator_id="valve.p1",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
    )

    # Reaching target VWC >= 62% at end of soak finishes cycle cleanly -> IDLE
    saturated = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(
            soil_moisture_vwc_pct=63.5,
            ec_ms_cm=4.1,
            ph=7.4,
            water_temp_c=27.5,
        ),
        state=IrrigationZonePersistentState(
            soak_until=now - timedelta(seconds=1),
            cycle_baseline_vwc_pct=34.0,
            pulses_in_current_cycle=2,
        ),
    )
    assert saturated.status is IrrigationZoneStatus.IDLE
    assert saturated.nutrient_drift_detected is True
    assert {ev.code for ev in saturated.safety_events} == {
        "reservoir_ec_drift",
        "reservoir_ph_drift",
        "reservoir_temp_drift",
    }
    assert all(ev.target_id == "z1" for ev in saturated.safety_events)

    dark_blocked = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        photoperiod=_dark_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
    )
    assert dark_blocked.status is IrrigationZoneStatus.DARK_WINDOW_BLOCKED
    assert dark_blocked.command.turn_on is False

    advisor_res = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.LATE_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
    )
    assert advisor_res.command.turn_on is False
    assert advisor_res.advisor_recommendation is not None
    assert advisor_res.advisor_reason_key == "dryback_reached"
    assert advisor_res.advisor_pulse_seconds == 12.0

    # Interval mode: dark blocked -> midday pulse -> mid-pulse hold -> complete -> not yet due
    int_cfg = IrrigationZoneConfig(
        zone_id="z2",
        name="Soil Bed",
        actuator_id="switch.pump",
        substrate=SubstrateType.STANDARD_SOIL,
        mode=IrrigationMode.INTERVAL,
        interval_hours=24.0,
        pulse_seconds=20.0,
    )
    int_dark = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_dark_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
    )
    assert int_dark.status is IrrigationZoneStatus.DARK_WINDOW_BLOCKED

    int_start = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
    )
    assert int_start.status is IrrigationZoneStatus.PULSING
    assert int_start.command.turn_on is True

    int_mid = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=10),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=int_start.state,
        dt_seconds=10.0,
    )
    assert int_mid.status is IrrigationZoneStatus.PULSING
    assert int_mid.command.turn_on is True

    int_done = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=21),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=int_mid.state,
        dt_seconds=11.0,
    )
    assert int_done.status is IrrigationZoneStatus.IDLE
    assert int_done.command.turn_on is False

    int_wait = evaluate_irrigation_zone(
        now_utc=now + timedelta(hours=4),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=int_done.state,
    )
    assert int_wait.status is IrrigationZoneStatus.IDLE
    assert int_wait.command.turn_on is False

    # Standby / Drying mode stays STANDBY unless manual Water Now is requested
    stby = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.DRYING,
        photoperiod=_dark_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
    )
    assert stby.status is IrrigationZoneStatus.STANDBY

    man = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_dark_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=IrrigationZonePersistentState(manual_pulse_requested=True),
    )
    assert man.status is IrrigationZoneStatus.MANUAL_PULSE
    assert man.command.turn_on is True

    man_mid = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=5),
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_dark_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=man.state,
        dt_seconds=5.0,
    )
    assert man_mid.status is IrrigationZoneStatus.MANUAL_PULSE


def test_exact_boundary_pulse_completion_and_mid_cycle_dripper_detachment() -> None:
    """Verify exact watchdog/cap pulse completion and incremental dVWC dripper detachment."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)

    # 1) pulse_seconds == max_pulse_watchdog_seconds == daily_max_seconds == 20s:
    # Completing the single 20s pulse at t=20s succeeds cleanly without false lockout
    exact_cfg = IrrigationZoneConfig(
        zone_id="z_exact",
        name="Single Daily Shot",
        actuator_id="switch.pump",
        substrate=SubstrateType.STANDARD_SOIL,
        mode=IrrigationMode.INTERVAL,
        interval_hours=24.0,
        pulse_seconds=20.0,
        max_pulse_watchdog_seconds=20.0,
        daily_max_seconds=20.0,
    )
    started = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=exact_cfg,
        telemetry=IrrigationZoneTelemetry(),
    )
    assert started.status is IrrigationZoneStatus.PULSING

    completed = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=20),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=exact_cfg,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True),
        state=started.state,
        dt_seconds=20.0,
    )
    assert completed.status is IrrigationZoneStatus.IDLE
    assert completed.state.locked_status is None
    assert completed.state.last_completed_watering_at == now + timedelta(seconds=20)

    # Idle tick at daily_s == 20.0 stays IDLE; a new watering demand at cap trips LOCKED_DAILY_CAP
    idle_next = evaluate_irrigation_zone(
        now_utc=now + timedelta(minutes=1),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=exact_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=completed.state,
    )
    assert idle_next.status is IrrigationZoneStatus.IDLE

    over_cap = evaluate_irrigation_zone(
        now_utc=now + timedelta(minutes=2),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=IrrigationZoneConfig(
            zone_id="z_exact",
            name="Single Daily Shot",
            actuator_id="switch.pump",
            substrate=SubstrateType.COCO_ROCKWOOL,
            mode=IrrigationMode.MOISTURE_AUTOPILOT,
            pulse_seconds=10.0,
            daily_max_seconds=20.0,
        ),
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
        state=IrrigationZonePersistentState(daily_runtime_seconds=20.0),
    )
    assert over_cap.status is IrrigationZoneStatus.LOCKED_DAILY_CAP

    # 2) Mid-cycle dripper detachment + transient None BLE dropout preservation
    coco_cfg = IrrigationZoneConfig(
        zone_id="z_coco",
        name="Coco Pot",
        actuator_id="valve.coco",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        daily_max_seconds=300.0,
    )
    p1 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.0),
    )
    now += timedelta(seconds=12)
    s1 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.0),
        state=p1.state,
        dt_seconds=12.0,
    )
    # Soak 1 ends at 38.0% (+4% >= 2%): advances baseline anchor to 38.0% and starts Pulse 2
    now += timedelta(minutes=5)
    p2 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=38.0),
        state=s1.state,
    )
    assert p2.status is IrrigationZoneStatus.PULSING
    assert p2.state.cycle_baseline_vwc_pct == 38.0
    assert p2.state.pulses_in_current_cycle == 0

    # Dripper detaches now! Pulse 2 finishes, then BLE probe drops None for 1 tick at soak end
    now += timedelta(seconds=12)
    s2 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=38.0),
        state=p2.state,
        dt_seconds=12.0,
    )
    now += timedelta(minutes=5)
    ble_dropout = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=None),
        state=s2.state,
    )
    assert ble_dropout.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE
    assert any(
        ev.code == "irrigation_vwc_sensor_unavailable" and ev.target_id == "z_coco"
        for ev in ble_dropout.safety_events
    )
    assert ble_dropout.state.cycle_baseline_vwc_pct == 38.0
    assert ble_dropout.state.pulses_in_current_cycle == 1

    # Probe reconnects still flat at 38.2%: Pulse 3 runs and locks out on NO_MOISTURE_RESPONSE
    now += timedelta(seconds=30)
    p3 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=38.2),
        state=ble_dropout.state,
    )
    now += timedelta(seconds=12)
    s3 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=38.2),
        state=p3.state,
        dt_seconds=12.0,
    )
    now += timedelta(minutes=5)
    locked = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=38.2),
        state=s3.state,
    )
    assert locked.status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE


async def test_irrigation_subentry_entities_water_now_and_lockout_reset_in_ha(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify end-to-end HA subentry entities, Water Now button, leak lockout, and reset."""
    freezer.move_to(datetime(2026, 6, 15, 6, 0, tzinfo=UTC))
    valve_calls = _register_valve_and_light_services(hass)

    hass.states.async_set("sensor.tent_t", "24.5")
    hass.states.async_set("sensor.tent_h", "55.0")
    hass.states.async_set("light.led", "on")
    hass.states.async_set("valve.bed_1", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.bed_1_vwc", "54.0")
    hass.states.async_set("sensor.res_ec", "2.1")
    hass.states.async_set("sensor.res_ph", "5.9")
    hass.states.async_set("sensor.res_temp", "20.2")
    hass.states.async_set("binary_sensor.res_empty", "off")
    hass.states.async_set("binary_sensor.floor_leak", "off")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1.get("flow_id"))
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Coco Tent",
            CONF_TEMP_SENSORS: ["sensor.tent_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.tent_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 7,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.led",
            CONF_LIGHTS_ON_TIME: time(0, 0).isoformat(),
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done.get("type") == FlowResultType.CREATE_ENTRY
    entry = done.get("result")
    assert entry is not None

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_menu.get("flow_id")),
        {"next_step_id": "auxiliary_sensors"},
    )
    opt_done = await hass.config_entries.options.async_configure(
        str(opt_aux.get("flow_id")),
        {CONF_LEAK_SENSOR: "binary_sensor.floor_leak"},
    )
    assert opt_done.get("type") == FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    irr_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    irr_done = await hass.config_entries.subentries.async_configure(
        str(irr_init.get("flow_id")),
        {
            CONF_ZONE_NAME: "Bed 1",
            CONF_IRRIGATION_ACTUATOR: "valve.bed_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.bed_1_vwc",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 12,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
            SECTION_IRRIGATION_SENSORS: {
                CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.res_empty",
                CONF_EC_SENSOR: "sensor.res_ec",
                CONF_PH_SENSOR: "sensor.res_ph",
                CONF_WATER_TEMP_SENSOR: "sensor.res_temp",
            },
        },
    )
    assert irr_done.get("type") == FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    assert _require_state(hass, "sensor.bed_1_irrigation_status").state == "idle"
    ec_state = _require_state(hass, "sensor.bed_1_reservoir_ec")
    assert float(ec_state.state) == pytest.approx(2.1)
    assert ec_state.attributes.get("device_class") == "conductivity"
    assert ec_state.attributes.get("unit_of_measurement") == "mS/cm"
    # Lockout reset button is unavailable while no safety lockout is active
    assert _require_state(hass, "button.bed_1_reset_irrigation_lockout").state == "unavailable"
    assert float(_require_state(hass, "sensor.bed_1_soil_moisture").state) == pytest.approx(54.0)
    assert float(_require_state(hass, "sensor.bed_1_reservoir_ph").state) == pytest.approx(5.9)
    assert float(
        _require_state(hass, "sensor.bed_1_reservoir_water_temperature").state
    ) == pytest.approx(20.2)
    assert _require_state(hass, "binary_sensor.bed_1_reservoir_ec_ph_temp_drift").state == "off"

    # Water Now opens valve.bed_1 and schedules the exact pulse-end wakeup timer
    await hass.services.async_call(
        "button",
        "press",
        {ATTR_ENTITY_ID: "button.bed_1_water_now_bounded_pulse"},
        blocking=True,
    )
    assert _require_state(hass, "sensor.bed_1_irrigation_status").state == "manual_pulse"
    assert any(
        c.service == "open_valve" and c.data.get(ATTR_ENTITY_ID) == "valve.bed_1"
        for c in valve_calls
    )

    # Fire exact 13s wakeup timer -> pulse ends automatically and resets daily budget on rollover
    freezer.tick(timedelta(seconds=13))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()
    assert _require_state(hass, "sensor.bed_1_irrigation_status").state == "idle"

    sub_id = next(iter(entry.runtime_data.coordinator.irrigation_zone_subentries)).subentry_id
    assert entry.runtime_data.state.irrigation_zones[sub_id].daily_runtime_seconds > 0.0
    entry.runtime_data.state.daily_budget_date = "2020-01-01"
    entry.runtime_data.state.maintenance_pause_until = dt_util.utcnow() - timedelta(seconds=1)
    entry.runtime_data.state.inspection_light_until = dt_util.utcnow() - timedelta(seconds=1)
    await entry.runtime_data.coordinator.async_refresh()
    assert entry.runtime_data.state.daily_budget_date != "2020-01-01"
    assert entry.runtime_data.state.irrigation_zones[sub_id].daily_runtime_seconds == pytest.approx(
        0.0
    )

    # Trigger floor water-leak sensor -> immediate P0 emergency lockout & close_valve
    valve_calls.clear()
    hass.states.async_set("valve.bed_1", "open", {"supported_features": 0})
    hass.states.async_set("binary_sensor.floor_leak", "on")
    await hass.async_block_till_done()

    assert _require_state(hass, "sensor.bed_1_irrigation_status").state == "locked_leak"
    assert _require_state(hass, "binary_sensor.bed_1_irrigation_safety_lockout").state == "on"
    assert _require_state(hass, "button.bed_1_reset_irrigation_lockout").state != "unavailable"
    assert any(
        c.service == "close_valve" and c.data.get(ATTR_ENTITY_ID) == "valve.bed_1"
        for c in valve_calls
    )

    hass.states.async_set("binary_sensor.floor_leak", "off")
    await hass.services.async_call(
        "button",
        "press",
        {ATTR_ENTITY_ID: "button.bed_1_reset_irrigation_lockout"},
        blocking=True,
    )
    assert _require_state(hass, "binary_sensor.bed_1_irrigation_safety_lockout").state == "off"
    assert _require_state(hass, "sensor.bed_1_irrigation_status").state == "idle"
    assert _require_state(hass, "button.bed_1_reset_irrigation_lockout").state == "unavailable"


def test_bounded_final_pulse_completes_without_overshoot_or_false_daily_cap_lockout() -> None:
    """Bounded pulse (remaining budget < pulse_seconds) must end on budget without false lockout."""
    t0 = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_bound",
        name="Bounded Zone",
        actuator_id="switch.pump",
        substrate=SubstrateType.STANDARD_SOIL,
        mode=IrrigationMode.INTERVAL,
        interval_hours=24.0,
        pulse_seconds=20.0,
        max_pulse_watchdog_seconds=60.0,
        daily_max_seconds=50.0,
    )

    # Remaining daily budget is 10s (< 20s pulse_seconds) -> pulse is bounded to 10s
    started = evaluate_irrigation_zone(
        now_utc=t0,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=IrrigationZonePersistentState(daily_runtime_seconds=40.0),
    )
    assert started.status is IrrigationZoneStatus.PULSING
    assert started.state.pulse_target_seconds == pytest.approx(10.0)
    assert started.next_transition_utc == t0 + timedelta(seconds=10)

    # Mid-pulse tick at t=5s preserves the 10s cutoff (must NOT extend next_transition_utc to t+20s)
    mid = evaluate_irrigation_zone(
        now_utc=t0 + timedelta(seconds=5),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True),
        state=started.state,
        dt_seconds=5.0,
    )
    assert mid.status is IrrigationZoneStatus.PULSING
    assert mid.next_transition_utc == t0 + timedelta(seconds=10)

    # Exact completion at t=10s (daily_s == 50.0) finishes cleanly as IDLE without LOCKED_DAILY_CAP
    done = evaluate_irrigation_zone(
        now_utc=t0 + timedelta(seconds=10),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True),
        state=mid.state,
        dt_seconds=5.0,
    )
    assert done.status is IrrigationZoneStatus.IDLE
    assert done.state.locked_status is None
    assert done.state.daily_runtime_seconds == pytest.approx(50.0)
    assert done.command.turn_on is False


def test_soak_reaching_target_vwc_does_not_false_lock_no_moisture_response() -> None:
    """Reaching target VWC high bound completes cleanly even if final top-off delta < min_delta."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    coco_cfg = IrrigationZoneConfig(
        zone_id="z_topoff",
        name="Coco Topoff",
        actuator_id="valve.coco",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
    )
    # Coco flower target high = 62.0%, min_delta_vwc = 2.0%, max_unresponsive = 2.
    # Baseline was already 61.0%; final pulse brings VWC to 62.4% (+1.4% < 2.0%): must finish IDLE
    res = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        photoperiod=_midday_window(),
        config=coco_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=62.4),
        state=IrrigationZonePersistentState(
            soak_until=now - timedelta(seconds=1),
            cycle_baseline_vwc_pct=61.0,
            pulses_in_current_cycle=2,
        ),
    )
    assert res.status is IrrigationZoneStatus.IDLE
    assert res.state.locked_status is None
    assert res.command.reason_key == "target_vwc_reached"


async def test_mid_pulse_mode_switch_closes_valve_and_unavailable_leak_sensor_is_fail_safe(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Mode switch mid-pulse must close valve; unavailable leak sensor pauses auto watering."""
    freezer.move_to(datetime(2026, 6, 15, 6, 0, tzinfo=UTC))
    valve_calls = _register_valve_and_light_services(hass)

    hass.states.async_set("sensor.ms_t", "24.5")
    hass.states.async_set("sensor.ms_h", "55.0")
    hass.states.async_set("light.ms_led", "on")
    hass.states.async_set("valve.ms_bed", "closed", {"supported_features": 0})
    hass.states.async_set("binary_sensor.ms_leak", "off")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1.get("flow_id"))
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Safety Tent",
            CONF_TEMP_SENSORS: ["sensor.ms_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ms_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 7,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.ms_led",
            CONF_LIGHTS_ON_TIME: time(0, 0).isoformat(),
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry = done.get("result")
    assert entry is not None

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_menu.get("flow_id")),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_aux.get("flow_id")),
        {CONF_LEAK_SENSOR: "binary_sensor.ms_leak"},
    )
    await hass.async_block_till_done()

    irr_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(irr_init.get("flow_id")),
        {
            CONF_ZONE_NAME: "Safety Bed",
            CONF_IRRIGATION_ACTUATOR: "valve.ms_bed",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: "interval",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 30,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    await hass.async_block_till_done()
    loaded = hass.config_entries.async_get_entry(entry.entry_id)
    assert loaded is not None
    coord = loaded.runtime_data.coordinator
    sub_id = next(iter(coord.irrigation_zone_subentries)).subentry_id

    # 1) Autopilot -> Standby mid-pulse must immediately dispatch close_valve
    coord.stored_state.irrigation_zones[sub_id] = IrrigationZonePersistentState(
        pulse_started_at=dt_util.utcnow() - timedelta(seconds=5),
        pulse_target_seconds=30.0,
    )
    hass.states.async_set("valve.ms_bed", "open", {"supported_features": 0})
    coord.override_tracker.clear_hold()
    valve_calls.clear()
    await coord.async_set_operating_mode(OperatingMode.STANDBY)
    assert any(
        c.domain == "valve"
        and c.service == "close_valve"
        and c.data.get(ATTR_ENTITY_ID) == "valve.ms_bed"
        for c in valve_calls
    )
    assert coord.data.irrigation_zones[sub_id].result.status is IrrigationZoneStatus.STANDBY
    assert coord.stored_state.irrigation_zones[sub_id].pulse_started_at is None

    # 2) Autopilot -> Advisor mid-pulse must also immediately dispatch close_valve
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    coord.stored_state.irrigation_zones[sub_id] = IrrigationZonePersistentState(
        pulse_started_at=dt_util.utcnow() - timedelta(seconds=5),
        pulse_target_seconds=30.0,
    )
    hass.states.async_set("valve.ms_bed", "open", {"supported_features": 0})
    coord.override_tracker.clear_hold()
    valve_calls.clear()
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    assert any(
        c.domain == "valve"
        and c.service == "close_valve"
        and c.data.get(ATTR_ENTITY_ID) == "valve.ms_bed"
        for c in valve_calls
    )
    assert coord.data.irrigation_zones[sub_id].result.status is IrrigationZoneStatus.IDLE
    assert coord.stored_state.irrigation_zones[sub_id].pulse_started_at is None

    # 3) Configured leak sensor becoming unavailable pauses automatic watering fail-safe
    await coord.async_set_operating_mode(OperatingMode.AUTOPILOT)
    coord.stored_state.irrigation_zones[sub_id] = IrrigationZonePersistentState(
        pulse_started_at=dt_util.utcnow() - timedelta(seconds=5),
        pulse_target_seconds=30.0,
    )
    hass.states.async_set("valve.ms_bed", "open", {"supported_features": 0})
    coord.override_tracker.clear_hold()
    valve_calls.clear()
    hass.states.async_set("binary_sensor.ms_leak", "unavailable")
    await hass.async_block_till_done()
    assert (
        coord.data.irrigation_zones[sub_id].result.status
        is IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE
    )
    assert any(
        c.domain == "valve"
        and c.service == "close_valve"
        and c.data.get(ATTR_ENTITY_ID) == "valve.ms_bed"
        for c in valve_calls
    )

    # Sensor returns to "off" -> failsafe clears automatically without manual lockout reset
    hass.states.async_set("valve.ms_bed", "closed", {"supported_features": 0})
    hass.states.async_set("binary_sensor.ms_leak", "off")
    await hass.async_block_till_done()
    assert (
        coord.data.irrigation_zones[sub_id].result.status
        is not IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE
    )
    assert coord.data.irrigation_zones[sub_id].result.state.locked_status is None


def test_irrigation_priority_ordering_clock_jump_non_finite_and_advisor() -> None:
    """Verify irrigation safety ordering, clock-jump cutoff, and Advisor guards."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_priority",
        name="Priority Zone",
        actuator_id="valve.priority",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=90.0,
    )

    # Layer 1 leak lockout (P0) outranks Layer 3 watchdog (P0) and Layer 4 daily cap (P1).
    leak_vs_wd = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(leak_detected=True, reservoir_empty=True),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=95.0,
            pulse_started_at=now - timedelta(seconds=35),
        ),
    )
    assert leak_vs_wd.status is IrrigationZoneStatus.LOCKED_LEAK
    assert leak_vs_wd.command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # P0 max-pulse watchdog outranks P1 daily cap and P2 empty-reservoir / dry-run wattage
    wd_and_empty = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(reservoir_empty=True, pump_power_w=0.5),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=95.0,
            pulse_started_at=now - timedelta(seconds=35),
        ),
    )
    assert wd_and_empty.status is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
    assert wd_and_empty.command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert wd_and_empty.command.turn_on is False

    # Layer 4 daily cap (P1) outranks latched Layer 5 no-moisture-response (P1).
    cap_vs_vwc = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(leak_sensor_unavailable=True),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=95.0,
            locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
        ),
    )
    assert cap_vs_vwc.status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    assert cap_vs_vwc.command.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Latched P0 watchdog or P1 daily cap must not be downgraded to P2 empty reservoir
    latched_p0 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(reservoir_empty=True),
        state=IrrigationZonePersistentState(
            locked_status=IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
        ),
    )
    assert latched_p0.status is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
    assert latched_p0.command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # Active P1 leak_sensor_unavailable outranks new P2 empty-reservoir trigger,
    # while an already latched LOCKED_EMPTY_RESERVOIR stays latched during sensor flicker.
    unavail_and_empty = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(leak_sensor_unavailable=True, reservoir_empty=True),
        state=IrrigationZonePersistentState(pulse_started_at=now - timedelta(seconds=5)),
    )
    assert unavail_and_empty.status is IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE
    assert unavail_and_empty.command.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    latched_empty_unavail = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(leak_sensor_unavailable=True),
        state=IrrigationZonePersistentState(
            locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
        ),
    )
    assert latched_empty_unavail.status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR

    # Backward NTP clock jump mid-pulse must fail-safe close immediately instead of extending
    clock_back = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True),
        state=IrrigationZonePersistentState(
            pulse_started_at=now + timedelta(minutes=5),
            pulse_target_seconds=12.0,
        ),
    )
    assert clock_back.command.turn_on is False
    assert clock_back.command.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert clock_back.state.pulse_started_at is None

    # Backward clock jump during soak caps soak_until to soak_minutes
    soak_back = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=IrrigationZonePersistentState(soak_until=now + timedelta(hours=3)),
    )
    assert soak_back.status is IrrigationZoneStatus.SOAKING
    assert soak_back.next_transition_utc == now + timedelta(minutes=4)

    # Zero/non-positive pulse duration never emits turn_on=True (manual or auto)
    zero_cfg = IrrigationZoneConfig(
        zone_id="z_zero",
        name="Zero",
        actuator_id="valve.zero",
        mode=IrrigationMode.INTERVAL,
        pulse_seconds=0.0,
    )
    zero_man = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=zero_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=IrrigationZonePersistentState(manual_pulse_requested=True),
    )
    assert zero_man.command.turn_on is False
    assert zero_man.status is IrrigationZoneStatus.IDLE

    zero_auto = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=zero_cfg,
        telemetry=IrrigationZoneTelemetry(),
    )
    assert zero_auto.command.turn_on is False
    assert zero_auto.status is IrrigationZoneStatus.IDLE

    # Non-finite dt_seconds / VWC / EC / pH / water_temp must not poison state or false-lock
    nan_soak = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(
            soil_moisture_vwc_pct=math.nan,
            ec_ms_cm=math.nan,
            ph=math.inf,
            water_temp_c=-math.inf,
            actuator_is_on=True,
        ),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=10.0,
            soak_until=now - timedelta(seconds=1),
            cycle_baseline_vwc_pct=34.0,
            pulses_in_current_cycle=2,
        ),
        dt_seconds=math.inf,
    )
    assert nan_soak.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE
    assert nan_soak.state.locked_status is None
    assert nan_soak.state.daily_runtime_seconds == pytest.approx(10.0)
    assert nan_soak.nutrient_drift_detected is False
    assert nan_soak.state.cycle_baseline_vwc_pct == pytest.approx(34.0)
    assert nan_soak.state.pulses_in_current_cycle == 2

    # Running MANUAL_PULSE keeps consistent P2 priority and manual_water_now_pulse reason
    man_start = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=IrrigationZonePersistentState(manual_pulse_requested=True),
    )
    man_mid = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=5),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True),
        state=man_start.state,
        dt_seconds=5.0,
    )
    assert man_mid.status is IrrigationZoneStatus.MANUAL_PULSE
    assert man_mid.command.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert man_mid.command.reason_key == "manual_water_now_pulse"

    # ADVISOR mode must not permanently latch LOCKED_DAILY_CAP when remaining_budget == 0
    adv_cap = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
        state=IrrigationZonePersistentState(daily_runtime_seconds=90.0),
    )
    assert adv_cap.status is IrrigationZoneStatus.IDLE
    assert adv_cap.state.locked_status is None
    assert adv_cap.command.turn_on is False
    assert adv_cap.advisor_recommendation is None
    assert adv_cap.advisor_reason_key is None
    assert adv_cap.advisor_pulse_seconds is None


def test_next_eligible_interval_utc_dst_spring_and_fall_nights() -> None:
    """Pre-lights-off deferral honors 23h spring-forward and 25h fall-back nights."""
    berlin = ZoneInfo("Europe/Berlin")
    sub = get_substrate_profile(SubstrateType.COCO_ROCKWOOL)
    post_delay = timedelta(minutes=sub.post_lights_on_delay_minutes)
    # Spring forward: 2026-03-29 02:00 CET -> 03:00 CEST (23h day).
    # Lights on 06:00 for 12h (off 18:00 CET). Within pre_lights_off_cutoff on 2026-03-28,
    # next eligible must land on 2026-03-29 06:00 CEST + post_lights_on_delay (not shifted +1h).
    spring_now_utc = datetime(2026, 3, 28, 16, 30, tzinfo=UTC)
    spring_next = next_eligible_interval_utc(
        now_utc=spring_now_utc,
        last_watered_utc=spring_now_utc - timedelta(hours=4),
        interval_hours=4.0,
        substrate=SubstrateType.COCO_ROCKWOOL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=lambda dt: dt.astimezone(berlin),
    )
    assert spring_next == datetime(2026, 3, 29, 6, 0, tzinfo=berlin).astimezone(UTC) + post_delay

    # Fall back: 2026-10-25 03:00 CEST -> 02:00 CET (25h day).
    # Within pre_lights_off_cutoff on 2026-10-24, next eligible lands on 2026-10-25 06:00 CET + delay.
    fall_now_utc = datetime(2026, 10, 24, 15, 30, tzinfo=UTC)
    fall_next = next_eligible_interval_utc(
        now_utc=fall_now_utc,
        last_watered_utc=fall_now_utc - timedelta(hours=4),
        interval_hours=4.0,
        substrate=SubstrateType.COCO_ROCKWOOL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=lambda dt: dt.astimezone(berlin),
    )
    assert fall_next == datetime(2026, 10, 25, 6, 0, tzinfo=berlin).astimezone(UTC) + post_delay


def test_effective_pulse_seconds_sanitizes_non_finite_and_sets_event_target_id() -> None:
    """effective_pulse_seconds handles NaN/inf and irrigation events set target_id."""
    assert effective_pulse_seconds(math.nan, 30.0, 90.0) == (0.0, None)
    assert effective_pulse_seconds(20.0, math.inf, 90.0) == (0.0, None)
    assert effective_pulse_seconds(20.0, 30.0, -5.0) == (0.0, None)
    assert effective_pulse_seconds(20.0, 30.0, 0.0) == (0.0, None)
    assert effective_pulse_seconds(20.0, 30.0, 90.0) == (20.0, None)
    assert effective_pulse_seconds(20.0, 15.0, 90.0) == (15.0, "watchdog")
    assert effective_pulse_seconds(20.0, 15.0, 15.0) == (15.0, "watchdog")
    assert effective_pulse_seconds(20.0, 30.0, 10.0) == (10.0, "budget")
    assert effective_pulse_seconds(20.0, 30.0, 19.99) == (19.99, None)

    now = datetime(2026, 5, 1, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="zone_alpha",
        name="Alpha Bed",
        actuator_id="valve.alpha",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=90.0,
    )
    leak_res = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(leak_detected=True, ec_ms_cm=9.9),
        state=IrrigationZonePersistentState(),
    )
    assert leak_res.safety_events
    assert all(ev.target_id == "zone_alpha" for ev in leak_res.safety_events)


def test_vwc_sensor_unavailable_and_overnight_watchdog_preservation() -> None:
    """VWC loss surfaces SENSOR_UNAVAILABLE (P2) and dark cutoff keeps ΔVWC watchdog."""
    now = datetime(2026, 5, 1, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="zone_vwc_guard",
        name="Coco Bed",
        actuator_id="valve.vwc_guard",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=90.0,
    )

    # 1) Missing VWC probe in Moisture Autopilot -> explicit SENSOR_UNAVAILABLE + P2 event
    missing_vwc = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=None),
    )
    assert missing_vwc.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE
    assert missing_vwc.command.turn_on is False
    assert missing_vwc.command.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert missing_vwc.command.reason_key == "irrigation_vwc_sensor_unavailable"
    assert any(
        ev.code == "irrigation_vwc_sensor_unavailable"
        and ev.target_id == "zone_vwc_guard"
        and ev.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        for ev in missing_vwc.safety_events
    )

    # Manual Water Now remains available even when the VWC probe is offline
    manual_override = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=None),
        state=IrrigationZonePersistentState(manual_pulse_requested=True),
    )
    assert manual_override.status is IrrigationZoneStatus.MANUAL_PULSE
    assert manual_override.command.turn_on is True

    # 2) Unresponsive pulse before dark cutoff must NOT be reset by DARK_WINDOW_BLOCKED
    dark_win = _dark_window()
    p1 = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.0),
    )
    assert p1.status is IrrigationZoneStatus.PULSING
    s1 = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=12),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.0),
        state=p1.state,
        dt_seconds=12.0,
    )
    assert s1.status is IrrigationZoneStatus.SOAKING
    # Soak finishes after lights-off cutoff with no VWC rise -> DARK_WINDOW_BLOCKED keeps state
    blocked = evaluate_irrigation_zone(
        now_utc=now + timedelta(minutes=5),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=dark_win,
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=34.0),
        state=s1.state,
    )
    assert blocked.status is IrrigationZoneStatus.DARK_WINDOW_BLOCKED
    assert blocked.state.cycle_baseline_vwc_pct == pytest.approx(34.0)
    assert blocked.state.pulses_in_current_cycle == 1

    # Next morning (dripper still detached): Pulse 2 runs and trips LOCKED_NO_MOISTURE_RESPONSE
    morning = now + timedelta(hours=12)
    p2 = evaluate_irrigation_zone(
        now_utc=morning,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=33.5),
        state=blocked.state,
    )
    assert p2.status is IrrigationZoneStatus.PULSING
    assert p2.state.pulses_in_current_cycle == 1
    assert p2.state.cycle_baseline_vwc_pct == pytest.approx(33.5)
    s2 = evaluate_irrigation_zone(
        now_utc=morning + timedelta(seconds=12),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=33.5),
        state=p2.state,
        dt_seconds=12.0,
    )
    locked = evaluate_irrigation_zone(
        now_utc=morning + timedelta(minutes=5),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=33.5),
        state=s2.state,
    )
    assert locked.status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE

    # 3) Overnight dryback after repaired dripper: baseline capped by current VWC prevents false lock
    repaired_after_soak = evaluate_irrigation_zone(
        now_utc=morning + timedelta(minutes=5),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=36.0),
        state=s2.state,
    )
    assert repaired_after_soak.status is IrrigationZoneStatus.PULSING
    assert repaired_after_soak.state.locked_status is None
    assert repaired_after_soak.state.pulses_in_current_cycle == 0

    # 4) Successful evening pulse (pulses reset to 0) entering dark window drops baseline cleanly
    good_evening = evaluate_irrigation_zone(
        now_utc=now + timedelta(minutes=5),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=dark_win,
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=38.0),
        state=s1.state,
    )
    assert good_evening.status is IrrigationZoneStatus.DARK_WINDOW_BLOCKED
    assert good_evening.state.cycle_baseline_vwc_pct is None
    assert good_evening.state.pulses_in_current_cycle == 0


def test_custom_vwc_band_override_in_veg_flower_and_safety_invariants() -> None:
    """Verify per-zone custom VWC band overrides & fallback guards."""
    assert opt_float(None) is None
    assert opt_float("") is None
    assert opt_float("   ") is None
    assert opt_float(True) is None
    assert opt_float("not-a-number") is None
    assert opt_float(float("nan")) is None
    assert opt_float("42.5") == pytest.approx(42.5)
    assert opt_float(35) == pytest.approx(35.0)

    assert has_custom_vwc_band(28.0, 44.0) is True
    assert has_custom_vwc_band(28.0, None) is False
    assert has_custom_vwc_band(None, 44.0) is False
    assert has_custom_vwc_band(4.9, 44.0) is False
    assert has_custom_vwc_band(40.0, 95.1) is False
    assert has_custom_vwc_band(40.0, 42.9) is False
    assert has_custom_vwc_band(math.nan, 50.0) is False

    # Valid override applies consistently across Veg and Flower
    veg_custom = resolve_zone_vwc_band(
        SubstrateType.COCO_ROCKWOOL,
        GrowthPhase.EARLY_VEG,
        custom_low_pct=28.0,
        custom_high_pct=44.0,
    )
    flw_custom = resolve_zone_vwc_band(
        SubstrateType.COCO_ROCKWOOL,
        GrowthPhase.LATE_FLOWER,
        custom_low_pct=28.0,
        custom_high_pct=44.0,
    )
    assert (veg_custom.low, veg_custom.high) == (28.0, 44.0)
    assert (flw_custom.low, flw_custom.high) == (28.0, 44.0)

    # Invalid / partial override falls back cleanly to substrate preset
    fallback = resolve_zone_vwc_band(
        SubstrateType.COCO_ROCKWOOL,
        GrowthPhase.EARLY_VEG,
        custom_low_pct=40.0,
        custom_high_pct=41.0,
    )
    assert (fallback.low, fallback.high) == (50.0, 68.0)

    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_custom",
        name="Pot Custom",
        actuator_id="valve.custom_pot",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=45.0,
        daily_max_seconds=120.0,
        custom_vwc_low_pct=28.0,
        custom_vwc_high_pct=44.0,
    )

    # In EARLY_VEG, Coco preset (50-68%) would pulse at 35%, but custom band (28-44%) stays idle
    idle_res = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=35.0),
    )
    assert idle_res.status is IrrigationZoneStatus.IDLE
    assert (idle_res.target_vwc_band.low, idle_res.target_vwc_band.high) == (28.0, 44.0)

    # Below custom low (27.5% <= 28%) starts pulse in Flower too
    pulse_res = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=27.5),
    )
    assert pulse_res.status is IrrigationZoneStatus.PULSING
    assert pulse_res.command.turn_on is True
    assert (pulse_res.target_vwc_band.low, pulse_res.target_vwc_band.high) == (28.0, 44.0)

    # After soak, reaching custom high (44.0%) completes cleanly (even though Coco preset wants 62%)
    soak_done = evaluate_irrigation_zone(
        now_utc=now + timedelta(minutes=5),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=44.0),
        state=IrrigationZonePersistentState(
            soak_until=now + timedelta(minutes=4),
            cycle_baseline_vwc_pct=27.5,
            pulses_in_current_cycle=1,
        ),
    )
    assert soak_done.status is IrrigationZoneStatus.IDLE
    assert soak_done.command.reason_key == "target_vwc_reached"

    # P0 leak cutoff still overrides everything with custom VWC band set
    leak_res = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=20.0, leak_detected=True),
    )
    assert leak_res.status is IrrigationZoneStatus.LOCKED_LEAK
    assert leak_res.command.turn_on is False


async def test_custom_vwc_band_coordinator_tick_and_irrigation_widget(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify coordinator, action hints, and irrigation widget expose per-zone custom VWC bands."""
    freezer.move_to(datetime(2026, 6, 15, 6, 0, tzinfo=UTC))
    hass.states.async_set("sensor.cv_temp", "24.0")
    hass.states.async_set("sensor.cv_rh", "58.0")
    hass.states.async_set("sensor.cv_vwc", "26.0")
    hass.states.async_set("valve.cv_pot", "closed", {"supported_features": 0})

    sub = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ZONE_NAME: "Custom Pot",
                CONF_IRRIGATION_ACTUATOR: "valve.cv_pot",
                CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                CONF_SOIL_MOISTURE_SENSOR: "sensor.cv_vwc",
                CONF_CUSTOM_VWC_LOW_PCT: 28.0,
                CONF_CUSTOM_VWC_HIGH_PCT: 44.0,
            }
        ),
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Custom Pot",
        unique_id="irrigation_zone:custom_pot",
    )

    entry = make_growbox_entry(
        name="Custom VWC Tent",
        temp_sensors=("sensor.cv_temp",),
        humidity_sensors=("sensor.cv_rh",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
        operating_mode=OperatingMode.ADVISOR.value,
        subentries_data=[
            {
                "data": dict(sub.data),
                "subentry_type": sub.subentry_type,
                "title": sub.title,
                "unique_id": sub.unique_id,
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    sub_id = next(iter(entry.subentries))
    rt = coord.data.irrigation_zones[sub_id]
    assert rt.config.custom_vwc_low_pct == pytest.approx(28.0)
    assert rt.config.custom_vwc_high_pct == pytest.approx(44.0)
    assert (rt.result.target_vwc_band.low, rt.result.target_vwc_band.high) == (28.0, 44.0)

    # Widget reflects custom band + custom_vwc_override=True with live runtime data
    payload = build_irrigation_overview_response(hass, growbox="Custom VWC Tent", language="en")
    assert payload["found"] is True
    assert len(payload["zones"]) == 1
    zone = payload["zones"][0]
    assert zone["target_vwc_band"] == (28.0, 44.0)
    assert zone["custom_vwc_override"] is True
    assert "vwc_status" not in zone

    # Fallback path when coord.data is None also resolves custom VWC band
    saved_data = coord.data
    coord.data = None
    try:
        fallback_payload = build_irrigation_overview_response(
            hass, growbox="Custom VWC Tent", language="de"
        )
        assert fallback_payload["zones"][0]["target_vwc_band"] == (28.0, 44.0)
        assert fallback_payload["zones"][0]["custom_vwc_override"] is True
    finally:
        coord.data = saved_data


def test_daily_cap_completion_jitter_does_not_falsely_lock_next_idle_tick() -> None:
    """Normal pulse-completion tick jitter (+0.6..5s) must not latch LOCKED_DAILY_CAP on next idle tick."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) Interval mode: daily_max=60s, prior=30s, pulse 2 completes at 31s (daily_s=61s <= 65s).
    cfg_interval = IrrigationZoneConfig(
        zone_id="z_int",
        name="Interval Zone",
        actuator_id="switch.pump_int",
        mode=IrrigationMode.INTERVAL,
        substrate=SubstrateType.COCO_ROCKWOOL,
        pulse_seconds=30.0,
        max_pulse_watchdog_seconds=45.0,
        daily_max_seconds=60.0,
        interval_hours=4.0,
    )
    comp_int = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg_interval,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=30.0,
            pulse_started_at=now - timedelta(seconds=31),
            pulse_target_seconds=30.0,
        ),
        dt_seconds=31.0,
    )
    assert comp_int.status is IrrigationZoneStatus.IDLE
    assert comp_int.state.locked_status is None
    assert comp_int.state.daily_runtime_seconds == pytest.approx(60.0)

    next_idle = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=30),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg_interval,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=False),
        state=comp_int.state,
        dt_seconds=30.0,
    )
    assert next_idle.status is IrrigationZoneStatus.IDLE
    assert next_idle.state.locked_status is None

    # 2) Moisture autopilot: pulse completes with +2s jitter into SOAKING, stays SOAKING on next tick.
    cfg_moist = IrrigationZoneConfig(
        zone_id="z_moist",
        name="Moisture Zone",
        actuator_id="switch.pump_moist",
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        substrate=SubstrateType.COCO_ROCKWOOL,
        pulse_seconds=30.0,
        max_pulse_watchdog_seconds=45.0,
        daily_max_seconds=60.0,
    )
    comp_moist = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg_moist,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True, soil_moisture_vwc_pct=45.0),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=30.0,
            pulse_started_at=now - timedelta(seconds=32),
            pulse_target_seconds=30.0,
            cycle_baseline_vwc_pct=40.0,
        ),
        dt_seconds=32.0,
    )
    assert comp_moist.status is IrrigationZoneStatus.SOAKING
    assert comp_moist.state.daily_runtime_seconds == pytest.approx(60.0)
    next_soak = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=30),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg_moist,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=False, soil_moisture_vwc_pct=52.0),
        state=comp_moist.state,
        dt_seconds=30.0,
    )
    assert next_soak.status is IrrigationZoneStatus.SOAKING
    assert next_soak.state.locked_status is None

    # 3) Genuine overrun beyond 5s jitter tolerance (> 65s) still locks immediately.
    overrun = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg_interval,
        telemetry=IrrigationZoneTelemetry(actuator_is_on=True),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=30.0,
            pulse_started_at=now - timedelta(seconds=36),
            pulse_target_seconds=30.0,
        ),
        dt_seconds=36.0,
    )
    assert overrun.status is IrrigationZoneStatus.LOCKED_DAILY_CAP


def test_vwc_watchdog_survives_soak_end_dropout_and_transient_leak_sensor_loss() -> None:
    """Layer-5 ΔVWC watchdog must hold soak evaluation across VWC loss and survive leak sensor blips."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    coco_profile = get_substrate_profile(SubstrateType.COCO_ROCKWOOL)
    assert coco_profile.max_unresponsive_pulses == 2
    assert coco_profile.soak_minutes == 4

    cfg = IrrigationZoneConfig(
        zone_id="z_coco",
        name="Coco Zone",
        actuator_id="switch.pump",
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        substrate=SubstrateType.COCO_ROCKWOOL,  # max_unresponsive_pulses=2, soak_minutes=4
        pulse_seconds=20.0,
        max_pulse_watchdog_seconds=45.0,
        daily_max_seconds=300.0,
    )

    # 1) Soak expires at tick 1 while VWC sensor drops out for 1 tick (None) at the exact
    #    Coco threshold (2 unresponsive pulses): must hold soak_until and lock when VWC returns flat.
    expired_soak = now - timedelta(seconds=5)
    pre_state = IrrigationZonePersistentState(
        daily_runtime_seconds=40.0,
        soak_until=expired_soak,
        last_completed_watering_at=now - timedelta(minutes=15),
        cycle_baseline_vwc_pct=35.0,
        pulses_in_current_cycle=2,
    )
    dropout_tick = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=None),
        state=pre_state,
    )
    assert dropout_tick.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE
    assert dropout_tick.command.turn_on is False
    assert dropout_tick.state.soak_until == expired_soak
    assert dropout_tick.state.cycle_baseline_vwc_pct == pytest.approx(35.0)
    assert dropout_tick.state.pulses_in_current_cycle == 2

    recovery_tick = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=30),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=35.0),
        state=dropout_tick.state,
    )
    assert recovery_tick.status is IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE
    assert recovery_tick.command.turn_on is False

    # One pulse below the Coco threshold (1 < 2) starts the follow-up steering pulse instead of locking.
    below_threshold = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=30),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=35.0),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=20.0,
            soak_until=expired_soak,
            last_completed_watering_at=now - timedelta(minutes=15),
            cycle_baseline_vwc_pct=35.0,
            pulses_in_current_cycle=1,
        ),
    )
    assert below_threshold.status is IrrigationZoneStatus.PULSING
    assert below_threshold.command.reason_key == "crop_steering_next_pulse"
    assert below_threshold.state.pulses_in_current_cycle == 1

    # 2) Transient 1-tick leak_sensor_unavailable during soak must NOT wipe soak_until,
    #    cycle_baseline_vwc_pct, or pulses_in_current_cycle.
    #    Keep active_soak within Coco's 4-minute soak window so clamping does not mask preservation.
    active_soak = now + timedelta(minutes=3)
    soak_state = IrrigationZonePersistentState(
        daily_runtime_seconds=40.0,
        soak_until=active_soak,
        last_completed_watering_at=now - timedelta(minutes=1),
        cycle_baseline_vwc_pct=35.0,
        pulses_in_current_cycle=1,
    )
    leak_blip = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(
            soil_moisture_vwc_pct=35.0,
            leak_sensor_unavailable=True,
        ),
        state=soak_state,
    )
    assert leak_blip.status is IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE
    assert leak_blip.state.soak_until == active_soak
    assert leak_blip.state.cycle_baseline_vwc_pct == pytest.approx(35.0)
    assert leak_blip.state.pulses_in_current_cycle == 1

    resumed_soak = evaluate_irrigation_zone(
        now_utc=now + timedelta(seconds=30),
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=35.0),
        state=leak_blip.state,
    )
    assert resumed_soak.status is IrrigationZoneStatus.SOAKING
    assert resumed_soak.state.soak_until == active_soak
    assert resumed_soak.next_transition_utc == active_soak
    assert resumed_soak.state.pulses_in_current_cycle == 1


def test_layer3_watchdog_grace_is_monotonic_across_pulse_boundary() -> None:
    """Layer-3 watchdog cutoff must be monotonically non-decreasing as configured watchdog rises."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    pulse_s = 30.0
    expected_cutoffs = {
        0.0: 0.0,
        25.0: 30.0,
        30.0: 35.0,
        31.0: 35.0,
        35.0: 35.0,
        40.0: 40.0,
    }
    observed_cutoffs: list[float] = []
    for watchdog_s, expected_cutoff in expected_cutoffs.items():
        cfg = IrrigationZoneConfig(
            zone_id="z_mono",
            name="Mono Bed",
            actuator_id="valve.mono",
            substrate=SubstrateType.STANDARD_SOIL,
            mode=IrrigationMode.INTERVAL,
            pulse_seconds=pulse_s,
            max_pulse_watchdog_seconds=watchdog_s,
            daily_max_seconds=300.0,
        )
        if expected_cutoff > 0.0:
            just_below = evaluate_irrigation_zone(
                now_utc=now,
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                photoperiod=_midday_window(),
                config=cfg,
                telemetry=IrrigationZoneTelemetry(),
                state=IrrigationZonePersistentState(
                    pulse_started_at=now - timedelta(seconds=expected_cutoff - 1.0),
                    pulse_target_seconds=pulse_s,
                ),
            )
            assert just_below.status is not IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
        at_cutoff = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_VEG,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(),
            state=IrrigationZonePersistentState(
                pulse_started_at=now - timedelta(seconds=expected_cutoff),
                pulse_target_seconds=pulse_s,
            ),
        )
        assert at_cutoff.status is IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG
        assert all(ev.target_id == "z_mono" for ev in at_cutoff.safety_events)
        observed_cutoffs.append(expected_cutoff)
    assert observed_cutoffs == sorted(observed_cutoffs)


def test_next_eligible_interval_utc_overdue_and_non_finite_interval() -> None:
    """Overdue intervals normalize to now_utc and non-finite interval_hours never raise."""
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    overdue_last = now_utc - timedelta(hours=10)

    # Inside daytime steering window (12:00 with lights_on 06:00 for 12h), overdue returns now_utc.
    overdue_res = next_eligible_interval_utc(
        now_utc=now_utc,
        last_watered_utc=overdue_last,
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=lambda dt: dt,
    )
    assert overdue_res == now_utc

    # Continuous 24h light also normalizes overdue timestamps to now_utc.
    overdue_24h = next_eligible_interval_utc(
        now_utc=now_utc,
        last_watered_utc=overdue_last,
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=24.0,
        lock_light_off=False,
        to_local=lambda dt: dt,
    )
    assert overdue_24h == now_utc

    # Non-finite and negative interval_hours sanitize cleanly to 0.0 without ValueError.
    for bad_interval in (math.nan, math.inf, -math.inf, -2.0):
        res_ts = next_eligible_interval_utc(
            now_utc=now_utc,
            last_watered_utc=now_utc - timedelta(minutes=30),
            interval_hours=bad_interval,
            substrate=SubstrateType.STANDARD_SOIL,
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=False,
            to_local=lambda dt: dt,
        )
        assert res_ts == now_utc

        cfg = IrrigationZoneConfig(
            zone_id="z_bad_int",
            name="Bad Interval",
            actuator_id="valve.bad_int",
            substrate=SubstrateType.STANDARD_SOIL,
            mode=IrrigationMode.INTERVAL,
            interval_hours=bad_interval,
            pulse_seconds=10.0,
            max_pulse_watchdog_seconds=30.0,
            daily_max_seconds=120.0,
        )
        eval_res = evaluate_irrigation_zone(
            now_utc=now_utc,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_VEG,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(),
            state=IrrigationZonePersistentState(
                last_completed_watering_at=now_utc - timedelta(minutes=5)
            ),
        )
        assert eval_res.status is IrrigationZoneStatus.PULSING
        assert eval_res.command.turn_on is True


def test_advisor_and_leak_unavailable_enforce_strict_fail_closed_manual_guards() -> None:
    """Advisor stays strictly read-only and offline leak sensors block manual pulses fail-closed."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_guard",
        name="Guard Bed",
        actuator_id="valve.guard",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=60.0,
    )

    # 1) Advisor ignores queued manual_pulse_requested even at daily cap (no valve open, no lock).
    adv_req_cap = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=60.0,
            manual_pulse_requested=True,
        ),
    )
    assert adv_req_cap.status is IrrigationZoneStatus.IDLE
    assert adv_req_cap.command.turn_on is False
    assert adv_req_cap.state.locked_status is None
    assert adv_req_cap.state.manual_pulse_requested is False

    # Advisor during Drying ignores manual_pulse_requested and stays STANDBY without advice.
    adv_drying = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.DRYING,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=25.0),
        state=IrrigationZonePersistentState(manual_pulse_requested=True),
    )
    assert adv_drying.status is IrrigationZoneStatus.STANDBY
    assert adv_drying.command.turn_on is False
    assert adv_drying.advisor_recommendation is None

    # Switching to Advisor mid-manual-pulse immediately closes the valve at P2.
    adv_stop_manual = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, actuator_is_on=True),
        state=IrrigationZonePersistentState(
            pulse_started_at=now - timedelta(seconds=4),
            pulse_target_seconds=12.0,
            pulse_is_manual=True,
        ),
    )
    assert adv_stop_manual.status is IrrigationZoneStatus.IDLE
    assert adv_stop_manual.command.turn_on is False
    assert adv_stop_manual.command.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert adv_stop_manual.state.pulse_started_at is None
    assert adv_stop_manual.state.pulse_is_manual is False

    # Sub-0.05s remaining budget does not emit a contradictory "0s" Advisor recommendation.
    adv_tiny_budget = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
        state=IrrigationZonePersistentState(daily_runtime_seconds=59.96),
    )
    assert adv_tiny_budget.advisor_recommendation is None
    assert adv_tiny_budget.advisor_reason_key is None
    assert adv_tiny_budget.advisor_pulse_seconds is None

    # 2) Offline leak sensor fails closed on both queued and active manual pulses.
    queued_leak_off = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(leak_sensor_unavailable=True),
        state=IrrigationZonePersistentState(manual_pulse_requested=True),
    )
    assert queued_leak_off.status is IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE
    assert queued_leak_off.command.turn_on is False
    assert queued_leak_off.state.manual_pulse_requested is False

    running_leak_off = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(leak_sensor_unavailable=True, actuator_is_on=True),
        state=IrrigationZonePersistentState(
            pulse_started_at=now - timedelta(seconds=5),
            pulse_target_seconds=12.0,
            pulse_is_manual=True,
        ),
    )
    assert running_leak_off.status is IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE
    assert running_leak_off.command.turn_on is False
    assert running_leak_off.state.pulse_started_at is None


def test_completion_jitter_cap_clamped_on_mode_switch_and_leak_sensor_blip() -> None:
    """Exiting a completing pulse via Standby, Advisor, or leak-sensor blip clamps daily cap."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_jitter",
        name="Jitter Bed",
        actuator_id="switch.jitter",
        substrate=SubstrateType.STANDARD_SOIL,
        mode=IrrigationMode.INTERVAL,
        interval_hours=24.0,
        pulse_seconds=30.0,
        max_pulse_watchdog_seconds=45.0,
        daily_max_seconds=60.0,
    )
    completing_state = IrrigationZonePersistentState(
        daily_runtime_seconds=30.0,
        pulse_started_at=now - timedelta(seconds=32),
        pulse_target_seconds=30.0,
        last_completed_watering_at=now - timedelta(hours=1),
    )

    for mode, leak_unavail, expected_status in (
        (OperatingMode.STANDBY, False, IrrigationZoneStatus.STANDBY),
        (OperatingMode.ADVISOR, False, IrrigationZoneStatus.IDLE),
        (OperatingMode.AUTOPILOT, True, IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE),
    ):
        exit_tick = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=mode,
            phase=GrowthPhase.EARLY_VEG,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(
                actuator_is_on=True,
                leak_sensor_unavailable=leak_unavail,
            ),
            state=completing_state,
            dt_seconds=32.0,
        )
        assert exit_tick.status is expected_status
        assert exit_tick.state.locked_status is None
        assert exit_tick.state.daily_runtime_seconds == pytest.approx(60.0)

        # Next tick outside completion (0.5s idle tolerance) must not falsely lock daily cap.
        follow_up = evaluate_irrigation_zone(
            now_utc=now + timedelta(seconds=30),
            operating_mode=mode,
            phase=GrowthPhase.EARLY_VEG,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(actuator_is_on=False),
            state=exit_tick.state,
            dt_seconds=30.0,
        )
        assert follow_up.state.locked_status is None


def test_corrupt_state_out_of_range_telemetry_and_naive_timestamps_fail_safe() -> None:
    """Corrupt state flags, out-of-range VWC/reservoir bounds, and naive timestamps stay safe."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_clean",
        name="Sanitized Bed",
        actuator_id="valve.clean",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=120.0,
        min_ec_ms_cm=math.nan,
        max_ec_ms_cm=3.2,
        min_ph=6.8,
        max_ph=5.4,
        min_water_temp_c=16.0,
        max_water_temp_c=math.inf,
    )

    # Stray pulse_is_manual=True without pulse_started_at cannot bypass Standby or Drying.
    stray_manual = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=25.0),
        state=IrrigationZonePersistentState(
            pulse_is_manual=True,
            pulses_in_current_cycle=-5,
            locked_status=IrrigationZoneStatus.IDLE,
        ),
    )
    assert stray_manual.status is IrrigationZoneStatus.STANDBY
    assert stray_manual.command.turn_on is False
    assert stray_manual.state.pulse_is_manual is False
    assert stray_manual.state.pulses_in_current_cycle == 0
    assert stray_manual.state.locked_status is None

    # Out-of-range VWC (< 0 or > 100) surfaces SENSOR_UNAVAILABLE and preserves ΔVWC watchdog.
    expired_soak = now - timedelta(seconds=5)
    for bad_vwc in (-5.0, 150.0):
        bad_vwc_res = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(
                soil_moisture_vwc_pct=bad_vwc,
                ec_ms_cm=1.8,
                ph=6.0,
                water_temp_c=20.0,
            ),
            state=IrrigationZonePersistentState(
                soak_until=expired_soak,
                cycle_baseline_vwc_pct=34.0,
                pulses_in_current_cycle=2,
            ),
        )
        assert bad_vwc_res.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE
        assert bad_vwc_res.command.turn_on is False
        assert bad_vwc_res.nutrient_drift_detected is False
        assert bad_vwc_res.state.soak_until == expired_soak
        assert bad_vwc_res.state.pulses_in_current_cycle == 2

    # Physical VWC boundaries 0.0% and 100.0% are valid (not SENSOR_UNAVAILABLE),
    # and swapped min_ph=6.8 / max_ph=5.4 normalizes cleanly to [5.4, 6.8].
    for valid_vwc, expected_status in (
        (0.0, IrrigationZoneStatus.PULSING),
        (100.0, IrrigationZoneStatus.IDLE),
    ):
        bound_res = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=valid_vwc, ph=5.4),
        )
        assert bound_res.status is expected_status
        assert bound_res.nutrient_drift_detected is False

    for bad_ph in (5.3, 6.9):
        ph_drift = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=50.0, ph=bad_ph),
        )
        assert ph_drift.nutrient_drift_detected is True
        assert {ev.code for ev in ph_drift.safety_events} == {"reservoir_ph_drift"}

    # Mixed naive now_utc and UTC-aware pulse_started_at evaluate cleanly without TypeError.
    naive_now = datetime(2026, 6, 15, 12, 0)
    mixed_tz = evaluate_irrigation_zone(
        now_utc=naive_now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=45.0, actuator_is_on=True),
        state=IrrigationZonePersistentState(
            pulse_started_at=now - timedelta(seconds=5),
            pulse_target_seconds=12.0,
        ),
        dt_seconds=5.0,
    )
    assert mixed_tz.status is IrrigationZoneStatus.PULSING
    assert mixed_tz.next_transition_utc == now + timedelta(seconds=7)


def test_next_eligible_interval_utc_naive_local_non_finite_hours_and_overflow() -> None:
    """Verify non-finite hours_on, overflow guards, short-day cutoff, & naive local tz."""
    base_utc = datetime(2026, 6, 15, 0, 0, tzinfo=UTC)

    # Non-finite, zero/negative hours_on, locked dark, or day shorter than steering margins -> None.
    for bad_hours, lock_off in (
        (math.nan, False),
        (math.inf, False),
        (-math.inf, False),
        (0.0, False),
        (-2.0, False),
        (12.0, True),
        # Coco needs 90m post-on delay + 180m pre-off cutoff = 270m (4.5h); 4.0h has no valid window.
        (4.0, False),
    ):
        assert (
            next_eligible_interval_utc(
                now_utc=base_utc.replace(hour=12),
                last_watered_utc=base_utc.replace(hour=8),
                interval_hours=4.0,
                substrate=SubstrateType.COCO_ROCKWOOL,
                lights_on_time=time(6, 0),
                hours_on=bad_hours,
                lock_light_off=lock_off,
                to_local=lambda dt: dt,
            )
            is None
        )

    # Exact 4.5h boundary for Coco (90m + 180m == 270m) yields the single eligible instant 07:30.
    assert next_eligible_interval_utc(
        now_utc=base_utc.replace(hour=6, minute=30),
        last_watered_utc=base_utc.replace(hour=2, minute=0),
        interval_hours=4.0,
        substrate=SubstrateType.COCO_ROCKWOOL,
        lights_on_time=time(6, 0),
        hours_on=4.5,
        lock_light_off=False,
        to_local=lambda dt: dt,
    ) == base_utc.replace(hour=7, minute=30)

    # Future (not yet overdue) candidate inside daytime window returns exact candidate_utc.
    assert next_eligible_interval_utc(
        now_utc=base_utc.replace(hour=10, minute=0),
        last_watered_utc=base_utc.replace(hour=8, minute=0),
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=lambda dt: dt,
    ) == base_utc.replace(hour=12, minute=0)

    # Overflowing finite interval_hours returns None instead of raising OverflowError.
    assert (
        next_eligible_interval_utc(
            now_utc=base_utc.replace(hour=12),
            last_watered_utc=base_utc.replace(hour=8),
            interval_hours=1e12,
            substrate=SubstrateType.STANDARD_SOIL,
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=False,
            to_local=lambda dt: dt,
        )
        is None
    )

    # Naive to_local across post-lights-on delay, pre-lights-off cutoff, and dark window
    # (Standard Soil: 30m post-on delay, 120m pre-off cutoff; lights 06:00-18:00 local = UTC+2).
    def _naive_plus2(dt: datetime) -> datetime:
        return (dt + timedelta(hours=2)).replace(tzinfo=None)

    # 04:10 UTC == 06:10 local (post-on delay) -> shifts +20m to 04:30 UTC (06:30 local).
    assert next_eligible_interval_utc(
        now_utc=base_utc.replace(hour=4, minute=10),
        last_watered_utc=base_utc.replace(hour=0, minute=10),
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=_naive_plus2,
    ) == base_utc.replace(hour=4, minute=30)

    # 15:00 UTC == 17:00 local (pre-off cutoff) -> shifts to next morning 04:30 UTC (06:30 local).
    assert next_eligible_interval_utc(
        now_utc=base_utc.replace(hour=15, minute=0),
        last_watered_utc=base_utc.replace(hour=11, minute=0),
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=_naive_plus2,
    ) == (base_utc + timedelta(days=1)).replace(hour=4, minute=30)

    # 20:00 UTC == 22:00 local (dark window) -> shifts to next morning 04:30 UTC (06:30 local).
    assert next_eligible_interval_utc(
        now_utc=base_utc.replace(hour=20, minute=0),
        last_watered_utc=base_utc.replace(hour=16, minute=0),
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=_naive_plus2,
    ) == (base_utc + timedelta(days=1)).replace(hour=4, minute=30)

    # Tz-aware subsecond eval_utc lands on exact wall-clock anchor without rounding jitter,
    # and mixed naive now_utc / aware last_watered_utc evaluates cleanly.
    exact_post_on = next_eligible_interval_utc(
        now_utc=datetime(2026, 6, 15, 6, 10, 0, 500_000),
        last_watered_utc=base_utc.replace(hour=2, minute=10),
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=lambda dt: dt,
    )
    assert exact_post_on == base_utc.replace(hour=6, minute=30)

    exact_dark = next_eligible_interval_utc(
        now_utc=base_utc.replace(hour=22, minute=0, second=0, microsecond=500_000),
        last_watered_utc=base_utc.replace(hour=18, minute=0),
        interval_hours=4.0,
        substrate=SubstrateType.STANDARD_SOIL,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        lock_light_off=False,
        to_local=lambda dt: dt,
    )
    assert exact_dark == (base_utc + timedelta(days=1)).replace(hour=6, minute=30)


def test_crop_steering_daytime_delay_and_cutoff_boundaries() -> None:
    """Verify exact post-lights-on ramp delay and pre-lights-off dryback cutoff boundaries."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    coco = get_substrate_profile(SubstrateType.COCO_ROCKWOOL)
    assert coco.post_lights_on_delay_minutes == 90
    assert coco.pre_lights_off_cutoff_minutes == 180

    for mode, telemetry in (
        (IrrigationMode.MOISTURE_AUTOPILOT, IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0)),
        (IrrigationMode.INTERVAL, IrrigationZoneTelemetry()),
    ):
        cfg = IrrigationZoneConfig(
            zone_id="z_steer",
            name="Steer Bed",
            actuator_id="valve.steer",
            substrate=SubstrateType.COCO_ROCKWOOL,
            mode=mode,
            pulse_seconds=12.0,
            max_pulse_watchdog_seconds=30.0,
            daily_max_seconds=120.0,
        )
        # Just before post-lights-on ramp delay (89.9m < 90m) -> blocked despite lights on.
        too_early = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=PhotoperiodWindow(
                is_lights_on=True,
                minutes_into_period=89.9,
                minutes_until_transition=630.1,
                in_pre_dark_purge=False,
            ),
            config=cfg,
            telemetry=telemetry,
        )
        assert too_early.status is IrrigationZoneStatus.DARK_WINDOW_BLOCKED
        assert too_early.command.turn_on is False

        # Exact post-lights-on ramp boundary (90.0m) -> eligible to pulse.
        at_open = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=PhotoperiodWindow(
                is_lights_on=True,
                minutes_into_period=90.0,
                minutes_until_transition=630.0,
                in_pre_dark_purge=False,
            ),
            config=cfg,
            telemetry=telemetry,
        )
        assert at_open.status is IrrigationZoneStatus.PULSING
        assert at_open.command.turn_on is True

        # Exact pre-lights-off cutoff boundary (180.0m remaining) -> still eligible.
        at_close = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=PhotoperiodWindow(
                is_lights_on=True,
                minutes_into_period=540.0,
                minutes_until_transition=180.0,
                in_pre_dark_purge=False,
            ),
            config=cfg,
            telemetry=telemetry,
        )
        assert at_close.status is IrrigationZoneStatus.PULSING
        assert at_close.command.turn_on is True

        # Past pre-lights-off cutoff (179.9m < 180m) -> blocked for overnight dryback.
        too_late = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=GrowthPhase.EARLY_FLOWER,
            photoperiod=PhotoperiodWindow(
                is_lights_on=True,
                minutes_into_period=540.1,
                minutes_until_transition=179.9,
                in_pre_dark_purge=False,
            ),
            config=cfg,
            telemetry=telemetry,
        )
        assert too_late.status is IrrigationZoneStatus.DARK_WINDOW_BLOCKED
        assert too_late.command.turn_on is False


def test_daily_cap_mid_pulse_manual_zero_cap_and_mid_pulse_budget_clamp() -> None:
    """Verify Layer-4 daily-cap mid-pulse, manual request, zero-cap, and idle tolerance bounds."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_cap_bounds",
        name="Cap Bounds Bed",
        actuator_id="valve.cap_bounds",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=20.0,
        max_pulse_watchdog_seconds=45.0,
        daily_max_seconds=60.0,
    )

    # 1) Hitting daily_max_seconds mid-pulse (not yet completing) locks immediately.
    mid_cap = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, actuator_is_on=True),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=55.0,
            pulse_started_at=now - timedelta(seconds=5),
            pulse_target_seconds=20.0,
        ),
        dt_seconds=5.0,
    )
    assert mid_cap.status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    assert mid_cap.command.turn_on is False

    # 2) Manual Water Now at daily cap in AUTOPILOT trips LOCKED_DAILY_CAP fail-closed.
    man_cap = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=50.0),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=60.0,
            manual_pulse_requested=True,
        ),
    )
    assert man_cap.status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    assert man_cap.command.turn_on is False

    # 3) Idle daily-cap tolerance: +0.5s absorbs float rounding, +0.51s locks out.
    idle_tol = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=50.0),
        state=IrrigationZonePersistentState(daily_runtime_seconds=60.5),
    )
    assert idle_tol.status is IrrigationZoneStatus.IDLE
    assert idle_tol.state.locked_status is None

    idle_over = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=50.0),
        state=IrrigationZonePersistentState(daily_runtime_seconds=60.51),
    )
    assert idle_over.status is IrrigationZoneStatus.LOCKED_DAILY_CAP

    # 4) Mid-pulse remaining budget lower than pulse_target_seconds clamps next_transition_utc.
    tight_mid = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, actuator_is_on=True),
        state=IrrigationZonePersistentState(
            daily_runtime_seconds=52.0,
            pulse_started_at=now - timedelta(seconds=5),
            pulse_target_seconds=20.0,
        ),
        dt_seconds=5.0,
    )
    assert tight_mid.status is IrrigationZoneStatus.PULSING
    assert tight_mid.next_transition_utc == now + timedelta(seconds=3)

    # 5) Zero daily_max_seconds leaves 0s budget (never unlimited) for auto and manual triggers.
    zero_cap_cfg = IrrigationZoneConfig(
        zone_id="z_zero_cap",
        name="Zero Cap",
        actuator_id="valve.zero_cap",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=0.0,
    )
    zero_auto = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=zero_cap_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
    )
    assert zero_auto.status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    assert zero_auto.command.turn_on is False

    zero_manual = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=zero_cap_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=50.0),
        state=IrrigationZonePersistentState(manual_pulse_requested=True),
    )
    assert zero_manual.status is IrrigationZoneStatus.LOCKED_DAILY_CAP
    assert zero_manual.command.turn_on is False


def test_advisor_interval_soak_bounded_budget_and_safety_precedence() -> None:
    """Verify Advisor recommendations across modes, budget caps, sensor loss, and P0 safety."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    int_cfg = IrrigationZoneConfig(
        zone_id="z_adv_int",
        name="Advisor Soil",
        actuator_id="valve.adv_int",
        substrate=SubstrateType.STANDARD_SOIL,
        mode=IrrigationMode.INTERVAL,
        interval_hours=12.0,
        pulse_seconds=20.0,
        max_pulse_watchdog_seconds=45.0,
        daily_max_seconds=50.0,
    )

    # Interval due with remaining budget < pulse_seconds emits bounded Advisor recommendation.
    adv_int = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_VEG,
        photoperiod=_midday_window(),
        config=int_cfg,
        telemetry=IrrigationZoneTelemetry(),
        state=IrrigationZonePersistentState(daily_runtime_seconds=42.5),
    )
    assert adv_int.status is IrrigationZoneStatus.IDLE
    assert adv_int.command.turn_on is False
    assert adv_int.advisor_reason_key == "interval_schedule_due"
    assert adv_int.advisor_pulse_seconds == pytest.approx(7.5)
    assert adv_int.advisor_recommendation == "Irrigate Advisor Soil for 8s (interval_schedule_due)"

    # Moisture Autopilot mid-soak cycle emits crop_steering_next_pulse advice.
    moist_cfg = IrrigationZoneConfig(
        zone_id="z_adv_moist",
        name="Advisor Coco",
        actuator_id="valve.adv_moist",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=120.0,
    )
    adv_soak = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=moist_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=45.0),
        state=IrrigationZonePersistentState(
            soak_until=now - timedelta(seconds=1),
            cycle_baseline_vwc_pct=40.0,
            pulses_in_current_cycle=1,
        ),
    )
    assert adv_soak.status is IrrigationZoneStatus.IDLE
    assert adv_soak.command.turn_on is False
    assert adv_soak.advisor_reason_key == "crop_steering_next_pulse"
    assert adv_soak.advisor_pulse_seconds == pytest.approx(12.0)

    # Dark window and missing VWC surface status with no watering recommendation.
    adv_dark = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_dark_window(),
        config=moist_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0),
    )
    assert adv_dark.status is IrrigationZoneStatus.DARK_WINDOW_BLOCKED
    assert adv_dark.advisor_recommendation is None

    adv_no_vwc = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=moist_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=None),
    )
    assert adv_no_vwc.status is IrrigationZoneStatus.SENSOR_UNAVAILABLE
    assert adv_no_vwc.advisor_recommendation is None

    # P0 leak safety still locks out in Advisor mode.
    adv_leak = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=moist_cfg,
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=30.0, leak_detected=True),
    )
    assert adv_leak.status is IrrigationZoneStatus.LOCKED_LEAK
    assert adv_leak.command.turn_on is False
    assert adv_leak.command.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY


def test_drying_curing_autopilot_standby_and_advisory_nutrient_drift() -> None:
    """Drying/Curing stay STANDBY in Autopilot; low reservoir EC/pH/temp drift is advisory only."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    cfg = IrrigationZoneConfig(
        zone_id="z_phase_drift",
        name="Phase Drift Bed",
        actuator_id="valve.phase_drift",
        substrate=SubstrateType.COCO_ROCKWOOL,
        mode=IrrigationMode.MOISTURE_AUTOPILOT,
        pulse_seconds=12.0,
        max_pulse_watchdog_seconds=30.0,
        daily_max_seconds=120.0,
    )

    for no_irr_phase in (GrowthPhase.DRYING, GrowthPhase.CURING):
        idle_res = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=no_irr_phase,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=20.0),
        )
        assert idle_res.status is IrrigationZoneStatus.STANDBY
        assert idle_res.command.turn_on is False
        assert idle_res.command.priority is PriorityTier.P3_AGRONOMIC_TARGET

        # Transitioning into Drying/Curing mid-pulse closes valve immediately at P2.
        abort_res = evaluate_irrigation_zone(
            now_utc=now,
            operating_mode=OperatingMode.AUTOPILOT,
            phase=no_irr_phase,
            photoperiod=_midday_window(),
            config=cfg,
            telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=20.0, actuator_is_on=True),
            state=IrrigationZonePersistentState(
                pulse_started_at=now - timedelta(seconds=4),
                pulse_target_seconds=12.0,
            ),
            dt_seconds=4.0,
        )
        assert abort_res.status is IrrigationZoneStatus.STANDBY
        assert abort_res.command.turn_on is False
        assert abort_res.command.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        assert abort_res.state.pulse_started_at is None

    # Low-side EC, pH, and water temp drift emit P2 advisory events without blocking watering.
    low_drift = evaluate_irrigation_zone(
        now_utc=now,
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        photoperiod=_midday_window(),
        config=cfg,
        telemetry=IrrigationZoneTelemetry(
            soil_moisture_vwc_pct=30.0,
            ec_ms_cm=0.1,
            ph=4.5,
            water_temp_c=10.0,
        ),
    )
    assert low_drift.status is IrrigationZoneStatus.PULSING
    assert low_drift.command.turn_on is True
    assert low_drift.nutrient_drift_detected is True
    assert {ev.code for ev in low_drift.safety_events} == {
        "reservoir_ec_drift",
        "reservoir_ph_drift",
        "reservoir_temp_drift",
    }
    assert all(
        ev.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        and ev.target_id == "z_phase_drift"
        for ev in low_drift.safety_events
    )
