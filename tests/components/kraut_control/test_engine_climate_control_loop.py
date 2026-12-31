"""Tests for the climate PI control loop, exhaust authority, conflict matrix, and simulator."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    GrowthPhase,
    LightIntensityMode,
    LimitInfo,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    TickResult,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.climate_needs import ClimateNeeds
from custom_components.kraut_control.engine.exhaust_and_air import (
    compute_exhaust_plan,
    update_exhaust_saturation,
)
from custom_components.kraut_control.engine.lighting import LightScheduleDecision
from custom_components.kraut_control.engine.photoperiod import (
    evaluate_photoperiod_window,
    integrate_dli_step,
)
from custom_components.kraut_control.engine.tick_status import TickContext
from tools.simulate_climate import main as sim_main
from tools.simulate_climate import run_simulation

from ._helpers import full_actuators, make_tick


def _cmd_for_role(result: TickResult, role: ActuatorRole) -> ActuatorCommand:
    """Return the unique actuator command for ``role`` in ``result``."""
    matches = [cmd for cmd in result.commands if cmd.role is role]
    assert len(matches) == 1, f"Expected 1 command for {role}, got {matches!r}"
    return matches[0]


def _require_cmd(commands: tuple[ActuatorCommand, ...], role: ActuatorRole) -> ActuatorCommand:
    """Return the unique command for ``role`` in ``commands``."""
    matches = [cmd for cmd in commands if cmd.role is role]
    assert len(matches) == 1, f"Expected 1 command for {role}, got {matches!r}"
    return matches[0]


def _cmd_by_id(result: TickResult, actuator_id: str) -> ActuatorCommand:
    """Return the unique actuator command for ``actuator_id`` in ``result``."""
    matches = [cmd for cmd in result.commands if cmd.actuator_id == actuator_id]
    assert len(matches) == 1, f"Expected 1 command for {actuator_id!r}, got {matches!r}"
    return matches[0]


def _require_level_pct(cmd: ActuatorCommand) -> float:
    """Return ``cmd.level_pct`` after asserting it is present."""
    assert cmd.level_pct is not None, f"Expected level_pct on command {cmd!r}"
    return cmd.level_pct


def _make_exhaust_ctx(
    snapshot: TickSnapshot,
    *,
    dt_seconds: float = 30.0,
    thermal_shutoff_active: bool = False,
) -> TickContext:
    """Build a minimal deterministic ``TickContext`` for direct exhaust-plan unit tests."""
    photo = evaluate_photoperiod_window(
        snapshot.local_time,
        lights_on_time=snapshot.config.lights_on_time,
        hours_on=snapshot.targets.hours_on,
    )
    return TickContext(
        snapshot=snapshot,
        growbox_id="gb1",
        photo_win=photo,
        light_actuators=(),
        light_decision=LightScheduleDecision(
            turn_on=not thermal_shutoff_active,
            level_pct=0.0 if thermal_shutoff_active else 100.0,
            priority=(
                PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
                if thermal_shutoff_active
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            reason_key="emergency_thermal_shutoff" if thermal_shutoff_active else "lights_on",
            thermal_shutoff_active=thermal_shutoff_active,
        ),
        current_light_pct=0.0 if thermal_shutoff_active else 100.0,
        grow_metrics=None,
        lung_metrics=None,
        dt_seconds=dt_seconds,
        crossed_lights_on=False,
        elapsed_since_lights_on_s=3600.0,
        elapsed_into_dark_s=None,
        last_door_open=None,
        debounced_lung_window_open=False,
        tending_active=False,
        manual_maint_active=False,
        manual_inspection_active=False,
        inspection_just_expired=False,
        inspection_dark_cancelled=False,
        leak_detected=False,
        empty_tank_actuator_ids=frozenset(),
        burp_ids=(),
        next_wakeup=snapshot.now_utc + timedelta(seconds=30),
        next_light_transition_utc=None,
        safety_events=(),
    )


def _make_cooling_needs(
    targets: EffectivePhaseTargets,
    *,
    t_tent: float | None = 26.0,
    rh_tent: float | None = 50.0,
    temp_err: float = 1.0,
    need_cooling: bool = True,
    can_vent_cool: bool = True,
) -> ClimateNeeds:
    """Build a nominal ``ClimateNeeds`` baseline for direct ``compute_exhaust_plan`` tests."""
    return ClimateNeeds(
        temp_band=targets.day_temp_c,
        t_tent=t_tent,
        rh_tent=rh_tent,
        temp_err=temp_err,
        vpd_err=0.0,
        vpd_control_active=True,
        rh_excess=0.0,
        rh_deficit=0.0,
        mold_risk=False,
        akf_ceiling_hit=False,
        high_temp_override=False,
        missing_temp_failsafe=False,
        lung_temp_unknown=False,
        need_cooling=need_cooling,
        need_heating=False,
        need_drying=False,
        need_humidifying=False,
        can_vent_cool=can_vent_cool,
        can_vent_heat=False,
        can_vent_dry=False,
        cooling_gradient_exhausted=not can_vent_cool,
        drying_gradient_exhausted=True,
        intake_worsens_dryness=False,
        cooling_vs_humidity_share=None,
        drying_vs_thermal_share=None,
    )


def test_standalone_24h_climate_simulator_invariants(
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify 24h closed-loop simulation maintains zero actuator conflicts and realistic DLI."""
    summary = run_simulation(phase=GrowthPhase.LATE_FLOWER, hours=24, step_seconds=120)
    assert summary.steps == 720
    assert summary.simulated_hours == pytest.approx(24.0)
    assert summary.simultaneous_heat_and_cool_ticks == 0
    assert summary.simultaneous_hum_and_dehum_ticks == 0
    assert summary.final_dli_mol_m2_d > 25.0
    assert summary.mean_leaf_vpd_kpa > 0.0
    assert summary.final_stability_score > 0.0
    assert 16.0 <= summary.min_temp_c <= summary.max_temp_c <= 30.0
    assert sim_main(["--phase", "early_veg", "--hours", "2"]) == 0
    assert "Phase=early_veg" in capsys.readouterr().out


def test_simulator_curing_phase_step_guards_and_cli() -> None:
    """Verify simulator handles CURING phase without KeyError and validates inputs."""
    curing_summary = run_simulation(phase=GrowthPhase.CURING, hours=2, step_seconds=300)
    assert curing_summary.steps == 24
    assert curing_summary.status_counts == {ControllerStatus.STANDBY.value: 24}
    assert curing_summary.final_dli_mol_m2_d == 0.0
    assert curing_summary.simultaneous_heat_and_cool_ticks == 0
    assert curing_summary.simultaneous_hum_and_dehum_ticks == 0
    assert sim_main(["--phase", "curing", "--hours", "1"]) == 0

    for bad_step in (0, -10):
        with pytest.raises(ValueError, match="step_seconds"):
            run_simulation(hours=1, step_seconds=bad_step)
    for bad_hours in (0, -1):
        with pytest.raises(ValueError, match="hours"):
            run_simulation(hours=bad_hours, step_seconds=60)


def test_overheating_cooling_override_bare_tent_status_and_overnight_dli_rollover() -> None:
    """Verify hot-tent high-VPD cools instead of trapping heat, bare status, & DLI rollover."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    targets = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Hot & dry canopy (34 °C, 50% RH -> VPD > 2.2 kPa): must ramp exhaust & engage cooler!
    hot_res = evaluate_tick(
        make_tick(
            now,
            targets=targets,
            temp_c=34.0,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=48.0,
            actuators=full_actuators(now),
        )
    )
    hot_exh = _cmd_for_role(hot_res, ActuatorRole.EXHAUST_FAN)
    assert hot_exh.level_pct == 100.0
    assert hot_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert hot_exh.reason_key == "passive_exhaust_cooling"
    assert _cmd_for_role(hot_res, ActuatorRole.COOLER).turn_on is True
    assert _cmd_for_role(hot_res, ActuatorRole.HEATER).turn_on is False
    assert _cmd_for_role(hot_res, ActuatorRole.HUMIDIFIER).turn_on is False
    assert hot_res.status is ControllerStatus.COOLING_ACTIVE

    # 2) Bare tent (exhaust + light only, no heater/cooler/humidifier): truthful status & drying eq
    bare_acts = (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 25.0),
    )
    cold_bare = evaluate_tick(
        make_tick(now, targets=targets, temp_c=17.0, rh_pct=45.0, actuators=bare_acts)
    )
    assert cold_bare.status is ControllerStatus.OUT_OF_RANGE
    assert cold_bare.reason_key == "out_of_range_too_cold"

    dry_bare = evaluate_tick(
        make_tick(
            now,
            phase=GrowthPhase.DRYING,
            temp_c=21.5,
            rh_pct=58.2,
            actuators=bare_acts,
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                last_tick_utc=now - timedelta(minutes=6),
            ),
        )
    )
    assert dry_bare.counters.drying_equilibrium_hours == pytest.approx(10.1)
    assert dry_bare.drying_equilibrium_reached is False
    assert dry_bare.active_moisture_intervention is False

    # 3) Overnight photoperiod (lights_on=20:00): DLI survives midnight and resets at 20:00
    cfg_overnight = ControllerConfig(lights_on_time=time(20, 0))
    t_mid = datetime(2026, 12, 11, 0, 1, tzinfo=UTC)
    across_midnight = evaluate_tick(
        make_tick(
            t_mid,
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            ppfd_umol=800.0,
            actuators=bare_acts,
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=11.5,
                last_tick_utc=t_mid - timedelta(seconds=120),
            ),
            config=cfg_overnight,
        )
    )
    # 11.5 + 800 µmol/m²/s * 120 s / 1e6 = 11.596 mol/m²
    assert across_midnight.counters.accumulated_dli_mol_m2_d == pytest.approx(11.596, abs=1e-4)

    t_new_day = datetime(2026, 12, 11, 20, 0, 15, tzinfo=UTC)
    new_photo_day = evaluate_tick(
        make_tick(
            t_new_day,
            targets=targets,
            temp_c=24.5,
            rh_pct=50.0,
            ppfd_umol=800.0,
            actuators=bare_acts,
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=42.0,
                last_tick_utc=t_new_day - timedelta(seconds=30),
            ),
            config=cfg_overnight,
        )
    )
    # Resets prior 42.0 and clips integration to the 15 s after 20:00 lights-on: 800 * 15 / 1e6
    assert new_photo_day.counters.accumulated_dli_mol_m2_d == pytest.approx(0.012, abs=1e-4)


def test_no_humidification_when_rh_exceeds_target_band() -> None:
    """High VPD due to high temp must never trigger humidification while RH > target_rh.high."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    late_flower = resolve_effective_targets(
        GrowthPhase.LATE_FLOWER,
        carbon_filter_installed=False,
    )
    # 29 °C / 50% RH: RH > 48% (target_rh_pct.high) while Leaf VPD (~1.67 kPa) > 1.60 kPa
    res = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            temp_c=29.0,
            rh_pct=50.0,
            lung_temp_c=22.0,
            lung_rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),
                ActuatorStateSnapshot("humidifier.tent", ActuatorRole.HUMIDIFIER, False),
                ActuatorStateSnapshot("dehumidifier.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
        )
    )
    hum_cmd = _cmd_for_role(res, ActuatorRole.HUMIDIFIER)
    dehum_cmd = _cmd_for_role(res, ActuatorRole.DEHUMIDIFIER)
    assert hum_cmd.turn_on is False
    assert hum_cmd.reason_key == "idle"
    assert dehum_cmd.turn_on is False
    assert dehum_cmd.reason_key == "dehumidifier_heat_trap_guard"
    assert res.lung_room_demand is not None
    assert res.lung_room_demand.request_humidify is False


def test_thermal_hysteresis_empty_tank_cutoff_pi_freeze_dli_clipping_and_dst() -> None:
    """Verify thermal hysteresis, empty-tank cutoff, PI hold/pause reset, DLI clipping, & DST."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Thermal shutoff hysteresis: trips at 43 °C, stays latched at 41 °C, recovers at 39.5 °C
    t_trip = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=43.2,
            rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),),
        )
    )
    assert t_trip.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert t_trip.counters.thermal_shutoff_latched is True

    t_still_hot = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            targets=flower,
            temp_c=41.0,
            rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            counters=t_trip.counters,
        )
    )
    assert t_still_hot.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert t_still_hot.counters.thermal_shutoff_latched is True
    assert _cmd_for_role(t_still_hot, ActuatorRole.GROW_LIGHT).turn_on is False

    # Losing canopy temperature while P0 thermal shutoff is latched must NEVER unlatch
    # or fall back to the P1 70% light cap.
    t_sensor_lost_while_latched = evaluate_tick(
        make_tick(
            now + timedelta(seconds=45),
            targets=flower,
            temp_c=None,
            rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            counters=t_still_hot.counters,
        )
    )
    assert t_sensor_lost_while_latched.status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert t_sensor_lost_while_latched.counters.thermal_shutoff_latched is True
    assert _cmd_for_role(t_sensor_lost_while_latched, ActuatorRole.GROW_LIGHT).turn_on is False

    t_cooled = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            targets=flower,
            temp_c=39.5,
            rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            counters=t_still_hot.counters,
        )
    )
    assert t_cooled.status is not ControllerStatus.EMERGENCY_THERMAL_CUTOFF
    assert t_cooled.counters.thermal_shutoff_latched is False
    assert _cmd_for_role(t_cooled, ActuatorRole.GROW_LIGHT).turn_on is True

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
        make_tick(now, targets=flower, temp_c=24.0, rh_pct=28.0, actuators=(dry_hum, dry_dehum))
    )
    assert res_empty_hum.status is ControllerStatus.FAULT_EMPTY_TANK
    hum_cmd = _cmd_by_id(res_empty_hum, "hum.tent")
    dehum_cmd = _cmd_by_id(res_empty_hum, "dehum.tent")
    assert hum_cmd.turn_on is False
    assert hum_cmd.reason_key == "humidifier_tank_empty_or_idle"
    assert dehum_cmd.turn_on is False
    assert dehum_cmd.reason_key == "dehumidifier_tank_empty_or_idle"

    res_empty_dehum = evaluate_tick(
        make_tick(now, targets=flower, temp_c=24.0, rh_pct=75.0, actuators=(dry_hum, dry_dehum))
    )
    # P1 mold ceiling outranks P2 empty-tank in headline status, while empty-tank faults still
    # cut both appliances off immediately.
    assert res_empty_dehum.status is ControllerStatus.DEHUMIDIFYING
    assert res_empty_dehum.reason_key == "mold_ceiling_guard"
    assert {e.code for e in res_empty_dehum.safety_events} >= {
        "humidifier_tank_empty_or_idle",
        "dehumidifier_tank_empty_or_idle",
    }
    dehum_empty_cmd = _cmd_by_id(res_empty_dehum, "dehum.tent")
    hum_empty_cmd = _cmd_by_id(res_empty_dehum, "hum.tent")
    assert dehum_empty_cmd.turn_on is False
    assert dehum_empty_cmd.reason_key == "dehumidifier_tank_empty_or_idle"
    assert hum_empty_cmd.turn_on is False
    assert hum_empty_cmd.reason_key == "humidifier_tank_empty_or_idle"

    # 3) PI integral freezes during manual exhaust hold and resets on tending pause
    held_exh = ActuatorStateSnapshot(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        True,
        30.0,
        manual_hold_until=now + timedelta(minutes=20),
    )
    res_held = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=29.0,
            rh_pct=62.0,
            actuators=(held_exh,),
            counters=PersistentCounters(climate_loop=ClimateLoopState(pi_integral_error=4.0)),
        )
    )
    assert res_held.counters.climate_loop.pi_integral_error == pytest.approx(4.0)

    res_tending = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=29.0,
            rh_pct=62.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
            counters=PersistentCounters(climate_loop=ClimateLoopState(pi_integral_error=4.0)),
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
        make_tick(
            datetime(2026, 6, 15, 6, 0, 30, tzinfo=UTC),
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            ppfd_umol=1000.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=20.0,
                last_tick_utc=datetime(2026, 6, 15, 5, 59, 30, tzinfo=UTC),
            ),
            config=cfg_no_ramp,
        )
    )
    # 1000 µmol/m²/s * 30s / 1e6 = 0.03 mol/m² (not 0.06!)
    assert t_on_cross.counters.accumulated_dli_mol_m2_d == pytest.approx(0.03, abs=1e-4)

    t_off_cross = evaluate_tick(
        make_tick(
            datetime(2026, 6, 15, 18, 0, 20, tzinfo=UTC),
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            ppfd_umol=1000.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),),
            counters=PersistentCounters(
                accumulated_dli_mol_m2_d=10.0,
                last_tick_utc=datetime(2026, 6, 15, 17, 59, 20, tzinfo=UTC),
            ),
            config=cfg_no_ramp,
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
        make_tick(
            now,
            targets=seedling,
            temp_c=24.5,
            rh_pct=46.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        )
    )
    assert dry_res.status is ControllerStatus.OUT_OF_RANGE
    assert dry_res.reason_key == "out_of_range_too_dry"

    # 2) Too cold without heater (VPD in band) -> OUT_OF_RANGE (too cold)
    cold_res = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=18.0,
            rh_pct=48.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0),),
        )
    )
    assert cold_res.status is ControllerStatus.OUT_OF_RANGE
    assert cold_res.reason_key == "out_of_range_too_cold"

    # 3) Too warm with saturated lung-room cooling and no cooler -> OUT_OF_RANGE (too warm)
    warm_res = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=29.5,
            rh_pct=65.0,
            lung_temp_c=30.0,
            lung_rh_pct=65.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        )
    )
    assert warm_res.status is ControllerStatus.OUT_OF_RANGE
    assert warm_res.reason_key == "out_of_range_too_warm"

    # 4) Too humid below mold ceiling with saturated lung room and no dehumidifier -> OUT_OF_RANGE
    humid_res = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=24.5,
            rh_pct=67.0,
            lung_temp_c=24.5,
            lung_rh_pct=67.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        )
    )
    assert humid_res.status is ControllerStatus.OUT_OF_RANGE
    assert humid_res.reason_key == "out_of_range_too_humid"

    # 5) Too humid with drier lung room and exhaust -> passive exhaust dehumidifying
    passive_dry_res = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=24.5,
            rh_pct=67.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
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


def test_climate_conflict_matrix_quadrants_a_b_c_and_saturation_counters() -> None:
    """Verify P3 psychrometric balancing across quadrants A, B, and C plus saturation counters."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(minutes=10)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)

    # Case A1: Warm & dry tent (26.5 C, 42% RH) with dry lung room (23.0 C, 30% RH)
    # Must balance P3 exhaust, keep tent humidifier running at moderate exhaust, bleed PI when
    # alpha < 0.35, and flag cooling_vs_humidifying + heat_humidity_conflict_hours.
    case_a = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=26.5,
            rh_pct=42.0,
            lung_temp_c=23.0,
            lung_rh_pct=30.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, True),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=6.0)
            ),
        )
    )
    a_exh = _cmd_for_role(case_a, ActuatorRole.EXHAUST_FAN)
    assert a_exh.reason_key == "balanced_exhaust_cooling_vs_humidity"
    assert 25.0 <= _require_level_pct(a_exh) < 55.0
    # alpha < 0.35 bleeds PI integral rather than winding up to 100%
    assert case_a.counters.climate_loop.pi_integral_error < 6.0
    assert _cmd_for_role(case_a, ActuatorRole.HUMIDIFIER).turn_on is True
    assert case_a.climate_conflict == "cooling_vs_humidifying"
    assert case_a.counters.unmet_demand.heat_humidity_conflict_hours == pytest.approx(
        10.0 / 60.0, abs=1e-4
    )
    assert dict(case_a.counters.role_load)["humidifier"].demand_hours == pytest.approx(
        10.0 / 60.0, abs=1e-4
    )

    # Case A2: Stronger heat pushes exhaust above humidifier hysteresis cutoff -> truthful pause
    # reason "humidifier_suspended_for_exhaust" (never "idle") and cooler stages early.
    case_a_hot = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=30.2,
            rh_pct=56.0,
            lung_temp_c=22.0,
            lung_rh_pct=30.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 70.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, True),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=10.0)
            ),
        )
    )
    assert _require_level_pct(_cmd_for_role(case_a_hot, ActuatorRole.EXHAUST_FAN)) > 60.0
    a_hot_hum = _cmd_for_role(case_a_hot, ActuatorRole.HUMIDIFIER)
    assert a_hot_hum.turn_on is False
    assert a_hot_hum.reason_key == "humidifier_suspended_for_exhaust"
    assert _cmd_for_role(case_a_hot, ActuatorRole.COOLER).turn_on is True
    assert dict(case_a_hot.counters.role_load)["cooler"].demand_hours == pytest.approx(
        10.0 / 60.0, abs=1e-4
    )

    # Case A3: Cool, moist basement intake is synergistic -> no conflict, full passive cooling!
    case_a_synergy = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=27.0,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=70.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    syn_exh = _cmd_for_role(case_a_synergy, ActuatorRole.EXHAUST_FAN)
    assert syn_exh.reason_key == "passive_exhaust_cooling"
    assert case_a_synergy.climate_conflict is None

    # Case A4: P1 thermal override (> 31 C) breaks P3 compromise immediately while flagging conflict
    case_a_p1 = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=32.5,
            rh_pct=42.0,
            lung_temp_c=22.0,
            lung_rh_pct=30.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0),),
        )
    )
    p1_exh = _cmd_for_role(case_a_p1, ActuatorRole.EXHAUST_FAN)
    assert p1_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert p1_exh.level_pct == 100.0
    assert case_a_p1.climate_conflict == "cooling_vs_humidifying"

    # Case B1: Cold & humid tent with cooler lung room + tent dehumidifier -> exhaust holds low
    # without PI windup, compressor dehumidifier runs synergistically, conflict flagged.
    case_b_dehum = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=21.5,
            rh_pct=67.0,
            lung_temp_c=19.0,
            lung_rh_pct=45.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=2.0)
            ),
        )
    )
    assert _cmd_for_role(case_b_dehum, ActuatorRole.EXHAUST_FAN).reason_key == (
        "retain_heat_or_moisture"
    )
    assert case_b_dehum.counters.climate_loop.pi_integral_error == pytest.approx(2.0)
    assert _cmd_for_role(case_b_dehum, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert case_b_dehum.climate_conflict == "heating_vs_dehumidifying"

    # Case B2: Bare cold & humid tent (no heater/dehum) balances exhaust instead of deadlocking
    case_b_bare = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=23.0,
            rh_pct=67.0,
            lung_temp_c=19.0,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    b_bare_exh = _cmd_for_role(case_b_bare, ActuatorRole.EXHAUST_FAN)
    assert b_bare_exh.reason_key == "balanced_exhaust_drying_vs_cold"
    assert _require_level_pct(b_bare_exh) > 25.0
    assert case_b_bare.climate_conflict == "heating_vs_dehumidifying"

    # Case C1: Dehumidifier heat-trap guard emits dedicated reason_key + climate_conflict
    case_c_trap = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=24.5,
            lung_rh_pct=50.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
        )
    )
    c_dehum = _cmd_for_role(case_c_trap, ActuatorRole.DEHUMIDIFIER)
    assert c_dehum.turn_on is False
    assert c_dehum.reason_key == "dehumidifier_heat_trap_guard"
    assert case_c_trap.climate_conflict == "dehumidifying_heat_trap"

    # Case C2: Hot, dry attic intake (28.5 C / 35% RH) while tent is warm & humid -> balanced P3
    case_c_hot_intake = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=26.5,
            rh_pct=67.0,
            lung_temp_c=28.5,
            lung_rh_pct=35.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    c_hot_exh = _cmd_for_role(case_c_hot_intake, ActuatorRole.EXHAUST_FAN)
    assert c_hot_exh.reason_key == "balanced_exhaust_drying_vs_heat"
    assert 25.0 < _require_level_pct(c_hot_exh) < 100.0
    assert case_c_hot_intake.climate_conflict == "drying_vs_hot_intake"

    # Case C3: Cool & dry intake assisting both cooling and drying emits combined reason
    case_c_both = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=27.0,
            rh_pct=67.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    c_both_exh = _cmd_for_role(case_c_both, ActuatorRole.EXHAUST_FAN)
    assert c_both_exh.reason_key == "passive_exhaust_cooling_and_drying"
    assert _require_level_pct(c_both_exh) > 25.0
    assert case_c_both.climate_conflict is None


def test_climate_conflict_nighttime_vpd_decoupling_purge_and_24h_benchmarks() -> None:
    """Verify Case D nighttime stomatal VPD decoupling, pre-dark purge, drying VPD, and 24h sims."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)

    # Case D: Nighttime stomatal VPD decoupling (Late Flower at 19 C / 45% RH is OPTIMAL, not wet!)
    night_ok = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower,
            temp_c=19.0,
            rh_pct=45.0,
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
        make_tick(
            now,
            local_time=time(2, 0),
            targets=flower,
            temp_c=19.0,
            rh_pct=32.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
            ),
        )
    )
    assert _cmd_for_role(night_dry, ActuatorRole.HUMIDIFIER).turn_on is True
    assert night_dry.stability_breakdown is not None
    assert night_dry.stability_breakdown.limiting_factor == "humidity"

    # Pre-dark purge ramps exhaust at P2 and labels paused humidifier with "pre_dark_purge"
    purge_tick = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=23.0,
            rh_pct=44.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
            ),
        )
    )
    purge_exh = _cmd_for_role(purge_tick, ActuatorRole.EXHAUST_FAN)
    purge_hum = _cmd_for_role(purge_tick, ActuatorRole.HUMIDIFIER)
    assert purge_exh.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    assert purge_exh.reason_key == "pre_dark_purge"
    assert _require_level_pct(purge_exh) > 25.0
    assert purge_hum.turn_on is False
    assert purge_hum.reason_key == "pre_dark_purge"

    # Drying (0/24 dark) retains 24/7 surface-VPD control
    dry_tick = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=drying,
            temp_c=19.0,
            rh_pct=48.0,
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


def test_lung_room_partial_sensors_and_integral_freeze() -> None:
    """Missing Lung-Room RH keeps temperature feasibility; missing room temp freezes PI."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Hot attic Lung Room (30 °C, RH offline) vs 27 °C tent -> must NOT assume vent can cool
    hot_room_no_rh = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=30.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),
                ActuatorStateSnapshot("climate.cooler", ActuatorRole.COOLER, False),
            ),
        )
    )
    exh_hot = _cmd_for_role(hot_room_no_rh, ActuatorRole.EXHAUST_FAN)
    cool_hot = _cmd_for_role(hot_room_no_rh, ActuatorRole.COOLER)
    assert exh_hot.level_pct == 25.0
    assert exh_hot.reason_key == "odor_baseline"
    assert cool_hot.turn_on is True
    assert hot_room_no_rh.lung_room_demand is not None
    assert hot_room_no_rh.lung_room_demand.request_cool is True

    # 2) Cool Lung Room (19 °C, RH offline) vs 27 °C tent -> passive exhaust cooling still works
    cool_room_no_rh = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=19.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),),
        )
    )
    exh_cool = _cmd_for_role(cool_room_no_rh, ActuatorRole.EXHAUST_FAN)
    assert _require_level_pct(exh_cool) > 25.0
    # Missing room RH fails closed on dryness, so P3 balances cooling against humidity preservation.
    assert exh_cool.reason_key == "balanced_exhaust_cooling_vs_humidity"
    assert cool_room_no_rh.status is ControllerStatus.COOLING_PASSIVE

    # 3) Configured Lung Room with temperature offline -> PI integral freezes (no blind windup)
    unknown_room_temp = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_rh_pct=50.0,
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


def test_dynamic_pi_integral_reaches_cap_without_dead_zone() -> None:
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
            make_tick(
                now,
                local_time=time(12, 0),
                targets=flower,
                temp_c=25.5,
                rh_pct=50.0,
                lung_temp_c=20.0,
                lung_rh_pct=48.0,
                actuators=actuators,
                counters=counters,
            )
        )
        counters = res.counters
        last_res = res
        exh = _cmd_for_role(res, ActuatorRole.EXHAUST_FAN)
        cooler = _cmd_for_role(res, ActuatorRole.COOLER)
        if cooler.turn_on and cooler_engaged_at_pct is None:
            cooler_engaged_at_pct = _require_level_pct(exh)

    assert last_res is not None
    final_exh = _cmd_for_role(last_res, ActuatorRole.EXHAUST_FAN)
    assert final_exh.level_pct == pytest.approx(100.0)
    assert cooler_engaged_at_pct is not None
    assert cooler_engaged_at_pct >= 85.0
    # Conditional-integration anti-windup stops integral at exact cap headroom (33.5, not unbounded)
    assert last_res.counters.climate_loop.pi_integral_error == pytest.approx(33.5, abs=0.1)
    assert last_res.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(180.0)
    assert last_res.lung_room_demand is not None
    assert last_res.lung_room_demand.request_cool is True

    # Once temperature returns inside band, PI integral bleeds cleanly (0.6*I - 0.5) & sat decays
    in_band = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=30 * 301),
            local_time=time(12, 0),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=actuators,
            counters=counters,
        )
    )
    expected_decayed_i = counters.climate_loop.pi_integral_error * 0.6 - 0.5
    assert in_band.counters.climate_loop.pi_integral_error == pytest.approx(
        expected_decayed_i, abs=0.05
    )
    assert in_band.counters.climate_loop.exhaust_saturated_seconds == pytest.approx(150.0)


def test_unified_exhaust_authority_saturation_debounce_and_p1_escalation() -> None:
    """Fan saturation debounces 180 s before Lung-Room escalation; P1 overrides act immediately."""
    t0 = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day high = 25.0 °C
    exh_only = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),)

    # 1) Exhaust pinned at 100% (tent 30 °C, room 20.5 °C -> gradient still strong, no tent cooler):
    # Must debounce for 180 s before firing Lung-Room cooling and unmet_cooling_hours.
    counters = PersistentCounters(last_tick_utc=t0)
    for step in range(1, 6):  # 30..150 s (< 180 s)
        res = evaluate_tick(
            make_tick(
                t0 + timedelta(seconds=30 * step),
                local_time=time(12, 0),
                targets=flower,
                temp_c=30.0,
                rh_pct=50.0,
                lung_temp_c=20.5,
                lung_rh_pct=48.0,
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
        make_tick(
            t0 + timedelta(seconds=180),
            local_time=time(12, 0),
            targets=flower,
            temp_c=30.0,
            rh_pct=50.0,
            lung_temp_c=20.5,
            lung_rh_pct=48.0,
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
        make_tick(
            t0 + timedelta(seconds=210),
            local_time=time(12, 0),
            targets=flower,
            temp_c=24.0,
            rh_pct=57.5,
            lung_temp_c=20.0,
            lung_rh_pct=38.0,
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
        make_tick(
            t0,
            targets=flower,
            temp_c=31.5,
            rh_pct=50.0,
            lung_temp_c=24.0,
            lung_rh_pct=48.0,
            actuators=(
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ),
        )
    )
    assert p1_hot.lung_room_demand is not None
    assert p1_hot.lung_room_demand.request_cool is True

    # 4) Quiet-hours fan cap (45%) counts as saturated after 180 s when tent stays warm
    # Night high = 21.0 °C
    quiet_sat = evaluate_tick(
        make_tick(
            t0 + timedelta(seconds=180),
            local_time=time(23, 0),
            targets=flower,
            temp_c=23.5,
            rh_pct=50.0,
            lung_temp_c=19.0,
            lung_rh_pct=48.0,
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
    quiet_exh = _cmd_for_role(quiet_sat, ActuatorRole.EXHAUST_FAN)
    assert quiet_exh.level_pct == pytest.approx(45.0)
    assert quiet_exh.limit is not None
    assert quiet_exh.limit.kind == "quiet_hours"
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


def test_asymptotic_gradient_floor_keeps_p_term_and_freezes_integral() -> None:
    """Within 0.5..1.2 °C of intake, exhaust holds P-term without dropping to min or winding up."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(seconds=30)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day high = 25.0 °C

    # 1) Cooling gradient in [0.5, 1.2] °C: tent 26.0 °C, room 25.0 °C (delta = 1.0 °C).
    #    P-term must remain active (41% + 2*I), integral freezes at 5.0, cooler & room assist!
    floor_cool = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=25.0,
            lung_rh_pct=48.0,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 45.0),
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=5.0)
            ),
        )
    )
    fc_exh = _cmd_for_role(floor_cool, ActuatorRole.EXHAUST_FAN)
    assert fc_exh.level_pct == pytest.approx(51.0)
    assert fc_exh.reason_key == "passive_exhaust_cooling"
    assert floor_cool.counters.climate_loop.pi_integral_error == pytest.approx(5.0)
    assert _cmd_for_role(floor_cool, ActuatorRole.COOLER).turn_on is True
    assert floor_cool.lung_room_demand is not None
    assert floor_cool.lung_room_demand.request_cool is True

    # 2) Below 0.5 °C physical deadband (tent 26.0 °C, room 25.8 °C): exhaust drops to min_exhaust
    no_grad = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=25.8,
            lung_rh_pct=48.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 45.0),),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=5.0)
            ),
        )
    )
    ng_exh = _cmd_for_role(no_grad, ActuatorRole.EXHAUST_FAN)
    assert ng_exh.level_pct == pytest.approx(25.0)
    assert no_grad.counters.climate_loop.pi_integral_error == pytest.approx(5.0)

    # 3) Drying gradient in (0.5, 0.6] g/m³: keeps drying P-term, freezes integral, engages dehum
    #    24.0 °C / 55.0% RH => AH ≈ 11.98 g/m³; 24.0 °C / 52.5% RH => AH ≈ 11.43 g/m³ (Δ ≈ 0.55)
    floor_dry = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=55.0,
            lung_temp_c=24.0,
            lung_rh_pct=52.5,
            actuators=(
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0),
                ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
            ),
            counters=PersistentCounters(
                last_tick_utc=prev, climate_loop=ClimateLoopState(pi_integral_error=3.0)
            ),
        )
    )
    fd_exh = _cmd_for_role(floor_dry, ActuatorRole.EXHAUST_FAN)
    assert _require_level_pct(fd_exh) > 25.0
    assert fd_exh.reason_key == "passive_exhaust_dehumidifying"
    assert floor_dry.counters.climate_loop.pi_integral_error == pytest.approx(3.0)
    assert _cmd_for_role(floor_dry, ActuatorRole.DEHUMIDIFIER).turn_on is True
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


def test_manual_exhaust_hold_awareness_escalates_cooler_dehum_and_lung_room() -> None:
    """Manual hold below desired exhaust triggers tent cooler/dehum & Lung-Room assist."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    prev = now - timedelta(seconds=30)
    hold_until = now + timedelta(minutes=25)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day high = 25.0 °C

    # 1) Exhaust held low at 30% while tent is +1.0 °C (desired = 41%): cooler & Lung Room step in!
    held_low_cool = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=20.5,
            lung_rh_pct=48.0,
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
    assert _cmd_for_role(held_low_cool, ActuatorRole.COOLER).turn_on is True
    assert held_low_cool.lung_room_demand is not None
    assert held_low_cool.lung_room_demand.request_cool is True
    assert held_low_cool.counters.climate_loop.pi_integral_error == pytest.approx(2.0)

    # 2) Exhaust held OFF during drying need: tent dehumidifier & Lung-Room dehumidify step in!
    held_off_dry = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=56.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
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
    assert _cmd_for_role(held_off_dry, ActuatorRole.DEHUMIDIFIER).turn_on is True
    assert held_off_dry.lung_room_demand is not None
    assert held_off_dry.lung_room_demand.request_dehumidify is True

    # 3) Exhaust held HIGH (80% >= 41% desired) or binary ON (level_pct=None): NOT constrained
    for level in (80.0, None):
        held_high = evaluate_tick(
            make_tick(
                now,
                targets=flower,
                temp_c=26.0,
                rh_pct=50.0,
                lung_temp_c=20.5,
                lung_rh_pct=48.0,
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
        assert _cmd_for_role(held_high, ActuatorRole.COOLER).turn_on is False
        assert held_high.lung_room_demand is not None
        assert held_high.lung_room_demand.request_cool is False
        assert held_high.counters.climate_loop.pi_integral_error == pytest.approx(0.0)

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


def test_advisor_mode_freezes_all_closed_loop_controller_state() -> None:
    """OperatingMode.ADVISOR preserves all closed-loop latches/integrators while updating telemetry."""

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
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=28.0,
            rh_pct=62.0,
            ppfd_umol=500.0,
            lung_temp_c=20.0,
            lung_rh_pct=58.0,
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
    assert res.commands == ()
    assert len(res.planned_commands) > 0
    assert res.advisor_recommendation is not None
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


def test_exhaust_pi_zero_dt_non_finite_cap_inversion_and_multi_fan_exclusion() -> None:
    """Verify PI dt<=0 hold, non-finite sanitization, cap inversion, and multi-fan exclusions."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C
    exh = ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0)

    # 1) Zero-dt and backwards-clock ticks hold PI integral unchanged (both warm and in-band).
    for temp_c in (27.0, 24.5):
        zero_dt = evaluate_tick(
            make_tick(
                now,
                targets=flower,
                temp_c=temp_c,
                rh_pct=50.0,
                lung_temp_c=20.0,
                lung_rh_pct=48.0,
                actuators=(exh,),
                counters=PersistentCounters(
                    last_tick_utc=now,
                    climate_loop=ClimateLoopState(pi_integral_error=6.0),
                ),
            )
        )
        assert zero_dt.counters.climate_loop.pi_integral_error == pytest.approx(6.0)

    backwards = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=(exh,),
            counters=PersistentCounters(
                last_tick_utc=now + timedelta(seconds=15),
                climate_loop=ClimateLoopState(pi_integral_error=6.0),
            ),
        )
    )
    assert backwards.counters.climate_loop.pi_integral_error == pytest.approx(6.0)

    # 2) Rapid sub-3s event tick scales proportionally instead of clamping up to 0.1 (3s).
    sub_3s = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=(exh,),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(milliseconds=600),
                climate_loop=ClimateLoopState(pi_integral_error=0.0),
            ),
        )
    )
    # 1.0 °C * 0.25 * (0.6 / 30.0) = 0.005 (not 0.025 from a 3s floor).
    assert sub_3s.counters.climate_loop.pi_integral_error == pytest.approx(0.005)

    # 3) Negative or non-finite persisted pi_integral_error sanitizes cleanly without poisoning.
    for corrupt_i in (-12.0, math.nan, math.inf):
        res_sanitized = evaluate_tick(
            make_tick(
                now,
                targets=flower,
                temp_c=24.5,
                rh_pct=50.0,
                lung_temp_c=20.0,
                lung_rh_pct=48.0,
                actuators=(exh,),
                counters=PersistentCounters(
                    last_tick_utc=now - timedelta(seconds=30),
                    climate_loop=ClimateLoopState(pi_integral_error=corrupt_i),
                ),
            )
        )
        assert res_sanitized.counters.climate_loop.pi_integral_error == pytest.approx(0.0)

    # 4) Excluded spare exhaust fan must NOT freeze PI on the active exhaust fan.
    res_two_fans = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=(
                ActuatorStateSnapshot(
                    "fan.exh_spare", ActuatorRole.EXHAUST_FAN, False, 0.0, excluded=True
                ),
                exh,
            ),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(pi_integral_error=2.0),
            ),
        )
    )
    assert res_two_fans.counters.climate_loop.pi_integral_error > 2.0

    # 5) Expired timed exclusion with low manual hold still flags hold_constrained (cooler runs).
    expired_excl_held = ActuatorStateSnapshot(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        True,
        25.0,
        excluded=True,
        excluded_until=now - timedelta(minutes=1),
        manual_hold_until=now + timedelta(minutes=10),
    )
    res_exp_excl = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=(
                expired_excl_held,
                ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
            ),
            counters=PersistentCounters(last_tick_utc=now - timedelta(seconds=30)),
        )
    )
    assert _cmd_for_role(res_exp_excl, ActuatorRole.COOLER).turn_on is True
    assert res_exp_excl.lung_room_demand is not None
    assert res_exp_excl.lung_room_demand.request_cool is True
    assert res_exp_excl.counters.climate_loop.pi_integral_error == pytest.approx(0.0)

    # 6) Direct compute_exhaust_plan guards cap inversions (min > max) and NaN bounds/errors.
    snap = make_tick(
        now,
        targets=flower,
        temp_c=26.0,
        rh_pct=50.0,
        lung_temp_c=20.0,
        lung_rh_pct=48.0,
        actuators=(exh,),
        counters=PersistentCounters(last_tick_utc=now - timedelta(seconds=30)),
    )
    ctx = _make_exhaust_ctx(snap)
    needs = _make_cooling_needs(flower)

    inv_plan = compute_exhaust_plan(
        ctx,
        needs,
        min_exhaust=60.0,
        max_exhaust=40.0,
        comfort_max_exhaust=30.0,
        has_heating_or_dehum=False,
    )
    assert inv_plan.desired_exhaust == pytest.approx(60.0)
    assert inv_plan.effective_fan_cap == pytest.approx(60.0)

    nan_plan = compute_exhaust_plan(
        replace(ctx, dt_seconds=math.nan),
        replace(needs, temp_err=math.nan, cooling_vs_humidity_share=math.nan),
        min_exhaust=math.nan,
        max_exhaust=math.nan,
        comfort_max_exhaust=math.nan,
        has_heating_or_dehum=False,
    )
    assert math.isfinite(nan_plan.desired_exhaust)
    assert nan_plan.desired_exhaust == pytest.approx(0.0)
    assert nan_plan.effective_fan_cap == pytest.approx(100.0)


def test_exhaust_plan_safety_purge_cap_passive_heating_vpd_headroom_and_failsafe() -> None:
    """Verify safety-purge cap metadata, passive heating, VPD headroom cooling, & temp failsafe."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    exh = ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 30.0)
    snap = make_tick(
        now,
        targets=flower,
        temp_c=26.0,
        rh_pct=50.0,
        actuators=(exh,),
        counters=PersistentCounters(last_tick_utc=now - timedelta(seconds=30)),
    )

    # 1) Safety purges bypass quiet cap, honor max_exhaust, and emit safety_purge_capped LimitInfo.
    therm_plan = compute_exhaust_plan(
        _make_exhaust_ctx(snap, thermal_shutoff_active=True),
        _make_cooling_needs(flower),
        min_exhaust=25.0,
        max_exhaust=70.0,
        comfort_max_exhaust=45.0,
        has_heating_or_dehum=False,
    )
    assert therm_plan.desired_exhaust == pytest.approx(70.0)
    assert therm_plan.exhaust_reason == "emergency_thermal_purge"
    assert therm_plan.commands[0].priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert therm_plan.commands[0].limit == LimitInfo(
        kind="user_max", unconstrained_pct=100.0, applied_pct=70.0, safety_purge_capped=True
    )

    mold_needs = replace(
        _make_cooling_needs(flower, need_cooling=False, can_vent_cool=False),
        mold_risk=True,
        need_drying=True,
        can_vent_dry=True,
        drying_gradient_exhausted=False,
    )
    mold_plan = compute_exhaust_plan(
        _make_exhaust_ctx(snap),
        mold_needs,
        min_exhaust=25.0,
        max_exhaust=80.0,
        comfort_max_exhaust=45.0,
        has_heating_or_dehum=False,
    )
    assert mold_plan.desired_exhaust == pytest.approx(80.0)
    assert mold_plan.exhaust_reason == "mold_guard_purge"
    assert mold_plan.commands[0].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert mold_plan.commands[0].limit == LimitInfo(
        kind="user_max", unconstrained_pct=100.0, applied_pct=80.0, safety_purge_capped=True
    )

    # 2) Passive exhaust heating ramps P-term and integrates PI cleanly.
    heat_needs = replace(
        _make_cooling_needs(
            flower, t_tent=20.0, temp_err=-2.0, need_cooling=False, can_vent_cool=False
        ),
        need_heating=True,
        can_vent_heat=True,
        passive_heat_allowed=True,
    )
    heat_plan = compute_exhaust_plan(
        _make_exhaust_ctx(snap),
        heat_needs,
        min_exhaust=25.0,
        max_exhaust=100.0,
        comfort_max_exhaust=100.0,
        has_heating_or_dehum=False,
    )
    # P = 2.0 * 16 = 32.0; I = 2.0 * 0.25 = 0.5 -> 25.0 + 32.0 + 0.5 * 2.0 = 58.0%
    assert heat_plan.exhaust_reason == "passive_exhaust_heating"
    assert heat_plan.pi_integral == pytest.approx(0.5)
    assert heat_plan.desired_exhaust == pytest.approx(58.0)

    # 3) VPD thermal headroom cooling applies scaled proportional gain (0.75 * Kp).
    vpd_needs = replace(
        _make_cooling_needs(
            flower, t_tent=24.5, temp_err=0.0, need_cooling=False, can_vent_cool=False
        ),
        vpd_headroom_cool=True,
        vpd_headroom_cool_err=1.0,
    )
    vpd_plan = compute_exhaust_plan(
        _make_exhaust_ctx(snap),
        vpd_needs,
        min_exhaust=25.0,
        max_exhaust=100.0,
        comfort_max_exhaust=100.0,
        has_heating_or_dehum=False,
    )
    # 25.0 + 1.0 * 16.0 * 0.75 = 37.0%
    assert vpd_plan.exhaust_reason == "vpd_thermal_headroom_cooling"
    assert vpd_plan.desired_exhaust == pytest.approx(37.0)

    # 4) Missing-temp failsafe enforces P1 floor past quiet cap and reports user_max when clipped.
    fs_snap = make_tick(
        now,
        targets=flower,
        temp_c=None,
        rh_pct=50.0,
        actuators=(exh,),
        config=ControllerConfig(missing_temp_exhaust_floor_pct=60.0),
        counters=PersistentCounters(last_tick_utc=now - timedelta(seconds=30)),
    )
    fs_needs = replace(
        _make_cooling_needs(
            flower, t_tent=None, temp_err=0.0, need_cooling=False, can_vent_cool=False
        ),
        missing_temp_failsafe=True,
    )
    fs_plan = compute_exhaust_plan(
        _make_exhaust_ctx(fs_snap),
        fs_needs,
        min_exhaust=25.0,
        max_exhaust=100.0,
        comfort_max_exhaust=45.0,
        has_heating_or_dehum=False,
    )
    assert fs_plan.desired_exhaust == pytest.approx(60.0)
    assert fs_plan.exhaust_reason == "missing_temp_failsafe_exhaust"
    assert fs_plan.commands[0].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert fs_plan.commands[0].limit is None

    fs_capped = compute_exhaust_plan(
        _make_exhaust_ctx(fs_snap),
        fs_needs,
        min_exhaust=25.0,
        max_exhaust=50.0,
        comfort_max_exhaust=45.0,
        has_heating_or_dehum=False,
    )
    assert fs_capped.desired_exhaust == pytest.approx(50.0)
    assert fs_capped.commands[0].limit == LimitInfo(
        kind="user_max", unconstrained_pct=60.0, applied_pct=50.0
    )


def test_update_exhaust_saturation_non_finite_and_negative_inputs() -> None:
    """Exhaust saturation debounce handles hysteresis, non-finite inputs, zero cap, and holds."""
    # NaN / negative dt must NEVER spike saturation to 180s or drive it negative.
    for bad_dt in (math.nan, -30.0, 0.0, math.inf):
        sec, sat = update_exhaust_saturation(
            60.0,
            has_exhaust=True,
            needs_cooling_or_drying=True,
            exhaust_retaining=False,
            hold_constrained=False,
            desired_exhaust=100.0,
            effective_fan_cap=100.0,
            dt_seconds=bad_dt,
        )
        assert sec == pytest.approx(60.0)
        assert sat is False

    # Corrupt prev_saturated_seconds (NaN / negative / +inf) sanitizes cleanly.
    for bad_prev in (math.nan, -20.0, math.inf):
        sec, sat = update_exhaust_saturation(
            bad_prev,
            has_exhaust=True,
            needs_cooling_or_drying=True,
            exhaust_retaining=False,
            hold_constrained=False,
            desired_exhaust=50.0,
            effective_fan_cap=100.0,
            dt_seconds=30.0,
        )
        assert sec == pytest.approx(0.0)
        assert sat is False

    # Non-finite desired_exhaust or zero cap never falsely saturates.
    sec_nan, sat_nan = update_exhaust_saturation(
        180.0,
        has_exhaust=True,
        needs_cooling_or_drying=True,
        exhaust_retaining=False,
        hold_constrained=False,
        desired_exhaust=math.nan,
        effective_fan_cap=100.0,
        dt_seconds=30.0,
    )
    assert sec_nan == pytest.approx(150.0)
    assert sat_nan is False

    sec_zero_cap, sat_zero_cap = update_exhaust_saturation(
        180.0,
        has_exhaust=True,
        needs_cooling_or_drying=True,
        exhaust_retaining=False,
        hold_constrained=False,
        desired_exhaust=0.0,
        effective_fan_cap=0.0,
        dt_seconds=30.0,
    )
    assert sec_zero_cap == pytest.approx(150.0)
    assert sat_zero_cap is False

    # [90%, 95%) hysteresis band holds timer steady without decaying or falsely tripping.
    sec_hyst_mid, sat_hyst_mid = update_exhaust_saturation(
        120.0,
        has_exhaust=True,
        needs_cooling_or_drying=True,
        exhaust_retaining=False,
        hold_constrained=False,
        desired_exhaust=92.0,
        effective_fan_cap=100.0,
        dt_seconds=30.0,
    )
    assert sec_hyst_mid == pytest.approx(120.0)
    assert sat_hyst_mid is False

    sec_hyst_sat, sat_hyst_sat = update_exhaust_saturation(
        180.0,
        has_exhaust=True,
        needs_cooling_or_drying=True,
        exhaust_retaining=False,
        hold_constrained=False,
        desired_exhaust=90.0,
        effective_fan_cap=100.0,
        dt_seconds=30.0,
    )
    assert sec_hyst_sat == pytest.approx(180.0)
    assert sat_hyst_sat is True

    # Manual hold constraint prevents false saturation and decays the debounce timer.
    sec_held, sat_held = update_exhaust_saturation(
        180.0,
        has_exhaust=True,
        needs_cooling_or_drying=True,
        exhaust_retaining=False,
        hold_constrained=True,
        desired_exhaust=100.0,
        effective_fan_cap=100.0,
        dt_seconds=30.0,
    )
    assert sec_held == pytest.approx(150.0)
    assert sat_held is False


def test_mold_approach_zone_graduated_p1_release_hysteresis_and_bumpless_transfer() -> None:
    """Verify P3 mold approach, graduated P1 purge, -1.5% hysteresis, fail-closed, and handoff."""
    now = datetime(2026, 6, 15, 2, 0, tzinfo=UTC)
    veg_akf = resolve_effective_targets(GrowthPhase.EARLY_VEG, carbon_filter_installed=True)
    # Early veg with AKF: target_rh=[55, 65], effective_max_rh_pct=68.0, approach floor=65.5.
    exh = ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 10.0)
    hum = ActuatorStateSnapshot("switch.hum", ActuatorRole.HUMIDIFIER, True)
    heater = ActuatorStateSnapshot("switch.heat", ActuatorRole.HEATER, False)
    cfg = ControllerConfig(min_exhaust_pct=10.0, max_exhaust_pct=80.0, lights_on_time=time(6, 0))

    # 1) Live-replay dark spread: CanRH=64.5% (in band) while lower/controller probe=67.5%
    #    engages smooth P3 mold-approach drying without hitting P1 and blocks humidifying/headroom.
    res_approach = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=64.5,
                mold_relative_humidity_pct=67.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh, hum, heater),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(humidifier_latched=True),
            ),
            config=cfg,
        )
    )
    app_exh = _require_cmd(res_approach.commands, ActuatorRole.EXHAUST_FAN)
    app_hum = _require_cmd(res_approach.commands, ActuatorRole.HUMIDIFIER)
    assert app_exh.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert app_exh.reason_key == "passive_exhaust_dehumidifying"
    assert app_exh.level_pct is not None and app_exh.level_pct > 25.0
    assert res_approach.counters.climate_loop.pi_integral_error > 0.0
    assert res_approach.counters.climate_loop.mold_guard_latched is False
    assert app_hum.turn_on is False

    # 2) In DRYING phase, mold_approach_excess > 0 counts as active passive drying equilibrium.
    drying = resolve_effective_targets(GrowthPhase.DRYING, carbon_filter_installed=True)
    res_dry_app = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=drying,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=19.0,
                relative_humidity_pct=60.0,
                mold_relative_humidity_pct=64.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=18.0, relative_humidity_pct=45.0
            ),
            actuators=(exh,),
            config=cfg,
        )
    )
    assert res_dry_app.active_moisture_intervention is True

    # 3) Mild P1 RH breach (+0.5 %RH above 68.0%): graduated purge (<80%), no phantom user_max,
    #    and bumpless transfer keeps pi_integral >= handoff floor even when CanRH is in band.
    res_mild = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            local_time=time(2, 0, 30),
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=64.5,
                mold_relative_humidity_pct=68.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh,),
            counters=PersistentCounters(last_tick_utc=now),
            config=cfg,
        )
    )
    mild_exh = _require_cmd(res_mild.commands, ActuatorRole.EXHAUST_FAN)
    assert mild_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert mild_exh.reason_key == "mold_guard_purge"
    # 10 + (0.45 + 0.55 * 0.5/3) * 90 = 58.75 -> 58.8%
    assert mild_exh.level_pct == pytest.approx(58.8)
    assert mild_exh.limit is None
    assert res_mild.counters.climate_loop.mold_guard_latched is True
    assert res_mild.counters.climate_loop.pi_integral_error >= 9.0

    # Tight user cap (max=45%) on mild P1 emits truthful unconstrained_pct=58.8% (not 100%).
    res_mild_capped = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
            local_time=time(2, 0, 30),
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=64.5,
                mold_relative_humidity_pct=68.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh,),
            config=ControllerConfig(
                min_exhaust_pct=10.0, max_exhaust_pct=45.0, lights_on_time=time(6, 0)
            ),
        )
    )
    mc_exh = _require_cmd(res_mild_capped.commands, ActuatorRole.EXHAUST_FAN)
    assert mc_exh.limit == LimitInfo(
        kind="user_max",
        unconstrained_pct=58.8,
        applied_pct=45.0,
        safety_purge_capped=True,
    )

    # 4) Release hysteresis holds mold_guard_latched in (66.5, 68.0], releases at <= 66.5,
    #    unlatches on offline RH probe, and stays stateless in ADVISOR mode.
    res_hold = evaluate_tick(
        make_tick(
            now + timedelta(seconds=60),
            local_time=time(2, 1),
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=64.5,
                mold_relative_humidity_pct=67.2,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh,),
            counters=res_mild.counters,
            config=cfg,
        )
    )
    hold_exh = _require_cmd(res_hold.commands, ActuatorRole.EXHAUST_FAN)
    assert hold_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert hold_exh.reason_key == "mold_guard_purge"
    assert res_hold.counters.climate_loop.mold_guard_latched is True

    res_release = evaluate_tick(
        make_tick(
            now + timedelta(seconds=90),
            local_time=time(2, 1, 30),
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=64.5,
                mold_relative_humidity_pct=66.5,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh,),
            counters=res_hold.counters,
            config=cfg,
        )
    )
    rel_exh = _require_cmd(res_release.commands, ActuatorRole.EXHAUST_FAN)
    assert rel_exh.priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert res_release.counters.climate_loop.mold_guard_latched is False
    # Bumpless handoff + slew-down avoids collapsing straight to 10%.
    assert rel_exh.level_pct is not None and rel_exh.level_pct > 25.0

    # Offline RH probe unlatches cleanly.
    res_offline = evaluate_tick(
        make_tick(
            now + timedelta(seconds=90),
            local_time=time(2, 1, 30),
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=None,
                mold_relative_humidity_pct=None,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh,),
            counters=res_hold.counters,
            config=cfg,
        )
    )
    assert res_offline.counters.climate_loop.mold_guard_latched is False

    # Advisor ignores frozen mold_guard_latched in release band.
    res_adv = evaluate_tick(
        make_tick(
            now + timedelta(seconds=90),
            local_time=time(2, 1, 30),
            operating_mode=OperatingMode.ADVISOR,
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=64.5,
                mold_relative_humidity_pct=67.2,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh,),
            counters=res_hold.counters,
            config=cfg,
        )
    )
    adv_exh = _require_cmd(res_adv.planned_commands, ActuatorRole.EXHAUST_FAN)
    assert adv_exh.priority is PriorityTier.P3_AGRONOMIC_TARGET

    # 5) Fail-closed: severe RH breach (>= +3.0%) and direct ClimateNeeds(mold_risk=True) hit cap.
    res_severe = evaluate_tick(
        make_tick(
            now,
            local_time=time(2, 0),
            targets=veg_akf,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=21.5,
                relative_humidity_pct=64.5,
                mold_relative_humidity_pct=71.2,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=19.0, relative_humidity_pct=50.0
            ),
            actuators=(exh,),
            config=cfg,
        )
    )
    sev_exh = _require_cmd(res_severe.commands, ActuatorRole.EXHAUST_FAN)
    assert sev_exh.level_pct == pytest.approx(80.0)
    assert sev_exh.limit == LimitInfo(
        kind="user_max",
        unconstrained_pct=100.0,
        applied_pct=80.0,
        safety_purge_capped=True,
    )

    direct_ctx = _make_exhaust_ctx(
        make_tick(now, targets=veg_akf, temp_c=21.5, rh_pct=64.5, actuators=(exh,), config=cfg)
    )
    direct_mold = compute_exhaust_plan(
        direct_ctx,
        replace(
            _make_cooling_needs(veg_akf, temp_err=0.0, need_cooling=False, can_vent_cool=True),
            mold_risk=True,
            need_drying=True,
            can_vent_dry=True,
        ),
        min_exhaust=10.0,
        max_exhaust=80.0,
        comfort_max_exhaust=80.0,
        has_heating_or_dehum=False,
    )
    assert direct_mold.desired_exhaust == pytest.approx(80.0)
    assert direct_mold.commands[0].limit == LimitInfo(
        kind="user_max",
        unconstrained_pct=100.0,
        applied_pct=80.0,
        safety_purge_capped=True,
    )


def test_pi_cliff_drop_fix_and_out_of_band_frozen_integral_safety() -> None:
    """In-band recovery coasts down smoothly while out-of-band blocked intake stays at safe_min."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    exh = ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 40.0)
    snap = make_tick(
        now,
        targets=flower,
        temp_c=23.0,
        rh_pct=50.0,
        actuators=(exh,),
        counters=PersistentCounters(
            last_tick_utc=now - timedelta(seconds=30),
            climate_loop=ClimateLoopState(pi_integral_error=15.0),
        ),
    )
    ctx = _make_exhaust_ctx(snap)

    # 1) True in-band recovery with permissible cool intake coasts down cleanly as odor_baseline.
    in_band_plan = compute_exhaust_plan(
        ctx,
        replace(
            _make_cooling_needs(
                flower,
                t_tent=23.0,
                temp_err=0.0,
                need_cooling=False,
                can_vent_cool=True,
            ),
            can_vent_dry=False,
        ),
        min_exhaust=10.0,
        max_exhaust=80.0,
        comfort_max_exhaust=80.0,
        has_heating_or_dehum=False,
    )
    # 15.0 * 0.6 - 0.5 = 8.5 -> 10.0 + 8.5 * 2.0 = 27.0%
    assert in_band_plan.desired_exhaust == pytest.approx(27.0)
    assert in_band_plan.exhaust_reason == "odor_baseline"
    assert in_band_plan.commands[0].limit is None

    # 2) Out-of-band cooling with blocked hot intake (can_vent_cool=False) stays strictly safe_min.
    hot_attic_plan = compute_exhaust_plan(
        ctx,
        replace(
            _make_cooling_needs(
                flower,
                t_tent=27.0,
                temp_err=2.0,
                need_cooling=True,
                can_vent_cool=False,
            ),
            can_vent_dry=False,
        ),
        min_exhaust=10.0,
        max_exhaust=80.0,
        comfort_max_exhaust=80.0,
        has_heating_or_dehum=False,
    )
    assert hot_attic_plan.desired_exhaust == pytest.approx(10.0)
    assert hot_attic_plan.exhaust_reason == "odor_baseline"

    # 3) In-band with warm/humid intake: stays at safe_min above midpoint (24.5 °C) and coasts
    #    down cleanly when at/below midpoint (24.2 °C).
    warm_intake_above = compute_exhaust_plan(
        ctx,
        replace(
            _make_cooling_needs(
                flower,
                t_tent=24.8,
                temp_err=0.0,
                need_cooling=False,
                can_vent_cool=False,
            ),
            can_vent_dry=False,
            can_vent_heat=True,
        ),
        min_exhaust=10.0,
        max_exhaust=80.0,
        comfort_max_exhaust=80.0,
        has_heating_or_dehum=False,
    )
    assert warm_intake_above.desired_exhaust == pytest.approx(10.0)

    warm_intake_below = compute_exhaust_plan(
        ctx,
        replace(
            _make_cooling_needs(
                flower,
                t_tent=24.2,
                temp_err=0.0,
                need_cooling=False,
                can_vent_cool=False,
            ),
            can_vent_dry=False,
            can_vent_heat=True,
        ),
        min_exhaust=10.0,
        max_exhaust=80.0,
        comfort_max_exhaust=80.0,
        has_heating_or_dehum=False,
    )
    assert warm_intake_below.desired_exhaust == pytest.approx(27.0)

    # 4) Synthetic high_temp_override with proportional==0 still fails closed to max_exhaust.
    ht_fallback = compute_exhaust_plan(
        ctx,
        replace(
            _make_cooling_needs(
                flower,
                t_tent=24.0,
                temp_err=0.0,
                need_cooling=True,
                can_vent_cool=True,
            ),
            high_temp_override=True,
        ),
        min_exhaust=10.0,
        max_exhaust=60.0,
        comfort_max_exhaust=60.0,
        has_heating_or_dehum=False,
    )
    assert ht_fallback.desired_exhaust == pytest.approx(60.0)
    assert ht_fallback.commands[0].limit == LimitInfo(
        kind="user_max", unconstrained_pct=100.0, applied_pct=60.0
    )


def test_exhaust_slew_rate_limit_holds_tending_and_limit_suppression() -> None:
    """Verify P2/P3 slew limits, P0/P1 unthrottled jump, dt edges, holds, tending, and Advisor."""
    now = datetime(2026, 6, 15, 17, 50, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    exh = ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 10.0)
    cfg = ControllerConfig(min_exhaust_pct=10.0, max_exhaust_pct=80.0, lights_on_time=time(6, 0))

    # 1) P2 pre_dark_purge ramps +15%/tick (10 -> 25 -> 40) and suppresses upper LimitInfo mid-ramp.
    base_counters = PersistentCounters(
        last_tick_utc=now - timedelta(seconds=30),
        climate_loop=ClimateLoopState(last_exhaust_pct=10.0),
    )
    res_up1 = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=24.5,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=35.0,
            actuators=(exh,),
            counters=base_counters,
            config=ControllerConfig(
                min_exhaust_pct=10.0, max_exhaust_pct=55.0, lights_on_time=time(6, 0)
            ),
        )
    )
    up1_exh = _require_cmd(res_up1.commands, ActuatorRole.EXHAUST_FAN)
    assert up1_exh.reason_key == "pre_dark_purge"
    assert up1_exh.level_pct == pytest.approx(25.0)
    assert up1_exh.limit is None

    # 2) dt=0 holds cleanly on P2/P3; dt=0.1s advances last_exhaust_pct at 3 decimals (no stall).
    res_dt0 = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=24.5,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=35.0,
            actuators=(exh,),
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(last_exhaust_pct=25.0),
            ),
            config=cfg,
        )
    )
    assert _require_cmd(res_dt0.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(25.0)

    res_subsec = evaluate_tick(
        make_tick(
            now + timedelta(milliseconds=100),
            local_time=time(17, 50),
            targets=flower,
            temp_c=24.5,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=35.0,
            actuators=(exh,),
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(last_exhaust_pct=25.0),
            ),
            config=cfg,
        )
    )
    assert res_subsec.counters.climate_loop.last_exhaust_pct == pytest.approx(25.05)

    # 3) Reboot (dt=600s -> slew_dt_scale=20.0) syncs immediately without capping at 4x.
    res_reboot = evaluate_tick(
        make_tick(
            now + timedelta(seconds=600),
            local_time=time(17, 55),
            targets=flower,
            temp_c=24.5,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=35.0,
            actuators=(exh,),
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(last_exhaust_pct=10.0),
            ),
            config=cfg,
        )
    )
    assert _require_cmd(res_reboot.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(
        70.0
    )

    # 4) Downward slew (-10%/tick) suppresses user_min while coasting above safe_min, and respects
    #    tighter quiet_hours effective_fan_cap immediately.
    res_down = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=19.0,
            rh_pct=45.0,
            lung_temp_c=17.0,
            lung_rh_pct=45.0,
            actuators=(exh,),
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(last_exhaust_pct=50.0),
            ),
            config=cfg,
        )
    )
    down_exh = _require_cmd(res_down.commands, ActuatorRole.EXHAUST_FAN)
    assert down_exh.reason_key == "retain_heat_or_moisture"
    assert down_exh.level_pct == pytest.approx(40.0)
    assert down_exh.limit is None

    # 5) P1 safety override jumps UP unthrottled (even on dt=0) and slews DOWN smoothly.
    res_p1_up = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=23.0,
            rh_pct=65.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
            actuators=(exh,),
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(last_exhaust_pct=10.0),
            ),
            config=cfg,
        )
    )
    assert _require_cmd(res_p1_up.commands, ActuatorRole.EXHAUST_FAN).level_pct == pytest.approx(
        80.0
    )

    # 6) Advisor mode ignores last_exhaust_pct (completely stateless).
    res_adv = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            operating_mode=OperatingMode.ADVISOR,
            targets=flower,
            temp_c=24.5,
            rh_pct=55.0,
            lung_temp_c=20.0,
            lung_rh_pct=35.0,
            actuators=(exh,),
            counters=base_counters,
            config=cfg,
        )
    )
    assert _require_cmd(res_adv.planned_commands, ActuatorRole.EXHAUST_FAN).level_pct == (
        pytest.approx(70.0)
    )

    # 7) Held exhaust fans: mixed free+held does not pin the unheld fan, while all-held fans
    # seed last_exhaust_pct and keep hold_constrained=True even on fast sub-2s event ticks.
    mixed_exh = (
        ActuatorStateSnapshot("fan.exh_free", ActuatorRole.EXHAUST_FAN, True, 50.0),
        ActuatorStateSnapshot(
            "fan.exh_held",
            ActuatorRole.EXHAUST_FAN,
            True,
            22.0,
            manual_hold_until=now + timedelta(minutes=10),
        ),
    )
    res_mixed = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=mixed_exh,
            config=cfg,
        )
    )
    assert res_mixed.counters.climate_loop.last_exhaust_pct is not None
    assert res_mixed.counters.climate_loop.last_exhaust_pct > 25.0

    all_held_exh = (
        ActuatorStateSnapshot(
            "fan.exh_held",
            ActuatorRole.EXHAUST_FAN,
            True,
            22.0,
            manual_hold_until=now + timedelta(minutes=10),
        ),
    )
    res_held = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=all_held_exh,
            config=cfg,
        )
    )
    assert res_held.counters.climate_loop.last_exhaust_pct == pytest.approx(22.0)

    # Sub-2s event tick while single fan is held at 45% in a warm+humid P3 tent (below P1 mold
    # ceiling): unslewed_exhaust > 60% keeps hold_constrained=True so heat-trapped dehum stays off.
    sub2s_held = (
        ActuatorStateSnapshot(
            "fan.exh_held",
            ActuatorRole.EXHAUST_FAN,
            True,
            45.0,
            manual_hold_until=now + timedelta(minutes=10),
        ),
        ActuatorStateSnapshot("switch.dehum", ActuatorRole.DEHUMIDIFIER, False),
    )
    res_sub2s = evaluate_tick(
        make_tick(
            now + timedelta(seconds=1),
            local_time=time(12, 0, 1),
            targets=resolve_effective_targets(GrowthPhase.EARLY_VEG),
            temp_c=26.5,
            rh_pct=66.5,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
            actuators=sub2s_held,
            counters=PersistentCounters(
                last_tick_utc=now,
                climate_loop=ClimateLoopState(pi_integral_error=22.0, last_exhaust_pct=45.0),
            ),
            config=cfg,
        )
    )
    dehum_cmd = _require_cmd(res_sub2s.commands, ActuatorRole.DEHUMIDIFIER)
    assert dehum_cmd.turn_on is False
    assert dehum_cmd.reason_key == "dehumidifier_heat_trap_guard"

    held_off = (
        ActuatorStateSnapshot(
            "fan.exh_off",
            ActuatorRole.EXHAUST_FAN,
            False,
            None,
            manual_hold_until=now + timedelta(minutes=10),
        ),
    )
    res_held_off = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=held_off,
            config=cfg,
        )
    )
    assert res_held_off.counters.climate_loop.last_exhaust_pct == pytest.approx(0.0)

    held_none = (
        ActuatorStateSnapshot(
            "fan.exh_none",
            ActuatorRole.EXHAUST_FAN,
            True,
            None,
            manual_hold_until=now + timedelta(minutes=10),
        ),
    )
    res_held_none = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=held_none,
            config=cfg,
        )
    )
    assert res_held_none.counters.climate_loop.last_exhaust_pct is not None
    assert res_held_none.counters.climate_loop.last_exhaust_pct > 20.0

    # 8) Tending pause seeds last_exhaust_pct to tending_exhaust so post-tending ramps smoothly.
    res_tend = evaluate_tick(
        make_tick(
            now,
            local_time=time(12, 0),
            targets=flower,
            temp_c=27.0,
            rh_pct=50.0,
            actuators=(exh,),
            maintenance_pause_until=now + timedelta(minutes=5),
            config=cfg,
        )
    )
    assert res_tend.counters.climate_loop.last_exhaust_pct == pytest.approx(10.0)


def test_cooling_vs_humidity_share_continuity_across_vpd_edge() -> None:
    """When VPD is active, cooling_vs_humidity_share varies continuously across vpd_err=0."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    # Day early veg: temp=[22, 26], target_rh=[55, 65], target_leaf_vpd=[0.8, 1.1].
    # At T=27.0 °C (temp_err=+1.0), RH=52% -> rh_deficit=3% while leaf_vpd is just above 1.1.
    exh = ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 20.0)
    res_small = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX,
                temperature_c=27.0,
                relative_humidity_pct=52.0,
                leaf_temperature_c=24.0,
            ),
            lung_room=ZoneEnvironment(
                ZoneKind.LUNG_ROOM, temperature_c=20.0, relative_humidity_pct=35.0
            ),
            actuators=(exh,),
        )
    )
    # At T=27, T_leaf=24, RH=52%: es(24)=2.985, ea=3.565*0.52=1.854 -> leaf_vpd=1.131 (err=0.031).
    # Cool urgency = 1.0 * 10 = 10.0; dry urgency = 0.031 * 25 = 0.775 -> share ~ 0.93 (no jump!).
    exh_cmd = _require_cmd(res_small.commands, ActuatorRole.EXHAUST_FAN)
    assert exh_cmd.reason_key == "balanced_exhaust_cooling_vs_humidity"
    assert exh_cmd.level_pct is not None and exh_cmd.level_pct > 30.0
