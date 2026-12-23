"""Tests for the 5-tier climate safety stack, emergencies, power watchdogs, and failsafes."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    EnergyCounters,
    GrowthPhase,
    LightIntensityMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
)
from tools.simulate_climate import run_simulation

from ._helpers import full_actuators


def test_controller_p0_p1_emergencies_tending_drying_and_cycle_guards() -> None:
    """Exercise leak lockout, thermal cutoff, tending pause, cycle guards, and 60/60 drying."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER)

    # 1) P0 Water leak + P0 Thermal shutoff simultaneously
    leak_snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 50.0, leak_detected=True),
        actuators=full_actuators(now),
    )
    leak_res = evaluate_tick(leak_snap)
    assert leak_res.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    by_role = {c.role: c for c in leak_res.commands}
    assert by_role[ActuatorRole.GROW_LIGHT].turn_on is False
    assert by_role[ActuatorRole.IRRIGATION_VALVE].turn_on is False
    assert by_role[ActuatorRole.EXHAUST_FAN].level_pct == 100.0

    # Thermal cutoff headline status when no leak is present
    therm_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 50.0),
            actuators=full_actuators(now),
        )
    )
    assert therm_res.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF

    # 2) Timed Maintenance Pause dims light to 15% inspection level & holds gentle exhaust
    maint_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0),
            actuators=full_actuators(now),
            maintenance_pause_until=now + timedelta(minutes=25),
        )
    )
    assert maint_res.status is ControllerStatus.PAUSED_MAINTENANCE
    maint_cmds = {c.role: c for c in maint_res.commands}
    assert maint_cmds[ActuatorRole.GROW_LIGHT].level_pct == 15.0

    # Door-triggered auto-tending during lights-on
    door_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0, contact_open=True),
            actuators=full_actuators(now),
            config=ControllerConfig(auto_tending_enabled=True),
        )
    )
    assert door_res.status is ControllerStatus.PAUSED_DOOR_OPEN

    # 3) Min on-time / off-time compressor cycle guards + empty tank wattage fault
    just_switched_on = ActuatorStateSnapshot(
        "hum.tent",
        ActuatorRole.HUMIDIFIER,
        True,
        power_w=0.4,
        last_changed_at=now - timedelta(seconds=30),
    )
    guard_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.5, 45.0),
            actuators=(just_switched_on,),
        )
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.5, 30.0),
            actuators=(empty_tank_act,),
        )
    )
    assert empty_res.status is ControllerStatus.FAULT_EMPTY_TANK

    # 4) 60/60 Drying: anti-case-hardening circ cap, dehum heat-trap block, & 24h equilibrium
    drying_targets = resolve_effective_targets(GrowthPhase.DRYING)
    dry_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.6, 59.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.5, 58.0),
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
    dry_cmds = {c.role: c for c in dry_res.commands}
    assert dry_cmds[ActuatorRole.GROW_LIGHT].turn_on is False
    assert dry_cmds[ActuatorRole.CIRCULATION_FAN].level_pct == 25.0
    assert dry_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert dry_res.drying_equilibrium_reached is True
    assert dry_res.curing_burp_container_ids == ("jar1",)

    # 5) Advisor mode emits zero live commands while populating recommendation; Standby stays idle
    adv_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 62.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 45.0, contact_open=True),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 28.0, 40.0),
            actuators=full_actuators(now),
        )
    )
    assert adv_res.status is ControllerStatus.ADVISOR_OBSERVING
    assert adv_res.commands == ()
    assert adv_res.advisor_recommendation is not None

    stby_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 55.0),
        )
    )
    assert stby_res.status is ControllerStatus.STANDBY


def test_mutual_exclusion_cycle_guards_emergency_priorities_and_standby_safety() -> None:
    """Verify cycle-guard mutual exclusion, P0/P1 overrides, light guards, & drying blip."""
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 62.0),
            actuators=p0_acts,
        )
    )
    p0_cmds = {c.role: c for c in p0_res.commands}
    assert p0_cmds[ActuatorRole.COOLER].turn_on is True
    assert p0_cmds[ActuatorRole.COOLER].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert p0_cmds[ActuatorRole.HEATER].turn_on is False
    assert p0_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert not any(ev.code == "grow_light_stuck_on" for ev in p0_res.safety_events)

    # 2) P1 Mold Guard forces humidifier OFF (bypasses min_on) while turning dehumidifier ON!
    mold_acts = (
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=recent),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=recent
        ),
    )
    mold_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 60.0),
            actuators=mold_acts,
        )
    )
    mold_cmds = {c.role: c for c in mold_res.commands}
    assert mold_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert mold_cmds[ActuatorRole.HUMIDIFIER].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert mold_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True

    # 3) Normal P3 mutual exclusion under min_on_cycle_guard: opposite appliance must wait!
    # Humidifier held ON -> dehumidifier must wait; Dehumidifier held ON -> humidifier must wait
    p3_hum_held = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.EARLY_VEG),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 66.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.5, 66.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.EARLY_VEG),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 35.0),
            actuators=dehum_held_acts,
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 45.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 45.0),
            actuators=cool_held_acts,
        )
    )
    p3_ch = {c.role: c for c in p3_cool_held.commands}
    assert p3_ch[ActuatorRole.COOLER].turn_on is True
    assert p3_ch[ActuatorRole.HEATER].turn_on is False
    assert p3_ch[ActuatorRole.HEATER].reason_key == "mutual_exclusion_guard"

    # 4) Standby suppresses false light wattage/door alerts, yet still enforces P0 leak lockout!
    stby_acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0, power_w=0.0),
        ActuatorStateSnapshot("valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0),
    )
    stby_clean = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0, contact_open=True),
            actuators=stby_acts,
        )
    )
    assert stby_clean.status is ControllerStatus.STANDBY
    assert stby_clean.safety_events == ()

    stby_leak = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0, leak_detected=True),
            actuators=stby_acts,
        )
    )
    assert stby_leak.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert stby_leak.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert len(stby_leak.commands) == 1
    assert stby_leak.commands[0].turn_on is False

    # 5) Transition-boundary light tick (10s after lights-on) does not raise false wattage alarms.
    boundary_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 0, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 45.0, co2_ppm=450.0, contact_open=True),
            actuators=(
                ActuatorStateSnapshot(
                    "light.led", ActuatorRole.GROW_LIGHT, False, 0.0, power_w=0.0
                ),
            ),
        )
    )
    assert not any(ev.code == "grow_light_no_power" for ev in boundary_res.safety_events)

    # 6) Drying equilibrium survives a transient sensor blip without resetting to 0h,
    # and Advisor mode tracks observed OFF light without integrating fake DLI
    dry_blip = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.DRYING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, None),
            counters=PersistentCounters(
                drying_equilibrium_hours=18.5,
                last_tick_utc=now - timedelta(seconds=30),
            ),
        )
    )
    assert dry_blip.counters.drying_equilibrium_hours == pytest.approx(18.5)

    adv_off_light = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 46.0),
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

    # 7) Drying active_moisture_intervention matches physical hardware in Advisor/Standby
    # and respects excluded/manual-hold running appliances in Autopilot
    dry_targets = resolve_effective_targets(GrowthPhase.DRYING)
    adv_dehum_off = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=dry_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 61.0),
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
    # zeroing immediately (CG-24); sustained intervention (>= 15 min) resets to 0.0 h.
    adv_dehum_on = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=dry_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=dry_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=dry_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 60.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=dry_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 60.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 45.0),
            actuators=acts,
        )
    )
    assert hot_adv.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert hot_adv.advisor_recommendation is not None
    assert all(
        c.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not c.turn_on
        for c in hot_adv.commands
    )
    assert {c.role for c in hot_adv.commands} >= {ActuatorRole.GROW_LIGHT, ActuatorRole.HEATER}

    # 2) Water leak detected -> P0 irrigation valve lockout emitted in Advisor mode
    leak_adv = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 52.0, leak_detected=True),
            actuators=acts,
        )
    )
    assert leak_adv.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert any(c.role is ActuatorRole.IRRIGATION_VALVE and not c.turn_on for c in leak_adv.commands)


def test_actuator_power_loss_watchdogs() -> None:
    """Verify role-appropriate power-loss thresholds, settle times, and false-alarm guards."""
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        evaluate_actuator_power_faults,
    )

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    old_change = now - timedelta(seconds=120)
    recent_change = now - timedelta(seconds=30)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Low-speed EC circulation fan drawing 1.2 W must NOT false-alarm; 0.1 W exhaust DOES fault
    res_fans = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 62.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 62.0),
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


def test_r1_safety_hierarchy_status_honesty_no_exhaust_pi_and_mutual_exclusion() -> None:
    """Regression tests for R1-02, R1-03, R1-04, R1-07, R1-09, R1-10, and R1-11."""
    import math

    now = datetime(2026, 6, 15, 2, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=30)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # R1-02: Nighttime overheating (38 °C < 43 °C P0) must override P4 quiet hours & cycle guards!
    night_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 38.0, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 45.0),
            config=ControllerConfig(
                lights_on_time=time(6, 0),
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=40.0,
            ),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=recent
                ),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, False, last_changed_at=recent
                ),
            ),
        )
    )
    nh_cmds = {c.role: c for c in night_hot.commands}
    assert nh_cmds[ActuatorRole.EXHAUST_FAN].level_pct == 100.0
    assert nh_cmds[ActuatorRole.EXHAUST_FAN].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert nh_cmds[ActuatorRole.HEATER].turn_on is False
    assert nh_cmds[ActuatorRole.HEATER].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert nh_cmds[ActuatorRole.COOLER].turn_on is True
    assert nh_cmds[ActuatorRole.COOLER].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # R1-03a: P1 mold_risk outranks P2 manual_hold on an unrelated actuator
    mold_vs_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 72.0),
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

    # R1-03b: mold_risk with saturated lung room and no dehumidifier must report OUT_OF_RANGE (P1)
    mold_no_hw = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 72.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 72.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
        )
    )
    assert mold_no_hw.status is ControllerStatus.OUT_OF_RANGE
    assert mold_no_hw.reason_key == "out_of_range_too_humid"
    assert mold_no_hw.active_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # R1-03c: Total sensor outage must never report OPTIMAL
    no_sensors = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, None),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
        )
    )
    assert no_sensors.status is ControllerStatus.OUT_OF_RANGE
    assert no_sensors.reason_key == "sensor_degraded"

    # R1-03d: Cold+humid tent holding exhaust to retain heat (cooler lung room + room heater
    # configured, no tent heater/dehum) must not falsely report passive DEHUMIDIFYING.
    cold_humid_retaining = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 66.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 17.5, 45.0),
            config=ControllerConfig(lung_room_has_heater=True),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    assert cold_humid_retaining.status is ControllerStatus.OUT_OF_RANGE

    # R1-04: Missing or excluded exhaust engages dehumidifier and cooler immediately
    no_exh_dehum = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.LATE_VEG),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 63.0),
            actuators=(ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),),
        )
    )
    assert next(c for c in no_exh_dehum.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on

    excl_exh_cool = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 58.0),
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0, excluded=True
                ),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
        )
    )
    assert next(c for c in excl_exh_cool.commands if c.role is ActuatorRole.COOLER).turn_on

    # R1-07: Exhaust PI integrates rh_excess in DRYING even when VPD is in band, and scales with dt
    dry_rh_pi = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,  # RH 55-60%, VPD 0.75-1.05; 20 °C/61.5% -> VPD ~0.90 (in band)
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.0, 61.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 45.0),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(pi_integral_error=0.0),
            ),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    assert dry_rh_pi.counters.climate_loop.pi_integral_error > 0.0

    fast_tick_pi = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.0, 61.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 45.0),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=3),
                climate_loop=ClimateLoopState(pi_integral_error=0.0),
            ),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    assert (
        fast_tick_pi.counters.climate_loop.pi_integral_error
        < dry_rh_pi.counters.climate_loop.pi_integral_error
    )

    # R1-09: DRYING mold_risk circulation floor uses P1; P3 cooler yields to manually held ON heater
    dry_mold_p1 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 72.0),
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, False, 0.0),
            ),
        )
    )
    clip_cmd = next(c for c in dry_mold_p1.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert clip_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert clip_cmd.level_pct == pytest.approx(25.0)

    held_heater_fight = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 45.0),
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

    # R1-10: Active tent dehumidifier/cooler prevents unmet_dehumidify/unmet_cooling accrual,
    # and STANDBY suppresses empty-tank wattage false alarms.
    active_hw_unmet = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 70.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 28.0, 72.0),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, True),
            ),
        )
    )
    assert active_hw_unmet.counters.unmet_demand.unmet_dehumidify_hours == 0.0
    assert active_hw_unmet.counters.unmet_demand.unmet_cooling_hours == 0.0

    stby_tank = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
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

    # R1-11: Non-finite power_w must not poison energy counters; clock jump backwards must not
    # stick auto-tending; pre_dark_purge stays capped by quiet_max_fan_pct.
    inf_power = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 45.0),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(minutes=5),
                energy=EnergyCounters(energy_kwh_current_run=1.0, lifetime_energy_kwh=2.0),
            ),
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0, math.inf),
            ),
        )
    )
    assert inf_power.counters.energy.energy_kwh_current_run == 1.0
    assert inf_power.counters.energy.lifetime_energy_kwh == 2.0

    clock_back = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 45.0, contact_open=False),
            config=ControllerConfig(auto_tending_enabled=True),
            counters=PersistentCounters(last_door_open_utc=now + timedelta(seconds=10)),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    assert clock_back.status is not ControllerStatus.PAUSED_DOOR_OPEN

    quiet_purge = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 46.0),
            config=ControllerConfig(
                lights_on_time=time(11, 0),
                pre_dark_purge_minutes=20.0,
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=40.0,
            ),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    exh_purge = next(c for c in quiet_purge.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_purge.reason_key == "pre_dark_purge"
    assert exh_purge.level_pct == pytest.approx(40.0)


def test_cg10_canopy_temp_loss_failsafe_during_lights_on() -> None:
    """Losing canopy temperature during lights-on derates dimmable light & holds exhaust floor."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Full lights-on + quiet hours active: P1 caps light to 70%, holds exhaust >= 60%,
    # overrides quiet-hours cap, and emits canopy_temp_sensor_missing P1 safety event.
    res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0),
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
            ),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 55.0),
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 55.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
            ),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0, ppfd_umol=250.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0),),
            counters=PersistentCounters(ppfd_target_dim_pct=80.0),
            config=ControllerConfig(light_intensity_mode=LightIntensityMode.PPFD_TARGET),
        )
    )
    assert ppfd_frozen.counters.ppfd_target_dim_pct == 80.0
    assert (
        next(c for c in ppfd_frozen.commands if c.role is ActuatorRole.GROW_LIGHT).level_pct == 70.0
    )

    # 4) Dark period & Standby: no missing-temp derating event or 60% exhaust floor
    dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0),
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
    from custom_components.kraut_control.engine import (
        GeneticsType,
        SharedLungRoomTargets,
        arbitrate_lung_room,
    )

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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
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
    assert any(ev.code == "botrytis_mold_ceiling" for ev in res_lower.safety_events)

    # 3) Lung-Room temperature sensor dropped while room RH is 85% > 65% ceiling:
    #    P1 lung_room_mold_ceiling, 100% KWL emergency purge, and P1 room dehumidifier must fire.
    res_room = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX, temperature_c=23.5, relative_humidity_pct=48.0
            ),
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
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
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
    exh_p1 = next(c for c in res_p1.commands if c.role is ActuatorRole.EXHAUST_FAN)
    cool_p1 = next(c for c in res_p1.commands if c.role is ActuatorRole.COOLER)
    assert exh_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert exh_p1.level_pct is not None and exh_p1.level_pct > 20.0
    assert cool_p1.turn_on is True
    assert cool_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert res_p1.lung_room_demand is not None
    assert res_p1.lung_room_demand.request_cool is True
    assert res_p1.lung_room_demand.thermal_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 2) Stratified P0 thermal_shutoff_active (t_tent = 24.5 °C in band, canopy = 36.0 °C >= 35.0 °C):
    #    Light OFF (P0), exhaust max purge (P0), tent cooler ON (P0), Lung-Room AC ON (P1).
    res_p0 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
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
    light_p0 = next(c for c in res_p0.commands if c.role is ActuatorRole.GROW_LIGHT)
    exh_p0 = next(c for c in res_p0.commands if c.role is ActuatorRole.EXHAUST_FAN)
    cool_p0 = next(c for c in res_p0.commands if c.role is ActuatorRole.COOLER)
    assert light_p0.turn_on is False
    assert light_p0.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert exh_p0.level_pct == 90.0
    assert exh_p0.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert cool_p0.turn_on is True
    assert cool_p0.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert res_p0.lung_room_demand is not None
    assert res_p0.lung_room_demand.request_cool is True
    assert res_p0.lung_room_demand.thermal_priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Edge case: high_temp_override with thermal_dim_start_c <= temp_band.high so
    #    proportional == 0 while can_vent_cool is True still engages P1 max exhaust.
    res_edge = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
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
    assert exh_edge.level_pct == 85.0


def test_headline_status_strict_priority_order_failsafe_and_pre_dark_purge() -> None:
    """P2 manual hold/empty tank must never mask P1 failsafe, and P3 actions never mask P2 purge."""
    from custom_components.kraut_control.engine.tick_status import (
        HeadlineSignals,
        resolve_headline_status,
    )

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    held_snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0),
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
        HeadlineSignals(
            snapshot=held_snap,
            light_thermal_shutoff=False,
            leak_detected=False,
            empty_tank_detected=True,
            manual_inspection_active=False,
            lung_window_open=False,
            in_pre_dark_purge=False,
            want_cooler=False,
            need_cooling=False,
            can_vent_cool=False,
            want_heater=False,
            need_heating=False,
            can_vent_heat_sufficient=False,
            want_dehum=False,
            need_drying=False,
            can_vent_dry=False,
            mold_risk=False,
            want_hum=False,
            need_humidifying=False,
            has_grow_metrics=False,
            missing_temp_failsafe=True,
        )
    )
    assert status is ControllerStatus.OUT_OF_RANGE
    assert reason == "sensor_degraded"
    assert prio is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # Without P1 missing_temp_failsafe, P2 manual hold stays ahead of P2 sensor_degraded.
    status_hold, reason_hold, prio_hold = resolve_headline_status(
        HeadlineSignals(
            snapshot=held_snap,
            light_thermal_shutoff=False,
            leak_detected=False,
            empty_tank_detected=False,
            manual_inspection_active=False,
            lung_window_open=False,
            in_pre_dark_purge=False,
            want_cooler=False,
            need_cooling=False,
            can_vent_cool=False,
            want_heater=False,
            need_heating=False,
            can_vent_heat_sufficient=False,
            want_dehum=False,
            need_drying=False,
            can_vent_dry=False,
            mold_risk=False,
            want_hum=False,
            need_humidifying=False,
            has_grow_metrics=False,
            missing_temp_failsafe=False,
        )
    )
    assert status_hold is ControllerStatus.MANUAL_OVERRIDE
    assert reason_hold == "manual_actuator_hold_active"
    assert prio_hold is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD

    # 2) P2 pre_dark_purge outranks P3 active dehumidification/cooling actions.
    plain_snap = TickSnapshot(
        now_utc=now,
        local_time=time(17, 45),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 56.0),
    )
    status_purge, reason_purge, prio_purge = resolve_headline_status(
        HeadlineSignals(
            snapshot=plain_snap,
            light_thermal_shutoff=False,
            leak_detected=False,
            empty_tank_detected=False,
            manual_inspection_active=False,
            lung_window_open=False,
            in_pre_dark_purge=True,
            want_cooler=True,
            need_cooling=True,
            can_vent_cool=True,
            want_heater=False,
            need_heating=False,
            can_vent_heat_sufficient=False,
            want_dehum=True,
            need_drying=True,
            can_vent_dry=True,
            mold_risk=False,
            want_hum=False,
            need_humidifying=False,
            has_grow_metrics=True,
            missing_temp_failsafe=False,
        )
    )
    assert status_purge is ControllerStatus.PRE_DARK_PURGE
    assert reason_purge == "pre_lights_off_moisture_purge"
    assert prio_purge is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD


def test_empty_tank_uses_appliance_settle_time_and_guards_non_finite_power() -> None:
    """Empty-tank checks must honor 90s appliance settle time and ignore NaN/Inf power readings."""
    import math

    from custom_components.kraut_control.engine import ActuatorCommand
    from custom_components.kraut_control.engine.models import SafetyEvent
    from custom_components.kraut_control.engine.power_faults import (
        check_empty_tank_wattage,
        evaluate_actuator_power_faults,
    )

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
