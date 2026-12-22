"""Tests for the 5-tier climate safety stack, hysteresis, cycle guards, and simulator."""

from __future__ import annotations

from dataclasses import replace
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
    RangeBand,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.photoperiod import (
    evaluate_photoperiod_window,
    integrate_dli_step,
)
from tools.simulate_climate import main as sim_main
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


def test_standalone_24h_climate_simulator_invariants() -> None:
    """Verify 24h closed-loop simulation maintains zero actuator conflicts and realistic DLI."""
    summary = run_simulation(phase=GrowthPhase.LATE_FLOWER, hours=24, step_seconds=120)
    assert summary.steps == 720
    assert summary.simultaneous_heat_and_cool_ticks == 0
    assert summary.simultaneous_hum_and_dehum_ticks == 0
    assert summary.final_dli_mol_m2_d > 25.0
    assert 16.0 <= summary.min_temp_c <= summary.max_temp_c <= 30.0
    assert sim_main(["--phase", "early_veg", "--hours", "2"]) == 0


def test_overheating_cooling_override_bare_tent_status_and_overnight_dli_rollover() -> None:
    """Verify hot-tent high-VPD cools instead of trapping heat, bare status, & DLI rollover."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Hot & dry canopy (34 °C, 50% RH -> VPD > 2.2 kPa): must ramp exhaust & engage cooler!
    hot_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 34.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 48.0),
            actuators=full_actuators(now),
        )
    )
    hot_cmds = {c.role: c for c in hot_res.commands}
    assert hot_cmds[ActuatorRole.EXHAUST_FAN].level_pct == 100.0
    assert hot_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_cooling"
    assert hot_cmds[ActuatorRole.COOLER].turn_on is True
    assert hot_res.status is ControllerStatus.COOLING_ACTIVE

    # 2) Bare tent (exhaust + light only, no heater/cooler/humidifier): truthful status & drying eq
    bare_acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 25.0),
    )
    cold_bare = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 17.0, 45.0),
            actuators=bare_acts,
        )
    )
    assert cold_bare.status is not ControllerStatus.HEATING

    dry_bare = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.DRYING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.5, 58.2),
            actuators=bare_acts,
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert dry_bare.counters.drying_equilibrium_hours == pytest.approx(10.1)

    # 3) Overnight photoperiod (lights_on=20:00): DLI survives midnight and resets at 20:00
    cfg_overnight = ControllerConfig(lights_on_time=time(20, 0))
    t_mid = datetime(2026, 12, 11, 0, 1, tzinfo=UTC)
    across_midnight = evaluate_tick(
        TickSnapshot(
            now_utc=t_mid,
            local_time=time(0, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0, ppfd_umol=800.0),
            actuators=bare_acts,
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=11.5,
                last_tick_utc=t_mid - timedelta(seconds=120),
            ),
            config=cfg_overnight,
        )
    )
    assert across_midnight.counters.accumulated_dli_mol_m2_d > 11.5

    t_new_day = datetime(2026, 12, 11, 20, 0, 15, tzinfo=UTC)
    new_photo_day = evaluate_tick(
        TickSnapshot(
            now_utc=t_new_day,
            local_time=time(20, 0, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0, ppfd_umol=800.0),
            actuators=bare_acts,
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=42.0,
                last_tick_utc=t_new_day - timedelta(seconds=30),
            ),
            config=cfg_overnight,
        )
    )
    assert new_photo_day.counters.accumulated_dli_mol_m2_d < 1.0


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


def test_no_humidification_when_rh_exceeds_target_band() -> None:
    """High VPD due to high temp must never trigger humidification while RH > target_rh.high."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        carbon_filter_installed=False,
    )
    # 29 °C / 50% RH: RH > 48% (target_rh_pct.high) while Leaf VPD (~1.67 kPa) > 1.60 kPa
    res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 45.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),
                ActuatorStateSnapshot("humidifier.tent", ActuatorRole.HUMIDIFIER, False),
                ActuatorStateSnapshot("dehumidifier.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
        )
    )
    hum_cmd = next(c for c in res.commands if c.role is ActuatorRole.HUMIDIFIER)
    assert hum_cmd.turn_on is False
    assert res.lung_room_demand is not None
    assert res.lung_room_demand.request_humidify is False


def test_stability_score_breakdown_mold_penalty_and_dropout_freeze() -> None:
    """Verify breakdown attributes, RH-ceiling / condensation penalties, and dropout EMA freeze."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24 °C, max RH 52%

    # 1) Optimal conditions -> 100 instant_score, limiting_factor="optimal"
    res_opt = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.5, 42.0),
        )
    )
    assert res_opt.stability_breakdown is not None
    assert res_opt.stability_breakdown.instant_score == pytest.approx(100.0)
    assert res_opt.stability_breakdown.temp_penalty == 0.0
    assert res_opt.stability_breakdown.vpd_penalty == 0.0
    assert res_opt.stability_breakdown.mold_penalty == 0.0
    assert res_opt.stability_breakdown.limiting_factor == "optimal"

    # 2) RH ceiling breach (> effective_max_rh_pct) while temp & VPD are in-band -> humidity_ceiling
    # Seedling with AKF caps RH at 68% (day 23-26 °C, VPD 0.55-0.85 kPa). At 25.0 °C / 74% RH:
    # temp_penalty=0, vpd_penalty=0 (Leaf VPD ~0.55 kPa), mold_penalty=(74-68)*5=30.0!
    seedling_akf = resolve_effective_targets(GrowthPhase.SEEDLING, carbon_filter_installed=True)
    res_ceil = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=seedling_akf,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 74.0),
        )
    )
    assert res_ceil.stability_breakdown is not None
    assert res_ceil.stability_breakdown.temp_penalty == 0.0
    assert res_ceil.stability_breakdown.mold_penalty == pytest.approx(30.0)
    assert res_ceil.stability_breakdown.limiting_factor == "humidity_ceiling"
    assert res_ceil.stability_breakdown.instant_score is not None
    assert res_ceil.stability_breakdown.instant_score <= 70.0

    # 3) Condensation risk -> +35 mold penalty & limiting_factor="mold_risk"
    res_cond = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 88.0),
        )
    )
    assert res_cond.stability_breakdown is not None
    assert res_cond.stability_breakdown.mold_penalty >= 35.0
    assert res_cond.stability_breakdown.limiting_factor == "mold_risk"
    assert res_cond.stability_breakdown.instant_score == pytest.approx(0.0)

    # 4) Pure temperature deviation -> limiting_factor="temperature"
    res_temp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.0, 42.0),
        )
    )
    assert res_temp.stability_breakdown is not None
    assert res_temp.stability_breakdown.temp_penalty > 0.0
    assert res_temp.stability_breakdown.limiting_factor == "temperature"

    # 5) Pure VPD deviation (in-band temp, very dry air) -> limiting_factor="vpd"
    res_vpd = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 22.0),
        )
    )
    assert res_vpd.stability_breakdown is not None
    assert res_vpd.stability_breakdown.vpd_penalty > 0.0
    assert res_vpd.stability_breakdown.limiting_factor == "vpd"

    # 6) Curing (no VPD target) humidity deviation -> limiting_factor="humidity"
    res_cure = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=resolve_effective_targets(GrowthPhase.CURING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 45.0),
        )
    )
    assert res_cure.stability_breakdown is not None
    assert res_cure.stability_breakdown.limiting_factor == "humidity"

    # 7) Sensor dropout (grow_metrics is None) -> freezes EMA instead of drifting toward 100.0
    res_drop = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, None),
            counters=PersistentCounters(
                stability_score_ema=72.5,
                run_stability_sum_hours=145.0,
                run_stability_hours=2.0,
                last_tick_utc=now - timedelta(minutes=5),
            ),
        )
    )
    assert res_drop.counters.stability_score_ema == pytest.approx(72.5)
    assert res_drop.counters.run_stability_hours == pytest.approx(2.0)
    assert res_drop.stability_breakdown is not None
    assert res_drop.stability_breakdown.instant_score is None
    assert res_drop.stability_breakdown.limiting_factor == "sensor_unavailable"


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


def test_thermal_hysteresis_empty_tank_cutoff_pi_freeze_dli_clipping_and_dst() -> None:
    """Verify thermal hysteresis, empty-tank cutoff, PI hold/pause reset, DLI clipping, & DST."""
    from zoneinfo import ZoneInfo

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Thermal shutoff hysteresis: trips at 43 °C, stays latched at 41 °C, recovers at 39.5 °C
    t_trip = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 43.2, 45.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),),
        )
    )
    assert t_trip.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert t_trip.counters.thermal_shutoff_latched is True

    t_still_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 41.0, 45.0),
            counters=t_trip.counters,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert t_still_hot.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert t_still_hot.counters.thermal_shutoff_latched is True
    assert (
        next(c for c in t_still_hot.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on is False
    )

    # Losing canopy temperature while P0 thermal shutoff is latched must NEVER unlatch
    # or fall back to the P1 70% light cap.
    t_sensor_lost_while_latched = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=45),
            local_time=time(12, 0, 45),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 45.0),
            counters=t_still_hot.counters,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert t_sensor_lost_while_latched.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert t_sensor_lost_while_latched.counters.thermal_shutoff_latched is True
    assert (
        next(
            c for c in t_sensor_lost_while_latched.commands if c.role is ActuatorRole.GROW_LIGHT
        ).turn_on
        is False
    )

    t_cooled = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 39.5, 45.0),
            counters=t_still_hot.counters,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert t_cooled.counters.thermal_shutoff_latched is False
    assert next(c for c in t_cooled.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on is True

    # 2) Empty tank dry-run cutoff turns off both humidifier and dehumidifier immediately
    dry_hum = ActuatorStateSnapshot(
        "hum.tent",
        ActuatorRole.HUMIDIFIER,
        True,
        power_w=0.4,
        last_changed_at=now - timedelta(minutes=2),
    )
    dry_dehum = ActuatorStateSnapshot(
        "dehum.tent",
        ActuatorRole.DEHUMIDIFIER,
        True,
        power_w=0.8,
        last_changed_at=now - timedelta(minutes=2),
    )
    res_empty_hum = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 28.0),
            actuators=(dry_hum, dry_dehum),
        )
    )
    hum_cmd = next(c for c in res_empty_hum.commands if c.actuator_id == "hum.tent")
    dehum_cmd = next(c for c in res_empty_hum.commands if c.actuator_id == "dehum.tent")
    assert hum_cmd.turn_on is False
    assert hum_cmd.reason_key == "humidifier_tank_empty_or_idle"
    assert dehum_cmd.turn_on is False
    assert dehum_cmd.reason_key == "dehumidifier_tank_empty_or_idle"

    res_empty_dehum = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 75.0),
            actuators=(dry_hum, dry_dehum),
        )
    )
    assert (
        next(c for c in res_empty_dehum.commands if c.actuator_id == "dehum.tent").turn_on is False
    )
    assert next(c for c in res_empty_dehum.commands if c.actuator_id == "hum.tent").turn_on is False

    # 3) PI integral freezes during manual exhaust hold and resets on tending pause
    held_exh = ActuatorStateSnapshot(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        True,
        30.0,
        manual_hold_until=now + timedelta(minutes=20),
    )
    res_held = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.0, 62.0),
            counters=PersistentCounters(climate_loop=ClimateLoopState(pi_integral_error=4.0)),
            actuators=(held_exh,),
        )
    )
    assert res_held.counters.climate_loop.pi_integral_error == pytest.approx(4.0)

    res_tending = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.0, 62.0),
            counters=PersistentCounters(climate_loop=ClimateLoopState(pi_integral_error=4.0)),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
            maintenance_pause_until=now + timedelta(minutes=10),
        )
    )
    assert res_tending.counters.climate_loop.pi_integral_error == pytest.approx(0.0)

    # 4) DLI boundary clipping: tick 05:59:30 -> 06:00:30 integrates 30s (not 60s),
    # and tick 17:59:20 -> 18:00:20 integrates the 40s before lights-off.
    cfg_no_ramp = ControllerConfig(
        lights_on_time=time(6, 0),
        sunrise_ramp_minutes=0.0,
        sunset_ramp_minutes=0.0,
        nominal_ppfd_umol=1000.0,
    )
    t_on_cross = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 0, 30, tzinfo=UTC),
            local_time=time(6, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0, ppfd_umol=1000.0),
            config=cfg_no_ramp,
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=20.0,
                last_tick_utc=datetime(2026, 6, 15, 5, 59, 30, tzinfo=UTC),
            ),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    # 1000 µmol/m²/s * 30s / 1e6 = 0.03 mol/m² (not 0.06!)
    assert t_on_cross.counters.accumulated_dli_mol_m2_d == pytest.approx(0.03, abs=1e-4)

    t_off_cross = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 18, 0, 20, tzinfo=UTC),
            local_time=time(18, 0, 20),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0, ppfd_umol=1000.0),
            config=cfg_no_ramp,
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=10.0,
                last_tick_utc=datetime(2026, 6, 15, 17, 59, 20, tzinfo=UTC),
            ),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),),
        )
    )
    # 10.0 + 1000 * 40s / 1e6 = 10.04 mol/m²
    assert t_off_cross.counters.accumulated_dli_mol_m2_d == pytest.approx(10.04, abs=1e-4)

    # 5) DST-aware photoperiod across Europe/Berlin fall-back (2026-10-25, 20:00 lights-on, 12h)
    berlin = ZoneInfo("Europe/Berlin")
    # 2026-10-24 20:00 CEST (18:00 UTC) + 12h = 2026-10-25 07:00 CET (06:00 UTC)
    fb_before = datetime(2026, 10, 25, 6, 55, tzinfo=berlin)
    fb_after = datetime(2026, 10, 25, 7, 5, tzinfo=berlin)
    win_fb_before = evaluate_photoperiod_window(
        fb_before.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=fb_before,
    )
    win_fb_after = evaluate_photoperiod_window(
        fb_after.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=fb_after,
    )
    assert win_fb_before.is_lights_on is True
    assert win_fb_after.is_lights_on is False
    # Same-day after lights_on (2026-10-25 21:00 CET)
    fb_evening = datetime(2026, 10, 25, 21, 0, tzinfo=berlin)
    win_fb_evening = evaluate_photoperiod_window(
        fb_evening.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=fb_evening,
    )
    assert win_fb_evening.is_lights_on is True
    assert win_fb_evening.minutes_into_period == pytest.approx(60.0)


def test_honest_out_of_range_status_and_uncalibrated_dli_gating() -> None:
    """Verify OUT_OF_RANGE replaces false OPTIMAL and uncalibrated DLI stays zero."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Seedling at 46% RH without humidifier -> OUT_OF_RANGE (too dry), never OPTIMAL
    dry_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=seedling,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 46.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        )
    )
    assert dry_res.status is ControllerStatus.OUT_OF_RANGE
    assert dry_res.reason_key == "out_of_range_too_dry"

    # 2) Too cold without heater (VPD in band) -> OUT_OF_RANGE (too cold)
    cold_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 48.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        )
    )
    assert cold_res.status is ControllerStatus.OUT_OF_RANGE
    assert cold_res.reason_key == "out_of_range_too_cold"

    # 3) Too warm with saturated lung-room cooling and no cooler -> OUT_OF_RANGE (too warm)
    warm_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.5, 65.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 30.0, 65.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        )
    )
    assert warm_res.status is ControllerStatus.OUT_OF_RANGE
    assert warm_res.reason_key == "out_of_range_too_warm"

    # 4) Too humid below mold ceiling with saturated lung room and no dehumidifier -> OUT_OF_RANGE
    humid_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 67.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.5, 67.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        )
    )
    assert humid_res.status is ControllerStatus.OUT_OF_RANGE
    assert humid_res.reason_key == "out_of_range_too_humid"

    # 5) Too humid with drier lung room and exhaust -> passive exhaust dehumidifying
    passive_dry_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 67.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 50.0),),
        )
    )
    assert passive_dry_res.status is ControllerStatus.DEHUMIDIFYING
    assert passive_dry_res.reason_key == "passive_exhaust_dehumidifying"

    # 6) Uncalibrated DLI stays 0.0 without PPFD sensor and without calibrated nominal_ppfd_umol
    assert (
        integrate_dli_step(
            0.0,
            dt_seconds=3600.0,
            is_lights_on=True,
            measured_ppfd_umol=None,
            nominal_ppfd_umol=None,
            dim_level_pct=100.0,
        )
        == 0.0
    )
    assert integrate_dli_step(
        0.0,
        dt_seconds=3600.0,
        is_lights_on=True,
        measured_ppfd_umol=None,
        nominal_ppfd_umol=500.0,
        dim_level_pct=50.0,
    ) == pytest.approx(0.9, abs=1e-4)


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


def test_r2_simulator_curing_phase_step_guards_and_cli() -> None:
    """Verify R2-09: simulator handles CURING phase without KeyError and validates inputs."""
    curing_summary = run_simulation(phase=GrowthPhase.CURING, hours=2, step_seconds=300)
    assert curing_summary.steps > 0
    assert curing_summary.simultaneous_heat_and_cool_ticks == 0
    assert curing_summary.simultaneous_hum_and_dehum_ticks == 0
    assert sim_main(["--phase", "curing", "--hours", "1"]) == 0

    with pytest.raises(ValueError, match="step_seconds"):
        run_simulation(hours=1, step_seconds=0)
    with pytest.raises(ValueError, match="hours"):
        run_simulation(hours=0, step_seconds=60)


def test_climate_conflict_matrix_cases_a_b_c_d_and_saturation_counters() -> None:
    """Verify P3 psychrometric balancing across all 4 quadrants, nighttime VPD, and counters."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(minutes=10)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)

    # Case A1: Warm & dry tent (26.5 C, 42% RH) with dry lung room (23.0 C, 30% RH)
    # Must balance P3 exhaust, keep tent humidifier running at moderate exhaust, bleed PI when
    # alpha < 0.35, and flag cooling_vs_humidifying + heat_humidity_conflict_hours.
    case_a = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.5, 42.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 30.0),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=6.0)
            ),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, True),
            ),
        )
    )
    a_cmds = {c.role: c for c in case_a.commands}
    assert a_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "balanced_exhaust_cooling_vs_humidity"
    assert 25.0 <= (a_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) < 55.0
    # alpha < 0.35 bleeds PI integral rather than winding up to 100%
    assert case_a.counters.climate_loop.pi_integral_error < 6.0
    assert a_cmds[ActuatorRole.HUMIDIFIER].turn_on is True
    assert case_a.climate_conflict == "cooling_vs_humidifying"
    assert case_a.counters.unmet_demand.heat_humidity_conflict_hours > 0.0
    assert dict(case_a.counters.role_load)["humidifier"].demand_hours > 0.0

    # Case A2: Stronger heat pushes exhaust above humidifier hysteresis cutoff -> truthful pause
    # reason "humidifier_suspended_for_exhaust" (never "idle") and cooler stages early.
    case_a_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 30.2, 56.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 30.0),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=10.0)
            ),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 70.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, True),
            ),
        )
    )
    a_hot_cmds = {c.role: c for c in case_a_hot.commands}
    assert (a_hot_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 60.0
    assert a_hot_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert a_hot_cmds[ActuatorRole.HUMIDIFIER].reason_key == "humidifier_suspended_for_exhaust"
    assert a_hot_cmds[ActuatorRole.COOLER].turn_on is True
    assert dict(case_a_hot.counters.role_load)["cooler"].demand_hours > 0.0

    # Case A3: Cool, moist basement intake is synergistic -> no conflict, full passive cooling!
    case_a_synergy = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 70.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    syn_exh = next(c for c in case_a_synergy.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert syn_exh.reason_key == "passive_exhaust_cooling"
    assert case_a_synergy.climate_conflict is None

    # Case A4: P1 thermal override (> 31 C) breaks P3 compromise immediately while flagging conflict
    case_a_p1 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 32.5, 42.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 30.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
        )
    )
    p1_exh = next(c for c in case_a_p1.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert p1_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert p1_exh.level_pct == 100.0
    assert case_a_p1.climate_conflict == "cooling_vs_humidifying"

    # Case B1: Cold & humid tent with cooler lung room + tent dehumidifier -> exhaust holds low
    # without PI windup, compressor dehumidifier runs synergistically, conflict flagged.
    case_b_dehum = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.5, 67.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 45.0),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=2.0)
            ),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
        )
    )
    b_cmds = {c.role: c for c in case_b_dehum.commands}
    assert b_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "retain_heat_or_moisture"
    assert case_b_dehum.counters.climate_loop.pi_integral_error == pytest.approx(2.0)
    assert b_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert case_b_dehum.climate_conflict == "heating_vs_dehumidifying"

    # Case B2: Bare cold & humid tent (no heater/dehum) balances exhaust instead of deadlocking
    case_b_bare = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 67.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 45.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    b_bare_exh = next(c for c in case_b_bare.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert b_bare_exh.reason_key == "balanced_exhaust_drying_vs_cold"
    assert (b_bare_exh.level_pct or 0.0) > 25.0

    # Case C1: Dehumidifier heat-trap guard emits dedicated reason_key + climate_conflict
    case_c_trap = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.5, 50.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
        )
    )
    c_dehum = next(c for c in case_c_trap.commands if c.role is ActuatorRole.DEHUMIDIFIER)
    assert c_dehum.turn_on is False
    assert c_dehum.reason_key == "dehumidifier_heat_trap_guard"
    assert case_c_trap.climate_conflict == "dehumidifying_heat_trap"

    # Case C2: Hot, dry attic intake (28.5 C / 35% RH) while tent is warm & humid -> balanced P3
    case_c_hot_intake = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.5, 67.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 28.5, 35.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    c_hot_exh = next(c for c in case_c_hot_intake.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert c_hot_exh.reason_key == "balanced_exhaust_drying_vs_heat"
    assert case_c_hot_intake.climate_conflict == "drying_vs_hot_intake"

    # Case C3: Cool & dry intake assisting both cooling and drying emits combined reason
    case_c_both = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 67.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    c_both_exh = next(c for c in case_c_both.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert c_both_exh.reason_key == "passive_exhaust_cooling_and_drying"

    # Case D: Nighttime stomatal VPD decoupling (Late Flower at 19 C / 45% RH is OPTIMAL, not wet!)
    night_ok = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 45.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
        )
    )
    assert night_ok.status is ControllerStatus.OPTIMAL
    assert night_ok.stability_breakdown is not None
    assert night_ok.stability_breakdown.vpd_penalty == 0.0
    assert night_ok.stability_breakdown.limiting_factor == "optimal"

    # Nighttime too-dry still triggers RH humidification & scores via "humidity"
    night_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 32.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
            ),
        )
    )
    assert next(c for c in night_dry.commands if c.role is ActuatorRole.HUMIDIFIER).turn_on is True
    assert night_dry.stability_breakdown is not None
    assert night_dry.stability_breakdown.limiting_factor == "humidity"

    # Pre-dark purge truthfully labels paused humidifier with "pre_dark_purge"
    purge_tick = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 44.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
            ),
        )
    )
    purge_hum = next(c for c in purge_tick.commands if c.role is ActuatorRole.HUMIDIFIER)
    assert purge_hum.turn_on is False
    assert purge_hum.reason_key == "pre_dark_purge"

    # Drying (0/24 dark) retains 24/7 surface-VPD control
    dry_tick = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 48.0),
            actuators=(ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),),
        )
    )
    assert dry_tick.stability_breakdown is not None
    assert dry_tick.stability_breakdown.limiting_factor == "vpd"

    # Closed-loop 24h warm-dry & cold-humid simulator benchmarks remain conflict-free & stable
    warm_dry_sim = run_simulation(
        phase=GrowthPhase.EARLY_VEG, hours=24, step_seconds=120, lung_temp_c=23.0, lung_rh_pct=30.0
    )
    assert warm_dry_sim.simultaneous_heat_and_cool_ticks == 0
    assert warm_dry_sim.simultaneous_hum_and_dehum_ticks == 0
    assert warm_dry_sim.max_temp_c < 32.0

    cold_humid_sim = run_simulation(
        phase=GrowthPhase.EARLY_VEG, hours=24, step_seconds=120, lung_temp_c=16.5, lung_rh_pct=62.0
    )
    assert cold_humid_sim.simultaneous_heat_and_cool_ticks == 0
    assert cold_humid_sim.simultaneous_hum_and_dehum_ticks == 0
    assert cold_humid_sim.min_temp_c >= 16.0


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


def test_cg11_lung_room_partial_sensors_and_integral_freeze() -> None:
    """Missing Lung-Room RH keeps temperature feasibility; missing room temp freezes PI."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Hot attic Lung Room (30 °C, RH offline) vs 27 °C tent -> must NOT assume vent can cool
    hot_room_no_rh = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 30.0, None),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("climate.cooler", ActuatorRole.COOLER, False),
            ),
        )
    )
    exh_hot = next(c for c in hot_room_no_rh.commands if c.role is ActuatorRole.EXHAUST_FAN)
    cool_hot = next(c for c in hot_room_no_rh.commands if c.role is ActuatorRole.COOLER)
    assert exh_hot.level_pct == 25.0
    assert cool_hot.turn_on is True
    assert hot_room_no_rh.lung_room_demand is not None
    assert hot_room_no_rh.lung_room_demand.request_cool is True

    # 2) Cool Lung Room (19 °C, RH offline) vs 27 °C tent -> passive exhaust cooling still works
    cool_room_no_rh = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, None),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    exh_cool = next(c for c in cool_room_no_rh.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_cool.level_pct is not None and exh_cool.level_pct > 25.0
    assert cool_room_no_rh.status is ControllerStatus.COOLING_PASSIVE

    # 3) Configured Lung Room with temperature offline -> PI integral freezes (no blind windup)
    unknown_room_temp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, None, 50.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(pi_integral_error=4.0),
            ),
        )
    )
    assert unknown_room_temp.counters.climate_loop.pi_integral_error == 4.0

    # 4) Closed-loop simulator without Lung-Room RH remains conflict-free and stable
    no_room_rh_sim = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=12,
        step_seconds=120,
        lung_temp_c=20.0,
        lung_rh_pct=48.0,
        lung_rh_available=False,
    )
    assert no_room_rh_sim.simultaneous_heat_and_cool_ticks == 0
    assert no_room_rh_sim.max_temp_c < 29.0


def test_cg01_dynamic_pi_integral_reaches_cap_without_dead_zone() -> None:
    """Sustained moderate thermal error climbs past 73% to cap, staging cooler and Lung Room."""
    t0 = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day high = 25.0 °C
    counters = PersistentCounters(last_tick_utc=t0)
    actuators = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
    )

    cooler_engaged_at_pct: float | None = None
    last_res = None
    # Step 300 ticks × 30 s (150 min) at constant +0.5 °C error (previously stuck forever at 73%).
    for step in range(1, 301):
        now = t0 + timedelta(seconds=30 * step)
        res = evaluate_tick(
            TickSnapshot(
                now_utc=now,
                local_time=time(12, 0),
                operating_mode=OperatingMode.AUTOPILOT,
                targets=flower,
                growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.5, 50.0),
                lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 48.0),
                actuators=actuators,
                counters=counters,
            )
        )
        counters = res.counters
        last_res = res
        exh = next(c for c in res.commands if c.role is ActuatorRole.EXHAUST_FAN)
        cooler = next(c for c in res.commands if c.role is ActuatorRole.COOLER)
        if cooler.turn_on and cooler_engaged_at_pct is None:
            cooler_engaged_at_pct = exh.level_pct

    assert last_res is not None
    final_exh = next(c for c in last_res.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert final_exh.level_pct == pytest.approx(100.0)
    assert cooler_engaged_at_pct is not None
    assert cooler_engaged_at_pct >= 85.0
    # Conditional-integration anti-windup stops integral at exact cap headroom (33.5, not unbounded)
    assert last_res.counters.climate_loop.pi_integral_error == pytest.approx(33.5, abs=0.1)
    assert last_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(180.0)
    assert last_res.lung_room_demand is not None
    assert last_res.lung_room_demand.request_cool is True

    # Once temperature returns inside band, PI integral bleeds cleanly and saturation resets
    in_band = evaluate_tick(
        TickSnapshot(
            now_utc=t0 + timedelta(seconds=30 * 301),
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 48.0),
            actuators=actuators,
            counters=counters,
        )
    )
    assert in_band.counters.climate_loop.pi_integral_error < counters.climate_loop.pi_integral_error
    assert in_band.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(150.0)


def test_cg02_unified_exhaust_authority_saturation_debounce_and_p1_escalation() -> None:
    """Fan saturation debounces 180 s before Lung-Room escalation; P1 overrides act immediately."""
    t0 = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day high = 25.0 °C
    exh_only = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),)

    # 1) Exhaust pinned at 100% (tent 30 °C, room 20.5 °C -> gradient still strong, no tent cooler):
    # Must debounce for 180 s before firing Lung-Room cooling and unmet_cooling_hours.
    counters = PersistentCounters(last_tick_utc=t0)
    for step in range(1, 6):  # 30..150 s (< 180 s)
        res = evaluate_tick(
            TickSnapshot(
                now_utc=t0 + timedelta(seconds=30 * step),
                local_time=time(12, 0),
                operating_mode=OperatingMode.AUTOPILOT,
                targets=flower,
                growbox=ZoneEnvironment(ZoneKind.GROWBOX, 30.0, 50.0),
                lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 48.0),
                actuators=exh_only,
                counters=counters,
            )
        )
        counters = res.counters
        assert res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(30.0 * step)
        assert res.lung_room_demand is not None
        assert res.lung_room_demand.request_cool is False
        assert res.counters.unmet_demand.unmet_cooling_hours == 0.0

    # At 180 s (step 6): fan saturation flips True -> Lung-Room cooling & unmet_cooling engage!
    sat_res = evaluate_tick(
        TickSnapshot(
            now_utc=t0 + timedelta(seconds=180),
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 30.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 48.0),
            actuators=exh_only,
            counters=counters,
        )
    )
    assert sat_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(180.0)
    assert sat_res.lung_room_demand is not None
    assert sat_res.lung_room_demand.request_cool is True
    assert sat_res.counters.unmet_demand.unmet_cooling_hours > 0.0

    # 2) Drying fan saturation (>= 95% for 180 s with drier intake) requests Lung-Room dehumidify
    dry_sat = evaluate_tick(
        TickSnapshot(
            now_utc=t0 + timedelta(seconds=210),
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 57.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 38.0),
            actuators=exh_only,
            counters=PersistentCounters(
                last_tick_utc=t0 + timedelta(seconds=180),
                climate_loop=ClimateLoopState(
                    pi_integral_error=30.0, exhaust_saturated_seconds=180.0
                ),
            ),
        )
    )
    assert dry_sat.lung_room_demand is not None
    assert dry_sat.lung_room_demand.request_dehumidify is True
    assert dry_sat.counters.unmet_demand.unmet_dehumidify_hours > 0.0

    # 3) P1 thermal dimming (> 31 °C) escalates to Lung-Room cooling immediately (0 s debounce)
    p1_hot = evaluate_tick(
        TickSnapshot(
            now_utc=t0,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 31.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 48.0),
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ),
            counters=PersistentCounters(),
        )
    )
    assert p1_hot.lung_room_demand is not None
    assert p1_hot.lung_room_demand.request_cool is True

    # 4) Quiet-hours fan cap (45%) counts as saturated after 180 s when tent stays warm
    quiet_sat = evaluate_tick(
        TickSnapshot(
            now_utc=t0 + timedelta(seconds=180),
            local_time=time(23, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.5, 50.0),  # night high = 21.0 °C
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 48.0),
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=45.0,
            ),
            actuators=exh_only,
            counters=PersistentCounters(
                last_tick_utc=t0 + timedelta(seconds=150),
                climate_loop=ClimateLoopState(exhaust_saturated_seconds=150.0),
            ),
        )
    )
    assert quiet_sat.lung_room_demand is not None
    assert quiet_sat.lung_room_demand.request_cool is True

    # 5) Closed-loop simulator under high LED heat without tent cooler climbs past 73% to 100%
    #    and escalates cooling demand to the Lung Room once fan saturation debounces.
    hot_sim = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.0,
        lung_rh_pct=46.0,
        include_tent_cooler=False,
        led_heat_c_min=1.25,
    )
    assert hot_sim.max_exhaust_pct >= 99.0
    assert hot_sim.lung_cool_request_ticks > 0
    assert hot_sim.simultaneous_heat_and_cool_ticks == 0


def test_cg03_asymptotic_gradient_floor_keeps_p_term_and_freezes_integral() -> None:
    """Within 0.5..1.2 °C of intake, exhaust holds P-term without dropping to min or winding up."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(seconds=30)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day high = 25.0 °C

    # 1) Cooling gradient in [0.5, 1.2] °C: tent 26.0 °C, room 25.0 °C (delta = 1.0 °C).
    #    P-term must remain active (41% + 2*I), integral freezes at 5.0, cooler & room assist!
    floor_cool = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.0, 48.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 45.0),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=5.0)
            ),
        )
    )
    fc_cmds = {c.role: c for c in floor_cool.commands}
    assert fc_cmds[ActuatorRole.EXHAUST_FAN].level_pct == pytest.approx(51.0)
    assert fc_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_cooling"
    assert floor_cool.counters.climate_loop.pi_integral_error == pytest.approx(5.0)
    assert fc_cmds[ActuatorRole.COOLER].turn_on is True
    assert floor_cool.lung_room_demand is not None
    assert floor_cool.lung_room_demand.request_cool is True

    # 2) Below 0.5 °C physical deadband (tent 26.0 °C, room 25.8 °C): exhaust drops to min_exhaust
    no_grad = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.8, 48.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 45.0),),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=5.0)
            ),
        )
    )
    ng_exh = next(c for c in no_grad.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert ng_exh.level_pct == pytest.approx(25.0)
    assert no_grad.counters.climate_loop.pi_integral_error == pytest.approx(5.0)

    # 3) Drying gradient in (0.5, 0.6] g/m³: keeps drying P-term, freezes integral, engages dehum
    #    24.0 °C / 55.0% RH => AH ≈ 11.98 g/m³; 24.0 °C / 52.5% RH => AH ≈ 11.43 g/m³ (Δ ≈ 0.55)
    floor_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 52.5),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=3.0)
            ),
        )
    )
    fd_cmds = {c.role: c for c in floor_dry.commands}
    assert (fd_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert floor_dry.counters.climate_loop.pi_integral_error == pytest.approx(3.0)
    assert fd_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert floor_dry.lung_room_demand is not None
    assert floor_dry.lung_room_demand.request_dehumidify is True

    # 4) Closed-loop simulator near intake temperature: zero limit-cycle drops to min_exhaust
    near_intake_sim = run_simulation(
        phase=GrowthPhase.LATE_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=24.0,
        lung_rh_pct=46.0,
        include_tent_cooler=False,
    )
    assert near_intake_sim.exhaust_min_drop_while_warm_ticks == 0
    assert near_intake_sim.simultaneous_heat_and_cool_ticks == 0


def test_cg05_manual_exhaust_hold_awareness_escalates_cooler_dehum_and_lung_room() -> None:
    """Manual hold below desired exhaust triggers tent cooler/dehum & Lung-Room assist."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(seconds=30)
    hold_until = now + timedelta(minutes=25)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day high = 25.0 °C

    # 1) Exhaust held low at 30% while tent is +1.0 °C (desired = 41%): cooler & Lung Room step in!
    held_low_cool = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 48.0),
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh",
                    ActuatorRole.EXHAUST_FAN,
                    True,
                    30.0,
                    manual_hold_until=hold_until,
                ),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=2.0)
            ),
        )
    )
    hlc_cmds = {c.role: c for c in held_low_cool.commands}
    assert hlc_cmds[ActuatorRole.COOLER].turn_on is True
    assert held_low_cool.lung_room_demand is not None
    assert held_low_cool.lung_room_demand.request_cool is True
    assert held_low_cool.counters.climate_loop.pi_integral_error == pytest.approx(2.0)

    # 2) Exhaust held OFF during drying need: tent dehumidifier & Lung-Room dehumidify step in!
    held_off_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 56.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh",
                    ActuatorRole.EXHAUST_FAN,
                    False,
                    0.0,
                    manual_hold_until=hold_until,
                ),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
            counters=PersistentCounters(last_tick_utc=prev),
        )
    )
    hod_cmds = {c.role: c for c in held_off_dry.commands}
    assert hod_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert held_off_dry.lung_room_demand is not None
    assert held_off_dry.lung_room_demand.request_dehumidify is True

    # 3) Exhaust held HIGH (80% >= 41% desired) or binary ON (level_pct=None): NOT constrained
    for level in (80.0, None):
        held_high = evaluate_tick(
            TickSnapshot(
                now_utc=now,
                local_time=time(12, 0),
                operating_mode=OperatingMode.AUTOPILOT,
                targets=flower,
                growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
                lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 48.0),
                actuators=(
                    ActuatorStateSnapshot(
                        "fan.exh_excl",
                        ActuatorRole.EXHAUST_FAN,
                        False,
                        0.0,
                        excluded=True,
                    ),
                    ActuatorStateSnapshot(
                        "fan.exh",
                        ActuatorRole.EXHAUST_FAN,
                        True,
                        level,
                        manual_hold_until=hold_until,
                    ),
                    ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
                ),
                counters=PersistentCounters(last_tick_utc=prev),
            )
        )
        hh_cmds = {c.role: c for c in held_high.commands}
        assert hh_cmds[ActuatorRole.COOLER].turn_on is False
        assert held_high.lung_room_demand is not None
        assert held_high.lung_room_demand.request_cool is False

    # 4) Closed-loop simulator with exhaust held at 30%: tent cooler compensates & holds temp
    held_sim = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=22.5,
        lung_rh_pct=46.0,
        exhaust_hold_pct=30.0,
        led_heat_c_min=0.85,
    )
    assert held_sim.cooler_on_ticks > 0
    assert held_sim.max_temp_c < 29.0
    assert held_sim.simultaneous_heat_and_cool_ticks == 0


def test_cg06_tent_appliance_hysteresis_latches_to_midpoint_and_safety_clears() -> None:
    """Tent appliances stay latched until crossing band midpoint; safety/tending/standby reset."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    changed = now - timedelta(minutes=10)
    flower = resolve_effective_targets(
        GrowthPhase.EARLY_FLOWER
    )  # day 24-25 (mid 24.5), RH 48-52 (mid 50), VPD 1.2-1.4 (mid 1.3)

    # 1) Cooler latches ON above band high (26.0 °C), stays ON inside band above midpoint (24.8 °C),
    # releases at midpoint (24.5 °C), and does NOT re-latch during min_on_cycle_guard tail!
    cool_start = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 26.0, 50.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed
                ),
            ),
        )
    )
    assert next(c for c in cool_start.commands if c.role is ActuatorRole.COOLER).turn_on is True
    assert cool_start.counters.climate_loop.cooler_latched is True

    # Inside band (24.8 °C > 24.5 °C midpoint): latch holds cooler ON!
    cool_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.8, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent", ActuatorRole.COOLER, True, last_changed_at=changed
                ),
            ),
            counters=cool_start.counters,
        )
    )
    assert next(c for c in cool_hold.commands if c.role is ActuatorRole.COOLER).turn_on is True
    assert cool_hold.counters.climate_loop.cooler_latched is True
    assert cool_hold.status is ControllerStatus.COOLING_ACTIVE

    # Crossed midpoint (24.5 °C <= 24.5 °C): even if min_on_cycle_guard keeps relay ON, latch clears!
    cool_min_on_tail = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "cooler.tent",
                    ActuatorRole.COOLER,
                    True,
                    last_changed_at=now + timedelta(seconds=30),
                ),
            ),
            counters=cool_hold.counters,
        )
    )
    tail_cmd = next(c for c in cool_min_on_tail.commands if c.role is ActuatorRole.COOLER)
    assert tail_cmd.turn_on is True
    assert tail_cmd.reason_key == "min_on_cycle_guard"
    assert cool_min_on_tail.counters.climate_loop.cooler_latched is False

    # 2) Heater latches ON below band low (23.0 °C), stays ON below midpoint (24.2 °C),
    # releases at midpoint (24.5 °C), and clears immediately on Standby / Tending.
    heat_start = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 50.0),
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed
                ),
            ),
        )
    )
    assert heat_start.counters.climate_loop.heater_latched is True
    heat_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.2, 50.0),
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_start.counters,
        )
    )
    assert next(c for c in heat_hold.commands if c.role is ActuatorRole.HEATER).turn_on is True
    assert heat_hold.counters.climate_loop.heater_latched is True

    # Tending & Standby clear all latches cleanly
    tending_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            maintenance_pause_until=now + timedelta(minutes=20),
            actuators=(
                ActuatorStateSnapshot(
                    "heater.tent", ActuatorRole.HEATER, True, last_changed_at=changed
                ),
            ),
            counters=heat_hold.counters,
        )
    )
    assert tending_clear.counters.climate_loop.heater_latched is False
    standby_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=60),
            local_time=time(12, 1),
            operating_mode=OperatingMode.STANDBY,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            counters=heat_hold.counters,
        )
    )
    assert standby_clear.counters.climate_loop.heater_latched is False

    # 3) Dehumidifier & Humidifier hysteresis in VPD (day) and RH-only (night) modes
    # Day VPD mode: Early Flower target_leaf_vpd = 1.2-1.4 (mid 1.3), target_rh = 48-52 (mid 50).
    # At 24.0 °C / 51% RH (leaf 22.5 °C): VPD ~1.21 < 1.3 mid -> latched dehum keeps drying!
    dehum_day_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 51.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert (
        next(c for c in dehum_day_hold.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on
        is True
    )
    assert dehum_day_hold.counters.climate_loop.dehumidifier_latched is True

    # Heat-trap guard immediately overrides and clears dehum latch!
    dehum_heat_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 51.0),
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert (
        next(c for c in dehum_heat_clear.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on
        is False
    )
    assert dehum_heat_clear.counters.climate_loop.dehumidifier_latched is False

    # Night RH-only mode: target_rh 48-52 (mid 50) -> dehum holds at 51% RH, releases at 49%;
    # humidifier holds at 49% RH, releases at 51%, and clears during pre-dark purge!
    dehum_night_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 51.0),
            actuators=(
                ActuatorStateSnapshot(
                    "dehum.tent", ActuatorRole.DEHUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(dehumidifier_latched=True)),
        )
    )
    assert dehum_night_hold.counters.climate_loop.dehumidifier_latched is True

    hum_night_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 49.0),
            actuators=(
                ActuatorStateSnapshot(
                    "hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert next(c for c in hum_night_hold.commands if c.role is ActuatorRole.HUMIDIFIER).turn_on
    assert hum_night_hold.counters.climate_loop.humidifier_latched is True

    # Day VPD humidifier holds inside band above VPD mid (24.5 °C / 47% -> VPD ~1.37 > 1.30) and
    # clears on pre-dark purge.
    hum_day_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 47.0),
            actuators=(
                ActuatorStateSnapshot(
                    "hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert hum_day_hold.counters.climate_loop.humidifier_latched is True

    hum_purge_clear = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 47.0),
            actuators=(
                ActuatorStateSnapshot(
                    "hum.tent", ActuatorRole.HUMIDIFIER, True, last_changed_at=changed
                ),
            ),
            counters=PersistentCounters(climate_loop=ClimateLoopState(humidifier_latched=True)),
        )
    )
    assert hum_purge_clear.counters.climate_loop.humidifier_latched is False

    # 4) Closed-loop simulator confirms bounded tent cooler transitions without edge flapping
    hyst_sim = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.5,
        lung_rh_pct=46.0,
        led_heat_c_min=0.95,
    )
    assert hyst_sim.cooler_on_ticks > 0
    assert hyst_sim.cooler_transitions <= 20
    assert hyst_sim.simultaneous_heat_and_cool_ticks == 0


def test_cg07_day_night_transition_interpolation_feedforward_and_lamp_ema() -> None:
    """Verify smooth 45-min band blend, sunrise/sunset holds, bypasses, and learned lamp EMA."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25, night 20-21
    now = datetime(2026, 6, 15, 6, 15, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 75.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
    )

    # 1) Stage 1 + Stage 3 at lights-on +15 min (ramp=20 -> hold=30 min):
    #    interpolated band is ~21.33-22.33 °C; tent 20.5 °C is cold but heater + room heat held!
    sunrise_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 50.0),
            actuators=acts,
        )
    )
    sr_cmds = {c.role: c for c in sunrise_hold.commands}
    assert sr_cmds[ActuatorRole.HEATER].turn_on is False
    assert sunrise_hold.lung_room_demand is not None
    assert sunrise_hold.lung_room_demand.request_heat is False

    # Hard-cold bypass (< night.low - 1.0 = 19.0 °C or day deficit < -3.0 °C): heater engages!
    sunrise_cold_bypass = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 50.0),
            actuators=acts,
        )
    )
    assert (
        next(c for c in sunrise_cold_bypass.commands if c.role is ActuatorRole.HEATER).turn_on
        is True
    )
    assert sunrise_cold_bypass.lung_room_demand is not None
    assert sunrise_cold_bypass.lung_room_demand.request_heat is True

    # 2) Stage 1 + Stage 3 at lights-off +10 min (< 30 min):
    #    interpolated band ~23.11-24.11 °C; tent 23.0 °C is above night band (21) yet cooler &
    #    room cool are suppressed while exhaust stays allowed when warm.
    sunset_hold = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            local_time=time(18, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.4, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.4, 50.0),
            actuators=acts,
        )
    )
    ss_cmds = {c.role: c for c in sunset_hold.commands}
    assert ss_cmds[ActuatorRole.COOLER].turn_on is False
    assert sunset_hold.lung_room_demand is not None
    assert sunset_hold.lung_room_demand.request_cool is False

    # Sunset hot bypass (temp_err > +2.5 °C above interpolated high ~24.1 °C -> 27.0 °C): cooler engages!
    sunset_hot_bypass = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            local_time=time(18, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
        )
    )
    assert (
        next(c for c in sunset_hot_bypass.commands if c.role is ActuatorRole.COOLER).turn_on is True
    )

    # 3) Stage 2: learn lamp_warmup_rise_c via EMA and use it past Stage-1 hold (ramp=0 -> hold=10m)
    cfg_zero_ramp = ControllerConfig(sunrise_ramp_minutes=0.0, sunset_ramp_minutes=0.0)
    t_start = datetime(2026, 6, 15, 6, 1, tzinfo=UTC)
    start_tick = evaluate_tick(
        TickSnapshot(
            now_utc=t_start,
            local_time=time(6, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(last_tick_utc=t_start - timedelta(minutes=2)),
        )
    )
    assert start_tick.counters.lights_on_start_temp_c == pytest.approx(20.5)

    # At +30 min, temp rose +4.0 °C -> first day initializes lamp_warmup_rise_c = 4.0 & clears start
    t_learn = datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    learn_day1 = evaluate_tick(
        TickSnapshot(
            now_utc=t_learn,
            local_time=time(6, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=start_tick.counters,
        )
    )
    assert learn_day1.counters.lamp_warmup_rise_c == pytest.approx(4.0)
    assert learn_day1.counters.lights_on_start_temp_c is None

    # Day 2 EMA update: prev=4.0, observed=2.0 -> 0.7*4.0 + 0.3*2.0 = 3.4
    learn_day2 = evaluate_tick(
        TickSnapshot(
            now_utc=t_learn,
            local_time=time(6, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.5, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(
                lamp_warmup_rise_c=4.0,
                lights_on_start_temp_c=20.5,
            ),
        )
    )
    assert learn_day2.counters.lamp_warmup_rise_c == pytest.approx(3.4)

    # At +15 min with ramp=0 (past 10 min Stage-1 hold): learned_rise=5.0 -> remaining=2.5 °C.
    # Tent 21.8 + 2.5 = 24.3 >= day.low (24.0) -> heater suppressed!
    ema_suppress = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 15, tzinfo=UTC),
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.8, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=5.0),
        )
    )
    assert next(c for c in ema_suppress.commands if c.role is ActuatorRole.HEATER).turn_on is False

    # Same instant with weak lamp (learned_rise=0.5 -> remaining=0.25): 21.2 + 0.25 < 24.0 -> heats!
    ema_allow = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 15, tzinfo=UTC),
            local_time=time(6, 15),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.2, 50.0),
            config=cfg_zero_ramp,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=0.5),
        )
    )
    assert next(c for c in ema_allow.commands if c.role is ActuatorRole.HEATER).turn_on is True

    # Edge guards in _update_lamp_warmup_learning: stale start past 35 min cleared, missing temp kept,
    # and thermal shutoff skips updating EMA.
    stale_clear = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 40, tzinfo=UTC),
            local_time=time(6, 40),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert stale_clear.counters.lights_on_start_temp_c is None
    assert stale_clear.counters.lamp_warmup_rise_c == pytest.approx(3.0)

    missing_temp = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 6, 10, tzinfo=UTC),
            local_time=time(6, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0),
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert missing_temp.counters.lights_on_start_temp_c == pytest.approx(20.0)

    shutoff_skip = evaluate_tick(
        TickSnapshot(
            now_utc=t_learn,
            local_time=time(6, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=3.0, lights_on_start_temp_c=20.0),
        )
    )
    assert shutoff_skip.counters.lamp_warmup_rise_c == pytest.approx(3.0)
    assert shutoff_skip.counters.lights_on_start_temp_c is None

    # 4) Closed-loop 24h simulation avoids sunrise heater firing and learns positive lamp warmup
    sim_24h = run_simulation(phase=GrowthPhase.EARLY_FLOWER, hours=24, step_seconds=60)
    assert sim_24h.sunrise_heater_ticks == 0
    assert sim_24h.final_lamp_warmup_rise_c is not None
    assert sim_24h.final_lamp_warmup_rise_c > 0.0


def test_cg08_psychrometric_pre_dark_purge_scales_and_skips_dry_or_cold() -> None:
    """Verify pre-dark purge triggers only when predicted night RH exceeds target and never fights heat."""
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24, night 18-20, RH 40-48
    now = datetime(2026, 6, 15, 17, 50, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )

    # 1) Dry tent (23 °C / 32% RH -> ~40.7% RH at 19 °C night midpoint <= 48%): no purge & hum allowed
    dry_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 32.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 30.0),
            actuators=acts,
        )
    )
    dry_cmds = {c.role: c for c in dry_pre_dark.commands}
    assert dry_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert dry_cmds[ActuatorRole.HUMIDIFIER].turn_on is True

    # 2) Moderate predicted night RH excess (23 °C / 40% RH -> ~50.8% at 19 °C, +2.8% over 48%):
    #    proportional purge floor strictly between min_exhaust (25%) and 70%
    mod_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 40.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 30.0),
            actuators=acts,
        )
    )
    mod_exh = next(c for c in mod_pre_dark.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert mod_exh.reason_key == "pre_dark_purge"
    assert 25.0 < (mod_exh.level_pct or 0.0) < 70.0

    # 3) Cold tent (20.5 °C < day low 22 °C) skips purge so exhaust never fights the heater
    cold_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 46.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 35.0),
            actuators=acts,
        )
    )
    cold_cmds = {c.role: c for c in cold_pre_dark.commands}
    assert cold_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert cold_cmds[ActuatorRole.HEATER].turn_on is True

    # 4) Missing grow metrics in pre-dark window falls back conservatively to full purge
    blind_pre_dark = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, None),
            actuators=acts,
        )
    )
    blind_exh = next(c for c in blind_pre_dark.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert blind_exh.reason_key == "pre_dark_purge"
    assert blind_exh.level_pct == pytest.approx(70.0)


def test_cg09_smart_dehumidifier_heat_trap_and_cooler_as_dehumidifier() -> None:
    """Verify smart heat-trap mitigation (heating, spare exhaust, post-lights-off) & cooler dehum."""
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24, night 18-20, RH 40-48
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts_no_cooler = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )

    # 1) Cool intake with spare exhaust headroom (< 65% cap) mitigates compressor heat -> dehum runs!
    spare_exh = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.8, 52.0),  # 23.8 + 1.5 = 25.3 > 24.8
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, 20.0, 62.0
            ),  # cool but wetter AH -> drying_sat
            actuators=acts_no_cooler,
        )
    )
    spare_dehum = next(c for c in spare_exh.commands if c.role is ActuatorRole.DEHUMIDIFIER)
    assert spare_dehum.turn_on is True
    assert spare_exh.climate_conflict != "dehumidifying_heat_trap"

    # 2) Post-lights-off cooldown (< 30 min into dark) allows dehumidifier to knock down RH spike
    post_dark = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 18, 10, tzinfo=UTC),
            local_time=time(18, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.5, 51.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.5, 51.0),
            actuators=acts_no_cooler,
        )
    )
    assert (
        next(c for c in post_dark.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on is True
    )

    # 3) Cold tent with narrow custom band where need_heating=True mitigates heat-trap check
    narrow_targets = replace(flower, day_temp_c=RangeBand(24.0, 24.1))
    heating_synergy = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=narrow_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.6, 51.0),  # 23.6 < 24.0 & 23.6+1.5 > 24.9
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.6, 51.0),
            actuators=acts_no_cooler,
        )
    )
    assert (
        next(c for c in heating_synergy.commands if c.role is ActuatorRole.DEHUMIDIFIER).turn_on
        is True
    )

    # 4) True daytime heat-trap (tent=23.8, lung=23.8 -> no cool vent) WITH tent cooler:
    #    dehumidifier stays blocked, tent cooler steps in as dehumidifier ("active_cooling_dehumidify")!
    cooler_dehum = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.8, 52.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.8, 52.0),
            actuators=(
                *acts_no_cooler,
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    cd_cmds = {c.role: c for c in cooler_dehum.commands}
    assert cd_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert cd_cmds[ActuatorRole.DEHUMIDIFIER].reason_key == "dehumidifier_heat_trap_guard"
    assert cd_cmds[ActuatorRole.COOLER].turn_on is True
    assert cd_cmds[ActuatorRole.COOLER].reason_key == "active_cooling_dehumidify"
    assert cooler_dehum.counters.unmet_demand.unmet_dehumidify_hours == 0.0


def test_cg24_drying_equilibrium_effort_check_aligned_band_and_soft_pause() -> None:
    """Verify aligned 55-62% drying band, exhaust-effort check, soft pause, and high-RH reset."""
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    exh_only = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),)

    # 1) Aligned band (55-62%): 56.5% RH at passive min exhaust accrues equilibrium hours!
    aligned_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 56.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.5, 55.0),
            actuators=exh_only,
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                drying_intervention_seconds=300.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert aligned_hold.active_moisture_intervention is False
    assert aligned_hold.counters.drying_equilibrium_hours == pytest.approx(10.1)
    assert aligned_hold.counters.drying_intervention_seconds == 0.0

    # 2) Working exhaust (RH 61.0% inside 55-62% equilibrium band, but PI integral > 2.0 actively
    #    venting moisture out of the tent) marks active_moisture_intervention=True and pauses accrual!
    active_exh = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 61.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.5, 42.0),
            actuators=exh_only,
            counters=PersistentCounters(
                drying_equilibrium_hours=12.0,
                last_tick_utc=now - timedelta(minutes=5),
                climate_loop=ClimateLoopState(pi_integral_error=6.0),
            ),
        )
    )
    assert active_exh.active_moisture_intervention is True
    assert active_exh.counters.drying_equilibrium_hours == pytest.approx(12.0)
    assert active_exh.counters.drying_intervention_seconds == pytest.approx(300.0)

    # Sustained active exhaust (>= 15 min total) resets drying_equilibrium_hours to 0.0
    active_exh_reset = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 61.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.5, 42.0),
            actuators=exh_only,
            counters=PersistentCounters(
                drying_equilibrium_hours=12.0,
                drying_intervention_seconds=660.0,
                last_tick_utc=now - timedelta(minutes=5),
                climate_loop=ClimateLoopState(pi_integral_error=6.0),
            ),
        )
    )
    assert active_exh_reset.counters.drying_equilibrium_hours == 0.0

    # 3) High-RH spike (> 64%) resets immediately without soft-pause grace
    high_rh_reset = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 65.0),
            actuators=exh_only,
            counters=PersistentCounters(
                drying_equilibrium_hours=15.0,
                last_tick_utc=now - timedelta(minutes=1),
            ),
        )
    )
    assert high_rh_reset.counters.drying_equilibrium_hours == 0.0
    assert high_rh_reset.counters.drying_intervention_seconds == 0.0


def test_cg27_curing_over_dry_jar_alert_and_burp_coexistence() -> None:
    """Verify over-dry curing jars (< 55% RH) emit P3 alert alongside P1 burp alerts."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    curing = resolve_effective_targets(GrowthPhase.CURING)
    jars = (
        CuringContainerSnapshot("jar_wet", "Wet Jar", humidity_pct=65.0, burp_alert_rh_pct=64.0),
        CuringContainerSnapshot("jar_ok", "Goldilocks", humidity_pct=60.0, burp_alert_rh_pct=64.0),
        CuringContainerSnapshot("jar_dry", "Too Dry", humidity_pct=52.5, burp_alert_rh_pct=64.0),
        CuringContainerSnapshot("jar_none", "Offline", humidity_pct=None, burp_alert_rh_pct=64.0),
    )
    res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=curing,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 58.0),
            curing_containers=jars,
        )
    )
    assert res.curing_burp_container_ids == ("jar_wet",)
    dry_events = [ev for ev in res.safety_events if ev.code == "curing_jar_too_dry"]
    assert len(dry_events) == 1
    assert dry_events[0].priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dry_events[0].target_id == "jar_dry"
    assert dry_events[0].message_key == "curing_jar_humidity_low_rehydrate"


def test_cg15_heat_limited_light_dimming_opt_in_ppfd_freeze_and_p1_precedence() -> None:
    """Verify optional P3 heat-limited light dimming, PPFD freeze, DLI awareness, and P1/P0 precedence."""
    from custom_components.kraut_control.engine import LightIntensityMode

    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
    )

    # 1) Default OFF (heat_limited_light_max_cut_pct = 0.0): light stays at 100% below 31 °C
    off_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
        )
    )
    off_light = next(c for c in off_res.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert off_light.level_pct == 100.0
    assert off_res.counters.climate_loop.heat_limited_light_cut_pct == 0.0

    # 2) Opt-in 12% cap with PPFD_TARGET mode: ramps cut by 2%/tick up to 12%, freezes PPFD loop
    cfg = ControllerConfig(
        light_intensity_mode=LightIntensityMode.PPFD_TARGET,
        heat_limited_light_max_cut_pct=12.0,
        nominal_ppfd_umol=1000.0,
    )
    counters = PersistentCounters(
        ppfd_target_dim_pct=90.0,
        last_tick_utc=now - timedelta(minutes=1),
    )
    res_step1 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0, ppfd_umol=500.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=counters,
            config=cfg,
        )
    )
    light_s1 = next(c for c in res_step1.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert res_step1.counters.climate_loop.heat_limited_light_cut_pct == 2.0
    assert light_s1.reason_key == "heat_limited_light_dimming"
    assert light_s1.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # Next tick with active cut freezes ppfd_target_dim_pct despite low measured PPFD (500 umol)
    frozen_ppfd = res_step1.counters.ppfd_target_dim_pct
    res_step2 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=1),
            local_time=time(12, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0, ppfd_umol=500.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=res_step1.counters,
            config=cfg,
        )
    )
    assert res_step2.counters.ppfd_target_dim_pct == frozen_ppfd
    assert res_step2.counters.climate_loop.heat_limited_light_cut_pct == 4.0

    # 3) Deadband hold (0 < temp_err < 0.8 °C) keeps cut steady; in-band (temp_err <= 0) ramps down
    res_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=2),
            local_time=time(12, 2),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.4, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.0, 50.0),
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    assert res_hold.counters.climate_loop.heat_limited_light_cut_pct == 4.0

    res_recover = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=3),
            local_time=time(12, 3),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
            actuators=acts,
            counters=res_hold.counters,
            config=cfg,
        )
    )
    assert res_recover.counters.climate_loop.heat_limited_light_cut_pct == 2.0

    # 4) P1 thermal dimming (> 31 °C) still owns the light and freezes P3 cut
    res_p1 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=4),
            local_time=time(12, 4),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 34.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 30.0, 50.0),
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    light_p1 = next(c for c in res_p1.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert light_p1.reason_key == "thermal_light_dimming"
    assert res_p1.counters.climate_loop.heat_limited_light_cut_pct == 4.0

    # 5) Respects min_dim_percent floor and resets on dark period / P0 thermal cutoff
    res_floor = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=5),
            local_time=time(12, 5),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(
                climate_loop=ClimateLoopState(heat_limited_light_cut_pct=10.0)
            ),
            config=ControllerConfig(
                min_dim_percent=15.0,
                max_light_intensity_pct=15.0,
                heat_limited_light_max_cut_pct=12.0,
            ),
        )
    )
    light_fl = next(c for c in res_floor.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert light_fl.level_pct == 15.0

    res_dark = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 22, 0, tzinfo=UTC),
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            actuators=acts,
            counters=res_step2.counters,
            config=cfg,
        )
    )
    assert res_dark.counters.climate_loop.heat_limited_light_cut_pct == 0.0


def test_cg16_circulation_heat_boost_and_drying_lock() -> None:
    """Verify canopy circulation boosts on heat spikes while keeping Drying anti-case-hardening lock."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    now = datetime(2026, 6, 15, 23, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
        ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
    )
    quiet_cfg = ControllerConfig(
        quiet_hours_enabled=True,
        quiet_hours_start=time(22, 0),
        quiet_hours_end=time(7, 0),
        quiet_max_circulation_pct=40.0,
        max_circulation_pct=80.0,
    )

    # 1) P3 exhausted cooling authority boosts circulation to quiet cap (40%)
    p3_heat = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 45.0),
            actuators=acts,
            config=quiet_cfg,
        )
    )
    circ_p3 = next(c for c in p3_heat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_p3.level_pct == 40.0
    assert circ_p3.reason_key == "heat_spike_canopy_boost"
    assert circ_p3.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # 2) P1 high_temp_override (> 31 °C) lifts quiet cap to full max_circulation_pct (80%)
    p1_heat = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 33.0, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 28.0, 45.0),
            actuators=acts,
            config=quiet_cfg,
        )
    )
    circ_p1 = next(c for c in p1_heat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_p1.level_pct == 80.0
    assert circ_p1.reason_key == "heat_spike_canopy_boost"
    assert circ_p1.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) Drying keeps gentle anti-case-hardening lock even during a warm spike
    dry_heat = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.5, 55.0),
            actuators=acts,
        )
    )
    circ_dry = next(c for c in dry_heat.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert circ_dry.reason_key == "drying_gentle_anti_case_hardening"
    assert circ_dry.level_pct == 25.0


def test_cg17_warm_lung_room_passive_heating_and_heater_staging() -> None:
    """Verify warm Lung-Room intake passively heats a cold tent and stages the tent heater."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # night 20-21 °C
    now = datetime(2026, 6, 15, 22, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )

    # 1) Tent 19.0 °C (err -1.0 °C), warm room 22.5 °C (>= 20.0 + 0.5): passive exhaust heats &
    #    defers tent heater, reporting HEATING (passive_exhaust_heating) with 0 unmet heating!
    passive_warm = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 42.0),
            actuators=acts,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    pw_cmds = {c.role: c for c in passive_warm.commands}
    assert pw_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_heating"
    assert (pw_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert pw_cmds[ActuatorRole.HEATER].turn_on is False
    assert passive_warm.status is ControllerStatus.HEATING
    assert passive_warm.reason_key == "passive_exhaust_heating"
    assert passive_warm.counters.unmet_demand.unmet_heating_hours == 0.0

    # 2) Larger deficit (-2.0 °C <= -1.5 °C) engages tent heater alongside passive exhaust heating
    deep_cold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 42.0),
            actuators=acts,
        )
    )
    dc_cmds = {c.role: c for c in deep_cold.commands}
    assert dc_cmds[ActuatorRole.HEATER].turn_on is True
    assert (dc_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0

    # 3) Warm WET room while tent already needs drying (58% RH > 55%): do NOT pull wet air in
    warm_wet = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(22, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 65.0),
            actuators=acts,
        )
    )
    ww_cmds = {c.role: c for c in warm_wet.commands}
    assert ww_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "passive_exhaust_heating"
    assert ww_cmds[ActuatorRole.HEATER].turn_on is True


def test_cg23_in_band_vpd_temperature_headroom_shift() -> None:
    """Verify mild in-band VPD deviations steer temperature headroom before moving moisture."""
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER
    )  # day 22-24 °C, VPD 1.3-1.6, RH 42-48
    early_veg = resolve_effective_targets(
        GrowthPhase.EARLY_VEG
    )  # day 24.5-25.5 °C, VPD 0.8-1.0, RH 60-65
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
    )

    # 1) Low VPD in cooler part of band (22.1 °C, 47.5% RH <= 48% -> Leaf VPD ~1.16 kPa, err -0.14):
    #    exhaust holds low, dehumidifier deferred, heater warms gently inside band!
    low_vpd = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.1, 47.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=acts,
        )
    )
    lv_cmds = {c.role: c for c in low_vpd.commands}
    assert lv_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "retain_heat_or_moisture"
    assert lv_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is False
    assert lv_cmds[ActuatorRole.HEATER].turn_on is True
    assert lv_cmds[ActuatorRole.HEATER].reason_key == "vpd_thermal_headroom_heating"

    # 2) High VPD in warmer part of band (25.4 °C, 60.0% RH >= 60% -> Leaf VPD ~1.02 kPa, err +0.02)
    #    with cool moist intake (21 °C, 75% RH): exhaust gently cools & humidifier deferred!
    high_vpd = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=early_veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.4, 60.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.0, 75.0),
            actuators=acts,
        )
    )
    hv_cmds = {c.role: c for c in high_vpd.commands}
    assert hv_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "vpd_thermal_headroom_cooling"
    assert (hv_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0
    assert hv_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert hv_cmds[ActuatorRole.HEATER].turn_on is False


def test_idea25_limit_info_exhaust_circulation_light_and_relevance_hysteresis() -> None:
    """Verify LimitInfo across exhaust, circulation, light, KWL, 10-min hysteresis & counters (#25)."""
    from custom_components.kraut_control.engine import (
        LightIntensityMode,
        LungRoomAssistContext,
        LungRoomDemand,
        SharedLungRoomTargets,
        arbitrate_lung_room,
        reconcile_lung_room_assist,
    )

    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 23-26, RH 45-55, max 60
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 70.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 45.0),
        ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
    )

    # 1) P0 emergency thermal purge capped by max_exhaust_pct=60 -> safety_purge_capped & immediately relevant
    p0_capped = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
            actuators=acts,
            config=ControllerConfig(max_exhaust_pct=60.0, max_circulation_pct=55.0),
        )
    )
    p0_exh = next(c for c in p0_capped.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert p0_exh.limit is not None
    assert p0_exh.limit.kind == "user_max"
    assert p0_exh.limit.unconstrained_pct == 100.0
    assert p0_exh.limit.applied_pct == 60.0
    assert p0_exh.limit.safety_purge_capped is True
    p0_lim = next(s for s in p0_capped.limited_actuators if s.role is ActuatorRole.EXHAUST_FAN)
    assert p0_lim.relevant is True
    assert p0_lim.safety_purge_capped is True
    # High-temp circulation boost also reports user_max (not safety_purge_capped)
    p0_circ = next(c for c in p0_capped.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert p0_circ.limit is not None
    assert p0_circ.limit.kind == "user_max"
    assert p0_circ.limit.safety_purge_capped is False

    # 2) P1 mold_guard_purge capped by max_exhaust_pct=65 -> safety_purge_capped=True
    p1_mold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 62.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=acts,
            config=ControllerConfig(max_exhaust_pct=65.0, max_circulation_pct=60.0),
        )
    )
    mold_exh = next(c for c in p1_mold.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert mold_exh.limit is not None
    assert mold_exh.limit.safety_purge_capped is True
    assert mold_exh.limit.applied_pct == 65.0
    mold_circ = next(c for c in p1_mold.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert mold_circ.limit is not None and mold_circ.limit.kind == "user_max"

    # 3) P1 missing_temp_failsafe capped by max_exhaust_pct=40 -> user_max (non-purge)
    missing_t = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, 50.0),
            actuators=acts,
            config=ControllerConfig(max_exhaust_pct=40.0),
        )
    )
    mt_exh = next(c for c in missing_t.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert mt_exh.limit is not None and mt_exh.limit.kind == "user_max"

    # 4) P2 pre_dark_purge capped by quiet_hours (and without quiet by user_max)
    p2_quiet = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,  # 12h on from 06:00 -> off at 18:00
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 52.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=acts,
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(17, 0),
                quiet_hours_end=time(23, 0),
                quiet_max_fan_pct=40.0,
            ),
        )
    )
    p2q_exh = next(c for c in p2_quiet.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert p2q_exh.reason_key == "pre_dark_purge"
    assert p2q_exh.limit is not None and p2q_exh.limit.kind == "quiet_hours"

    p2_max = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 52.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=acts,
            config=ControllerConfig(max_exhaust_pct=45.0),
        )
    )
    p2m_exh = next(c for c in p2_max.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert p2m_exh.limit is not None and p2m_exh.limit.kind == "user_max"

    # 5) P3 retain_heat_or_moisture -> user_min; optimal -> no limit
    cold_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 45.0),
            actuators=acts,
            config=ControllerConfig(min_exhaust_pct=25.0),
        )
    )
    cold_exh = next(c for c in cold_res.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert cold_exh.limit is not None
    assert cold_exh.limit.kind == "user_min"
    assert cold_exh.limit.unconstrained_pct == 0.0
    assert cold_exh.limit.applied_pct == 25.0

    # 6) 10-min relevance filter + decay hysteresis + user_capped_*_hours accumulation
    #    Use EARLY_VEG (target 24.5-25.5 °C, RH 60-65%, max 68%) with pre-saturated exhaust so
    #    28.5 °C / 63% RH triggers P3 exhaust cooling + P3 circulation heat_boost under quiet hours.
    veg_targets = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    quiet_cfg = ControllerConfig(
        quiet_hours_enabled=True,
        quiet_hours_start=time(0, 0),
        quiet_hours_end=time(23, 59),
        quiet_max_fan_pct=45.0,
        quiet_max_circulation_pct=35.0,
        max_circulation_pct=80.0,
    )
    counters = PersistentCounters(
        last_tick_utc=now, climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0)
    )
    # 5 min out of band -> NOT relevant yet
    t1 = now + timedelta(minutes=5)
    r1 = evaluate_tick(
        TickSnapshot(
            now_utc=t1,
            local_time=time(12, 5),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.5, 66.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 65.0),
            actuators=acts,
            counters=counters,
            config=quiet_cfg,
        )
    )
    r1_exh_lim = next(s for s in r1.limited_actuators if s.role is ActuatorRole.EXHAUST_FAN)
    assert r1_exh_lim.kind == "quiet_hours"
    assert r1_exh_lim.relevant is False
    assert r1.counters.unmet_demand.user_capped_exhaust_hours > 0.0
    assert r1.counters.unmet_demand.user_capped_circulation_hours > 0.0

    # Another 5 min out of band (total 10 min) -> becomes relevant!
    t2 = t1 + timedelta(minutes=5)
    r2 = evaluate_tick(
        TickSnapshot(
            now_utc=t2,
            local_time=time(12, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.5, 66.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 65.0),
            actuators=acts,
            counters=r1.counters,
            config=quiet_cfg,
        )
    )
    r2_exh_lim = next(s for s in r2.limited_actuators if s.role is ActuatorRole.EXHAUST_FAN)
    assert r2_exh_lim.relevant is True
    r2_circ_lim = next(s for s in r2.limited_actuators if s.role is ActuatorRole.CIRCULATION_FAN)
    assert r2_circ_lim.kind == "quiet_hours"
    assert r2_circ_lim.relevant is True

    # 7) Drying circulation cap (drying_cap & quiet_hours during drying)
    dry_cap_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.0, 64.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 45.0),
            actuators=acts,
            config=ControllerConfig(max_circulation_pct=75.0, drying_circulation_pct=25.0),
        )
    )
    dc_circ = next(c for c in dry_cap_res.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert dc_circ.limit is not None and dc_circ.limit.kind == "drying_cap"

    dry_quiet_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 50.0),
            actuators=acts,
            config=ControllerConfig(
                max_circulation_pct=75.0,
                drying_circulation_pct=30.0,
                quiet_hours_enabled=True,
                quiet_hours_start=time(0, 0),
                quiet_hours_end=time(23, 59),
                quiet_max_circulation_pct=15.0,
            ),
        )
    )
    dq_circ = next(c for c in dry_quiet_res.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert dq_circ.limit is not None and dq_circ.limit.kind == "quiet_hours"

    # 8) Grow light: PPFD_TARGET light_max / light_min_dim, PHASE_PRESET non-relevant,
    #    MANUAL_PERCENT without PPFD -> no limit; thermal & heat_limited dimming -> limit=None
    ppfd_low = evaluate_tick(
        TickSnapshot(
            now_utc=t2,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0, ppfd_umol=500.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=t1,
                ppfd_target_dim_pct=70.0,
                limit_binding_seconds=(("grow_light", 400.0),),
            ),
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PPFD_TARGET,
                max_light_intensity_pct=70.0,
            ),
        )
    )
    pl_cmd = next(c for c in ppfd_low.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert pl_cmd.limit is not None and pl_cmd.limit.kind == "light_max"
    pl_sum = next(s for s in ppfd_low.limited_actuators if s.role is ActuatorRole.GROW_LIGHT)
    assert pl_sum.relevant is True
    assert ppfd_low.counters.unmet_demand.user_capped_light_hours > 0.0

    ppfd_high = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0, ppfd_umol=1400.0),
            actuators=acts,
            counters=PersistentCounters(ppfd_target_dim_pct=15.0),
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PPFD_TARGET,
                min_dim_percent=15.0,
            ),
        )
    )
    ph_cmd = next(c for c in ppfd_high.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert ph_cmd.limit is not None and ph_cmd.limit.kind == "light_min_dim"

    # Manual 80% without PPFD sensor -> NO limit (zero alarm fatigue)
    manual_no_ppfd = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            actuators=acts,
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.MANUAL_PERCENT,
                max_light_intensity_pct=80.0,
            ),
        )
    )
    assert (
        next(c for c in manual_no_ppfd.commands if c.role is ActuatorRole.GROW_LIGHT).limit is None
    )

    # PHASE_PRESET capped by max_light_intensity_pct without PPFD -> row limit set, relevant=False
    preset_capped = evaluate_tick(
        TickSnapshot(
            now_utc=t2,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=t1,
                limit_binding_seconds=(("grow_light", 600.0),),
            ),
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PHASE_PRESET,
                max_light_intensity_pct=70.0,
            ),
        )
    )
    pc_cmd = next(c for c in preset_capped.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert pc_cmd.limit is not None and pc_cmd.limit.kind == "light_max"
    # Decay hysteresis: 600 - 2*300 = 0 -> relevant drops to False once decayed past 50%
    pc_sum = next(s for s in preset_capped.limited_actuators if s.role is ActuatorRole.GROW_LIGHT)
    assert pc_sum.relevant is False

    # Sunrise ramp floored by min_dim_percent -> light_min_dim
    ramp_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            actuators=acts,
            config=ControllerConfig(min_dim_percent=20.0, sunrise_ramp_minutes=20.0),
        )
    )
    ramp_cmd = next(c for c in ramp_res.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert ramp_cmd.limit is not None and ramp_cmd.limit.kind == "light_min_dim"

    # P3 heat_limited_light_dimming clears any light limit so it isn't misreported as user cap
    heat_cut_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0, ppfd_umol=500.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.MANUAL_PERCENT,
                max_light_intensity_pct=80.0,
                heat_limited_light_max_cut_pct=15.0,
            ),
        )
    )
    hc_cmd = next(c for c in heat_cut_res.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert hc_cmd.reason_key == "heat_limited_light_dimming"
    assert hc_cmd.limit is None

    # 9) Lung-Room KWL quiet_hours & lung_room_cap + reconcile_lung_room_assist merge
    lung_snap = TickSnapshot(
        now_utc=t2,
        local_time=time(23, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 28.5, 45.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 16.0, 45.0),
        actuators=acts,
        counters=PersistentCounters(
            last_tick_utc=t1,
            limit_binding_seconds=(("room_ventilation", 400.0),),
        ),
        config=ControllerConfig(
            max_room_ventilation_pct=75.0,
            lung_room_quiet_hours_enabled=True,
            lung_room_quiet_hours_start=time(22, 0),
            lung_room_quiet_hours_end=time(7, 0),
            lung_room_quiet_max_ventilation_pct=25.0,
        ),
    )
    lung_tick = evaluate_tick(lung_snap, growbox_id="tent_1")
    assert lung_tick.lung_room_demand is not None
    room_targets = SharedLungRoomTargets(ventilation_id="fan.kwl")
    arb_quiet = arbitrate_lung_room([lung_tick.lung_room_demand], room_targets)
    kwl_cmd = next(c for c in arb_quiet.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert kwl_cmd.limit is not None and kwl_cmd.limit.kind == "quiet_hours"
    reconciled = reconcile_lung_room_assist(
        lung_tick,
        snapshot=lung_snap,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_quiet),
    )
    room_lim = next(
        s for s in reconciled.limited_actuators if s.role is ActuatorRole.ROOM_VENTILATION
    )
    assert room_lim.kind == "quiet_hours"
    assert room_lim.relevant is True
    assert reconciled.counters.unmet_demand.user_capped_lung_ventilation_hours > 0.0

    # Without quiet hours, max_room_ventilation_pct=75 caps KWL boost -> lung_room_cap
    lung_no_quiet_demand = replace(lung_tick.lung_room_demand, quiet_hours_active=False)
    arb_cap = arbitrate_lung_room([lung_no_quiet_demand], room_targets)
    kwl_cap_cmd = next(c for c in arb_cap.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert kwl_cap_cmd.limit is not None and kwl_cap_cmd.limit.kind == "lung_room_cap"
    assert kwl_cap_cmd.limit.unconstrained_pct == 100.0
    assert kwl_cap_cmd.limit.applied_pct == 75.0

    # Humidification throttle floored by min_room_ventilation_pct=20 -> lung_room_cap
    throttle_demand = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        throttle_ventilation=True,
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=75.0,
    )
    arb_thr = arbitrate_lung_room(
        [throttle_demand],
        SharedLungRoomTargets(ventilation_id="fan.kwl", humidifier_id="humidifier.room"),
    )
    thr_cmd = next(c for c in arb_thr.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert thr_cmd.limit is not None and thr_cmd.limit.kind == "lung_room_cap"
    assert thr_cmd.limit.unconstrained_pct == 0.0
    assert thr_cmd.limit.applied_pct == 20.0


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


def test_default_sunrise_ramp_uses_learned_lamp_warmup_horizon() -> None:
    """Default 20-min sunrise ramp projects learned lamp_warmup_rise_c across the 30-45 min window."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 6, 32, tzinfo=UTC)  # +32 min past 06:00 lights-on
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )
    default_cfg = ControllerConfig()  # sunrise_ramp_minutes=20.0 -> initial hold=30.0 min

    # At +32 min with strong learned lamp warmup (4.5 °C), remaining rise = 4.5*(13/45) = 1.3 °C.
    # Tent 22.9 + 1.3 = 24.2 >= day.low (24.0) -> heater stays suppressed!
    strong_lamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 32),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.9, 50.0),
            config=default_cfg,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=4.5),
        )
    )
    assert next(c for c in strong_lamp.commands if c.role is ActuatorRole.HEATER).turn_on is False

    # Same instant with weak learned lamp warmup (0.5 °C) -> 22.9 + 0.14 < 24.0 -> heater engages!
    weak_lamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 32),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.9, 50.0),
            config=default_cfg,
            actuators=acts,
            counters=PersistentCounters(lamp_warmup_rise_c=0.5),
        )
    )
    assert next(c for c in weak_lamp.commands if c.role is ActuatorRole.HEATER).turn_on is True


def test_vpd_headroom_drying_no_deadlock_and_heater_hysteresis() -> None:
    """DRYING without heat source never deadlocks drying; VPD headroom heater uses release hysteresis."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # 1) DRYING (18-20 °C, RH 55-60%, VPD 0.75-1.05, lock_light_off=True) with NO heater and cooler room:
    #    18.2 °C / 59.5% RH -> Leaf VPD ~0.84 kPa? Use 18.2 °C / 60.0% RH? Check VPD:
    #    At 18.0 °C / 60.0% RH: es=2.064, ea=1.238, air_vpd=0.826 -> in-band.
    #    Use custom low VPD: at 18.1 °C, leaf_temp_c=16.8 °C, RH=59.5% -> VPD < 0.75 while RH <= 60%!
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    drying_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )
    res_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.1, 59.5, leaf_temperature_c=16.8),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 17.5, 40.0),
            actuators=drying_acts,
        )
    )
    dry_cmds = {c.role: c for c in res_dry.commands}
    assert dry_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "retain_heat_or_moisture"
    assert (dry_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 25.0

    # 2) VPD headroom heater engages below high - 0.35 (23.65 °C), holds ON at 23.80 °C (between
    #    high - 0.35 and high - 0.15) while heater_latched=True, and releases OFF at 23.85 °C.
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER
    )  # day 22-24 °C, RH 42-48, VPD 1.3-1.6
    heat_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, True),
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
    )
    # 23.80 °C / 47.8% RH with leaf_temp 22.0 °C -> VPD ~1.22 < 1.30 (vpd_err < 0)
    unlatched_mid = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.80, 47.8, leaf_temperature_c=22.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=False)),
        )
    )
    assert next(c for c in unlatched_mid.commands if c.role is ActuatorRole.HEATER).turn_on is False

    latched_hold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.80, 47.8, leaf_temperature_c=22.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=True)),
        )
    )
    latched_heater = next(c for c in latched_hold.commands if c.role is ActuatorRole.HEATER)
    assert latched_heater.turn_on is True
    assert latched_heater.reason_key == "vpd_thermal_headroom_heating"
    assert latched_hold.counters.climate_loop.heater_latched is True

    latched_release = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late_flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.85, 47.8, leaf_temperature_c=22.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 42.0),
            actuators=heat_acts,
            counters=PersistentCounters(climate_loop=ClimateLoopState(heater_latched=True)),
        )
    )
    assert (
        next(c for c in latched_release.commands if c.role is ActuatorRole.HEATER).turn_on is False
    )
    assert latched_release.counters.climate_loop.heater_latched is False


def test_heat_limited_light_cut_dt_scaling_and_tending_inspection_freeze() -> None:
    """P3 heat-limited light cut scales with dt_seconds and freezes across tending and inspection."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
    )
    cfg = ControllerConfig(heat_limited_light_max_cut_pct=15.0)

    # Fast 3s event tick scales 2%/30s step proportionally -> +0.2% instead of +2.0%
    fast_tick = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=3),
                climate_loop=ClimateLoopState(heat_limited_light_cut_pct=4.0),
            ),
            config=cfg,
        )
    )
    assert fast_tick.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(4.2)

    # Zero-dt tick does not step
    zero_dt = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now, climate_loop=ClimateLoopState(heat_limited_light_cut_pct=4.2)
            ),
            config=cfg,
        )
    )
    assert zero_dt.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(4.2)

    # Inspection light dim freezes heat_limited_light_cut_pct instead of resetting to 0.0
    insp_res = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now, climate_loop=ClimateLoopState(heat_limited_light_cut_pct=8.0)
            ),
            config=cfg,
            inspection_light_until=now + timedelta(minutes=10),
        )
    )
    assert insp_res.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(8.0)

    # Maintenance tending pause freezes heat_limited_light_cut_pct, lung_cool_setpoint_offset_c,
    # and lung_cool_no_benefit instead of wiping them to defaults.
    tending_res = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now,
                saturation_active_seconds=(("room_assist:cooler", 900.0), ("cooler", 600.0)),
                climate_loop=ClimateLoopState(
                    heat_limited_light_cut_pct=8.0,
                    lung_cool_setpoint_offset_c=2.5,
                    lung_cool_no_benefit=True,
                ),
            ),
            config=cfg,
            maintenance_pause_until=now + timedelta(minutes=15),
        )
    )
    assert tending_res.status is ControllerStatus.PAUSED_MAINTENANCE
    assert tending_res.counters.climate_loop.heat_limited_light_cut_pct == pytest.approx(8.0)
    assert tending_res.counters.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(2.5)
    assert tending_res.counters.climate_loop.lung_cool_no_benefit is True
    assert dict(tending_res.counters.saturation_active_seconds) == {"room_assist:cooler": 900.0}


def test_advisor_mode_freezes_all_closed_loop_controller_state() -> None:
    """OperatingMode.ADVISOR preserves all closed-loop latches/integrators while updating telemetry."""
    from custom_components.kraut_control.engine import LightIntensityMode

    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    now = datetime(2026, 6, 15, 12, 5, tzinfo=UTC)
    seed_counters = PersistentCounters(
        last_tick_utc=now - timedelta(minutes=5),
        ppfd_target_dim_pct=82.0,
        saturation_active_seconds=(("dehumidifier", 300.0),),
        climate_loop=ClimateLoopState(
            pi_integral_error=12.5,
            exhaust_saturated_seconds=90.0,
            cooler_latched=True,
            heater_latched=False,
            dehumidifier_latched=True,
            humidifier_latched=False,
            lung_cool_assist_latched=True,
            lung_dehum_assist_latched=True,
            lung_cool_setpoint_offset_c=1.75,
            room_to_tent_gain=0.64,
            lung_cool_baseline_room_temp_c=21.5,
            lung_cool_baseline_tent_temp_c=26.8,
            lung_cool_no_benefit=True,
            heat_limited_light_cut_pct=6.0,
        ),
    )
    res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 5),
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 62.0, ppfd_umol=500.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 58.0),
            actuators=(
                ActuatorStateSnapshot(
                    "light.led", ActuatorRole.GROW_LIGHT, True, 80.0, power_w=240.0
                ),
                ActuatorStateSnapshot(
                    "fan.exh", ActuatorRole.EXHAUST_FAN, True, 50.0, power_w=30.0
                ),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
            counters=seed_counters,
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PPFD_TARGET,
                heat_limited_light_max_cut_pct=15.0,
                nominal_ppfd_umol=1000.0,
            ),
        )
    )
    assert res.status is ControllerStatus.ADVISOR_OBSERVING
    c = res.counters
    assert c.climate_loop.pi_integral_error == pytest.approx(12.5)
    assert c.climate_loop.exhaust_saturated_seconds == pytest.approx(90.0)
    assert c.climate_loop.cooler_latched is True
    assert c.climate_loop.heater_latched is False
    assert c.climate_loop.dehumidifier_latched is True
    assert c.climate_loop.humidifier_latched is False
    assert c.climate_loop.lung_cool_assist_latched is True
    assert c.climate_loop.lung_dehum_assist_latched is True
    assert c.climate_loop.lung_cool_setpoint_offset_c == pytest.approx(1.75)
    assert c.climate_loop.room_to_tent_gain == pytest.approx(0.64)
    assert c.climate_loop.lung_cool_baseline_room_temp_c == pytest.approx(21.5)
    assert c.climate_loop.lung_cool_baseline_tent_temp_c == pytest.approx(26.8)
    assert c.climate_loop.lung_cool_no_benefit is True
    assert c.climate_loop.heat_limited_light_cut_pct == pytest.approx(6.0)
    assert c.ppfd_target_dim_pct == pytest.approx(82.0)
    assert c.saturation_active_seconds == (("dehumidifier", 300.0),)
    assert c.role_load == ()
    # Observational telemetry still advances normally
    assert c.accumulated_dli_mol_m2_d > 0.0
    assert c.energy.energy_kwh_current_run > 0.0
    assert c.unmet_demand.observed_hours > 0.0


def test_exhaust_saturation_hysteresis_decay_and_pre_dark_purge_cold_margin() -> None:
    """Exhaust saturation holds in [90%, 95%) and decays linearly below 90%; pre-dark purge uses 0.3 °C margin."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    acts = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 95.0),)

    # 1) Exhaust desired ~92% (between 90% and 95% of 100% cap): temp_err=0.5 -> P=8, min=25, I*2=59 -> 92%
    #    Saturation timer must HOLD at 180.0 s (and stay saturated) instead of resetting to 0.0!
    hold_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 48.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(
                    pi_integral_error=29.0, exhaust_saturated_seconds=180.0
                ),
            ),
        )
    )
    hold_exh = next(c for c in hold_res.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert 90.0 <= (hold_exh.level_pct or 0.0) < 95.0
    assert hold_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(180.0)
    assert hold_res.lung_room_demand is not None
    assert hold_res.lung_room_demand.request_cool is True

    # Below 90% cap (~60%): decays linearly by dt_seconds (180 - 30 = 150 s)
    decay_res = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.5, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 48.0),
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(
                    pi_integral_error=10.0, exhaust_saturated_seconds=180.0
                ),
            ),
        )
    )
    decay_exh = next(c for c in decay_res.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert (decay_exh.level_pct or 0.0) < 90.0
    assert decay_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(150.0)

    # 2) Pre-dark purge cold hysteresis: Late Flower day_temp_c.low = 22.0 °C.
    #    At 21.8 °C (within 0.3 °C margin), purge remains active; at 21.6 °C (< 21.7 °C), purge aborts!
    late = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    purge_acts = (
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
    )
    within_margin = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 17, 50, tzinfo=UTC),
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.8, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 35.0),
            actuators=purge_acts,
        )
    )
    wm_cmds = {c.role: c for c in within_margin.commands}
    assert wm_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "pre_dark_purge"
    assert wm_cmds[ActuatorRole.HEATER].turn_on is False

    below_margin = evaluate_tick(
        TickSnapshot(
            now_utc=datetime(2026, 6, 15, 17, 50, tzinfo=UTC),
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=late,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.6, 45.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 35.0),
            actuators=purge_acts,
        )
    )
    bm_cmds = {c.role: c for c in below_margin.commands}
    assert bm_cmds[ActuatorRole.EXHAUST_FAN].reason_key != "pre_dark_purge"
    assert bm_cmds[ActuatorRole.HEATER].turn_on is True


def test_advance_hysteresis_timer_accumulate_cap_decay_and_non_finite_dt() -> None:
    """Verify shared hysteresis timer accumulation, capping, decay rates, and non-finite guards."""
    import math

    from custom_components.kraut_control.engine.timers import advance_hysteresis_timer

    # Accumulate without cap vs with cap
    assert advance_hysteresis_timer(0.0, active=True, dt_seconds=30.0, threshold_seconds=60.0) == (
        30.0,
        False,
    )
    assert advance_hysteresis_timer(50.0, active=True, dt_seconds=30.0, threshold_seconds=60.0) == (
        80.0,
        True,
    )
    assert advance_hysteresis_timer(
        50.0, active=True, dt_seconds=30.0, threshold_seconds=60.0, cap_seconds=60.0
    ) == (60.0, True)

    # Asymmetric decay (default 2x and custom 1x)
    assert advance_hysteresis_timer(
        50.0, active=False, dt_seconds=10.0, threshold_seconds=60.0
    ) == (30.0, False)
    assert advance_hysteresis_timer(
        10.0, active=False, dt_seconds=10.0, threshold_seconds=60.0
    ) == (0.0, False)
    assert advance_hysteresis_timer(
        50.0, active=False, dt_seconds=10.0, threshold_seconds=60.0, decay_rate=1.0
    ) == (40.0, False)

    # Non-positive / non-finite dt holds clamped prev_seconds
    assert advance_hysteresis_timer(60.0, active=False, dt_seconds=0.0, threshold_seconds=60.0) == (
        60.0,
        True,
    )
    assert advance_hysteresis_timer(
        45.0, active=True, dt_seconds=-10.0, threshold_seconds=60.0
    ) == (45.0, False)
    assert advance_hysteresis_timer(
        45.0, active=True, dt_seconds=math.nan, threshold_seconds=60.0
    ) == (45.0, False)
    assert advance_hysteresis_timer(-5.0, active=True, dt_seconds=0.0, threshold_seconds=60.0) == (
        0.0,
        False,
    )
    assert advance_hysteresis_timer(
        math.nan, active=False, dt_seconds=10.0, threshold_seconds=60.0
    ) == (0.0, False)
    assert advance_hysteresis_timer(
        40.0, active=False, dt_seconds=10.0, threshold_seconds=60.0, decay_rate=-1.0
    ) == (40.0, False)


def test_drying_equilibrium_intervention_linear_decay_catches_periodic_cycling() -> None:
    """Periodic 10 min ON / 5 min OFF dehumidifier cycling must accumulate and reset equilibrium."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    dehum_on = (ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, is_on=True),)
    dehum_off = (ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, is_on=False),)

    # 10 min ON (Advisor mode reads actual is_on state directly for active moisture intervention).
    c1_on = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
            actuators=dehum_on,
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                last_tick_utc=now - timedelta(minutes=10),
            ),
        )
    )
    assert c1_on.counters.drying_equilibrium_hours == pytest.approx(10.0)
    assert c1_on.counters.drying_intervention_seconds == pytest.approx(600.0)

    # 5 min OFF in holding band (60% RH): decays linearly by 300s (600 -> 300), never hard-resets.
    t2 = now + timedelta(minutes=5)
    c1_off = evaluate_tick(
        TickSnapshot(
            now_utc=t2,
            local_time=time(12, 5),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
            actuators=dehum_off,
            counters=c1_on.counters,
        )
    )
    assert c1_off.counters.drying_intervention_seconds == pytest.approx(300.0)
    assert c1_off.counters.drying_equilibrium_hours > 10.0

    # 1 min in waiting_rh (< 55% RH): also decays linearly (300 -> 240) without advancing hours.
    t3 = t2 + timedelta(minutes=1)
    c_wait = evaluate_tick(
        TickSnapshot(
            now_utc=t3,
            local_time=time(12, 6),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 52.0),
            actuators=dehum_off,
            counters=c1_off.counters,
        )
    )
    assert c_wait.counters.drying_intervention_seconds == pytest.approx(240.0)
    assert c_wait.counters.drying_equilibrium_hours == pytest.approx(
        c1_off.counters.drying_equilibrium_hours
    )

    # Next 10 min ON (240 + 600 = 840 < 900) followed by 2 min ON (960 >= 900) resets both counters.
    t4 = t3 + timedelta(minutes=10)
    c2_on = evaluate_tick(
        TickSnapshot(
            now_utc=t4,
            local_time=time(12, 16),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
            actuators=dehum_on,
            counters=c_wait.counters,
        )
    )
    assert c2_on.counters.drying_intervention_seconds == pytest.approx(840.0)
    assert c2_on.counters.drying_equilibrium_hours > 10.0

    t5 = t4 + timedelta(minutes=2)
    c2_reset = evaluate_tick(
        TickSnapshot(
            now_utc=t5,
            local_time=time(12, 18),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
            actuators=dehum_on,
            counters=c2_on.counters,
        )
    )
    assert c2_reset.counters.drying_equilibrium_hours == 0.0
    assert c2_reset.counters.drying_intervention_seconds == 0.0

    # A full 15+ min calm period decays intervention seconds cleanly back to 0.0.
    calm_start = PersistentCounters(
        drying_equilibrium_hours=5.0,
        drying_intervention_seconds=700.0,
        last_tick_utc=now,
    )
    calm_mid = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=10),
            local_time=time(12, 10),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
            actuators=dehum_off,
            counters=calm_start,
        )
    )
    assert calm_mid.counters.drying_intervention_seconds == pytest.approx(100.0)
    calm_done = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=15),
            local_time=time(12, 15),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.5, 60.0),
            actuators=dehum_off,
            counters=calm_mid.counters,
        )
    )
    assert calm_done.counters.drying_intervention_seconds == 0.0


def test_limit_binding_timer_soft_decays_on_brief_unbinding_dropout() -> None:
    """Brief 1-tick limit unbinding must decay at 2x speed instead of hard-resetting 590s -> 0s."""
    from custom_components.kraut_control.engine import ActuatorCommand, LimitInfo
    from custom_components.kraut_control.engine.counters import evaluate_limited_actuators

    managed = frozenset({ActuatorRole.EXHAUST_FAN.value})

    # 1-tick dropout (no limit on exhaust_fan): decays 590 - 2*30 = 530s instead of 0s.
    summaries_drop, timers_drop = evaluate_limited_actuators(
        (
            ActuatorCommand(
                actuator_id="fan.exh",
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=True,
                level_pct=50.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="passive_exhaust_cooling",
                limit=None,
            ),
        ),
        prev_binding_seconds=(("exhaust_fan", 590.0),),
        out_of_band_by_role={"exhaust_fan": False},
        dt_seconds=30.0,
        managed_roles=managed,
    )
    assert summaries_drop == ()
    assert timers_drop == (("exhaust_fan", 530.0),)

    # Next tick binds again out-of-band: resumes from 530s and reaches 600s relevance.
    summaries_resume, timers_resume = evaluate_limited_actuators(
        (
            ActuatorCommand(
                actuator_id="fan.exh",
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=True,
                level_pct=60.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="passive_exhaust_cooling",
                limit=LimitInfo("user_max", 85.0, 60.0),
            ),
        ),
        prev_binding_seconds=timers_drop,
        out_of_band_by_role={"exhaust_fan": True},
        dt_seconds=70.0,
        managed_roles=managed,
    )
    assert timers_resume == (("exhaust_fan", 600.0),)
    assert len(summaries_resume) == 1
    assert summaries_resume[0].relevant is True

    # Sustained unbinding decays cleanly to 0 and drops the key.
    _, timers_cleared = evaluate_limited_actuators(
        (),
        prev_binding_seconds=timers_resume,
        out_of_band_by_role={},
        dt_seconds=300.0,
        managed_roles=managed,
    )
    assert timers_cleared == ()


def test_stability_score_ema_is_time_constant_across_tick_cadences() -> None:
    """Continuous-time EMA must match 0.1 weight at 30s, hold at dt<=0, and scale with dt."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    # 27.0 °C / 50% RH is consistently out of band so instant_score < 100.
    env = ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 50.0)

    # dt == 0.0 holds prev.stability_score_ema unchanged.
    zero_dt = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=env,
            counters=PersistentCounters(stability_score_ema=88.5, last_tick_utc=now),
        )
    )
    assert zero_dt.counters.stability_score_ema == 88.5

    # dt == 30.0 matches prev * 0.9 + instant * 0.1 identically.
    single_30s = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(seconds=30),
            local_time=time(12, 0, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=env,
            counters=PersistentCounters(stability_score_ema=100.0, last_tick_utc=now),
        )
    )
    assert single_30s.stability_breakdown is not None
    assert single_30s.stability_breakdown.instant_score is not None
    expected_30s = round(100.0 * 0.9 + single_30s.stability_breakdown.instant_score * 0.1, 2)
    assert single_30s.counters.stability_score_ema == expected_30s

    # Ten 3s wakeups over 30s converge to the same EMA as one 30s tick (within rounding).
    counters = PersistentCounters(stability_score_ema=100.0, last_tick_utc=now)
    for step in range(1, 11):
        ts = now + timedelta(seconds=step * 3)
        res = evaluate_tick(
            TickSnapshot(
                now_utc=ts,
                local_time=ts.time(),
                operating_mode=OperatingMode.AUTOPILOT,
                targets=flower,
                growbox=env,
                counters=counters,
            )
        )
        counters = res.counters
    assert counters.stability_score_ema == pytest.approx(expected_30s, abs=0.1)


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
