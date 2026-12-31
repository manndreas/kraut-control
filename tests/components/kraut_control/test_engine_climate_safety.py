"""Tests for the 5-tier climate safety stack, emergencies, power watchdogs, and failsafes."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta, timezone

import pytest

from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    LightsOnShiftState,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RangeBand,
    RoleLoadCounters,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_actuator_power_faults,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import SafetyEvent
from custom_components.kraut_control.engine.power_faults import check_empty_tank_wattage
from custom_components.kraut_control.engine.tick_status import (
    HeadlineSignals,
    resolve_headline_status,
)
from tools.simulate_climate import run_simulation

from ._helpers import full_actuators, make_tick


def _require_cmd(commands: Sequence[ActuatorCommand], role: ActuatorRole) -> ActuatorCommand:
    """Return the unique command for ``role``, failing if missing or duplicated."""
    matches = [cmd for cmd in commands if cmd.role is role]
    assert len(matches) == 1, f"Expected 1 command for {role}, got {matches!r}"
    return matches[0]


def _require_event(
    events: Sequence[SafetyEvent],
    code: str,
    *,
    priority: PriorityTier | None = None,
    target_id: str | None = None,
) -> SafetyEvent:
    """Return a matching safety event, verifying optional priority and target ID."""
    matches = [
        ev for ev in events if ev.code == code and (target_id is None or ev.target_id == target_id)
    ]
    assert matches, f"Expected safety event {code!r} (target_id={target_id!r}) in {events!r}"
    event = matches[0]
    if priority is not None:
        assert event.priority is priority
    return event


def _make_headline_signals(
    snapshot: TickSnapshot,
    *,
    light_thermal_shutoff: bool = False,
    leak_detected: bool = False,
    empty_tank_detected: bool = False,
    manual_inspection_active: bool = False,
    lung_window_open: bool = False,
    in_pre_dark_purge: bool = False,
    want_cooler: bool = False,
    need_cooling: bool = False,
    can_vent_cool: bool = False,
    want_heater: bool = False,
    need_heating: bool = False,
    can_vent_heat_sufficient: bool = False,
    want_dehum: bool = False,
    need_drying: bool = False,
    can_vent_dry: bool = False,
    mold_risk: bool = False,
    want_hum: bool = False,
    need_humidifying: bool = False,
    has_grow_metrics: bool = True,
    missing_temp_failsafe: bool = False,
) -> HeadlineSignals:
    """Construct ``HeadlineSignals`` with false defaults so tests highlight active flags."""
    return HeadlineSignals(
        snapshot=snapshot,
        light_thermal_shutoff=light_thermal_shutoff,
        leak_detected=leak_detected,
        empty_tank_detected=empty_tank_detected,
        manual_inspection_active=manual_inspection_active,
        lung_window_open=lung_window_open,
        in_pre_dark_purge=in_pre_dark_purge,
        want_cooler=want_cooler,
        need_cooling=need_cooling,
        can_vent_cool=can_vent_cool,
        want_heater=want_heater,
        need_heating=need_heating,
        can_vent_heat_sufficient=can_vent_heat_sufficient,
        want_dehum=want_dehum,
        need_drying=need_drying,
        can_vent_dry=can_vent_dry,
        mold_risk=mold_risk,
        want_hum=want_hum,
        need_humidifying=need_humidifying,
        has_grow_metrics=has_grow_metrics,
        missing_temp_failsafe=missing_temp_failsafe,
    )


def test_controller_p0_p1_emergencies_tending_drying_and_cycle_guards() -> None:
    """Exercise leak lockout, thermal cutoff, tending pause, cycle guards, and 60/60 drying."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER)

    # 1) P0 Water leak + P0 Thermal shutoff simultaneously
    leak_snap = make_tick(
        now,
        targets=targets,
        temp_c=44.0,
        rh_pct=50.0,
        leak_detected=True,
        actuators=full_actuators(now),
    )
    leak_res = evaluate_tick(leak_snap)
    assert leak_res.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert leak_res.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert leak_res.reason_key == "water_leak_detected"
    assert leak_res.counters.thermal_shutoff_latched is True
    leak_light = _require_cmd(leak_res.commands, ActuatorRole.GROW_LIGHT)
    leak_valve = _require_cmd(leak_res.commands, ActuatorRole.IRRIGATION_VALVE)
    leak_exh = _require_cmd(leak_res.commands, ActuatorRole.EXHAUST_FAN)
    assert leak_light.turn_on is False
    assert leak_light.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert leak_valve.turn_on is False
    assert leak_valve.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert leak_valve.reason_key == "emergency_leak_lockout"
    assert leak_exh.level_pct == 100.0
    assert leak_exh.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    _require_event(
        leak_res.safety_events,
        "water_leak_detected",
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    )
    _require_event(
        leak_res.safety_events,
        "critical_over_temperature",
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    )

    # Thermal cutoff headline status when no leak is present
    therm_res = evaluate_tick(
        make_tick(now, targets=targets, temp_c=44.0, rh_pct=50.0, actuators=full_actuators(now))
    )
    assert therm_res.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert therm_res.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert therm_res.reason_key == "critical_over_temperature"
    assert therm_res.counters.thermal_shutoff_latched is True
    assert _require_cmd(therm_res.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    assert _require_cmd(therm_res.commands, ActuatorRole.HEATER).turn_on is False
    assert _require_cmd(therm_res.commands, ActuatorRole.COOLER).turn_on is True
    assert (
        _require_cmd(therm_res.commands, ActuatorRole.COOLER).priority
        is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    )

    # 2) Timed Maintenance Pause dims light to 15% inspection level & holds gentle exhaust
    maint_res = evaluate_tick(
        make_tick(
            now,
            targets=targets,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=full_actuators(now),
            maintenance_pause_until=now + timedelta(minutes=25),
        )
    )
    assert maint_res.status is ControllerStatus.PAUSED_MAINTENANCE
    assert maint_res.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert maint_res.reason_key == "maintenance_pause"
    assert _require_cmd(maint_res.commands, ActuatorRole.GROW_LIGHT).level_pct == 15.0
    assert (
        _require_cmd(maint_res.commands, ActuatorRole.EXHAUST_FAN).reason_key
        == "tending_gentle_exhaust"
    )
    for paused_role in (
        ActuatorRole.HUMIDIFIER,
        ActuatorRole.DEHUMIDIFIER,
        ActuatorRole.HEATER,
        ActuatorRole.COOLER,
    ):
        paused_cmd = _require_cmd(maint_res.commands, paused_role)
        assert paused_cmd.turn_on is False
        assert paused_cmd.reason_key == "paused_tending"

    # Door-triggered auto-tending during lights-on
    door_res = evaluate_tick(
        make_tick(
            now,
            targets=targets,
            temp_c=24.0,
            rh_pct=50.0,
            contact_open=True,
            actuators=full_actuators(now),
            config=ControllerConfig(auto_tending_enabled=True),
        )
    )
    assert door_res.status is ControllerStatus.PAUSED_DOOR_OPEN
    assert door_res.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert door_res.reason_key == "door_open_auto_tending"
    assert door_res.counters.last_door_open_utc == now

    # 3) Min on-time / off-time compressor cycle guards + empty tank wattage fault
    just_switched_on = ActuatorStateSnapshot(
        "hum.tent",
        ActuatorRole.HUMIDIFIER,
        True,
        power_w=0.4,
        last_changed_at=now - timedelta(seconds=30),
    )
    guard_res = evaluate_tick(
        make_tick(now, targets=targets, temp_c=23.5, rh_pct=45.0, actuators=(just_switched_on,))
    )
    assert guard_res.commands[0].turn_on is True
    assert guard_res.commands[0].reason_key == "min_on_cycle_guard"

    empty_tank_act = ActuatorStateSnapshot(
        "hum.tent",
        ActuatorRole.HUMIDIFIER,
        True,
        power_w=0.5,
        last_changed_at=now - timedelta(minutes=5),
    )
    empty_res = evaluate_tick(
        make_tick(now, targets=targets, temp_c=23.5, rh_pct=30.0, actuators=(empty_tank_act,))
    )
    assert empty_res.status is ControllerStatus.FAULT_EMPTY_TANK
    assert empty_res.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert empty_res.reason_key == "appliance_tank_likely_empty"
    empty_hum_cmd = _require_cmd(empty_res.commands, ActuatorRole.HUMIDIFIER)
    assert empty_hum_cmd.turn_on is False
    assert empty_hum_cmd.reason_key == "humidifier_tank_empty_or_idle"
    _require_event(
        empty_res.safety_events,
        "humidifier_tank_empty_or_idle",
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        target_id="hum.tent",
    )

    # 4) 60/60 Drying: anti-case-hardening circ cap, dehum heat-trap block, & 24h equilibrium
    drying_targets = resolve_effective_targets(GrowthPhase.DRYING)
    dry_res = evaluate_tick(
        make_tick(
            now,
            targets=drying_targets,
            temp_c=19.6,
            rh_pct=59.5,
            lung_temp_c=19.5,
            lung_rh_pct=58.0,
            actuators=full_actuators(now),
            counters=PersistentCounters(
                drying_equilibrium_hours=23.95,
                last_tick_utc=now - timedelta(minutes=5),
            ),
            curing_containers=(
                CuringContainerSnapshot("jar1", "SLH", humidity_pct=66.5, burp_alert_rh_pct=64.0),
            ),
        )
    )
    dry_light = _require_cmd(dry_res.commands, ActuatorRole.GROW_LIGHT)
    assert dry_light.turn_on is False
    assert dry_light.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dry_light.reason_key == "drying_light_locked"
    assert _require_cmd(dry_res.commands, ActuatorRole.CIRCULATION_FAN).level_pct == 25.0
    assert _require_cmd(dry_res.commands, ActuatorRole.DEHUMIDIFIER).turn_on is False
    assert dry_res.drying_equilibrium_reached is True
    assert dry_res.curing_burp_container_ids == ("jar1",)
    _require_event(
        dry_res.safety_events,
        "curing_burp_needed",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        target_id="jar1",
    )

    # 5) Advisor mode emits zero live commands while populating recommendation; Standby stays idle
    adv_res = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            temp_c=27.5,
            rh_pct=62.0,
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 45.0, contact_open=True),
            outdoor_temp_c=28.0,
            outdoor_rh_pct=40.0,
            actuators=full_actuators(now),
        )
    )
    assert adv_res.status is ControllerStatus.ADVISOR_OBSERVING
    assert adv_res.commands == ()
    assert adv_res.planned_commands != ()
    assert adv_res.advisor_recommendation is not None

    stby_res = evaluate_tick(
        make_tick(
            now, operating_mode=OperatingMode.STANDBY, targets=targets, temp_c=22.0, rh_pct=55.0
        )
    )
    assert stby_res.status is ControllerStatus.STANDBY
    assert stby_res.active_priority is PriorityTier.P4_COMFORT_AND_EFFICIENCY
    assert stby_res.commands == ()
    assert stby_res.planned_commands == ()


def test_mutual_exclusion_cycle_guards_and_emergency_priorities() -> None:
    """Verify P0/P1 emergency overrides and P3 cycle-guard mutual exclusion across all pairs."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    recent = now - timedelta(seconds=30)

    # 1) P0 Thermal Shutoff (44 °C): cooler gets P0 (bypasses min_off_cycle_guard), heater &
    # dehumidifier get P0 OFF (bypassing min_on_cycle_guard), and no false grow_light_stuck_on!
    p0_acts = (
        ActuatorStateSnapshot(
            "light.led", ActuatorRole.GROW_LIGHT, True, 100.0, 280.0, last_changed_at=recent
        ),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, True, last_changed_at=recent),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False, last_changed_at=recent),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=recent
        ),
    )
    p0_res = evaluate_tick(
        make_tick(now, targets=targets, temp_c=44.0, rh_pct=62.0, actuators=p0_acts)
    )
    p0_light = _require_cmd(p0_res.commands, ActuatorRole.GROW_LIGHT)
    p0_cooler = _require_cmd(p0_res.commands, ActuatorRole.COOLER)
    p0_heater = _require_cmd(p0_res.commands, ActuatorRole.HEATER)
    p0_dehum = _require_cmd(p0_res.commands, ActuatorRole.DEHUMIDIFIER)
    assert p0_light.turn_on is False
    assert p0_light.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert p0_cooler.turn_on is True
    assert p0_cooler.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert p0_heater.turn_on is False
    assert p0_heater.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert p0_dehum.turn_on is False
    assert p0_dehum.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert not any(ev.code == "grow_light_stuck_on" for ev in p0_res.safety_events)

    # 2) P1 Mold Guard forces humidifier OFF (bypasses min_on) while turning dehumidifier ON!
    mold_acts = (
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=recent),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=recent
        ),
    )
    mold_res = evaluate_tick(
        make_tick(now, targets=targets, temp_c=22.0, rh_pct=60.0, actuators=mold_acts)
    )
    mold_hum = _require_cmd(mold_res.commands, ActuatorRole.HUMIDIFIER)
    mold_dehum = _require_cmd(mold_res.commands, ActuatorRole.DEHUMIDIFIER)
    assert mold_hum.turn_on is False
    assert mold_hum.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert mold_dehum.turn_on is True
    assert mold_dehum.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Normal P3 mutual exclusion under min_on_cycle_guard: opposite appliance must wait!
    # Humidifier held ON -> dehumidifier must wait; Dehumidifier held ON -> humidifier must wait
    p3_hum_held = evaluate_tick(
        make_tick(
            now,
            phase=GrowthPhase.EARLY_VEG,
            temp_c=24.5,
            rh_pct=66.0,
            lung_temp_c=24.5,
            lung_rh_pct=66.0,
            actuators=mold_acts,
        )
    )
    p3_hum_cmds = {c.role: c for c in p3_hum_held.commands}
    assert p3_hum_cmds[ActuatorRole.HUMIDIFIER].turn_on is True
    assert p3_hum_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert p3_hum_cmds[ActuatorRole.DEHUMIDIFIER].reason_key == "mutual_exclusion_guard"

    dehum_held_acts = (
        ActuatorStateSnapshot(
            "hum.tent", ActuatorRole.HUMIDIFIER, False, last_changed_at=now - timedelta(minutes=10)
        ),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=recent
        ),
    )
    p3_dehum_held = evaluate_tick(
        make_tick(
            now, phase=GrowthPhase.EARLY_VEG, temp_c=25.0, rh_pct=35.0, actuators=dehum_held_acts
        )
    )
    p3_dehum_cmds = {c.role: c for c in p3_dehum_held.commands}
    assert p3_dehum_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert p3_dehum_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert p3_dehum_cmds[ActuatorRole.HUMIDIFIER].reason_key == "mutual_exclusion_guard"

    # Heater held ON -> P3 cooler waits; Cooler held ON -> P3 heater waits
    heat_held_acts = (
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, True, last_changed_at=recent),
        ActuatorStateSnapshot(
            "cooler.tent", ActuatorRole.COOLER, False, last_changed_at=now - timedelta(minutes=10)
        ),
    )
    p3_heat_held = evaluate_tick(
        make_tick(
            now,
            targets=targets,
            temp_c=27.0,
            rh_pct=45.0,
            lung_temp_c=27.0,
            lung_rh_pct=45.0,
            actuators=heat_held_acts,
        )
    )
    p3_hc = {c.role: c for c in p3_heat_held.commands}
    assert p3_hc[ActuatorRole.HEATER].turn_on is True
    assert p3_hc[ActuatorRole.COOLER].turn_on is False
    assert p3_hc[ActuatorRole.COOLER].reason_key == "mutual_exclusion_guard"

    cool_held_acts = (
        ActuatorStateSnapshot(
            "heater.tent", ActuatorRole.HEATER, False, last_changed_at=now - timedelta(minutes=10)
        ),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, True, last_changed_at=recent),
    )
    p3_cool_held = evaluate_tick(
        make_tick(now, targets=targets, temp_c=18.0, rh_pct=45.0, actuators=cool_held_acts)
    )
    p3_ch = {c.role: c for c in p3_cool_held.commands}
    assert p3_ch[ActuatorRole.COOLER].turn_on is True
    assert p3_ch[ActuatorRole.HEATER].turn_on is False
    assert p3_ch[ActuatorRole.HEATER].reason_key == "mutual_exclusion_guard"


def test_standby_safety_transition_boundary_and_drying_intervention_guards() -> None:
    """Verify Standby P0 leak lockout, light transition boundary, drying blip, and interventions."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER)

    # 1) Standby suppresses false light wattage/door alerts, yet still enforces P0 leak lockout!
    stby_acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0, power_w=0.0),
        ActuatorStateSnapshot("valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0),
    )
    stby_clean = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            targets=targets,
            temp_c=22.0,
            rh_pct=50.0,
            contact_open=True,
            actuators=stby_acts,
        )
    )
    assert stby_clean.status is ControllerStatus.STANDBY
    assert stby_clean.safety_events == ()

    stby_leak = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            targets=targets,
            temp_c=22.0,
            rh_pct=50.0,
            leak_detected=True,
            actuators=stby_acts,
        )
    )
    assert stby_leak.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert stby_leak.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert len(stby_leak.commands) == 1
    assert stby_leak.commands[0].role is ActuatorRole.IRRIGATION_VALVE
    assert stby_leak.commands[0].turn_on is False
    assert stby_leak.commands[0].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert stby_leak.commands[0].reason_key == "emergency_leak_lockout"

    # 2) Transition-boundary light tick (10s after lights-on) does not raise false wattage alarms.
    boundary_res = evaluate_tick(
        make_tick(
            now,
            local_time=time(6, 0, 10),
            targets=targets,
            temp_c=23.0,
            rh_pct=45.0,
            co2_ppm=450.0,
            contact_open=True,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led", ActuatorRole.GROW_LIGHT, False, 0.0, power_w=0.0
                ),
            ),
        )
    )
    assert not any(ev.code == "grow_light_no_power" for ev in boundary_res.safety_events)

    # 3) Drying equilibrium survives a transient sensor blip without resetting to 0h,
    # and Advisor mode tracks observed OFF light without integrating fake DLI
    dry_blip = evaluate_tick(
        make_tick(
            now,
            phase=GrowthPhase.DRYING,
            temp_c=None,
            rh_pct=None,
            counters=PersistentCounters(
                drying_equilibrium_hours=18.5,
                last_tick_utc=now - timedelta(seconds=30),
            ),
        )
    )
    assert dry_blip.counters.drying_equilibrium_hours == pytest.approx(18.5)

    adv_off_light = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            temp_c=23.0,
            rh_pct=46.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    False,
                    0.0,
                    manual_hold_until=now + timedelta(minutes=10),
                ),
            ),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=5.0,
                last_tick_utc=now - timedelta(minutes=10),
            ),
        )
    )
    assert adv_off_light.counters.accumulated_dli_mol_m2_d == pytest.approx(5.0)

    # 4) Drying active_moisture_intervention matches physical hardware in Advisor/Standby
    # and respects excluded/manual-hold running appliances in Autopilot
    dry_targets = resolve_effective_targets(GrowthPhase.DRYING)
    adv_dehum_off = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=dry_targets,
            temp_c=18.5,
            rh_pct=61.0,
            actuators=(
                ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, is_on=False),
            ),
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert adv_dehum_off.active_moisture_intervention is False
    assert adv_dehum_off.counters.drying_equilibrium_hours == pytest.approx(10.1)

    # Brief active moisture intervention (< 15 min) soft-pauses equilibrium accrual instead of
    # zeroing immediately; sustained intervention (>= 15 min) resets to 0.0 h.
    adv_dehum_on = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=dry_targets,
            temp_c=18.5,
            rh_pct=60.0,
            actuators=(
                ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, is_on=True),
            ),
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert adv_dehum_on.active_moisture_intervention is True
    assert adv_dehum_on.counters.drying_equilibrium_hours == pytest.approx(10.0)
    assert adv_dehum_on.counters.drying_intervention_seconds == pytest.approx(360.0)

    adv_dehum_sustained = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=dry_targets,
            temp_c=18.5,
            rh_pct=60.0,
            actuators=(
                ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, is_on=True),
            ),
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                drying_intervention_seconds=600.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert adv_dehum_sustained.counters.drying_equilibrium_hours == pytest.approx(0.0)

    stby_hum_on = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            targets=dry_targets,
            temp_c=19.0,
            rh_pct=60.0,
            actuators=(ActuatorStateSnapshot("switch.hum", ActuatorRole.HUMIDIFIER, is_on=True),),
            counters=PersistentCounters(
                drying_equilibrium_hours=8.0,
                drying_intervention_seconds=600.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert stby_hum_on.active_moisture_intervention is True
    assert stby_hum_on.counters.drying_equilibrium_hours == pytest.approx(0.0)

    excl_dehum_on = evaluate_tick(
        make_tick(
            now,
            targets=dry_targets,
            temp_c=19.0,
            rh_pct=60.0,
            actuators=(
                ActuatorStateSnapshot(
                    "switch.dehum",
                    ActuatorRole.DEHUMIDIFIER,
                    is_on=True,
                    excluded=True,
                ),
            ),
            counters=PersistentCounters(
                drying_equilibrium_hours=12.0,
                drying_intervention_seconds=600.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert excl_dehum_on.active_moisture_intervention is True
    assert excl_dehum_on.counters.drying_equilibrium_hours == pytest.approx(0.0)


def test_advisor_mode_still_emits_p0_emergency_cutoffs() -> None:
    """Advisor shadow mode suppresses P1-P4 control yet still emits P0 emergency cutoffs."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, True),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
        ActuatorStateSnapshot("valve.bed", ActuatorRole.IRRIGATION_VALVE, True),
    )

    # 1) Critical over-temp (>= 43 °C): P0 light & heater cutoffs fire; cooler stays untouched
    hot_adv = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            temp_c=44.0,
            rh_pct=45.0,
            actuators=acts,
        )
    )
    assert hot_adv.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert hot_adv.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert hot_adv.advisor_recommendation is not None
    assert all(
        c.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not c.turn_on
        for c in hot_adv.commands
    )
    assert {c.role for c in hot_adv.commands} == {ActuatorRole.GROW_LIGHT, ActuatorRole.HEATER}
    assert _require_cmd(hot_adv.planned_commands, ActuatorRole.COOLER).turn_on is True

    # 2) Water leak detected -> P0 irrigation valve lockout emitted in Advisor mode
    leak_adv = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            temp_c=24.5,
            rh_pct=52.0,
            leak_detected=True,
            actuators=acts,
        )
    )
    assert leak_adv.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert leak_adv.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert all(
        c.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not c.turn_on
        for c in leak_adv.commands
    )
    assert _require_cmd(leak_adv.commands, ActuatorRole.IRRIGATION_VALVE).turn_on is False

    # 3) P1 mold breach in Advisor: zero live commands, frozen closed-loop state, and no false
    #    actuator power faults for undispatched planned fan commands.
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    initial_loop = ClimateLoopState(pi_integral_error=1.25, exhaust_saturated_seconds=45.0)
    initial_sat = (("exhaust_fan", 120.0),)
    initial_load = (("exhaust_fan", RoleLoadCounters(demand_hours=2.5, saturated_hours=0.5)),)
    p1_mold_adv = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=late_flower,
            temp_c=23.0,
            rh_pct=75.0,
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh",
                    ActuatorRole.EXHAUST_FAN,
                    True,
                    30.0,
                    power_w=0.0,
                    last_changed_at=now - timedelta(minutes=5),
                    power_sensor_id="sensor.exh_w",
                ),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=initial_loop,
                saturation_active_seconds=initial_sat,
                role_load=initial_load,
                ppfd_target_dim_pct=75.0,
            ),
        )
    )
    assert p1_mold_adv.status is ControllerStatus.ADVISOR_OBSERVING
    assert p1_mold_adv.commands == ()
    assert _require_cmd(p1_mold_adv.planned_commands, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert p1_mold_adv.advisor_recommendation is not None
    _require_event(
        p1_mold_adv.safety_events,
        "botrytis_mold_ceiling",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    assert not any(ev.code == "exhaust_fan_failure" for ev in p1_mold_adv.safety_events)
    assert p1_mold_adv.counters.climate_loop == initial_loop
    assert p1_mold_adv.counters.saturation_active_seconds == initial_sat
    assert p1_mold_adv.counters.role_load == initial_load
    assert p1_mold_adv.counters.ppfd_target_dim_pct == 75.0


def test_actuator_power_loss_watchdogs() -> None:
    """Verify role-appropriate power-loss thresholds, settle times, and false-alarm guards."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    old_change = now - timedelta(seconds=120)
    recent_change = now - timedelta(seconds=30)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Low-speed EC circulation fan drawing 1.2 W must NOT false-alarm; 0.1 W exhaust DOES fault
    res_fans = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=24.5,
            rh_pct=62.0,
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh",
                    ActuatorRole.EXHAUST_FAN,
                    is_on=True,
                    level_pct=30.0,
                    power_w=0.1,
                    last_changed_at=old_change,
                    power_sensor_id="sensor.exh_w",
                ),
                ActuatorStateSnapshot(
                    "fan.circ_ok",
                    ActuatorRole.CIRCULATION_FAN,
                    is_on=True,
                    level_pct=10.0,
                    power_w=1.2,
                    last_changed_at=old_change,
                    power_sensor_id="sensor.circ_ok_w",
                ),
                ActuatorStateSnapshot(
                    "fan.circ_dead",
                    ActuatorRole.CIRCULATION_FAN,
                    is_on=True,
                    level_pct=30.0,
                    power_w=0.0,
                    last_changed_at=old_change,
                    power_sensor_id="sensor.circ_dead_w",
                ),
                ActuatorStateSnapshot(
                    "fan.circ_settling",
                    ActuatorRole.CIRCULATION_FAN,
                    is_on=True,
                    level_pct=30.0,
                    power_w=0.0,
                    last_changed_at=recent_change,
                    power_sensor_id="sensor.circ_settle_w",
                ),
                ActuatorStateSnapshot(
                    "fan.circ_held",
                    ActuatorRole.CIRCULATION_FAN,
                    is_on=True,
                    level_pct=30.0,
                    power_w=0.0,
                    manual_hold_until=now + timedelta(minutes=10),
                    last_changed_at=old_change,
                    power_sensor_id="sensor.circ_held_w",
                ),
                ActuatorStateSnapshot(
                    "fan.circ_shared",
                    ActuatorRole.CIRCULATION_FAN,
                    is_on=True,
                    level_pct=30.0,
                    power_w=0.0,
                    last_changed_at=old_change,
                    power_sensor_id="sensor.shared_w",
                    power_sensor_shared=True,
                ),
            ),
        )
    )
    fan_pairs = {(ev.code, ev.target_id) for ev in res_fans.safety_events}
    assert ("exhaust_fan_failure", "fan.exh") in fan_pairs
    assert ("circulation_fan_failure", "fan.circ_dead") in fan_pairs
    assert ("circulation_fan_failure", "fan.circ_ok") not in fan_pairs
    assert ("circulation_fan_failure", "fan.circ_settling") not in fan_pairs
    assert ("circulation_fan_failure", "fan.circ_held") not in fan_pairs
    assert ("circulation_fan_failure", "fan.circ_shared") not in fan_pairs

    # 2) Thermostatic heater/cooler: 1.5 W standby does NOT fault; 0.1 W after 90 s DOES fault
    res_heat = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=18.0,
            rh_pct=62.0,
            actuators=(
                ActuatorStateSnapshot(
                    "switch.heater_standby",
                    ActuatorRole.HEATER,
                    is_on=True,
                    power_w=1.5,
                    last_changed_at=old_change,
                    power_sensor_id="sensor.h1_w",
                ),
                ActuatorStateSnapshot(
                    "switch.heater_dead",
                    ActuatorRole.HEATER,
                    is_on=True,
                    power_w=0.1,
                    last_changed_at=old_change,
                    power_sensor_id="sensor.h2_w",
                ),
            ),
        )
    )
    heat_pairs = {(ev.code, ev.target_id) for ev in res_heat.safety_events}
    assert ("heater_no_power", "switch.heater_dead") in heat_pairs
    assert ("heater_no_power", "switch.heater_standby") not in heat_pairs

    # 3) Lung-Room power faults (shading covers and commanded-off actuators excluded)
    room_events = evaluate_actuator_power_faults(
        (
            ActuatorStateSnapshot(
                "select.kwl",
                ActuatorRole.ROOM_VENTILATION,
                is_on=True,
                level_pct=50.0,
                power_w=0.2,
                last_changed_at=old_change,
            ),
            ActuatorStateSnapshot(
                "switch.room_dehum",
                ActuatorRole.DEHUMIDIFIER,
                is_on=True,
                power_w=0.0,
                last_changed_at=old_change,
            ),
            ActuatorStateSnapshot(
                "cover.shade",
                ActuatorRole.SHADING_COVER,
                is_on=True,
                power_w=0.0,
                last_changed_at=old_change,
            ),
            ActuatorStateSnapshot(
                "switch.room_off",
                ActuatorRole.HUMIDIFIER,
                is_on=True,
                power_w=0.0,
                last_changed_at=old_change,
            ),
        ),
        (
            ActuatorCommand("select.kwl", ActuatorRole.ROOM_VENTILATION, True, level_pct=50.0),
            ActuatorCommand("switch.room_dehum", ActuatorRole.DEHUMIDIFIER, True),
            ActuatorCommand("cover.shade", ActuatorRole.SHADING_COVER, True, level_pct=85.0),
            ActuatorCommand("switch.room_off", ActuatorRole.HUMIDIFIER, False),
        ),
        now,
        zone=ZoneKind.LUNG_ROOM,
    )
    assert {(ev.code, ev.target_id) for ev in room_events} == {
        ("lung_room_actuator_no_power", "select.kwl"),
        ("lung_room_actuator_no_power", "switch.room_dehum"),
    }

    # 4) Cooler dead-power fault in growbox
    cool_events = evaluate_actuator_power_faults(
        (
            ActuatorStateSnapshot(
                "climate.tent_ac",
                ActuatorRole.COOLER,
                is_on=True,
                power_w=0.0,
                last_changed_at=old_change,
            ),
        ),
        (ActuatorCommand("climate.tent_ac", ActuatorRole.COOLER, True),),
        now,
        zone=ZoneKind.GROWBOX,
    )
    assert [(ev.code, ev.target_id) for ev in cool_events] == [
        ("cooler_no_power", "climate.tent_ac")
    ]


def test_safety_hierarchy_status_honesty_and_no_exhaust_actuators() -> None:
    """Verify P1 nighttime/mold hierarchy, status honesty, and missing/excluded exhaust staging."""
    now = datetime(2026, 6, 15, 2, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=30)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # Nighttime overheating (38 °C < 43 °C P0) must override P4 quiet hours & cycle guards!
    night_hot = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=38.0,
            rh_pct=45.0,
            lung_temp_c=22.0,
            lung_rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=recent
                ),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, False, last_changed_at=recent
                ),
            ),
            config=ControllerConfig(
                lights_on_time=time(6, 0),
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=40.0,
            ),
        )
    )
    nh_exh = _require_cmd(night_hot.commands, ActuatorRole.EXHAUST_FAN)
    nh_heater = _require_cmd(night_hot.commands, ActuatorRole.HEATER)
    nh_cooler = _require_cmd(night_hot.commands, ActuatorRole.COOLER)
    assert night_hot.is_lights_on is False
    assert nh_exh.level_pct == 100.0
    assert nh_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert nh_heater.turn_on is False
    assert nh_heater.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert nh_cooler.turn_on is True
    assert nh_cooler.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # P1 mold_risk outranks P2 manual_hold on an unrelated actuator
    mold_vs_hold = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=23.0,
            rh_pct=72.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),
                ActuatorStateSnapshot(
                    "fan.clip",
                    ActuatorRole.CIRCULATION_FAN,
                    True,
                    50.0,
                    manual_hold_until=now + timedelta(minutes=20),
                ),
            ),
        )
    )
    assert mold_vs_hold.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert mold_vs_hold.status is ControllerStatus.DEHUMIDIFYING
    assert mold_vs_hold.reason_key == "mold_ceiling_guard"

    # mold_risk with saturated lung room and no dehumidifier must report OUT_OF_RANGE (P1)
    mold_no_hw = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=23.0,
            rh_pct=72.0,
            lung_temp_c=23.0,
            lung_rh_pct=72.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
        )
    )
    assert mold_no_hw.status is ControllerStatus.OUT_OF_RANGE
    assert mold_no_hw.reason_key == "out_of_range_too_humid"
    assert mold_no_hw.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Total sensor outage must never report OPTIMAL (P2 during initial 60 s debounce, P1 once elapsed)
    no_sensors = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=None,
            rh_pct=None,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
        )
    )
    assert no_sensors.status is ControllerStatus.OUT_OF_RANGE
    assert no_sensors.reason_key == "sensor_degraded"
    assert no_sensors.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert no_sensors.counters.climate_loop.missing_temp_since_utc == now

    no_sensors_confirmed = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            local_time=time(12, 1),
            targets=flower,
            temp_c=None,
            rh_pct=None,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
            counters=no_sensors.counters,
        )
    )
    assert no_sensors_confirmed.status is ControllerStatus.OUT_OF_RANGE
    assert no_sensors_confirmed.reason_key == "sensor_degraded"
    assert no_sensors_confirmed.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Cold+humid tent holding exhaust to retain heat (cooler lung room + room heater
    # configured, no tent heater/dehum) must not falsely report passive DEHUMIDIFYING.
    cold_humid_retaining = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=veg,
            temp_c=19.0,
            rh_pct=66.0,
            lung_temp_c=17.5,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
            config=ControllerConfig(lung_room_has_heater=True),
        )
    )
    assert cold_humid_retaining.status is ControllerStatus.OUT_OF_RANGE
    assert cold_humid_retaining.reason_key == "out_of_range_too_humid"

    # Missing or excluded exhaust engages dehumidifier and cooler immediately
    no_exh_dehum = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            phase=GrowthPhase.LATE_VEG,
            temp_c=24.5,
            rh_pct=63.0,
            actuators=(ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),),
        )
    )
    assert _require_cmd(no_exh_dehum.commands, ActuatorRole.DEHUMIDIFIER).turn_on is True

    excl_exh_cool = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=veg,
            temp_c=27.0,
            rh_pct=58.0,
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0, excluded=True
                ),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
        )
    )
    assert _require_cmd(excl_exh_cool.commands, ActuatorRole.COOLER).turn_on is True


def test_drying_pi_scaling_held_heater_exclusion_and_counter_edge_guards() -> None:
    """Verify drying PI dt scaling, manual-hold exclusion, unmet counters, and clock/power guards."""
    now = datetime(2026, 6, 15, 2, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # Exhaust PI integrates rh_excess in DRYING even when VPD is in band, and scales with dt
    # RH 55-60%, VPD 0.75-1.05; 20 °C/61.5% -> VPD ~0.90 (in band)
    dry_rh_pi = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=drying,
            temp_c=20.0,
            rh_pct=61.5,
            lung_temp_c=18.0,
            lung_rh_pct=45.0,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(pi_integral_error=0.0),
            ),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    assert dry_rh_pi.counters.climate_loop.pi_integral_error > 0.0

    fast_tick_pi = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=drying,
            temp_c=20.0,
            rh_pct=61.5,
            lung_temp_c=18.0,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=3),
                climate_loop=ClimateLoopState(pi_integral_error=0.0),
            ),
        )
    )
    assert (
        fast_tick_pi.counters.climate_loop.pi_integral_error
        < dry_rh_pi.counters.climate_loop.pi_integral_error
    )

    # DRYING mold_risk circulation floor uses P1; P3 cooler yields to manually held ON heater
    dry_mold_p1 = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=drying,
            temp_c=19.0,
            rh_pct=72.0,
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, False, 0.0),
            ),
        )
    )
    clip_cmd = next(c for c in dry_mold_p1.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert clip_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert clip_cmd.level_pct == pytest.approx(25.0)

    held_heater_fight = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=27.0,
            rh_pct=45.0,
            lung_temp_c=27.0,
            lung_rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent",
                    ActuatorRole.HEATER,
                    True,
                    last_changed_at=now - timedelta(minutes=10),
                    manual_hold_until=now + timedelta(minutes=20),
                ),
                ActuatorStateSnapshot(
                    "cooler.tent",
                    ActuatorRole.COOLER,
                    False,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
        )
    )
    cooler_vs_held = next(c for c in held_heater_fight.commands if c.role is ActuatorRole.COOLER)
    assert cooler_vs_held.turn_on is False
    assert cooler_vs_held.reason_key == "mutual_exclusion_guard"

    # Active tent dehumidifier/cooler prevents unmet_dehumidify/unmet_cooling accrual,
    # and STANDBY suppresses empty-tank wattage false alarms.
    active_hw_unmet = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=veg,
            temp_c=27.0,
            rh_pct=70.0,
            lung_temp_c=28.0,
            lung_rh_pct=72.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, True),
            ),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    assert _require_cmd(active_hw_unmet.commands, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert _require_cmd(active_hw_unmet.commands, ActuatorRole.COOLER).turn_on is True
    assert active_hw_unmet.counters.unmet_demand.unmet_dehumidify_hours == 0.0
    assert active_hw_unmet.counters.unmet_demand.unmet_cooling_hours == 0.0

    stby_tank = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=22.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "hum.tent",
                    ActuatorRole.HUMIDIFIER,
                    True,
                    power_w=0.4,
                    last_changed_at=now - timedelta(minutes=5),
                ),
            ),
        )
    )
    assert not any(ev.code.endswith("_tank_empty_or_idle") for ev in stby_tank.safety_events)

    # Non-finite power_w must not poison energy counters; clock jump backwards must not
    # stick auto-tending; pre_dark_purge stays capped by quiet_max_fan_pct.
    inf_power = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=23.0,
            rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0, math.inf),
            ),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(minutes=5),
                energy=EnergyCounters(energy_kwh_current_run=1.0, lifetime_energy_kwh=2.0),
            ),
        )
    )
    assert inf_power.counters.energy.energy_kwh_current_run == 1.0
    assert inf_power.counters.energy.lifetime_energy_kwh == 2.0

    clock_back = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=23.0,
            rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
            counters=PersistentCounters(last_door_open_utc=now + timedelta(seconds=10)),
            config=ControllerConfig(auto_tending_enabled=True),
        )
    )
    assert clock_back.status is not ControllerStatus.PAUSED_DOOR_OPEN

    quiet_purge = evaluate_tick(
        make_tick(
            now,
            local_time=time(22, 50),
            targets=flower,
            temp_c=23.0,
            rh_pct=46.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
            config=ControllerConfig(
                lights_on_time=time(11, 0),
                pre_dark_purge_minutes=20.0,
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=40.0,
            ),
        )
    )
    exh_purge = next(c for c in quiet_purge.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_purge.reason_key == "pre_dark_purge"
    assert exh_purge.level_pct == pytest.approx(40.0)


def test_canopy_temp_loss_failsafe_during_lights_on() -> None:
    """Losing canopy temperature during lights-on derates dimmable light & holds exhaust floor."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    confirmed_outage = PersistentCounters(
        climate_loop=ClimateLoopState(missing_temp_since_utc=now - timedelta(seconds=60))
    )

    # 1) Full lights-on + quiet hours active after 60 s debounce: P1 caps light to 70%, holds
    # exhaust >= 60%, overrides quiet-hours cap, and emits canopy_temp_sensor_missing P1 event.
    res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
            ),
            counters=confirmed_outage,
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(0, 0),
                quiet_hours_end=time(0, 0),
                quiet_max_fan_pct=35.0,
                min_exhaust_pct=25.0,
                max_exhaust_pct=90.0,
            ),
        )
    )
    light_cmd = next(c for c in res.commands if c.role is ActuatorRole.GROW_LIGHT)
    exh_cmd = next(c for c in res.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert light_cmd.turn_on is True
    assert light_cmd.level_pct == 70.0
    assert light_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert light_cmd.reason_key == "missing_temp_light_derating"
    assert exh_cmd.turn_on is True
    assert exh_cmd.level_pct == 60.0
    assert exh_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert exh_cmd.reason_key == "missing_temp_failsafe_exhaust"
    assert res.status is ControllerStatus.OUT_OF_RANGE
    assert res.reason_key == "sensor_degraded"
    assert res.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert any(
        ev.code == "canopy_temp_sensor_missing"
        and ev.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
        for ev in res.safety_events
    )

    # 2) Already below 70% (phase preset 55% in Early Veg): never raises light, still flags P1
    low_preset = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=None,
            rh_pct=55.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 55.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
            ),
            counters=confirmed_outage,
            config=ControllerConfig(light_intensity_mode=LightIntensityMode.PHASE_PRESET),
        )
    )
    low_light = next(c for c in low_preset.commands if c.role is ActuatorRole.GROW_LIGHT)
    low_exh = next(c for c in low_preset.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert low_light.turn_on is True
    assert low_light.level_pct == 55.0
    assert low_exh.level_pct == 60.0
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in low_preset.safety_events)

    # 3) PPFD closed loop freezes target instead of winding up while temp sensor is lost
    ppfd_frozen = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            ppfd_umol=250.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0),),
            counters=PersistentCounters(
                ppfd_target_dim_pct=80.0,
                climate_loop=confirmed_outage.climate_loop,
            ),
            config=ControllerConfig(light_intensity_mode=LightIntensityMode.PPFD_TARGET),
        )
    )
    assert ppfd_frozen.counters.ppfd_target_dim_pct == 80.0
    assert (
        next(c for c in ppfd_frozen.commands if c.role is ActuatorRole.GROW_LIGHT).level_pct == 70.0
    )

    # 4) Dark period & Standby: no missing-temp derating event or 60% exhaust floor
    dark = evaluate_tick(
        make_tick(
            now,
            local_time=time(22, 0),
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
            ),
        )
    )
    assert next(c for c in dark.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on is False
    assert next(c for c in dark.commands if c.role is ActuatorRole.EXHAUST_FAN).level_pct == 25.0
    assert dark.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in dark.safety_events)

    standby = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in standby.safety_events)

    # 5) Closed-loop simulator: 2h canopy temp outage during lights-on stays thermally bounded
    outage_sim = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=12,
        step_seconds=120,
        lung_temp_c=21.0,
        lung_rh_pct=48.0,
        temp_sensor_outage_hours=(4.0, 6.0),
    )
    assert outage_sim.max_temp_c < 31.0
    assert outage_sim.simultaneous_heat_and_cool_ticks == 0


def test_temp_sensor_dropout_still_enforces_rh_mold_and_akf_ceilings() -> None:
    """Missing temperature sensors must never blind pure-RH P1 mold/AKF protection."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        genetics=GeneticsType.PHOTOPERIOD,
        carbon_filter_installed=True,
    )
    actuators = (
        ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0),
        ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, False),
    )

    # 1) Growbox temperature probe dropped (grow_metrics is None) while RH is 82% > ceiling:
    #    P1 botrytis_mold_ceiling, max exhaust purge, P1 dehumidifier, and P1 room demand must fire.
    res_tent = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=None,
                relative_humidity_pct=82.0,
                mold_relative_humidity_pct=82.0,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=22.0, relative_humidity_pct=50.0
            ),
            actuators=actuators,
        )
    )
    assert any(ev.code == "botrytis_mold_ceiling" for ev in res_tent.safety_events)
    assert res_tent.status is ControllerStatus.DEHUMIDIFYING
    assert res_tent.reason_key == "mold_ceiling_guard"
    assert res_tent.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    exh = next(c for c in res_tent.commands if c.role is ActuatorRole.EXHAUST_FAN)
    dehum = next(c for c in res_tent.commands if c.role is ActuatorRole.DEHUMIDIFIER)
    assert exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert exh.reason_key == "mold_guard_purge"
    assert dehum.turn_on is True
    assert dehum.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert res_tent.lung_room_demand is not None
    assert res_tent.lung_room_demand.request_dehumidify is True
    assert res_tent.lung_room_demand.moisture_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 2) Fused tent RH is in band (48%) while lower mold_relative_humidity_pct hits 82% with temp=None.
    res_lower = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=None,
                relative_humidity_pct=48.0,
                mold_relative_humidity_pct=82.0,
            ),
            actuators=actuators,
        )
    )
    _require_event(
        res_lower.safety_events,
        "botrytis_mold_ceiling",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    assert res_lower.status is ControllerStatus.DEHUMIDIFYING
    assert res_lower.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    lower_dehum = _require_cmd(res_lower.commands, ActuatorRole.DEHUMIDIFIER)
    assert lower_dehum.turn_on is True
    assert lower_dehum.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Lung-Room temperature sensor dropped while room RH is 85% > 65% ceiling:
    #    P1 lung_room_mold_ceiling, 100% KWL emergency purge, and P1 room dehumidifier must fire.
    res_room = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            temp_c=23.5,
            rh_pct=48.0,
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=None, relative_humidity_pct=85.0
            ),
            actuators=actuators,
        )
    )
    assert any(ev.code == "lung_room_mold_ceiling" for ev in res_room.safety_events)
    assert res_room.lung_room_demand is not None
    assert res_room.lung_room_demand.room_mold_breach is True
    assert res_room.lung_room_demand.moisture_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert res_room.lung_room_demand.ventilation_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert res_room.lung_room_demand.desired_ventilation_pct == 100.0
    arb = arbitrate_lung_room(
        (res_room.lung_room_demand,),
        SharedLungRoomTargets(ventilation_id="fan.kwl", dehumidifier_id="switch.room_dehum"),
    )
    arb_cmds = {c.actuator_id: c for c in arb.commands}
    assert arb_cmds["fan.kwl"].level_pct == 100.0
    assert arb_cmds["fan.kwl"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert arb_cmds["switch.room_dehum"].turn_on is True
    assert arb_cmds["switch.room_dehum"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD


def test_stratified_thermal_override_and_shutoff_engage_exhaust_cooler_and_lung_ac() -> None:
    """Under vertical stratification, P1/P0 canopy heat must engage exhaust, cooler, and Lung-Room AC."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 21-25 °C
    actuators = (
        ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 20.0),
        ActuatorStateSnapshot("climate.cooler", ActuatorRole.COOLER, False),
    )

    # 1) Fused t_tent = 24.5 °C (in band) while canopy thermal_temperature_c = 31.5 °C (> 30 °C dim start):
    #    Exhaust ramps at P1, tent cooler engages at P1, and Lung-Room AC is requested at P1.
    res_p1 = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.5,
                relative_humidity_pct=50.0,
                thermal_temperature_c=31.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=25.5, relative_humidity_pct=48.0
            ),
            actuators=actuators,
            config=ControllerConfig(
                min_exhaust_pct=20.0,
                max_exhaust_pct=90.0,
                thermal_dim_start_c=30.0,
                thermal_critical_shutoff_c=35.0,
            ),
        )
    )
    exh_p1 = _require_cmd(res_p1.commands, ActuatorRole.EXHAUST_FAN)
    cool_p1 = _require_cmd(res_p1.commands, ActuatorRole.COOLER)
    assert exh_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert exh_p1.level_pct is not None and exh_p1.level_pct > 20.0
    assert cool_p1.turn_on is True
    assert cool_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    _require_event(
        res_p1.safety_events,
        "high_temperature_dimming",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    assert res_p1.lung_room_demand is not None
    assert res_p1.lung_room_demand.request_cool is True
    assert res_p1.lung_room_demand.thermal_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 2) Stratified P0 thermal_shutoff_active (t_tent = 24.5 °C in band, canopy = 36.0 °C >= 35.0 °C):
    #    Light OFF (P0), exhaust max purge (P0), tent cooler ON (P0), Lung-Room AC ON (P1).
    res_p0 = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.5,
                relative_humidity_pct=50.0,
                thermal_temperature_c=36.0,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=22.0, relative_humidity_pct=48.0
            ),
            actuators=actuators,
            config=ControllerConfig(
                min_exhaust_pct=20.0,
                max_exhaust_pct=90.0,
                thermal_dim_start_c=30.0,
                thermal_critical_shutoff_c=35.0,
            ),
        )
    )
    light_p0 = _require_cmd(res_p0.commands, ActuatorRole.GROW_LIGHT)
    exh_p0 = _require_cmd(res_p0.commands, ActuatorRole.EXHAUST_FAN)
    cool_p0 = _require_cmd(res_p0.commands, ActuatorRole.COOLER)
    assert res_p0.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert res_p0.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    _require_event(
        res_p0.safety_events,
        "critical_over_temperature",
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    )
    assert light_p0.turn_on is False
    assert light_p0.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert exh_p0.level_pct == 90.0
    assert exh_p0.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert cool_p0.turn_on is True
    assert cool_p0.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert res_p0.lung_room_demand is not None
    assert res_p0.lung_room_demand.request_cool is True
    assert res_p0.lung_room_demand.thermal_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Edge case: high_temp_override with thermal_dim_start_c <= temp_band.high anchors
    #    thermal_ref_high to release_c (dim_start_c - 0.5 = 23.5 °C) so P1 exhaust modulates
    #    smoothly above min_exhaust instead of spiking immediately to max_exhaust.
    res_edge = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.5,
                relative_humidity_pct=50.0,
                thermal_temperature_c=24.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=20.0, relative_humidity_pct=48.0
            ),
            actuators=actuators,
            config=ControllerConfig(
                min_exhaust_pct=20.0,
                max_exhaust_pct=85.0,
                thermal_dim_start_c=24.0,
                thermal_critical_shutoff_c=35.0,
            ),
        )
    )
    exh_edge = next(c for c in res_edge.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_edge.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert exh_edge.level_pct == pytest.approx(36.5)


def test_headline_status_strict_priority_order_failsafe_and_pre_dark_purge() -> None:
    """P2 manual hold/empty tank must never mask P1 failsafe, and P3 actions never mask P2 purge."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    held_snap = make_tick(
        now,
        targets=flower,
        temp_c=None,
        rh_pct=50.0,
        actuators=(
            ActuatorStateSnapshot(
                "fan.circ",
                ActuatorRole.CIRCULATION_FAN,
                True,
                40.0,
                manual_hold_until=now + timedelta(minutes=10),
            ),
        ),
    )

    # 1) P1 missing_temp_failsafe outranks P2 manual hold AND P2 empty tank.
    status, reason, prio = resolve_headline_status(
        _make_headline_signals(
            held_snap,
            empty_tank_detected=True,
            has_grow_metrics=False,
            missing_temp_failsafe=True,
        )
    )
    assert status is ControllerStatus.OUT_OF_RANGE
    assert reason == "sensor_degraded"
    assert prio is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Without P1 missing_temp_failsafe, P2 manual hold stays ahead of P2 sensor_degraded.
    status_hold, reason_hold, prio_hold = resolve_headline_status(
        _make_headline_signals(held_snap, has_grow_metrics=False)
    )
    assert status_hold is ControllerStatus.MANUAL_OVERRIDE
    assert reason_hold == "manual_actuator_hold_active"
    assert prio_hold is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD

    # 2) P2 pre_dark_purge outranks P3 active dehumidification/cooling actions.
    plain_snap = make_tick(now, local_time=time(17, 45), targets=flower, temp_c=24.5, rh_pct=56.0)
    status_purge, reason_purge, prio_purge = resolve_headline_status(
        _make_headline_signals(
            plain_snap,
            in_pre_dark_purge=True,
            want_cooler=True,
            need_cooling=True,
            can_vent_cool=True,
            want_dehum=True,
            need_drying=True,
            can_vent_dry=True,
            has_grow_metrics=True,
        )
    )
    assert status_purge is ControllerStatus.PRE_DARK_PURGE
    assert reason_purge == "pre_lights_off_moisture_purge"
    assert prio_purge is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD


def test_empty_tank_uses_appliance_settle_time_and_guards_non_finite_power() -> None:
    """Empty-tank checks must honor 90s appliance settle time and ignore NaN/Inf power readings."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 75s after switch-on (< 90s appliance settle): must NOT trigger empty-tank fault.
    events_75s: list[SafetyEvent] = []
    hum_75s = ActuatorStateSnapshot(
        "switch.hum",
        ActuatorRole.HUMIDIFIER,
        True,
        power_w=0.4,
        last_changed_at=now - timedelta(seconds=75),
    )
    assert check_empty_tank_wattage((hum_75s,), now, events_75s) == frozenset()
    assert events_75s == []

    # 90s after switch-on (>= 90s appliance settle): DOES trigger empty-tank fault.
    events_90s: list[SafetyEvent] = []
    hum_90s = ActuatorStateSnapshot(
        "switch.hum",
        ActuatorRole.HUMIDIFIER,
        True,
        power_w=0.4,
        last_changed_at=now - timedelta(seconds=90),
    )
    assert check_empty_tank_wattage((hum_90s,), now, events_90s) == frozenset({"switch.hum"})
    assert len(events_90s) == 1

    # Non-finite power_w (NaN / -inf) must never trigger false empty-tank or actuator power faults.
    bad_hum = ActuatorStateSnapshot(
        "switch.hum",
        ActuatorRole.HUMIDIFIER,
        True,
        power_w=math.nan,
        last_changed_at=now - timedelta(minutes=5),
    )
    bad_dehum = ActuatorStateSnapshot(
        "switch.dehum",
        ActuatorRole.DEHUMIDIFIER,
        True,
        power_w=-math.inf,
        last_changed_at=now - timedelta(minutes=5),
    )
    events_bad: list[SafetyEvent] = []
    assert check_empty_tank_wattage((bad_hum, bad_dehum), now, events_bad) == frozenset()
    assert events_bad == []

    bad_fan = ActuatorStateSnapshot(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        True,
        50.0,
        power_w=-math.inf,
        last_changed_at=now - timedelta(minutes=5),
    )
    fan_cmd = ActuatorCommand(
        actuator_id="fan.exh",
        role=ActuatorRole.EXHAUST_FAN,
        turn_on=True,
        level_pct=50.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="passive_exhaust_cooling",
    )
    assert evaluate_actuator_power_faults((bad_fan,), (fan_cmd,), now) == ()


def test_advisor_read_only_curing_inspection_and_command_deduplication() -> None:
    """Advisor suppresses non-P0 commands in Curing and preserves P0 cutoffs on combo units."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    settled = now - timedelta(minutes=10)
    curing = resolve_effective_targets(GrowthPhase.CURING)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Read-only Advisor + Curing with active or expired inspection_light_until must never
    #    emit non-P0 grow-light commands, yet still enforces P0 leak valve lockout.
    curing_acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        ActuatorStateSnapshot("valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0),
    )
    adv_curing_active = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=curing,
            temp_c=19.0,
            rh_pct=60.0,
            actuators=curing_acts,
            inspection_light_until=now + timedelta(minutes=8),
        )
    )
    assert adv_curing_active.status is ControllerStatus.STANDBY
    assert adv_curing_active.commands == ()
    assert adv_curing_active.planned_commands == ()

    adv_curing_expired = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=curing,
            temp_c=19.0,
            rh_pct=60.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=now - timedelta(seconds=1),
        )
    )
    assert adv_curing_expired.status is ControllerStatus.STANDBY
    assert adv_curing_expired.commands == ()

    adv_curing_leak = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=curing,
            temp_c=19.0,
            rh_pct=60.0,
            leak_detected=True,
            actuators=curing_acts,
            inspection_light_until=now + timedelta(minutes=8),
        )
    )
    assert adv_curing_leak.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert len(adv_curing_leak.commands) == 1
    assert adv_curing_leak.commands[0].role is ActuatorRole.IRRIGATION_VALVE
    assert adv_curing_leak.commands[0].turn_on is False
    assert adv_curing_leak.commands[0].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # 2) Advisor + active growth with lingering inspection_light_until keeps real schedule
    #    advice and does not blind grow-light wattage fault monitoring.
    adv_flower = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=0.0,
                    last_changed_at=settled,
                ),
            ),
            inspection_light_until=now + timedelta(minutes=8),
        )
    )
    assert adv_flower.status is ControllerStatus.ADVISOR_OBSERVING
    assert adv_flower.commands == ()
    assert adv_flower.advisor_recommendation is not None
    assert "inspection_light" not in adv_flower.advisor_recommendation
    assert any(ev.code == "grow_light_no_power" for ev in adv_flower.safety_events)

    # 3) Shared combo HVAC actuator (same actuator_id for HEATER + COOLER):
    #    - Autopilot deduplicates to one winning COOLER ON command.
    #    - Advisor at P0 thermal shutoff (44 °C) shows COOLER ON in planned_commands yet STILL
    #      dispatches the P0 HEATER OFF cutoff (never COOLER ON).
    combo_acts = (
        ActuatorStateSnapshot("climate.combo", ActuatorRole.HEATER, True, last_changed_at=settled),
        ActuatorStateSnapshot("climate.combo", ActuatorRole.COOLER, False, last_changed_at=settled),
    )
    auto_combo = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=29.0,
            rh_pct=50.0,
            lung_temp_c=29.0,
            lung_rh_pct=50.0,
            actuators=combo_acts,
        )
    )
    combo_cmds = [c for c in auto_combo.commands if c.actuator_id == "climate.combo"]
    assert len(combo_cmds) == 1
    assert combo_cmds[0].role is ActuatorRole.COOLER
    assert combo_cmds[0].turn_on is True

    adv_combo_p0 = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=44.0,
            rh_pct=50.0,
            actuators=combo_acts,
        )
    )
    assert adv_combo_p0.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    planned_combo = [c for c in adv_combo_p0.planned_commands if c.actuator_id == "climate.combo"]
    assert len(planned_combo) == 1
    assert planned_combo[0].role is ActuatorRole.COOLER
    assert planned_combo[0].turn_on is True
    dispatched_combo = [c for c in adv_combo_p0.commands if c.actuator_id == "climate.combo"]
    assert len(dispatched_combo) == 1
    assert dispatched_combo[0].role is ActuatorRole.HEATER
    assert dispatched_combo[0].turn_on is False
    assert dispatched_combo[0].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY


def test_controller_non_finite_sensors_thermal_fallback_and_light_levels() -> None:
    """Non-finite thermal, climate, light, PPFD, and debounce inputs fail safe without crashing."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) NaN thermal_temperature_c must fall back to finite temperature_c (44 °C -> P0 shutoff).
    nan_thermal = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=44.0,
                relative_humidity_pct=50.0,
                thermal_temperature_c=math.nan,
            ),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),),
        )
    )
    assert nan_thermal.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert _require_cmd(nan_thermal.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    _require_event(
        nan_thermal.safety_events,
        "critical_over_temperature",
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    )

    # 2) Non-finite growbox temp/RH degrades cleanly to sensor_degraded instead of crashing;
    #    non-finite lung_room RH degrades lung_room_metrics to None (no fake 1% RH room).
    nan_grow_and_lung = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=math.nan,
                relative_humidity_pct=50.0,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM,
                temperature_c=21.0,
                relative_humidity_pct=math.nan,
                contact_open=True,
                contact_open_since_utc=now - timedelta(seconds=5),
            ),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
            config=ControllerConfig(
                window_open_delay_seconds=math.nan,
                tent_door_open_delay_seconds=math.inf,
                auto_tending_enabled=True,
                auto_tending_linger_seconds=math.nan,
            ),
        )
    )
    assert nan_grow_and_lung.growbox_metrics is None
    assert nan_grow_and_lung.lung_room_metrics is None
    assert nan_grow_and_lung.status is ControllerStatus.OUT_OF_RANGE
    assert nan_grow_and_lung.reason_key == "sensor_degraded"
    assert nan_grow_and_lung.lung_room_demand is not None
    assert nan_grow_and_lung.lung_room_demand.window_open is True

    # Non-finite auxiliary channels (leaf temp, mold RH) sanitize to None while finite air/RH works.
    nan_aux = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.0,
                relative_humidity_pct=50.0,
                leaf_temperature_c=math.nan,
                mold_relative_humidity_pct=math.inf,
            ),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
        )
    )
    assert nan_aux.growbox_metrics is not None
    assert math.isfinite(nan_aux.growbox_metrics.leaf_vpd_kpa)

    # 3) _observed_light_level_pct: non-dimmable relay (level_pct=None -> 100%), NaN skipped when
    #    another finite ON lamp exists, and all-NaN ON lamp returns None (0% DLI, never NaN).
    relay_adv = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.relay", ActuatorRole.GROW_LIGHT, True, None),),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=0.0,
                last_tick_utc=now - timedelta(minutes=10),
            ),
            config=ControllerConfig(nominal_ppfd_umol=1000.0),
        )
    )
    assert relay_adv.counters.accumulated_dli_mol_m2_d == pytest.approx(0.6, abs=1e-4)

    mixed_nan_adv = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("light.bad", ActuatorRole.GROW_LIGHT, True, math.nan),
                ActuatorStateSnapshot("light.good", ActuatorRole.GROW_LIGHT, True, 50.0),
            ),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=0.0,
                last_tick_utc=now - timedelta(minutes=10),
            ),
            config=ControllerConfig(nominal_ppfd_umol=1000.0),
        )
    )
    assert mixed_nan_adv.counters.accumulated_dli_mol_m2_d == pytest.approx(0.3, abs=1e-4)

    all_nan_adv = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("light.bad", ActuatorRole.GROW_LIGHT, True, math.nan),
            ),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=1.5,
                last_tick_utc=now - timedelta(minutes=10),
            ),
            config=ControllerConfig(nominal_ppfd_umol=1000.0),
        )
    )
    assert math.isfinite(all_nan_adv.counters.accumulated_dli_mol_m2_d)
    assert all_nan_adv.counters.accumulated_dli_mol_m2_d == pytest.approx(1.5)

    # 4) Standby with infinite PPFD does not integrate phantom DLI.
    stby_inf_ppfd = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            ppfd_umol=math.inf,
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=2.0,
                last_tick_utc=now - timedelta(minutes=10),
            ),
        )
    )
    assert stby_inf_ppfd.counters.accumulated_dli_mol_m2_d == pytest.approx(2.0)

    # 5) Occluded PPFD sensor (0 µmol while lit in steady state) emits P2 alert and freezes target
    #    instead of ramping dimmable LEDs to 100% and bleaching the canopy.
    occluded_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            ppfd_umol=0.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 65.0),),
            counters=PersistentCounters(ppfd_target_dim_pct=65.0),
            config=ControllerConfig(light_intensity_mode=LightIntensityMode.PPFD_TARGET),
        )
    )
    _require_event(
        occluded_res.safety_events,
        "ppfd_sensor_occluded",
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
    )
    assert occluded_res.counters.ppfd_target_dim_pct == pytest.approx(65.0)
    assert _require_cmd(occluded_res.commands, ActuatorRole.GROW_LIGHT).level_pct == pytest.approx(
        65.0
    )


def test_controller_tz_safety_subtick_wakeups_and_standby_p0_emergencies() -> None:
    """Verify TZ-safe naive/offset timestamps, sub-tick wakeups, and Standby P0 inspection cutoffs."""
    cet = timezone(timedelta(hours=2))
    now_utc = datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Mixed naive / non-UTC timestamps never raise TypeError and pull next_wakeup to shift step.
    shift_step_naive = datetime(2026, 6, 15, 12, 0, 12)
    mixed_tz_res = evaluate_tick(
        make_tick(
            now_utc,
            targets=flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.0,
                relative_humidity_pct=50.0,
                contact_open=True,
                contact_open_since_utc=datetime(2026, 6, 15, 11, 59, 58),
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM,
                temperature_c=21.0,
                relative_humidity_pct=45.0,
                contact_open=True,
                contact_open_since_utc=datetime(2026, 6, 15, 13, 59, 50, tzinfo=cet),
            ),
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "dehum.tent",
                    ActuatorRole.DEHUMIDIFIER,
                    True,
                    manual_hold_until=datetime(2026, 6, 15, 12, 5, 0),
                ),
            ),
            counters=PersistentCounters(
                last_tick_utc=datetime(2026, 6, 15, 11, 59, 30),
                last_door_open_utc=datetime(2026, 6, 15, 11, 59, 0),
                phase_started_at=datetime(2026, 6, 15, 11, 59, 45),
                lights_on_shift=LightsOnShiftState(
                    start_time=time(6, 0),
                    current_time=time(6, 0),
                    target_time=time(7, 0),
                    step_direction=1,
                    next_step_at_utc=shift_step_naive,
                ),
            ),
            config=ControllerConfig(
                auto_tending_enabled=True,
                tent_door_open_delay_seconds=20.0,
                window_open_delay_seconds=25.0,
            ),
        )
    )
    assert mixed_tz_res.next_wakeup_utc == datetime(2026, 6, 15, 12, 0, 12, tzinfo=UTC)
    assert mixed_tz_res.active_moisture_intervention is True

    # A lights-on shift step beyond the 30s tick interval leaves next_wakeup_utc at default +30s.
    far_shift_res = evaluate_tick(
        make_tick(
            now_utc,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            counters=PersistentCounters(
                lights_on_shift=LightsOnShiftState(
                    start_time=time(6, 0),
                    current_time=time(6, 0),
                    target_time=time(7, 0),
                    step_direction=1,
                    next_step_at_utc=now_utc + timedelta(hours=2),
                ),
            ),
        )
    )
    assert far_shift_res.next_wakeup_utc == now_utc + timedelta(seconds=30)

    # 2) Maintenance pause expiring within 30s pulls next_wakeup_utc to exact expiry.
    maint_exp = now_utc + timedelta(seconds=10)
    maint_res = evaluate_tick(
        make_tick(
            now_utc,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            maintenance_pause_until=maint_exp,
        )
    )
    assert maint_res.status is ControllerStatus.PAUSED_MAINTENANCE
    assert maint_res.next_wakeup_utc == maint_exp

    # 3) Tending inspection dim near guarded flowering lights-off schedules exact lights-off wakeup.
    pre_dark = datetime(2026, 6, 15, 17, 59, 45, tzinfo=UTC)
    tending_pre_dark = evaluate_tick(
        make_tick(
            pre_dark,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            maintenance_pause_until=pre_dark + timedelta(minutes=10),
        )
    )
    assert tending_pre_dark.next_wakeup_utc == datetime(2026, 6, 15, 18, 0, 0, tzinfo=UTC)

    # 4) Standby P0 leak lockout cancels active inspection light with P0 priority;
    #    Standby P0 thermal over-temp (>= 43 °C) cuts active inspection light with P0 status.
    stby_acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),
        ActuatorStateSnapshot("valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0),
    )
    stby_leak_insp = evaluate_tick(
        make_tick(
            now_utc,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            leak_detected=True,
            actuators=stby_acts,
            inspection_light_until=now_utc + timedelta(minutes=5),
        )
    )
    assert stby_leak_insp.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert stby_leak_insp.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    by_role_leak = {c.role: c for c in stby_leak_insp.commands}
    assert by_role_leak[ActuatorRole.IRRIGATION_VALVE].turn_on is False
    assert by_role_leak[ActuatorRole.GROW_LIGHT].turn_on is False
    assert by_role_leak[ActuatorRole.GROW_LIGHT].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert by_role_leak[ActuatorRole.GROW_LIGHT].reason_key == "emergency_leak_lockout"

    stby_thermal_insp = evaluate_tick(
        make_tick(
            now_utc,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=44.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=now_utc + timedelta(minutes=5),
        )
    )
    assert stby_thermal_insp.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert stby_thermal_insp.reason_key == "critical_over_temperature"
    assert stby_thermal_insp.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert len(stby_thermal_insp.commands) == 1
    assert stby_thermal_insp.commands[0].turn_on is False
    assert stby_thermal_insp.commands[0].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # 5) Pending contact debounce deadline (< 30s) pulls next_wakeup_utc to exact debounce expiry.
    debounce_res = evaluate_tick(
        make_tick(
            now_utc,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM,
                temperature_c=21.0,
                relative_humidity_pct=45.0,
                contact_open=True,
                contact_open_since_utc=now_utc - timedelta(seconds=5),
            ),
            config=ControllerConfig(window_open_delay_seconds=15.0),
        )
    )
    assert debounce_res.next_wakeup_utc == now_utc + timedelta(seconds=10)


def test_flowering_dark_period_light_leak_guard_and_standby_inspection_lifecycle() -> None:
    """Guarded flowering dark periods never turn on lights and raise P1 light-leak alerts."""
    dark_now = datetime(2026, 6, 15, 22, 0, 0, tzinfo=UTC)
    day_now = datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # 06:00-18:00 lights on
    light_off = (ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),)

    # 1) Guarded flowering dark period blocks inspection light in both Autopilot and Standby.
    auto_dark_insp = evaluate_tick(
        make_tick(
            dark_now,
            targets=flower,
            temp_c=20.0,
            rh_pct=48.0,
            actuators=light_off,
            inspection_light_until=dark_now + timedelta(minutes=10),
        )
    )
    auto_light = _require_cmd(auto_dark_insp.commands, ActuatorRole.GROW_LIGHT)
    assert auto_light.turn_on is False
    assert auto_light.reason_key == "dark_period"

    stby_dark_insp = evaluate_tick(
        make_tick(
            dark_now,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=20.0,
            rh_pct=48.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=dark_now + timedelta(minutes=10),
        )
    )
    assert stby_dark_insp.status is ControllerStatus.STANDBY
    stby_dark_light = _require_cmd(stby_dark_insp.commands, ActuatorRole.GROW_LIGHT)
    assert stby_dark_light.turn_on is False
    assert stby_dark_light.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert stby_dark_light.reason_key == "dark_period_light_leak_guard"

    # 2) Standby inspection light turns on safely during allowed hours, pulls sub-tick wakeup to
    #    exact expiry, and commands explicit P2 turn-off on expiration.
    insp_exp = day_now + timedelta(seconds=12)
    stby_day_insp = evaluate_tick(
        make_tick(
            day_now,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=23.0,
            rh_pct=48.0,
            actuators=light_off,
            inspection_light_until=insp_exp,
        )
    )
    assert stby_day_insp.status is ControllerStatus.INSPECTION_LIGHT
    assert stby_day_insp.reason_key == "inspection_light_active"
    assert stby_day_insp.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert stby_day_insp.next_wakeup_utc == insp_exp
    stby_on_light = _require_cmd(stby_day_insp.commands, ActuatorRole.GROW_LIGHT)
    assert stby_on_light.turn_on is True
    assert stby_on_light.level_pct == 15.0

    stby_expired = evaluate_tick(
        make_tick(
            day_now,
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=23.0,
            rh_pct=48.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=day_now - timedelta(seconds=1),
        )
    )
    assert stby_expired.status is ControllerStatus.STANDBY
    stby_exp_light = _require_cmd(stby_expired.commands, ActuatorRole.GROW_LIGHT)
    assert stby_exp_light.turn_on is False
    assert stby_exp_light.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert stby_exp_light.reason_key == "inspection_light_expired"

    # 3) Tent door opened in guarded flowering dark period without maintenance pause emits P1
    #    light-leak alert and never triggers auto-tending or inspection dimming.
    dark_door = evaluate_tick(
        make_tick(
            dark_now,
            targets=flower,
            temp_c=20.0,
            rh_pct=48.0,
            contact_open=True,
            actuators=light_off,
            config=ControllerConfig(auto_tending_enabled=True, inspection_dim_enabled=True),
        )
    )
    assert dark_door.status is not ControllerStatus.PAUSED_DOOR_OPEN
    assert _require_cmd(dark_door.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    _require_event(
        dark_door.safety_events,
        "flowering_dark_period_door_open",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )

    # Explicit maintenance pause during guarded dark suppresses door alert yet STILL keeps light OFF.
    dark_maint = evaluate_tick(
        make_tick(
            dark_now,
            targets=flower,
            temp_c=20.0,
            rh_pct=48.0,
            contact_open=True,
            actuators=light_off,
            maintenance_pause_until=dark_now + timedelta(minutes=15),
            config=ControllerConfig(inspection_dim_enabled=True),
        )
    )
    assert dark_maint.status is ControllerStatus.PAUSED_MAINTENANCE
    assert _require_cmd(dark_maint.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    assert not any(ev.code == "flowering_dark_period_door_open" for ev in dark_maint.safety_events)

    # 4) Observed lamp still ON past 2-min lights-off grace raises P1 flowering_dark_period_light_on
    #    and grow_light_stuck_on when drawing wattage; within grace suppresses false leak alert.
    stuck_dark = evaluate_tick(
        make_tick(
            dark_now,
            targets=flower,
            temp_c=20.0,
            rh_pct=48.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=240.0,
                    last_changed_at=dark_now - timedelta(hours=2),
                ),
            ),
        )
    )
    assert _require_cmd(stuck_dark.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    _require_event(
        stuck_dark.safety_events,
        "flowering_dark_period_light_on",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    _require_event(
        stuck_dark.safety_events,
        "grow_light_stuck_on",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )

    grace_dark = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 0, 30, tzinfo=UTC),
            targets=flower,
            temp_c=22.0,
            rh_pct=48.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    100.0,
                    power_w=240.0,
                    last_changed_at=datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC),
                ),
            ),
        )
    )
    assert _require_cmd(grace_dark.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    assert not any(ev.code == "flowering_dark_period_light_on" for ev in grace_dark.safety_events)
    assert not any(ev.code == "grow_light_stuck_on" for ev in grace_dark.safety_events)


def test_p0_thermal_shutoff_latch_hysteresis_welded_relay_and_tending_overrides() -> None:
    """Verify P0 thermal latch hysteresis, fail-closed sensor loss, welded relay, and P0 > tending."""
    now = datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    settled = now - timedelta(minutes=10)
    latched_counters = PersistentCounters(thermal_shutoff_latched=True)

    # 1) Thermal shutoff hysteresis (43 °C shutoff, 3 °C hysteresis -> 40 °C recovery):
    #    - 41.0 °C stays latched OFF at P0.
    still_hot = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=41.0,
            rh_pct=45.0,
            actuators=full_actuators(now),
            counters=latched_counters,
        )
    )
    assert still_hot.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert still_hot.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert still_hot.counters.thermal_shutoff_latched is True
    assert _require_cmd(still_hot.commands, ActuatorRole.GROW_LIGHT).turn_on is False

    #    - Welded relay drawing 280 W across a subsequent latched tick triggers grow_light_stuck_on.
    _require_event(
        still_hot.safety_events,
        "grow_light_stuck_on",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )

    #    - Sensor failure (temp_c=None) while latched fails CLOSED (never unlatches blindly).
    blind_latched = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=None,
            rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led", ActuatorRole.GROW_LIGHT, False, 0.0, last_changed_at=settled
                ),
            ),
            counters=latched_counters,
        )
    )
    assert blind_latched.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert blind_latched.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert blind_latched.counters.thermal_shutoff_latched is True
    assert _require_cmd(blind_latched.commands, ActuatorRole.GROW_LIGHT).turn_on is False

    #    - Confirmed cooling below 40 °C (39.5 °C) clears the P0 latch and resumes light.
    recovered = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=39.5,
            rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot(
                    "light.led", ActuatorRole.GROW_LIGHT, False, 0.0, last_changed_at=settled
                ),
            ),
            counters=latched_counters,
        )
    )
    assert recovered.status is not ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert recovered.counters.thermal_shutoff_latched is False
    assert _require_cmd(recovered.commands, ActuatorRole.GROW_LIGHT).turn_on is True

    # 2) Lung-room leak triggers P0 leak lockout even when growbox leak sensor is dry.
    lung_leak_snap = make_tick(
        now,
        targets=flower,
        temp_c=24.0,
        rh_pct=50.0,
        lung_room=ZoneEnvironment(
            ZoneKind.LUNG_ROOM, temperature_c=21.0, relative_humidity_pct=45.0, leak_detected=True
        ),
        actuators=full_actuators(now),
    )
    lung_leak = evaluate_tick(lung_leak_snap)
    assert lung_leak.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert lung_leak.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert _require_cmd(lung_leak.commands, ActuatorRole.IRRIGATION_VALVE).turn_on is False
    _require_event(
        lung_leak.safety_events,
        "water_leak_detected",
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
    )
    # Pure engine determinism: identical TickSnapshot yields byte-for-byte equal TickResult.
    assert evaluate_tick(lung_leak_snap) == lung_leak

    # 3) P0 emergencies override an active P2 maintenance pause (both leak and thermal shutoff).
    maint_leak = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            leak_detected=True,
            actuators=full_actuators(now),
            maintenance_pause_until=now + timedelta(minutes=20),
        )
    )
    assert maint_leak.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert maint_leak.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert _require_cmd(maint_leak.commands, ActuatorRole.IRRIGATION_VALVE).turn_on is False

    maint_thermal = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=44.0,
            rh_pct=50.0,
            actuators=full_actuators(now),
            maintenance_pause_until=now + timedelta(minutes=20),
        )
    )
    assert maint_thermal.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert maint_thermal.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert _require_cmd(maint_thermal.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    assert _require_cmd(maint_thermal.commands, ActuatorRole.EXHAUST_FAN).level_pct == 100.0
    assert _require_cmd(maint_thermal.commands, ActuatorRole.COOLER).turn_on is True


def test_propagation_akf_cap_humidifier_headroom_and_domed_dew_point_spread() -> None:
    """Undomed AKF-capped Propagation blocks humidifying within 2% of cap; domed 84.5% RH is safe."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) Undomed AKF-capped Propagation: RH=66.0% (= cap - 2%) does NOT turn humidifier ON
    #    even if VPD exceeds target high, preventing P3 <-> P1 chattering.
    undomed_prop = resolve_effective_targets(
        GrowthPhase.PROPAGATION,
        carbon_filter_installed=True,
        propagation_dome_used=False,
    )
    assert undomed_prop.akf_rh_cap_active is True
    assert undomed_prop.effective_max_rh_pct == 68.0
    assert undomed_prop.target_rh_pct == RangeBand(63.0, 66.0)

    # At 28.0 °C / 66.0% RH (VPD ~1.05 > 0.91), humidifier must stay OFF at the 2% AKF headroom floor.
    res_at_headroom = evaluate_tick(
        make_tick(
            now,
            targets=undomed_prop,
            temp_c=28.0,
            rh_pct=66.0,
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=22.0, relative_humidity_pct=50.0
            ),
            actuators=full_actuators(now),
        )
    )
    assert _require_cmd(res_at_headroom.commands, ActuatorRole.HUMIDIFIER).turn_on is False
    assert _require_cmd(res_at_headroom.commands, ActuatorRole.DEHUMIDIFIER).turn_on is False

    # Below 66.0% (e.g. 58.0% RH at 25.0 °C, VPD ~1.06 > 0.91), humidifier turns ON cleanly.
    res_below_headroom = evaluate_tick(
        make_tick(
            now,
            targets=undomed_prop,
            temp_c=25.0,
            rh_pct=58.0,
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=22.0, relative_humidity_pct=50.0
            ),
            actuators=full_actuators(now),
        )
    )
    assert _require_cmd(res_below_headroom.commands, ActuatorRole.HUMIDIFIER).turn_on is True

    # 2) Domed Propagation at 25.0 °C and 84.5% RH lights-on (leaf temp 23.5 °C):
    #    ZERO false condensation_risk or mold_guard_purge.
    domed_prop = resolve_effective_targets(
        GrowthPhase.PROPAGATION,
        carbon_filter_installed=True,
        propagation_dome_used=True,
    )
    assert domed_prop.min_dew_point_spread_c == 0.5
    res_domed_845 = evaluate_tick(
        make_tick(
            now,
            targets=domed_prop,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=25.0,
                relative_humidity_pct=84.5,
                leaf_temperature_c=23.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=22.0, relative_humidity_pct=55.0
            ),
            actuators=full_actuators(now),
        )
    )
    assert res_domed_845.growbox_metrics is not None
    assert res_domed_845.growbox_metrics.condensation_risk is False
    assert res_domed_845.active_priority is not PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert (
        _require_cmd(res_domed_845.commands, ActuatorRole.EXHAUST_FAN).reason_key
        != "mold_guard_purge"
    )

    # Actual near-saturation (92.0% RH) still triggers condensation_risk and P1 mold guard.
    res_domed_92 = evaluate_tick(
        make_tick(
            now,
            targets=domed_prop,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=25.0,
                relative_humidity_pct=92.0,
                leaf_temperature_c=23.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=22.0, relative_humidity_pct=55.0
            ),
            actuators=full_actuators(now),
        )
    )
    assert res_domed_92.growbox_metrics is not None
    assert res_domed_92.growbox_metrics.condensation_risk is True
    assert res_domed_92.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD


def test_high_temp_override_hysteresis_smooth_cooldown_and_standby_fire_resets() -> None:
    """Verify high_temp_override -0.5 °C hysteresis, smooth taper, Advisor, and standby/fire resets."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    rh_only = replace(
        resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
        control_temperature=False,
    )
    acts = (
        ActuatorStateSnapshot("light.grow", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),
        ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 20.0),
    )
    cfg = ControllerConfig(
        min_exhaust_pct=10.0,
        max_exhaust_pct=90.0,
        thermal_dim_start_c=31.0,
        thermal_critical_shutoff_c=36.0,
    )

    # 1) Enter high_temp_override at 31.3 °C -> latches high_temp_override_latched=True.
    res_enter = evaluate_tick(
        make_tick(
            now,
            targets=rh_only,
            temp_c=31.3,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=cfg,
        )
    )
    assert res_enter.counters.climate_loop.high_temp_override_latched is True
    enter_exh = _require_cmd(res_enter.commands, ActuatorRole.EXHAUST_FAN)
    assert enter_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 2) Cooling to 30.8 °C (in (30.5, 31.0]) stays latched and tapers smoothly (no 100% spike!).
    res_hold = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=rh_only,
            temp_c=30.8,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=45.0,
            actuators=acts,
            counters=res_enter.counters,
            config=cfg,
        )
    )
    assert res_hold.counters.climate_loop.high_temp_override_latched is True
    hold_exh = _require_cmd(res_hold.commands, ActuatorRole.EXHAUST_FAN)
    assert hold_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert hold_exh.level_pct is not None and hold_exh.level_pct < 50.0

    # 3) At 30.5 °C (<= dim_start_c - 0.5) releases high_temp_override cleanly.
    res_rel = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=rh_only,
            temp_c=30.5,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=45.0,
            actuators=acts,
            counters=res_hold.counters,
            config=cfg,
        )
    )
    assert res_rel.counters.climate_loop.high_temp_override_latched is False
    assert _require_cmd(res_rel.commands, ActuatorRole.EXHAUST_FAN).priority is (
        PriorityTier.P3_AGRONOMIC_TARGET
    )

    # 4) Offline temp sensor or ADVISOR mode never pins high_temp_override.
    res_adv = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            operating_mode=OperatingMode.ADVISOR,
            targets=rh_only,
            temp_c=30.8,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=45.0,
            actuators=acts,
            counters=res_hold.counters,
            config=cfg,
        )
    )
    adv_exh = _require_cmd(res_adv.planned_commands, ActuatorRole.EXHAUST_FAN)
    assert adv_exh.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # 5) Standby and Fire shutdown clear all transient latches and last_exhaust_pct.
    populated_loop = ClimateLoopState(
        mold_guard_latched=True,
        high_temp_override_latched=True,
        circ_heat_boost_latched=True,
        circ_rh_boost_latched=True,
        circ_stratification_latched=True,
        circ_anti_stagnation_latched=True,
        room_mold_breach_latched=True,
        last_exhaust_pct=55.0,
    )
    res_standby = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            targets=rh_only,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(climate_loop=populated_loop),
            config=cfg,
        )
    )
    sb_loop = res_standby.counters.climate_loop
    assert sb_loop.mold_guard_latched is False
    assert sb_loop.high_temp_override_latched is False
    assert sb_loop.circ_heat_boost_latched is False
    assert sb_loop.circ_rh_boost_latched is False
    assert sb_loop.circ_stratification_latched is False
    assert sb_loop.circ_anti_stagnation_latched is False
    assert sb_loop.room_mold_breach_latched is False
    assert sb_loop.last_exhaust_pct is None

    res_fire = evaluate_tick(
        make_tick(
            now,
            targets=rh_only,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=24.0,
                relative_humidity_pct=50.0,
                fire_alarm_active=True,
                fire_alarm_entity_ids=("binary_sensor.smoke",),
                fire_detectors_configured=True,
            ),
            actuators=acts,
            counters=PersistentCounters(climate_loop=populated_loop),
            config=cfg,
        )
    )
    fire_loop = res_fire.counters.climate_loop
    assert fire_loop.mold_guard_latched is False
    assert fire_loop.room_mold_breach_latched is False
    assert fire_loop.last_exhaust_pct is None


def test_missing_temp_startup_grace_and_runtime_debounce_behavior() -> None:
    """Startup grace & 60 s runtime debounce suppress transient glitches while keeping P0/P1 intact."""
    t0 = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 45.0),
        ActuatorStateSnapshot("valve.irr", ActuatorRole.IRRIGATION_VALVE, False),
    )

    # 1) Runtime 1-tick (0 s) and 45 s unavailable glitch: suppressed, PI frozen, exhaust held at
    # last_exhaust_pct (45%), PPFD & heat-limited dim frozen, sub-tick wakeup scheduled at t0 + 60s.
    seeded_counters = PersistentCounters(
        last_tick_utc=t0 - timedelta(seconds=30),
        ppfd_target_dim_pct=82.0,
        climate_loop=ClimateLoopState(
            pi_integral_error=6.5,
            last_exhaust_pct=45.0,
            heat_limited_light_cut_pct=8.0,
        ),
    )
    cfg_ppfd = ControllerConfig(
        light_intensity_mode=LightIntensityMode.PPFD_TARGET,
        heat_limited_light_max_cut_pct=15.0,
        min_exhaust_pct=25.0,
        max_exhaust_pct=90.0,
    )
    tick0 = evaluate_tick(
        make_tick(
            t0,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            ppfd_umol=200.0,
            actuators=acts,
            counters=seeded_counters,
            config=cfg_ppfd,
        )
    )
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in tick0.safety_events)
    assert _require_cmd(tick0.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(45.0)
    assert _require_cmd(tick0.commands, ActuatorRole.EXHAUST_FAN).reason_key == "odor_baseline"
    assert _require_cmd(tick0.commands, ActuatorRole.GROW_LIGHT).reason_key != (
        "missing_temp_light_derating"
    )
    assert tick0.counters.climate_loop.pi_integral_error == pytest.approx(6.5)
    assert tick0.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(8.0)
    assert tick0.counters.ppfd_target_dim_pct == pytest.approx(82.0)
    assert tick0.counters.climate_loop.missing_temp_since_utc == t0
    assert tick0.active_priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD

    # At t0 + 45 s: still pending (< 60 s), wakeup tightened to t0 + 60 s instead of t0 + 75 s.
    tick45 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=45),
            local_time=time(12, 0, 45),
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            ppfd_umol=200.0,
            actuators=acts,
            counters=tick0.counters,
            config=cfg_ppfd,
        )
    )
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in tick45.safety_events)
    assert tick45.next_wakeup_utc == t0 + timedelta(seconds=60)
    assert tick45.counters.climate_loop.pi_integral_error == pytest.approx(6.5)
    assert _require_cmd(tick45.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(45.0)

    # Recovery before 60 s clears missing_temp_since_utc cleanly.
    recovered = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=50),
            local_time=time(12, 0, 50),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=acts,
            counters=tick45.counters,
            config=cfg_ppfd,
        )
    )
    assert recovered.counters.climate_loop.missing_temp_since_utc is None

    # At t0 + 60 s without recovery: P1 failsafe fires immediately.
    tick60 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=60),
            local_time=time(12, 1),
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=tick45.counters,
            config=cfg_ppfd,
        )
    )
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in tick60.safety_events)
    assert _require_cmd(tick60.commands, ActuatorRole.GROW_LIGHT).level_pct == pytest.approx(70.0)
    assert _require_cmd(tick60.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(60.0)
    assert tick60.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 2) Clock rollback (prev_since > now) clamps to now and stays pending instead of false-firing.
    rollback = evaluate_tick(
        make_tick(
            t0,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                climate_loop=ClimateLoopState(missing_temp_since_utc=t0 + timedelta(minutes=5))
            ),
        )
    )
    assert rollback.counters.climate_loop.missing_temp_since_utc == t0
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in rollback.safety_events)
    # Without prior last_exhaust_pct, pending exhaust falls back cleanly to min_exhaust.
    assert _require_cmd(rollback.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(
        25.0
    )

    # 3) Startup grace suppresses missing-temp P1 even after >= 60 s, then fires immediately on exit.
    grace_start = evaluate_tick(
        replace(
            make_tick(t0, targets=flower, temp_c=None, rh_pct=50.0, actuators=acts),
            in_startup_grace=True,
        )
    )
    assert grace_start.counters.climate_loop.missing_temp_since_utc == t0
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in grace_start.safety_events)

    grace_late = evaluate_tick(
        replace(
            make_tick(
                t0 + timedelta(seconds=80),
                local_time=time(12, 1, 20),
                targets=flower,
                temp_c=None,
                rh_pct=50.0,
                actuators=acts,
                counters=grace_start.counters,
            ),
            in_startup_grace=True,
        )
    )
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in grace_late.safety_events)
    assert grace_late.counters.climate_loop.missing_temp_since_utc == t0

    post_grace = evaluate_tick(
        replace(
            make_tick(
                t0 + timedelta(seconds=95),
                local_time=time(12, 1, 35),
                targets=flower,
                temp_c=None,
                rh_pct=50.0,
                actuators=acts,
                counters=grace_late.counters,
            ),
            in_startup_grace=False,
        )
    )
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in post_grace.safety_events)
    assert _require_cmd(post_grace.commands, ActuatorRole.GROW_LIGHT).level_pct == pytest.approx(
        70.0
    )
    assert _require_cmd(post_grace.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(
        60.0
    )

    # 4) Confirmed stale/implausible temp fires immediately outside grace, never during grace.
    confirmed_now = evaluate_tick(
        make_tick(t0, targets=flower, temp_c=None, rh_pct=50.0, actuators=acts),
        temp_sensor_fault_confirmed=True,
    )
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in confirmed_now.safety_events)
    confirmed_in_grace = evaluate_tick(
        replace(
            make_tick(t0, targets=flower, temp_c=None, rh_pct=50.0, actuators=acts),
            in_startup_grace=True,
        ),
        temp_sensor_fault_confirmed=True,
    )
    assert not any(
        ev.code == "canopy_temp_sensor_missing" for ev in confirmed_in_grace.safety_events
    )

    # 5) Advisor mode tracks missing_temp_since_utc across ticks without mutating other loop state.
    adv0 = evaluate_tick(
        make_tick(
            t0,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=seeded_counters,
        )
    )
    assert adv0.counters.climate_loop.missing_temp_since_utc == t0
    assert adv0.counters.climate_loop.pi_integral_error == pytest.approx(6.5)
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in adv0.safety_events)
    adv60 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=adv0.counters,
        )
    )
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in adv60.safety_events)

    # 6) Tending pause carries missing_temp_since_utc instead of resetting the outage timer.
    tending_tick = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=tick0.counters,
            maintenance_pause_until=t0 + timedelta(minutes=10),
        )
    )
    assert tending_tick.counters.climate_loop.missing_temp_since_utc == t0

    # 7) P0 safety invariants & P1 RH mold guard NEVER suppressed during grace or temp pending.
    p0_thermal = evaluate_tick(
        replace(
            make_tick(
                t0,
                targets=flower,
                temp_c=None,
                rh_pct=50.0,
                actuators=acts,
                counters=PersistentCounters(thermal_shutoff_latched=True),
            ),
            in_startup_grace=True,
        )
    )
    assert p0_thermal.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert _require_cmd(p0_thermal.commands, ActuatorRole.GROW_LIGHT).turn_on is False
    assert _require_cmd(p0_thermal.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(
        100.0
    )

    p0_fire = evaluate_tick(
        replace(
            make_tick(
                t0,
                targets=flower,
                growbox=ZoneEnvironment(
                    ZoneKind.GROWBOX,
                    temperature_c=None,
                    relative_humidity_pct=50.0,
                    fire_alarm_active=True,
                    fire_alarm_entity_ids=("binary_sensor.smoke",),
                    fire_detectors_configured=True,
                ),
                actuators=acts,
            ),
            in_startup_grace=True,
        )
    )
    assert p0_fire.status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
    assert any(ev.code == "emergency_fire_shutdown" for ev in p0_fire.safety_events)

    p0_leak = evaluate_tick(
        replace(
            make_tick(
                t0,
                targets=flower,
                growbox=ZoneEnvironment(
                    ZoneKind.GROWBOX,
                    temperature_c=None,
                    relative_humidity_pct=50.0,
                    leak_detected=True,
                ),
                actuators=acts,
            ),
            in_startup_grace=True,
        )
    )
    assert p0_leak.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert any(ev.code == "water_leak_detected" for ev in p0_leak.safety_events)
    assert _require_cmd(p0_leak.commands, ActuatorRole.IRRIGATION_VALVE).turn_on is False

    p1_mold = evaluate_tick(
        replace(
            make_tick(
                t0,
                targets=late_flower,
                temp_c=None,
                rh_pct=72.0,
                actuators=acts,
            ),
            in_startup_grace=True,
        )
    )
    assert any(ev.code == "botrytis_mold_ceiling" for ev in p1_mold.safety_events)
    assert _require_cmd(p1_mold.commands, ActuatorRole.EXHAUST_FAN).reason_key == "mold_guard_purge"
    assert (
        _require_cmd(p1_mold.commands, ActuatorRole.EXHAUST_FAN).priority
        is PriorityTier.P1_CROP_AND_MOLD_GUARD
    )

    # 8) Non-mold dehumidifier waste heat is blocked while canopy temp is blind during lights-on,
    #    whereas P1 mold_risk dehumidification still fires immediately.
    acts_with_dehum = (
        *acts,
        ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, True),
    )
    non_mold_dehum = evaluate_tick(
        make_tick(
            t0,
            targets=flower,
            temp_c=None,
            rh_pct=56.0,
            actuators=acts_with_dehum,
            counters=PersistentCounters(
                climate_loop=ClimateLoopState(dehumidifier_latched=True, last_exhaust_pct=45.0)
            ),
        )
    )
    assert _require_cmd(non_mold_dehum.commands, ActuatorRole.DEHUMIDIFIER).turn_on is False
    mold_dehum = evaluate_tick(
        make_tick(
            t0,
            targets=late_flower,
            temp_c=None,
            rh_pct=72.0,
            actuators=acts_with_dehum,
        )
    )
    assert _require_cmd(mold_dehum.commands, ActuatorRole.DEHUMIDIFIER).turn_on is True

    # 9) Pre-dark window (10 min before lights-off) holds exhaust smoothly during missing_temp_pending
    #    instead of spiking into fail-closed pre-dark purge.
    pre_dark_now = datetime(2026, 6, 15, 17, 50, tzinfo=UTC)
    pre_dark_pending = evaluate_tick(
        replace(
            make_tick(
                pre_dark_now,
                local_time=time(17, 50),
                targets=flower,
                temp_c=None,
                rh_pct=50.0,
                actuators=acts,
                counters=seeded_counters,
            ),
            in_startup_grace=True,
        )
    )
    pre_dark_exh = _require_cmd(pre_dark_pending.commands, ActuatorRole.EXHAUST_FAN)
    assert pre_dark_exh.reason_key == "odor_baseline"
    assert pre_dark_exh.level_pct == pytest.approx(45.0)
    # When temperature is valid and only RH is missing during pre-dark, fail-closed purge still runs.
    pre_dark_rh_missing = evaluate_tick(
        make_tick(
            pre_dark_now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=24.0,
            rh_pct=None,
            actuators=acts,
        )
    )
    assert _require_cmd(pre_dark_rh_missing.commands, ActuatorRole.EXHAUST_FAN).reason_key == (
        "pre_dark_purge"
    )

    # 10) Corrupt/boundary missing_temp_debounce_seconds (0, -10, NaN, +Inf) fail closed to 0.0
    #     outside startup grace while still respecting in_startup_grace=True.
    for bad_debounce in (0.0, -10.0, float("nan"), float("inf")):
        bad_cfg = ControllerConfig(missing_temp_debounce_seconds=bad_debounce)
        outside = evaluate_tick(
            make_tick(t0, targets=flower, temp_c=None, rh_pct=50.0, actuators=acts, config=bad_cfg)
        )
        assert any(ev.code == "canopy_temp_sensor_missing" for ev in outside.safety_events)
        inside = evaluate_tick(
            replace(
                make_tick(
                    t0, targets=flower, temp_c=None, rh_pct=50.0, actuators=acts, config=bad_cfg
                ),
                in_startup_grace=True,
            )
        )
        assert not any(ev.code == "canopy_temp_sensor_missing" for ev in inside.safety_events)

    # 11) Exiting startup grace early (elapsed < 60 s) remains pending, schedules wakeup at t0+60 s,
    #     and triggers P1 cleanly at t0+60 s.
    grace_start = evaluate_tick(
        replace(
            make_tick(t0, targets=flower, temp_c=None, rh_pct=50.0, actuators=acts),
            in_startup_grace=True,
        )
    )
    early_exit = evaluate_tick(
        replace(
            make_tick(
                t0 + timedelta(seconds=20),
                local_time=time(12, 0, 20),
                targets=flower,
                temp_c=None,
                rh_pct=50.0,
                actuators=acts,
                counters=grace_start.counters,
            ),
            in_startup_grace=False,
        )
    )
    assert not any(ev.code == "canopy_temp_sensor_missing" for ev in early_exit.safety_events)
    assert early_exit.next_wakeup_utc == t0 + timedelta(seconds=50)
    confirm_60 = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=60),
            local_time=time(12, 1),
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=early_exit.counters,
        )
    )
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in confirm_60.safety_events)

    # 12) Exhaust hold clamps last_exhaust_pct to quiet-hours cap and min_exhaust floor.
    quiet_hold = evaluate_tick(
        make_tick(
            t0,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(last_exhaust_pct=80.0)),
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(0, 0),
                quiet_hours_end=time(0, 0),
                quiet_max_fan_pct=35.0,
                min_exhaust_pct=25.0,
            ),
        )
    )
    assert _require_cmd(quiet_hold.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(
        35.0
    )
    floor_hold = evaluate_tick(
        make_tick(
            t0,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(last_exhaust_pct=10.0)),
            config=ControllerConfig(min_exhaust_pct=25.0),
        )
    )
    assert _require_cmd(floor_hold.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(
        25.0
    )

    # 13) Measured P0 critical_over_temperature, P1 high_temperature_dimming, and P1 dark light leak
    #     still fire immediately during in_startup_grace=True.
    thermal_cfg = ControllerConfig(thermal_dim_start_c=30.0, thermal_critical_shutoff_c=35.0)
    p0_over = evaluate_tick(
        replace(
            make_tick(
                t0, targets=flower, temp_c=36.0, rh_pct=50.0, actuators=acts, config=thermal_cfg
            ),
            in_startup_grace=True,
        )
    )
    assert any(ev.code == "critical_over_temperature" for ev in p0_over.safety_events)
    p1_dim = evaluate_tick(
        replace(
            make_tick(
                t0, targets=flower, temp_c=31.5, rh_pct=50.0, actuators=acts, config=thermal_cfg
            ),
            in_startup_grace=True,
        )
    )
    assert any(ev.code == "high_temperature_dimming" for ev in p1_dim.safety_events)
    p1_leak = evaluate_tick(
        replace(
            make_tick(
                datetime(2026, 6, 15, 22, 0, tzinfo=UTC),
                local_time=time(22, 0),
                targets=flower,
                growbox=ZoneEnvironment(
                    ZoneKind.GROWBOX,
                    temperature_c=22.0,
                    relative_humidity_pct=50.0,
                    ppfd_umol=120.0,
                ),
                actuators=(
                    ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ),
            ),
            in_startup_grace=True,
        )
    )
    assert any(ev.code == "flowering_dark_period_light_on" for ev in p1_leak.safety_events)

    # 14) Dark period, DRYING, STANDBY reset missing_temp_since_utc; dt_seconds==0 preserves timer.
    dark_reset = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 22, 0, tzinfo=UTC),
            local_time=time(22, 0),
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=tick0.counters,
        )
    )
    assert dark_reset.counters.climate_loop.missing_temp_since_utc is None
    drying_reset = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            targets=resolve_effective_targets(GrowthPhase.DRYING),
            temp_c=None,
            rh_pct=55.0,
            actuators=acts,
            counters=tick0.counters,
        )
    )
    assert drying_reset.counters.climate_loop.missing_temp_since_utc is None
    standby_reset = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=tick0.counters,
        )
    )
    assert standby_reset.counters.climate_loop.missing_temp_since_utc is None
    zero_dt = evaluate_tick(
        make_tick(
            t0,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=tick0.counters,
        )
    )
    assert zero_dt.counters.climate_loop.missing_temp_since_utc == t0
    assert zero_dt.counters.climate_loop.pi_integral_error == pytest.approx(6.5)
