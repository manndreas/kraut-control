"""Deterministic tests for photoperiod, 5-tier controller, multi-tent arbiter, and simulator."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    CuringContainerSnapshot,
    GeneticsType,
    GrowthPhase,
    LightIntensityMode,
    LungRoomDemand,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    compute_light_schedule_decision,
    evaluate_light_and_dark_guards,
    evaluate_photoperiod_window,
    evaluate_tick,
    integrate_dli_step,
    is_time_in_window,
    resolve_effective_targets,
)
from tools.simulate_climate import main as sim_main
from tools.simulate_climate import run_simulation


def _full_actuators(now: datetime) -> tuple[ActuatorStateSnapshot, ...]:
    changed = now - timedelta(minutes=10)
    return (
        ActuatorStateSnapshot(
            "light.led", ActuatorRole.GROW_LIGHT, True, 100.0, 280.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0, 18.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=changed
        ),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed),
        ActuatorStateSnapshot("switch.co2", ActuatorRole.CO2_VALVE, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0, last_changed_at=changed
        ),
    )


def test_photoperiod_windows_ramps_thermal_protection_and_guards() -> None:
    """Verify overnight wrap, sunrise/sunset dead-zone ramps, thermal cutoff, and dark guards."""
    assert is_time_in_window(time(23, 0), time(22, 0), time(7, 0)) is True
    assert is_time_in_window(time(12, 0), time(22, 0), time(7, 0)) is False
    assert is_time_in_window(time(12, 0), time(8, 0), time(16, 0)) is True
    assert is_time_in_window(time(12, 0), time(8, 0), time(8, 0)) is True

    # 24/0 and locked-off edge cases
    win_24 = evaluate_photoperiod_window(time(3, 0), lights_on_time=time(6, 0), hours_on=24.0)
    assert win_24.is_lights_on is True
    win_off = evaluate_photoperiod_window(
        time(12, 0), lights_on_time=time(6, 0), hours_on=12.0, lock_light_off=True
    )
    assert win_off.is_lights_on is False

    # Sunrise midpoint (10 min into 20-min ramp with min_dim=10% -> 55%)
    win_sunrise = evaluate_photoperiod_window(time(6, 10), lights_on_time=time(6, 0), hours_on=12.0)
    dec_sunrise = compute_light_schedule_decision(
        win_sunrise, hours_on=12.0, min_dim_percent=10.0, sunrise_ramp_minutes=20.0
    )
    assert dec_sunrise.turn_on is True
    assert dec_sunrise.level_pct == pytest.approx(55.0)
    assert dec_sunrise.reason_key == "sunrise_ramp"

    # Sunset + pre-dark purge (10 min before lights-off at 18:00)
    win_sunset = evaluate_photoperiod_window(
        time(17, 50), lights_on_time=time(6, 0), hours_on=12.0, pre_dark_purge_minutes=20.0
    )
    assert win_sunset.in_pre_dark_purge is True
    dec_sunset = compute_light_schedule_decision(
        win_sunset, hours_on=12.0, min_dim_percent=10.0, sunset_ramp_minutes=20.0
    )
    assert dec_sunset.level_pct == pytest.approx(55.0)
    assert dec_sunset.reason_key == "sunset_ramp"

    # Thermal linear dimming at 37 °C (halfway between 31 and 43 °C -> 55%) & P0 shutoff at 43.5 °C
    win_midday = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=12.0)
    dec_dim = compute_light_schedule_decision(win_midday, hours_on=12.0, canopy_temp_c=37.0)
    assert dec_dim.thermal_dimming_active is True
    assert dec_dim.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert dec_dim.level_pct == pytest.approx(55.0)

    dec_cutoff = compute_light_schedule_decision(win_midday, hours_on=12.0, canopy_temp_c=43.5)
    assert dec_cutoff.turn_on is False
    assert dec_cutoff.thermal_shutoff_active is True
    assert dec_cutoff.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY

    # DLI integration & dark-period / wattage guards
    assert integrate_dli_step(
        10.0,
        dt_seconds=3600.0,
        is_lights_on=True,
        measured_ppfd_umol=None,
        nominal_ppfd_umol=800.0,
        dim_level_pct=50.0,
    ) == pytest.approx(11.44)
    assert integrate_dli_step(
        10.0,
        dt_seconds=3600.0,
        is_lights_on=False,
        measured_ppfd_umol=800.0,
        nominal_ppfd_umol=800.0,
        dim_level_pct=100.0,
    ) == pytest.approx(10.0)

    events_on_zero_w = evaluate_light_and_dark_guards(
        scheduled_on=True,
        observed_power_w=0.0,
        dark_period_light_leak_guard=True,
        tent_door_open=False,
    )
    assert events_on_zero_w[0].code == "grow_light_no_power"

    events_dark_faults = evaluate_light_and_dark_guards(
        scheduled_on=False,
        observed_power_w=120.0,
        dark_period_light_leak_guard=True,
        tent_door_open=True,
    )
    assert {e.code for e in events_dark_faults} == {
        "grow_light_stuck_on",
        "flowering_dark_period_door_open",
    }


def test_controller_p0_p1_emergencies_tending_drying_and_cycle_guards() -> None:
    """Exercise leak lockout, thermal shutoff, tending pause, min on/off guards, and 60/60 drying."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.LATE_FLOWER)

    # 1) P0 Water leak + P0 Thermal shutoff simultaneously
    leak_snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=targets,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 44.0, 50.0, leak_detected=True),
        actuators=_full_actuators(now),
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
            actuators=_full_actuators(now),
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
            actuators=_full_actuators(now),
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
            actuators=_full_actuators(now),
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

    # 4) Connoisseur 60/60 Drying: anti-case-hardening circulation lock, heat-trap block, & 24h equilibrium
    drying_targets = resolve_effective_targets(GrowthPhase.DRYING)
    dry_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=drying_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.6, 59.5),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.5, 58.0),
            actuators=_full_actuators(now),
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
            actuators=_full_actuators(now),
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


def test_multi_tent_lung_room_arbiter_conflict_resolution() -> None:
    """Late-Flower / Drying dehumidification outranks Seedling/Veg humidification in shared room."""
    targets = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="humidifier.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_heat",
        shading_cover_ids=("cover.south_window",),
    )

    veg_demand = LungRoomDemand(
        growbox_id="tent_veg",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_humidify=True,
        request_heat=True,
        throttle_ventilation=True,
        max_room_rh_pct=64.0,
    )
    flower_demand = LungRoomDemand(
        growbox_id="tent_late_flower",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_dehumidify=True,
        request_cool=True,
        desired_ventilation_pct=75.0,
        close_shading=True,
        max_room_rh_pct=58.0,
    )

    arb = arbitrate_lung_room([veg_demand, flower_demand], targets)
    assert arb.all_standby is False
    assert arb.winning_growbox_id == "tent_late_flower"
    assert arb.effective_max_room_rh_pct == 58.0
    cmds = {c.role: c for c in arb.commands}
    assert cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert cmds[ActuatorRole.COOLER].turn_on is True
    assert cmds[ActuatorRole.HEATER].turn_on is False
    assert cmds[ActuatorRole.ROOM_VENTILATION].turn_on is True
    assert cmds[ActuatorRole.SHADING_COVER].turn_on is True

    # Single veg tent alone gets humidification + ventilation throttle
    veg_only = arbitrate_lung_room([veg_demand], targets)
    assert veg_only.transient_ventilation_throttled is True
    veg_cmds = {c.role: c for c in veg_only.commands}
    assert veg_cmds[ActuatorRole.HUMIDIFIER].turn_on is True
    assert veg_cmds[ActuatorRole.ROOM_VENTILATION].turn_on is False

    # Open window pauses all active room conditioning
    win_open = LungRoomDemand(
        growbox_id="tent_veg",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        window_open=True,
        request_heat=True,
    )
    arb_win = arbitrate_lung_room([win_open], targets)
    assert arb_win.window_open_paused is True
    assert all(not c.turn_on for c in arb_win.commands)

    # All tents in Standby / Advisor -> all_standby=True
    adv_only = LungRoomDemand(
        growbox_id="tent_adv",
        operating_mode=OperatingMode.ADVISOR,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    arb_stby = arbitrate_lung_room([adv_only], targets)
    assert arb_stby.all_standby is True
    assert arb_stby.commands == ()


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
            actuators=_full_actuators(now),
        )
    )
    hot_cmds = {c.role: c for c in hot_res.commands}
    assert hot_cmds[ActuatorRole.EXHAUST_FAN].level_pct == 100.0
    assert hot_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_modulation"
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

    # 3) Overnight photoperiod (lights_on_time=20:00): DLI survives midnight 00:00 and resets at 20:00!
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


def test_shared_single_climate_entity_arbiter_cooling_heating_and_idle() -> None:
    """Single shared climate.* entity (cooler_id == heater_id) emits one conflict-free command."""
    shared_targets = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        cooler_id="climate.room_split",
        heater_id="climate.room_split",
    )

    # Heating demand emits single HEATER command with preset_mode="heat"
    heat_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_heat=True,
            )
        ],
        shared_targets,
    )
    clim_cmds = [c for c in heat_arb.commands if c.actuator_id == "climate.room_split"]
    assert len(clim_cmds) == 1
    assert clim_cmds[0].turn_on is True
    assert clim_cmds[0].role is ActuatorRole.HEATER
    assert clim_cmds[0].preset_mode == "heat"

    # Cooling demand emits single COOLER command with preset_mode="cool"
    cool_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_cool=True,
                desired_ventilation_pct=75.0,
            ),
            LungRoomDemand(
                growbox_id="tent_2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.SEEDLING,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                throttle_ventilation=True,
            ),
        ],
        shared_targets,
    )
    cool_cmds = {c.actuator_id: c for c in cool_arb.commands}
    assert cool_cmds["climate.room_split"].turn_on is True
    assert cool_cmds["climate.room_split"].preset_mode == "cool"
    # Higher-priority P1 cooling ventilation boost outranks P3 seedling throttle!
    assert cool_cmds["select.meltem"].turn_on is True
    assert cool_cmds["select.meltem"].level_pct == 75.0

    # Idle and window_open both emit single deduplicated turn_on=False command
    idle_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
            )
        ],
        shared_targets,
    )
    assert len(idle_arb.commands) == 1
    assert idle_arb.commands[0].turn_on is False

    win_arb = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                window_open=True,
            )
        ],
        shared_targets,
    )
    assert len(win_arb.commands) == 1
    assert win_arb.commands[0].turn_on is False


def test_split_authority_saturation_pre_dark_purge_co2_tending_and_arbiter_dedup() -> None:
    """Verify split cooling/drying saturation, pre-dark P1 cooling, CO2 tending, & arbiter dedup."""
    now = datetime(2026, 12, 10, 17, 50, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Drying saturated (lung room wetter AH than tent) while cooling authority is healthy
    # (lung room 18 °C vs tent 27 °C): must NOT falsely request lung-room cooling!
    dry_sat_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 56.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 18.0, 95.0),
            actuators=_full_actuators(now),
        )
    )
    assert dry_sat_res.lung_room_demand is not None
    assert dry_sat_res.lung_room_demand.request_cool is False
    assert dry_sat_res.lung_room_demand.request_dehumidify is True

    # Cooling saturated (lung room warm 26.5 °C, dry 25% RH) while drying authority is healthy:
    # must request lung-room cooling, NOT lung-room dehumidifying!
    cool_sat_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 54.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 26.5, 25.0),
            actuators=_full_actuators(now),
        )
    )
    assert cool_sat_res.lung_room_demand is not None
    assert cool_sat_res.lung_room_demand.request_cool is True
    assert cool_sat_res.lung_room_demand.request_dehumidify is False

    # 2) Pre-dark purge (17:50 with 06:00-18:00 schedule):
    # Strong cooling (34 °C) must not be capped at 70%, and P1 thermal dimming (38 °C) outranks P2!
    pre_dark_warm = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 34.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=_full_actuators(now),
        )
    )
    exh_warm = next(c for c in pre_dark_warm.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_warm.level_pct == 100.0
    assert exh_warm.reason_key == "pre_dark_purge"

    pre_dark_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 38.0, 48.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 40.0),
            actuators=_full_actuators(now),
        )
    )
    exh_cmd = next(c for c in pre_dark_hot.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_cmd.level_pct == 100.0
    assert exh_cmd.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD

    # 3) CO2 solenoid valve turns OFF immediately during maintenance pause (no min_on_cycle_guard!)
    co2_just_on = ActuatorStateSnapshot(
        "switch.co2",
        ActuatorRole.CO2_VALVE,
        True,
        power_w=-5.0,
        last_changed_at=now - timedelta(seconds=10),
    )
    tend_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            actuators=(co2_just_on,),
            counters=PersistentCounters(
                energy_kwh_current_run=1.0,
                last_tick_utc=now - timedelta(seconds=60),
            ),
            maintenance_pause_until=now + timedelta(minutes=10),
        )
    )
    co2_cmd = next(c for c in tend_res.commands if c.role is ActuatorRole.CO2_VALVE)
    assert co2_cmd.turn_on is False
    assert co2_cmd.reason_key == "paused_tending"
    # Negative power_w reading must not decrement run energy
    assert tend_res.counters.energy_kwh_current_run == pytest.approx(1.0)

    # 4) Monitor-only tent (no exhaust fan) does not falsely report COOLING_PASSIVE
    monitor_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 45.0),
            actuators=(),
        )
    )
    assert monitor_hot.status is not ControllerStatus.COOLING_PASSIVE

    # 5) Arbiter: STANDBY tent does not lower active max_room_rh_pct; shared entity across
    # dehumidifier + cooler deduplicates to one winning command; advisor window_open pauses room!
    shared_multi = SharedLungRoomTargets(
        dehumidifier_id="climate.room_combo",
        cooler_id="climate.room_combo",
        heater_id="climate.room_combo",
    )
    arb_dedup = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_active",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                max_room_rh_pct=62.0,
            ),
            LungRoomDemand(
                growbox_id="tent_standby",
                operating_mode=OperatingMode.STANDBY,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                max_room_rh_pct=48.0,
            ),
        ],
        shared_multi,
    )
    assert arb_dedup.effective_max_room_rh_pct == 62.0
    assert len(arb_dedup.commands) == 1
    assert arb_dedup.commands[0].turn_on is True
    assert arb_dedup.commands[0].preset_mode == "cool"

    # Both dehumidify (P1) and cool (P3) requested on same entity -> P1 dehumidify wins!
    arb_prio = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_cool",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
            ),
            LungRoomDemand(
                growbox_id="tent_mold",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.LATE_FLOWER,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                request_dehumidify=True,
            ),
        ],
        shared_multi,
    )
    assert len(arb_prio.commands) == 1
    assert arb_prio.commands[0].role is ActuatorRole.DEHUMIDIFIER

    # Advisor tent detecting open room window pauses active Autopilot room conditioning
    arb_adv_win = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="tent_auto",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
            ),
            LungRoomDemand(
                growbox_id="tent_adv",
                operating_mode=OperatingMode.ADVISOR,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                window_open=True,
            ),
        ],
        shared_multi,
    )
    assert arb_adv_win.window_open_paused is True
    assert all(not c.turn_on for c in arb_adv_win.commands)


def test_mutual_exclusion_cycle_guards_emergency_priorities_and_standby_safety() -> None:
    """Verify cycle-guard mutual exclusion, P0/P1 emergency overrides, light guards, & drying blip."""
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

    # 5) Transition-boundary light tick & manual hold on light do not raise false wattage alarms,
    # and CO2 injection pauses when tent door is open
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
                ActuatorStateSnapshot("switch.co2", ActuatorRole.CO2_VALVE, False),
            ),
        )
    )
    assert not any(ev.code == "grow_light_no_power" for ev in boundary_res.safety_events)
    co2_open = next(c for c in boundary_res.commands if c.role is ActuatorRole.CO2_VALVE)
    assert co2_open.turn_on is False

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


def test_contact_debounce_light_modes_circulation_bounds_inspection_and_lung_statuses() -> None:
    """Verify door/window open-delay, light modes (phase & PPFD), circ caps, & LungRoomStatus."""
    from custom_components.kraut_control.engine import LightIntensityMode, LungRoomStatus

    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower_targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    seedling_targets = resolve_effective_targets(GrowthPhase.SEEDLING)

    # 1) Room window/door opened 5s ago (< 30s delay): NOT paused yet, schedules exact wakeup!
    win_opened_at = now - timedelta(seconds=5)
    brief_win = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.0, 52.0),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM,
                26.5,
                40.0,
                contact_open=True,
                contact_open_since_utc=win_opened_at,
            ),
            actuators=_full_actuators(now),
        )
    )
    assert brief_win.lung_room_demand is not None
    assert brief_win.lung_room_demand.window_open is False
    assert brief_win.next_wakeup_utc == win_opened_at + timedelta(seconds=30)

    # After 35s (>= 30s delay), window_open engages cleanly
    sustained_win = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM,
                21.0,
                45.0,
                contact_open=True,
                contact_open_since_utc=now - timedelta(seconds=35),
            ),
            actuators=_full_actuators(now),
        )
    )
    assert sustained_win.status is ControllerStatus.PAUSED_WINDOW_OPEN
    assert sustained_win.lung_room_demand is not None
    assert sustained_win.lung_room_demand.window_open is True

    # Tent door opened 4s ago (< 10s delay): daytime auto-tending waits (no 2-min latch!),
    # while dark-period flowering light-leak alert still fires IMMEDIATELY (0s)!
    door_4s = now - timedelta(seconds=4)
    brief_door_day = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower_targets,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                24.5,
                50.0,
                contact_open=True,
                contact_open_since_utc=door_4s,
            ),
            config=ControllerConfig(auto_tending_enabled=True, tent_door_open_delay_seconds=10.0),
            actuators=_full_actuators(now),
        )
    )
    assert brief_door_day.status is ControllerStatus.OPTIMAL
    assert brief_door_day.counters.last_door_open_utc is None
    assert brief_door_day.next_wakeup_utc == door_4s + timedelta(seconds=10)

    dark_leak_instant = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower_targets,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                20.5,
                50.0,
                contact_open=True,
                contact_open_since_utc=now - timedelta(seconds=1),
            ),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert any(
        ev.code == "flowering_dark_period_door_open" for ev in dark_leak_instant.safety_events
    )

    # 2) Grow-light modes: PHASE_PRESET (35% in Seedling) & PPFD_TARGET (slew + shadow clamp!)
    light_seedling = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=seedling_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 66.0),
            config=ControllerConfig(light_intensity_mode=LightIntensityMode.PHASE_PRESET),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 35.0),),
        )
    )
    l_cmd = next(c for c in light_seedling.commands if c.role is ActuatorRole.GROW_LIGHT)
    assert l_cmd.level_pct == pytest.approx(35.0)
    assert l_cmd.reason_key == "phase_light_preset"

    # PPFD_TARGET: inside band -> holds 40%; low PPFD -> slews up <= 2%; high -> slews down <= 2%;
    # shaded sensor (10 µmol) in Seedling (35% default) clamps at 35 + 25 = 60%, never 100%!
    win_mid = evaluate_photoperiod_window(time(12, 0), lights_on_time=time(6, 0), hours_on=18.0)
    band = seedling_targets.target_ppfd_umol
    assert band is not None
    dec_hold = compute_light_schedule_decision(
        win_mid,
        hours_on=18.0,
        intensity_mode=LightIntensityMode.PPFD_TARGET,
        phase_default_pct=35.0,
        measured_ppfd_umol=band.midpoint,
        target_ppfd_band=band,
        current_light_pct=40.0,
    )
    assert dec_hold.level_pct == pytest.approx(40.0)

    dec_up = compute_light_schedule_decision(
        win_mid,
        hours_on=18.0,
        intensity_mode=LightIntensityMode.PPFD_TARGET,
        phase_default_pct=35.0,
        measured_ppfd_umol=band.low - 80.0,
        target_ppfd_band=band,
        current_light_pct=40.0,
    )
    assert 40.0 < dec_up.level_pct <= 42.0

    dec_down = compute_light_schedule_decision(
        win_mid,
        hours_on=18.0,
        intensity_mode=LightIntensityMode.PPFD_TARGET,
        phase_default_pct=35.0,
        measured_ppfd_umol=band.high + 100.0,
        target_ppfd_band=band,
        current_light_pct=40.0,
    )
    assert 38.0 <= dec_down.level_pct < 40.0

    dec_shadow_cap = compute_light_schedule_decision(
        win_mid,
        hours_on=18.0,
        intensity_mode=LightIntensityMode.PPFD_TARGET,
        phase_default_pct=35.0,
        measured_ppfd_umol=10.0,
        target_ppfd_band=band,
        current_light_pct=60.0,
    )
    assert dec_shadow_cap.level_pct == pytest.approx(60.0)

    dec_frozen = compute_light_schedule_decision(
        win_mid,
        hours_on=18.0,
        intensity_mode=LightIntensityMode.PPFD_TARGET,
        phase_default_pct=35.0,
        measured_ppfd_umol=10.0,
        target_ppfd_band=band,
        current_light_pct=None,
        freeze_ppfd_loop=True,
    )
    assert dec_frozen.level_pct == pytest.approx(35.0)

    # 3) Circulation quiet-hours cap (Late Veg: target 55-60%, hard_max 65%, RH=63.5% -> boost
    # capped to 35% in quiet hours!) vs P1 mold override + Inspection Light headline status!
    quiet_circ = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.LATE_VEG),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 63.5),
            config=ControllerConfig(
                lights_on_time=time(18, 0),
                min_circulation_pct=25.0,
                max_circulation_pct=80.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=35.0,
            ),
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 30.0),
            ),
        )
    )
    c_quiet = next(c for c in quiet_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert c_quiet.level_pct == pytest.approx(35.0)

    mold_circ = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 75.0),
            config=ControllerConfig(
                lights_on_time=time(18, 0),
                min_circulation_pct=0.0,
                max_circulation_pct=85.0,
                quiet_hours_enabled=True,
                quiet_max_circulation_pct=30.0,
            ),
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 30.0),
            ),
        )
    )
    c_mold = next(c for c in mold_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN)
    assert c_mold.level_pct == pytest.approx(85.0)

    insp_tick = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.DRYING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 58.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            inspection_light_until=now + timedelta(minutes=8),
        )
    )
    assert insp_tick.status is ControllerStatus.INSPECTION_LIGHT

    # 4) Exercise all LungRoomStatus enum branches in arbitrate_lung_room
    full_room = SharedLungRoomTargets(
        ventilation_id="fan.rv",
        dehumidifier_id="hum.dehum",
        humidifier_id="hum.hum",
        cooler_id="clim.ac",
        heater_id="clim.heat",
    )
    assert arbitrate_lung_room([], full_room).status is LungRoomStatus.STANDBY
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.STANDBY,
                    GrowthPhase.CURING,
                    PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                    window_open=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.PAUSED_WINDOW_OPEN
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.LATE_FLOWER,
                    PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    room_mold_breach=True,
                    request_dehumidify=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.MOLD_GUARD
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_humidify=True,
                    throttle_ventilation=True,
                )
            ],
            SharedLungRoomTargets(ventilation_id="fan.rv"),
        ).status
        is LungRoomStatus.VENTILATION_THROTTLED
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_FLOWER,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    desired_ventilation_pct=75.0,
                )
            ],
            SharedLungRoomTargets(ventilation_id="fan.rv"),
        ).status
        is LungRoomStatus.VENTILATION_BOOST
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_heat=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.HEATING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_humidify=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.HUMIDIFYING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_FLOWER,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_dehumidify=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.DEHUMIDIFYING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_FLOWER,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                    request_cool=True,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.COOLING
    )
    assert (
        arbitrate_lung_room(
            [
                LungRoomDemand(
                    "t1",
                    OperatingMode.AUTOPILOT,
                    GrowthPhase.EARLY_VEG,
                    PriorityTier.P3_AGRONOMIC_TARGET,
                )
            ],
            full_room,
        ).status
        is LungRoomStatus.IDLE
    )
    # Tending active with circulation fan at 0% min_circulation_pct turns circulation off cleanly
    tend_zero_circ = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower_targets,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 50.0),
            config=ControllerConfig(min_circulation_pct=0.0),
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 30.0),
            ),
            maintenance_pause_until=now + timedelta(minutes=15),
        )
    )
    assert (
        next(c for c in tend_zero_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN).turn_on
        is False
    )
    # Drying with mold_risk enforces 20% anti-stagnation floor even if drying_circulation_pct=10%
    dry_mold_circ = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.DRYING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 75.0),
            config=ControllerConfig(drying_circulation_pct=10.0),
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 10.0),
            ),
        )
    )
    assert next(
        c for c in dry_mold_circ.commands if c.role is ActuatorRole.CIRCULATION_FAN
    ).level_pct == pytest.approx(20.0)


def test_v061_ppfd_ramps_thermal_quantization_inspection_and_drying_quiet() -> None:
    """Verify v0.6.1 PPFD state persistence, inspection light precedence/standby, & drying quiet."""
    now = datetime(2026, 6, 15, 6, 5, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # default_light_intensity_pct=100
    veg = resolve_effective_targets(GrowthPhase.LATE_VEG)  # default_light_intensity_pct=75

    # 1) PPFD_TARGET sunrise ramp must ramp toward phase target (75%), NOT pin at min_dim (10%)!
    cfg_ppfd = ControllerConfig(
        lights_on_time=time(6, 0),
        sunrise_ramp_minutes=20.0,
        sunset_ramp_minutes=20.0,
        min_dim_percent=10.0,
        light_intensity_mode=LightIntensityMode.PPFD_TARGET,
    )
    t0 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(6, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, ppfd_umol=100.0),
            config=cfg_ppfd,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
        )
    )
    assert t0.counters.ppfd_target_dim_pct == pytest.approx(75.0)
    assert next(c for c in t0.commands if c.role is ActuatorRole.GROW_LIGHT).level_pct == 10.0

    # Tick 1 (10 min into 20 min sunrise, hardware reports 10%): ramps halfway to 75% -> 42.5%!
    t1 = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=10),
            local_time=time(6, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, ppfd_umol=100.0),
            config=cfg_ppfd,
            counters=t0.counters,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 10.0),),
        )
    )
    assert t1.counters.ppfd_target_dim_pct == pytest.approx(75.0)
    assert next(
        c for c in t1.commands if c.role is ActuatorRole.GROW_LIGHT
    ).level_pct == pytest.approx(42.5)

    # 2) PPFD_TARGET sunset ramp stays linear even when hardware reads back dimmed sunset value
    t_sun = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(hours=17, minutes=50),
            local_time=time(23, 50),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 55.0, ppfd_umol=200.0),
            config=cfg_ppfd,
            counters=t1.counters,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 42.5),),
        )
    )
    assert t_sun.counters.ppfd_target_dim_pct == pytest.approx(75.0)
    assert next(
        c for c in t_sun.commands if c.role is ActuatorRole.GROW_LIGHT
    ).level_pct == pytest.approx(42.5)

    # 3) PPFD_TARGET accumulates sub-deadband steps across ticks even when quantized HW stays at 70%
    counters_acc = PersistentCounters(ppfd_target_dim_pct=70.0)
    for step in range(4):
        tick = evaluate_tick(
            TickSnapshot(
                now_utc=now + timedelta(hours=6, seconds=30 * step),
                local_time=time(12, 0),
                operating_mode=OperatingMode.AUTOPILOT,
                targets=flower,
                growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0, ppfd_umol=530.0),
                config=cfg_ppfd,
                counters=counters_acc,
                actuators=(
                    ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 70.0),
                ),
            )
        )
        counters_acc = tick.counters
    assert counters_acc.ppfd_target_dim_pct is not None
    assert counters_acc.ppfd_target_dim_pct > 73.0

    # 4) Thermal dimming & inspection dim preserve ppfd_target_dim_pct instead of collapsing it
    saved_target = counters_acc.ppfd_target_dim_pct
    t_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(hours=7),
            local_time=time(13, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 35.0, 50.0, ppfd_umol=500.0),
            config=cfg_ppfd,
            counters=counters_acc,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 55.0),),
        )
    )
    assert t_hot.counters.ppfd_target_dim_pct == pytest.approx(saved_target)
    t_insp_ppfd = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(hours=7, minutes=1),
            local_time=time(13, 1),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0, ppfd_umol=100.0),
            config=cfg_ppfd,
            counters=t_hot.counters,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=now + timedelta(hours=7, minutes=10),
        )
    )
    assert t_insp_ppfd.counters.ppfd_target_dim_pct == pytest.approx(saved_target)

    # 5) INSPECTION_LIGHT outranks P3 cooling/dehumidifying, still yields to P1 mold_risk
    t_insp_cool = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(hours=6),
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 48.0),
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 50.0),
            ),
            inspection_light_until=now + timedelta(hours=6, minutes=5),
        )
    )
    assert t_insp_cool.status is ControllerStatus.INSPECTION_LIGHT

    # 6) INSPECTION_LIGHT works in STANDBY / CURING and auto-turns OFF on exact expiry wakeup
    exp_at = now + timedelta(seconds=15)
    t_curing_on = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=resolve_effective_targets(GrowthPhase.CURING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 60.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            inspection_light_until=exp_at,
        )
    )
    assert t_curing_on.status is ControllerStatus.INSPECTION_LIGHT
    assert t_curing_on.next_wakeup_utc == exp_at
    assert next(c for c in t_curing_on.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on

    t_curing_exp = evaluate_tick(
        TickSnapshot(
            now_utc=exp_at,
            local_time=time(12, 0, 15),
            operating_mode=OperatingMode.STANDBY,
            targets=resolve_effective_targets(GrowthPhase.CURING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 60.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 15.0),),
            inspection_light_until=exp_at,
        )
    )
    assert t_curing_exp.status is ControllerStatus.STANDBY
    assert (
        next(c for c in t_curing_exp.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on is False
    )

    # 7) DRYING honors quiet_max_circulation_pct (< 25%) when not in mold_risk
    dry_quiet = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.DRYING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 58.0),
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_circulation_pct=15.0,
            ),
            actuators=(
                ActuatorStateSnapshot("fan.clip", ActuatorRole.CIRCULATION_FAN, True, 25.0),
            ),
        )
    )
    assert next(
        c for c in dry_quiet.commands if c.role is ActuatorRole.CIRCULATION_FAN
    ).level_pct == pytest.approx(15.0)


def test_v080_ppfd_ceiling_occlusion_shared_power_standby_stability_and_arbiter_setpoints() -> None:
    """Verify v0.8.0 PPFD full range + occlusion, shared power dedup, Standby, & stability."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)

    # 1) PPFD_TARGET reaches beyond 60% up to max_light_intensity_pct (90%) for weak fixtures,
    # while <= 10 µmol/m²/s while already lit freezes output and emits ppfd_sensor_occluded!
    cfg_ppfd = ControllerConfig(
        lights_on_time=time(6, 0),
        sunrise_ramp_minutes=0.0,
        sunset_ramp_minutes=0.0,
        max_light_intensity_pct=90.0,
        light_intensity_mode=LightIntensityMode.PPFD_TARGET,
    )
    weak_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=seedling,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 66.0, ppfd_umol=90.0),
            config=cfg_ppfd,
            counters=PersistentCounters(ppfd_target_dim_pct=89.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 89.0),),
        )
    )
    assert weak_res.counters.ppfd_target_dim_pct == pytest.approx(90.0)
    assert not any(ev.code == "ppfd_sensor_occluded" for ev in weak_res.safety_events)

    occ_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=seedling,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 66.0, ppfd_umol=4.0),
            config=cfg_ppfd,
            counters=PersistentCounters(ppfd_target_dim_pct=65.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 65.0),),
        )
    )
    assert occ_res.counters.ppfd_target_dim_pct == pytest.approx(65.0)
    assert any(ev.code == "ppfd_sensor_occluded" for ev in occ_res.safety_events)

    # Overlapping sunrise & sunset ramps on ultra-short custom window pick min(sunrise, sunset)
    short_win = evaluate_photoperiod_window(time(6, 20), lights_on_time=time(6, 0), hours_on=0.5)
    short_dec = compute_light_schedule_decision(
        short_win, hours_on=0.5, sunrise_ramp_minutes=25.0, sunset_ramp_minutes=25.0
    )
    assert short_dec.reason_key == "sunset_ramp"

    # 2) Inspection light expiring in dark period & <90s switch lag & shared power sensor:
    # zero false grow_light_stuck_on, zero false empty_tank, and deduplicated kWh!
    insp_exp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0),
            actuators=(
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    True,
                    15.0,
                    power_w=45.0,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
            inspection_light_until=now,
        )
    )
    assert not any(ev.code == "grow_light_stuck_on" for ev in insp_exp.safety_events)

    shared_acts = (
        ActuatorStateSnapshot(
            "light.led",
            ActuatorRole.GROW_LIGHT,
            False,
            0.0,
            power_w=35.0,
            last_changed_at=now - timedelta(minutes=30),
            power_sensor_id="sensor.tent_strip_w",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "hum.tent",
            ActuatorRole.HUMIDIFIER,
            True,
            power_w=1.0,
            last_changed_at=now - timedelta(minutes=30),
            power_sensor_id="sensor.tent_strip_w",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            True,
            30.0,
            last_changed_at=now - timedelta(minutes=30),
        ),
    )
    shared_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(2, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 20.5, 50.0),
            config=ControllerConfig(carbon_filter_installed=False),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
            actuators=shared_acts,
        )
    )
    assert not any(ev.code == "grow_light_stuck_on" for ev in shared_res.safety_events)
    assert shared_res.status is not ControllerStatus.FAULT_EMPTY_TANK
    # 35W * (1/6 h) / 1000 = 0.00583 kWh (counted ONCE, not 35W + 1W!) and AKF wear stays 0.0!
    assert shared_res.counters.energy_kwh_current_run == pytest.approx(0.00583, abs=1e-4)
    assert shared_res.counters.lifetime_energy_kwh == pytest.approx(0.00583, abs=1e-4)
    assert shared_res.counters.carbon_filter_wear_hours == 0.0

    # 3) Standby mode reports drying_equilibrium_reached=True & integrates DLI from live PPFD!
    stby_dry = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=resolve_effective_targets(GrowthPhase.DRYING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 60.0),
            counters=PersistentCounters(
                drying_equilibrium_hours=23.95,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert stby_dry.drying_equilibrium_reached is True

    stby_dli = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=resolve_effective_targets(GrowthPhase.EARLY_VEG),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 62.0, ppfd_umol=500.0),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=10)),
        )
    )
    assert stby_dli.counters.accumulated_dli_mol_m2_d > 0.25

    # 4) Stability score penalizes 38 °C / 78% RH (despite VPD ~1.35 kPa!) & Curing RH deviation
    hot_humid = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.EARLY_FLOWER),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 38.0, 78.0),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=5)),
        )
    )
    assert hot_humid.counters.stability_score_ema < 95.0
    assert hot_humid.counters.run_stability_hours > 0.0

    cure_off = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.STANDBY,
            targets=resolve_effective_targets(GrowthPhase.CURING),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 19.0, 75.0),
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=5)),
        )
    )
    assert cure_off.counters.stability_score_ema < 100.0

    # 5) Lung-room arbiter propagates target_room_temp_c and target_room_rh_pct setpoints
    arb_setpoints = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                request_heat=True,
                target_room_temp_c=23.5,
                target_room_rh_pct=56.0,
                max_room_rh_pct=62.0,
            )
        ],
        SharedLungRoomTargets(
            humidifier_id="humidifier.room",
            cooler_id="climate.room",
            heater_id="climate.room",
        ),
    )
    by_id = {c.actuator_id: c for c in arb_setpoints.commands}
    assert by_id["humidifier.room"].level_pct == pytest.approx(56.0)
    assert by_id["climate.room"].level_pct == pytest.approx(23.5)


@pytest.mark.parametrize(
    ("phase", "genetics", "operating_mode", "expect_on"),
    [
        (GrowthPhase.EARLY_FLOWER, GeneticsType.PHOTOPERIOD, OperatingMode.AUTOPILOT, False),
        (GrowthPhase.LATE_FLOWER, GeneticsType.PHOTOPERIOD, OperatingMode.STANDBY, False),
        (GrowthPhase.LATE_VEG, GeneticsType.PHOTOPERIOD, OperatingMode.AUTOPILOT, True),
        (GrowthPhase.EARLY_FLOWER, GeneticsType.AUTOFLOWER, OperatingMode.AUTOPILOT, True),
    ],
)
def test_inspection_light_never_interrupts_photoperiod_flower_dark_period(
    phase: GrowthPhase,
    genetics: GeneticsType,
    operating_mode: OperatingMode,
    expect_on: bool,
) -> None:
    """Inspection light stays off in guarded flowering dark periods but works elsewhere."""
    now = datetime(2026, 6, 15, 23, 0, tzinfo=UTC)
    tick = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 0),
            operating_mode=operating_mode,
            targets=resolve_effective_targets(phase, genetics=genetics, autoflower_hours_on=18.0),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.0, 50.0),
            config=ControllerConfig(lights_on_time=time(1, 0)),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            inspection_light_until=now + timedelta(minutes=10),
        )
    )
    light_cmds = [c for c in tick.commands if c.role is ActuatorRole.GROW_LIGHT]
    assert any(c.turn_on for c in light_cmds) is expect_on
    assert (tick.status is ControllerStatus.INSPECTION_LIGHT) is expect_on


def test_lung_room_comfort_temperature_guardrails_and_arbiter_clamping() -> None:
    """Verify min/max Lung-Room comfort temperature bounds, P1 mold precedence, & arbitration."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    bedroom_cfg = ControllerConfig(lung_room_min_temp_c=20.0, lung_room_max_temp_c=22.0)

    # 1) Bedroom already at 19.5 °C (<= 20.0 °C floor) with cold outdoor air (10 °C):
    # tent wants cooling/dehum (P3), yet bedroom must NOT be chilled further!
    res_floor = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 26.5, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.5, 55.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 10.0, 50.0),
            config=bedroom_cfg,
        )
    )
    assert res_floor.lung_room_demand is not None
    assert res_floor.lung_room_demand.request_cool is False
    assert res_floor.lung_room_demand.desired_ventilation_pct is None

    # 2) Bedroom at 21.5 °C (> 20.0 °C floor), cooling saturated: target clamped >= 20.0 °C
    res_cool_clamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=resolve_effective_targets(GrowthPhase.DRYING),  # 18-20 °C -> low-1.5 = 16.5
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 56.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 21.5, 52.0),
            config=bedroom_cfg,
        )
    )
    assert res_cool_clamp.lung_room_demand is not None
    assert res_cool_clamp.lung_room_demand.request_cool is True
    assert res_cool_clamp.lung_room_demand.target_room_temp_c == pytest.approx(20.0)

    # 3) P1 room_mold_breach (72% RH) STILL overrides P4 comfort floor to protect walls!
    res_mold = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.5, 72.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 10.0, 50.0),
            config=bedroom_cfg,
        )
    )
    assert res_mold.lung_room_demand is not None
    assert res_mold.lung_room_demand.room_mold_breach is True
    assert res_mold.lung_room_demand.desired_ventilation_pct == pytest.approx(100.0)

    # 4) Bedroom at 22.5 °C (>= 22.0 °C ceiling) suppresses active room heating; at 20.5 °C clamps <= 22.0
    res_heat_blocked = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 22.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.5, 48.0),
            config=bedroom_cfg,
        )
    )
    assert res_heat_blocked.lung_room_demand is not None
    assert res_heat_blocked.lung_room_demand.request_heat is False

    res_heat_clamp = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 21.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.5, 48.0),
            config=bedroom_cfg,
        )
    )
    assert res_heat_clamp.lung_room_demand is not None
    assert res_heat_clamp.lung_room_demand.request_heat is True
    assert res_heat_clamp.lung_room_demand.target_room_temp_c == pytest.approx(22.0)

    # 5) Multi-tent arbiter enforces the strictest shared comfort band
    arb_cool = arbitrate_lung_room(
        [
            LungRoomDemand(
                growbox_id="t1",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.DRYING,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=17.0,
                min_room_temp_c=16.0,
                max_room_temp_c=26.0,
            ),
            LungRoomDemand(
                growbox_id="t2",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                min_room_temp_c=20.0,
                max_room_temp_c=22.0,
            ),
        ],
        SharedLungRoomTargets(cooler_id="climate.room", heater_id="climate.room"),
    )
    assert arb_cool.commands[0].level_pct == pytest.approx(20.0)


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
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24°C, max RH 50%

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


def test_lung_room_kwl_ventilation_bounds_and_p1_mold_override() -> None:
    """Verify configurable KWL min/max bounds, hygienic throttle floor, and P1 mold override."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)  # wants humidification when dry
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # wants cooling/dehum when warm
    kwl_cfg = ControllerConfig(
        min_room_ventilation_pct=20.0,
        max_room_ventilation_pct=55.0,
    )

    # 1) Throttling for humidification keeps hygienic KWL floor (20%, turn_on=True) instead of 0%
    res_throttle = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 35.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 42.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
            config=kwl_cfg,
        )
    )
    assert res_throttle.lung_room_demand is not None
    assert res_throttle.lung_room_demand.throttle_ventilation is True
    assert res_throttle.lung_room_demand.desired_ventilation_pct == pytest.approx(20.0)
    arb_throttle = arbitrate_lung_room(
        [res_throttle.lung_room_demand],
        SharedLungRoomTargets(ventilation_id="fan.kwl", humidifier_id="hum.room"),
    )
    vent_throttle_cmd = next(
        c for c in arb_throttle.commands if c.role is ActuatorRole.ROOM_VENTILATION
    )
    assert arb_throttle.transient_ventilation_throttled is True
    assert vent_throttle_cmd.turn_on is True
    assert vent_throttle_cmd.level_pct == pytest.approx(20.0)

    # 2) P3 cooling/dehum boost respects comfort ceiling max_room_ventilation_pct (55%)
    res_p3 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 27.5, 58.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 52.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
            config=kwl_cfg,
        )
    )
    assert res_p3.lung_room_demand is not None
    assert res_p3.lung_room_demand.desired_ventilation_pct == pytest.approx(55.0)
    arb_p3 = arbitrate_lung_room(
        [res_p3.lung_room_demand],
        SharedLungRoomTargets(ventilation_id="fan.kwl"),
    )
    vent_p3_cmd = next(c for c in arb_p3.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert vent_p3_cmd.level_pct == pytest.approx(55.0)

    # 3) P1 room_mold_breach overrides max_room_ventilation_pct up to 100%
    res_p1 = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 55.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 72.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 14.0, 45.0),
            config=kwl_cfg,
        )
    )
    assert res_p1.lung_room_demand is not None
    assert res_p1.lung_room_demand.room_mold_breach is True
    assert res_p1.lung_room_demand.desired_ventilation_pct == pytest.approx(100.0)
    arb_p1 = arbitrate_lung_room(
        [res_p1.lung_room_demand],
        SharedLungRoomTargets(ventilation_id="fan.kwl"),
    )
    vent_p1_cmd = next(c for c in arb_p1.commands if c.role is ActuatorRole.ROOM_VENTILATION)
    assert vent_p1_cmd.level_pct == pytest.approx(100.0)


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

    # 1) Critical over-temperature (>= 43 °C) -> P0 light & heater shutoffs emitted, cooler stays untouched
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
            counters=PersistentCounters(pi_integral_error=4.0),
            actuators=(held_exh,),
        )
    )
    assert res_held.counters.pi_integral_error == pytest.approx(4.0)

    res_tending = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 29.0, 62.0),
            counters=PersistentCounters(pi_integral_error=4.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
            maintenance_pause_until=now + timedelta(minutes=10),
        )
    )
    assert res_tending.counters.pi_integral_error == pytest.approx(0.0)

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


def test_ap4_actuator_power_loss_watchdogs() -> None:
    """Verify role-appropriate power-loss thresholds, settle times, and false-alarm guards."""
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        evaluate_actuator_power_faults,
    )

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    old_change = now - timedelta(seconds=120)
    recent_change = now - timedelta(seconds=30)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Low-speed EC circulation fan drawing 1.2 W must NOT false-alarm; 0.2 W exhaust DOES fault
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
    codes = {ev.code for ev in res_fans.safety_events}
    assert "exhaust_fan_failure:fan.exh" in codes
    assert "circulation_fan_failure:fan.circ_dead" in codes
    assert "circulation_fan_failure:fan.circ_ok" not in codes
    assert "circulation_fan_failure:fan.circ_settling" not in codes
    assert "circulation_fan_failure:fan.circ_held" not in codes
    assert "circulation_fan_failure:fan.circ_shared" not in codes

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
    heat_codes = {ev.code for ev in res_heat.safety_events}
    assert "heater_no_power:switch.heater_dead" in heat_codes
    assert "heater_no_power:switch.heater_standby" not in heat_codes

    # 3) Cooler + Lung-Room power faults (covers excluded, commanded-off excluded)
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
    assert {ev.code for ev in room_events} == {
        "lung_room_actuator_no_power:select.kwl",
        "lung_room_actuator_no_power:switch.room_dehum",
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
    assert [ev.code for ev in cool_events] == ["cooler_no_power:climate.tent_ac"]


def test_ap4_lung_room_quiet_hours_and_p1_mold_override() -> None:
    """Verify Lung-Room quiet hours cap KWL, pause noisy appliances, hold covers, and yield to P1."""
    now = datetime(2026, 7, 15, 23, 30, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Controller emits quiet-hours metadata inside window (22:00-07:00)
    quiet_cfg = ControllerConfig(
        lung_room_quiet_hours_enabled=True,
        lung_room_quiet_hours_start=time(22, 0),
        lung_room_quiet_hours_end=time(7, 0),
        lung_room_quiet_max_ventilation_pct=25.0,
        lung_room_quiet_pause_appliances=True,
        max_room_ventilation_pct=75.0,
    )
    tick_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(23, 30),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 28.0, 62.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.5, 55.0),
            outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 25.0, 45.0),
            config=quiet_cfg,
        )
    )
    assert tick_res.lung_room_demand is not None
    assert tick_res.lung_room_demand.quiet_hours_active is True
    assert tick_res.lung_room_demand.quiet_max_room_ventilation_pct == 25.0
    assert tick_res.lung_room_demand.quiet_pause_appliances is True

    # 2) Arbiter caps P3 KWL boost to 25%, pauses P3 dehumidifier/climate, and holds shading covers
    targets_all = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="switch.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_ac",
        shading_cover_ids=("cover.bedroom_blind",),
    )
    p3_quiet_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_dehumidify=True,
        request_cool=True,
        close_shading=True,
        desired_ventilation_pct=75.0,
        max_room_ventilation_pct=75.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=25.0,
        quiet_pause_appliances=True,
    )
    arb_quiet = arbitrate_lung_room((p3_quiet_demand,), targets_all)
    assert arb_quiet.quiet_hours_active is True
    cmds_q = {c.actuator_id: c for c in arb_quiet.commands}
    assert cmds_q["select.meltem"].turn_on is True
    assert cmds_q["select.meltem"].level_pct == 25.0
    assert cmds_q["select.meltem"].reason_key == "arbiter_quiet_hours_cap"
    assert cmds_q["switch.room_dehum"].turn_on is False
    assert cmds_q["switch.room_dehum"].reason_key == "arbiter_quiet_hours_paused"
    assert cmds_q["climate.room_ac"].turn_on is False
    assert cmds_q["climate.room_ac"].reason_key == "arbiter_quiet_hours_paused"
    # Shading covers receive NO command during quiet hours (stays stationary & silent)
    assert "cover.bedroom_blind" not in cmds_q

    # 3) Separate cooler/heater/humidifier quiet pause paths
    targets_sep = SharedLungRoomTargets(
        humidifier_id="switch.room_hum",
        cooler_id="switch.room_cool",
        heater_id="switch.room_heat",
    )
    arb_hum_heat = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_humidify=True,
                request_heat=True,
                quiet_hours_active=True,
                quiet_pause_appliances=True,
            ),
        ),
        targets_sep,
    )
    cmds_sep = {c.actuator_id: c for c in arb_hum_heat.commands}
    assert cmds_sep["switch.room_hum"].turn_on is False
    assert cmds_sep["switch.room_hum"].reason_key == "arbiter_quiet_hours_paused"
    assert cmds_sep["switch.room_heat"].turn_on is False
    assert cmds_sep["switch.room_heat"].reason_key == "arbiter_quiet_hours_paused"
    assert cmds_sep["switch.room_cool"].reason_key == "idle"

    arb_cool_sep = arbitrate_lung_room(
        (
            LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_VEG,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                quiet_hours_active=True,
                quiet_pause_appliances=True,
            ),
        ),
        targets_sep,
    )
    cmds_cool = {c.actuator_id: c for c in arb_cool_sep.commands}
    assert cmds_cool["switch.room_cool"].turn_on is False
    assert cmds_cool["switch.room_cool"].reason_key == "arbiter_quiet_hours_paused"

    # 4) P1 room mold breach OVERRIDES P4 quiet hours (KWL 100% + dehumidifier ON)
    p1_mold_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_dehumidify=True,
        room_mold_breach=True,
        desired_ventilation_pct=100.0,
        max_room_ventilation_pct=75.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=25.0,
        quiet_pause_appliances=True,
    )
    arb_p1 = arbitrate_lung_room((p1_mold_demand,), targets_all)
    cmds_p1 = {c.actuator_id: c for c in arb_p1.commands}
    assert cmds_p1["select.meltem"].level_pct == 100.0
    assert cmds_p1["select.meltem"].reason_key == "arbiter_room_ventilation_boost"
    assert cmds_p1["switch.room_dehum"].turn_on is True
    assert cmds_p1["switch.room_dehum"].reason_key == "arbiter_room_dehumidify"

    # 5) P1 crop mold guard (without room_mold_breach) still overrides P4 quiet cap up to max_vent
    p1_crop_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_dehumidify=True,
        desired_ventilation_pct=75.0,
        max_room_ventilation_pct=75.0,
        quiet_hours_active=True,
        quiet_max_room_ventilation_pct=25.0,
        quiet_pause_appliances=True,
    )
    arb_crop = arbitrate_lung_room((p1_crop_demand,), targets_all)
    cmds_crop = {c.actuator_id: c for c in arb_crop.commands}
    assert cmds_crop["select.meltem"].level_pct == 75.0
    assert cmds_crop["select.meltem"].reason_key == "arbiter_room_ventilation_boost"
    assert cmds_crop["switch.room_dehum"].turn_on is True


def test_ap_r1_advisor_power_faults_standby_photo_quiet_early_returns_and_dst() -> None:
    """Verify AP R1 engine fixes: advisor power faults, photo_is_lights_on, quiet returns, DST."""
    from zoneinfo import ZoneInfo

    from custom_components.kraut_control.engine import SharedLungRoomTargets
    from custom_components.kraut_control.engine.photoperiod import compute_next_light_transition_utc

    now = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)

    # 1) Advisor mode skips power-loss watchdog against un-dispatched advisory commands
    adv_res = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.ADVISOR,
            targets=resolve_effective_targets(GrowthPhase.EARLY_VEG),
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 17.0, 55.0),
            actuators=(
                ActuatorStateSnapshot(
                    actuator_id="switch.heater",
                    role=ActuatorRole.HEATER,
                    is_on=True,
                    power_w=0.0,
                    last_changed_at=now - timedelta(minutes=10),
                ),
            ),
        )
    )
    assert not any(ev.code.startswith("heater_no_power") for ev in adv_res.safety_events)

    # 2) Standby dark-period inspection light sets is_lights_on=True while photoperiod window stays dark
    stby_snap = TickSnapshot(
        now_utc=now,
        local_time=time(2, 0),
        operating_mode=OperatingMode.STANDBY,
        targets=resolve_effective_targets(GrowthPhase.EARLY_VEG),
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 23.0, 55.0),
        inspection_light_until=now + timedelta(minutes=5),
        actuators=(
            ActuatorStateSnapshot(
                actuator_id="light.grow",
                role=ActuatorRole.GROW_LIGHT,
                is_on=False,
            ),
        ),
    )
    stby_res = evaluate_tick(stby_snap)
    assert stby_res.is_lights_on is True
    from custom_components.kraut_control.coordinator import GrowboxCoordinatorData
    from custom_components.kraut_control.sensor import _next_light_transition_attributes

    trans_attrs = _next_light_transition_attributes(
        GrowboxCoordinatorData(
            snapshot=stby_snap,
            result=stby_res,
            room_arbitration=None,
            irrigation_zones={},
            sensor_degraded=False,
            in_startup_grace=False,
        )
    )
    assert trans_attrs["next_state"] == "on"

    # 3) Quiet hours preserved on all_standby & window_open returns; P1 run_hum overrides quiet
    targets_room = SharedLungRoomTargets(
        ventilation_id="select.meltem",
        humidifier_id="switch.room_hum",
    )
    stby_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        quiet_hours_active=True,
    )
    assert arbitrate_lung_room((stby_demand,), targets_room).quiet_hours_active is True

    win_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        window_open=True,
        quiet_hours_active=True,
    )
    assert arbitrate_lung_room((win_demand,), targets_room).quiet_hours_active is True

    p1_hum_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.SEEDLING,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_humidify=True,
        quiet_hours_active=True,
        quiet_pause_appliances=True,
    )
    arb_hum = arbitrate_lung_room((p1_hum_demand,), targets_room)
    hum_cmds = {c.actuator_id: c for c in arb_hum.commands}
    assert hum_cmds["switch.room_hum"].turn_on is True

    # 4) DST spring-forward 23h day with hours_on=23.5 skips overlapping off_utc
    tz = ZoneInfo("Europe/Berlin")
    spring_local = datetime(2026, 3, 29, 10, 0, tzinfo=tz)
    next_sw = compute_next_light_transition_utc(
        now_utc=spring_local.astimezone(UTC),
        local_time=spring_local.time(),
        lights_on_time=time(0, 0),
        hours_on=23.5,
        local_dt=spring_local,
    )
    expected_next_on = datetime(2026, 3, 30, 0, 0, tzinfo=tz).astimezone(UTC)
    assert next_sw == expected_next_on + timedelta(hours=23.5)


def test_p1b_reconcile_lung_room_assist_status_reasons_and_unmet_demand() -> None:
    """Verify W-02 pure-engine Lung-Room assist reconciliation for status, reasons & unmet demand."""
    from custom_components.kraut_control.engine import (
        ActuatorCommand,
        LungRoomArbitrationResult,
        LungRoomAssistContext,
        LungRoomStatus,
        UnmetDemandCounters,
        reconcile_lung_room_assist,
    )

    now = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=30)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    seedling = resolve_effective_targets(GrowthPhase.SEEDLING)

    room_targets = SharedLungRoomTargets(
        heater_id="climate.room_trv",
        cooler_id="climate.room_ac",
        humidifier_id="switch.room_hum",
        dehumidifier_id="switch.room_dehum",
    )

    # 1) Cold tent without tent heater + Lung Room actively heating -> HEATING & unmet_heating not incremented
    snap_cold = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 19.0, 50.0),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_heating_hours=1.0),
        ),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
    )
    raw_cold = evaluate_tick(snap_cold, growbox_id="tent_1")
    assert raw_cold.status is ControllerStatus.OUT_OF_RANGE
    assert raw_cold.reason_key == "out_of_range_too_cold"
    assert raw_cold.counters.unmet_demand.unmet_heating_hours > 1.0

    assert raw_cold.lung_room_demand is not None
    arb_heat = arbitrate_lung_room((raw_cold.lung_room_demand,), room_targets)
    rec_heat = reconcile_lung_room_assist(
        raw_cold,
        snapshot=snap_cold,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_heat),
    )
    assert rec_heat.status is ControllerStatus.HEATING
    assert rec_heat.reason_key == "lung_room_heating_assist"
    assert rec_heat.counters.unmet_demand.unmet_heating_hours == pytest.approx(1.0)

    # 2) Same cold tent when room heater is paused -> honest OUT_OF_RANGE + paused reason + unmet stays incremented
    rec_paused = reconcile_lung_room_assist(
        raw_cold,
        snapshot=snap_cold,
        assist=LungRoomAssistContext(
            targets=room_targets,
            arbitration=arb_heat,
            paused_actuator_ids=frozenset({"climate.room_trv"}),
        ),
    )
    assert rec_paused.status is ControllerStatus.OUT_OF_RANGE
    assert rec_paused.reason_key == "out_of_range_lung_room_actuator_paused"
    assert rec_paused.counters.unmet_demand.unmet_heating_hours > 1.0

    # 3) Room heater unavailable -> honest unavailable reason
    rec_unavail = reconcile_lung_room_assist(
        raw_cold,
        snapshot=snap_cold,
        assist=LungRoomAssistContext(
            targets=room_targets,
            arbitration=arb_heat,
            unavailable_actuator_ids=frozenset({"climate.room_trv"}),
        ),
    )
    assert rec_unavail.reason_key == "out_of_range_lung_room_actuator_unavailable"

    # 4) Room already at max_room_temp_c -> honest temp limit reason
    snap_temp_lim = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 27.0, 50.0),
        config=ControllerConfig(lung_room_max_temp_c=26.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
    )
    raw_tlim = evaluate_tick(snap_temp_lim, growbox_id="tent_1")
    assert raw_tlim.lung_room_demand is not None
    arb_tlim = arbitrate_lung_room((raw_tlim.lung_room_demand,), room_targets)
    rec_tlim = reconcile_lung_room_assist(
        raw_tlim,
        snapshot=snap_temp_lim,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_tlim),
    )
    assert rec_tlim.status is ControllerStatus.OUT_OF_RANGE
    assert rec_tlim.reason_key == "out_of_range_lung_room_temp_limit"

    # 5) Dry seedling tent + Lung Room actively humidifying -> HUMIDIFYING & unmet_humidify preserved
    snap_dry = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=seedling,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 45.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 44.0),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            unmet_demand=UnmetDemandCounters(unmet_humidify_hours=2.0),
        ),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
    )
    raw_dry = evaluate_tick(snap_dry, growbox_id="tent_1")
    assert raw_dry.status is ControllerStatus.OUT_OF_RANGE
    assert raw_dry.reason_key == "out_of_range_too_dry"
    assert raw_dry.lung_room_demand is not None
    arb_hum = arbitrate_lung_room((raw_dry.lung_room_demand,), room_targets)
    rec_hum = reconcile_lung_room_assist(
        raw_dry,
        snapshot=snap_dry,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_hum),
    )
    assert rec_hum.status is ControllerStatus.HUMIDIFYING
    assert rec_hum.reason_key == "lung_room_humidifying_assist"
    assert rec_hum.counters.unmet_demand.unmet_humidify_hours == pytest.approx(2.0)

    # 6) Dry tent blocked by Lung-Room mold guard / quiet hours / humidity limit
    arb_mold = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_2",
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=60.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.MOLD_GUARD,
    )
    assert (
        reconcile_lung_room_assist(
            raw_dry,
            snapshot=snap_dry,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_mold),
        ).reason_key
        == "out_of_range_lung_room_mold_guard"
    )

    arb_quiet = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_1",
        winning_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        effective_max_room_rh_pct=65.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "switch.room_hum",
                ActuatorRole.HUMIDIFIER,
                False,
                priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                reason_key="arbiter_quiet_hours_paused",
            ),
        ),
        status=LungRoomStatus.IDLE,
        quiet_hours_active=True,
    )
    assert (
        reconcile_lung_room_assist(
            raw_dry,
            snapshot=snap_dry,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_quiet),
        ).reason_key
        == "out_of_range_lung_room_quiet_hours"
    )

    snap_rh_lim = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=seedling,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 45.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 62.0),
        config=ControllerConfig(lung_room_max_rh_pct=62.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
    )
    raw_rh_lim = evaluate_tick(snap_rh_lim, growbox_id="tent_1")
    arb_idle = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_1",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(),
        status=LungRoomStatus.IDLE,
    )
    assert (
        reconcile_lung_room_assist(
            raw_rh_lim,
            snapshot=snap_rh_lim,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_idle),
        ).reason_key
        == "out_of_range_lung_room_humidity_limit"
    )

    # Configured room heater idle without limit/pause/mold falls back to original_reason
    assert (
        reconcile_lung_room_assist(
            raw_cold,
            snapshot=snap_cold,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_idle),
        ).reason_key
        == "out_of_range_too_cold"
    )

    # 7) Standby returns result unchanged
    snap_standby = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.STANDBY,
        targets=veg,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 18.0, 50.0),
    )
    raw_sb = evaluate_tick(snap_standby, growbox_id="tent_1")
    assert (
        reconcile_lung_room_assist(
            raw_sb,
            snapshot=snap_standby,
            assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_heat),
        )
        is raw_sb
    )
