"""Tests for the climate PI control loop, exhaust authority, conflict matrix, and simulator."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    ControllerStatus,
    GrowthPhase,
    LightIntensityMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    evaluate_tick,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.photoperiod import (
    evaluate_photoperiod_window,
    integrate_dli_step,
)
from tools.simulate_climate import main as sim_main
from tools.simulate_climate import run_simulation

from ._helpers import full_actuators, make_tick


def test_standalone_24h_climate_simulator_invariants() -> None:
    """Verify 24h closed-loop simulation maintains zero actuator conflicts and realistic DLI."""
    summary = run_simulation(phase=GrowthPhase.LATE_FLOWER, hours=24, step_seconds=120)
    assert summary.steps == 720
    assert summary.simultaneous_heat_and_cool_ticks == 0
    assert summary.simultaneous_hum_and_dehum_ticks == 0
    assert summary.final_dli_mol_m2_d > 25.0
    assert 16.0 <= summary.min_temp_c <= summary.max_temp_c <= 30.0
    assert sim_main(["--phase", "early_veg", "--hours", "2"]) == 0


def test_simulator_curing_phase_step_guards_and_cli() -> None:
    """Verify simulator handles CURING phase without KeyError and validates inputs."""
    curing_summary = run_simulation(phase=GrowthPhase.CURING, hours=2, step_seconds=300)
    assert curing_summary.steps > 0
    assert curing_summary.simultaneous_heat_and_cool_ticks == 0
    assert curing_summary.simultaneous_hum_and_dehum_ticks == 0
    assert sim_main(["--phase", "curing", "--hours", "1"]) == 0

    with pytest.raises(ValueError, match="step_seconds"):
        run_simulation(hours=1, step_seconds=0)
    with pytest.raises(ValueError, match="hours"):
        run_simulation(hours=0, step_seconds=60)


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
        make_tick(now, targets=targets, temp_c=17.0, rh_pct=45.0, actuators=bare_acts)
    )
    assert cold_bare.status is not ControllerStatus.HEATING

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
    assert across_midnight.counters.accumulated_dli_mol_m2_d > 11.5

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
    assert new_photo_day.counters.accumulated_dli_mol_m2_d < 1.0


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
    hum_cmd = next(c for c in res.commands if c.role is ActuatorRole.HUMIDIFIER)
    assert hum_cmd.turn_on is False
    assert res.lung_room_demand is not None
    assert res.lung_room_demand.request_humidify is False


def test_thermal_hysteresis_empty_tank_cutoff_pi_freeze_dli_clipping_and_dst() -> None:
    """Verify thermal hysteresis, empty-tank cutoff, PI hold/pause reset, DLI clipping, & DST."""
    from zoneinfo import ZoneInfo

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
    assert (
        next(c for c in t_still_hot.commands if c.role is ActuatorRole.GROW_LIGHT).turn_on is False
    )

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
    assert (
        next(
            c for c in t_sensor_lost_while_latched.commands if c.role is ActuatorRole.GROW_LIGHT
        ).turn_on
        is False
    )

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
        make_tick(now, targets=flower, temp_c=24.0, rh_pct=28.0, actuators=(dry_hum, dry_dehum))
    )
    hum_cmd = next(c for c in res_empty_hum.commands if c.actuator_id == "hum.tent")
    dehum_cmd = next(c for c in res_empty_hum.commands if c.actuator_id == "dehum.tent")
    assert hum_cmd.turn_on is False
    assert hum_cmd.reason_key == "humidifier_tank_empty_or_idle"
    assert dehum_cmd.turn_on is False
    assert dehum_cmd.reason_key == "dehumidifier_tank_empty_or_idle"

    res_empty_dehum = evaluate_tick(
        make_tick(now, targets=flower, temp_c=24.0, rh_pct=75.0, actuators=(dry_hum, dry_dehum))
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
    a_hot_cmds = {c.role: c for c in case_a_hot.commands}
    assert (a_hot_cmds[ActuatorRole.EXHAUST_FAN].level_pct or 0.0) > 60.0
    assert a_hot_cmds[ActuatorRole.HUMIDIFIER].turn_on is False
    assert a_hot_cmds[ActuatorRole.HUMIDIFIER].reason_key == "humidifier_suspended_for_exhaust"
    assert a_hot_cmds[ActuatorRole.COOLER].turn_on is True
    assert dict(case_a_hot.counters.role_load)["cooler"].demand_hours > 0.0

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
    syn_exh = next(c for c in case_a_synergy.commands if c.role is ActuatorRole.EXHAUST_FAN)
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
    p1_exh = next(c for c in case_a_p1.commands if c.role is ActuatorRole.EXHAUST_FAN)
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
    b_cmds = {c.role: c for c in case_b_dehum.commands}
    assert b_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "retain_heat_or_moisture"
    assert case_b_dehum.counters.climate_loop.pi_integral_error == pytest.approx(2.0)
    assert b_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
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
    b_bare_exh = next(c for c in case_b_bare.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert b_bare_exh.reason_key == "balanced_exhaust_drying_vs_cold"
    assert (b_bare_exh.level_pct or 0.0) > 25.0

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
    c_dehum = next(c for c in case_c_trap.commands if c.role is ActuatorRole.DEHUMIDIFIER)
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
    c_hot_exh = next(c for c in case_c_hot_intake.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert c_hot_exh.reason_key == "balanced_exhaust_drying_vs_heat"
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
    c_both_exh = next(c for c in case_c_both.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert c_both_exh.reason_key == "passive_exhaust_cooling_and_drying"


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
    assert next(c for c in night_dry.commands if c.role is ActuatorRole.HUMIDIFIER).turn_on is True
    assert night_dry.stability_breakdown is not None
    assert night_dry.stability_breakdown.limiting_factor == "humidity"

    # Pre-dark purge truthfully labels paused humidifier with "pre_dark_purge"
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
    purge_hum = next(c for c in purge_tick.commands if c.role is ActuatorRole.HUMIDIFIER)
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
    exh_hot = next(c for c in hot_room_no_rh.commands if c.role is ActuatorRole.EXHAUST_FAN)
    cool_hot = next(c for c in hot_room_no_rh.commands if c.role is ActuatorRole.COOLER)
    assert exh_hot.level_pct == 25.0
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
    exh_cool = next(c for c in cool_room_no_rh.commands if c.role is ActuatorRole.EXHAUST_FAN)
    assert exh_cool.level_pct is not None and exh_cool.level_pct > 25.0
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
    assert in_band.counters.climate_loop.pi_integral_error < counters.climate_loop.pi_integral_error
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
    fc_cmds = {c.role: c for c in floor_cool.commands}
    assert fc_cmds[ActuatorRole.EXHAUST_FAN].level_pct == pytest.approx(51.0)
    assert fc_cmds[ActuatorRole.EXHAUST_FAN].reason_key == "passive_exhaust_cooling"
    assert floor_cool.counters.climate_loop.pi_integral_error == pytest.approx(5.0)
    assert fc_cmds[ActuatorRole.COOLER].turn_on is True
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
    ng_exh = next(c for c in no_grad.commands if c.role is ActuatorRole.EXHAUST_FAN)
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
    hlc_cmds = {c.role: c for c in held_low_cool.commands}
    assert hlc_cmds[ActuatorRole.COOLER].turn_on is True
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
    hod_cmds = {c.role: c for c in held_off_dry.commands}
    assert hod_cmds[ActuatorRole.DEHUMIDIFIER].turn_on is True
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
    import math
    from dataclasses import replace

    from custom_components.kraut_control.engine.climate_needs import ClimateNeeds
    from custom_components.kraut_control.engine.exhaust_and_air import compute_exhaust_plan
    from custom_components.kraut_control.engine.lighting import LightScheduleDecision
    from custom_components.kraut_control.engine.photoperiod import evaluate_photoperiod_window
    from custom_components.kraut_control.engine.tick_status import TickContext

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
    assert next(c for c in res_exp_excl.commands if c.role is ActuatorRole.COOLER).turn_on is True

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
    photo = evaluate_photoperiod_window(snap.local_time, lights_on_time=time(6, 0), hours_on=12.0)
    ctx = TickContext(
        snapshot=snap,
        growbox_id="gb1",
        photo_win=photo,
        light_actuators=(),
        light_decision=LightScheduleDecision(
            turn_on=True,
            level_pct=100.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="lights_on",
        ),
        current_light_pct=100.0,
        grow_metrics=None,
        lung_metrics=None,
        dt_seconds=30.0,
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
        next_wakeup=now + timedelta(seconds=30),
        next_light_transition_utc=None,
        safety_events=(),
    )
    needs = ClimateNeeds(
        temp_band=flower.day_temp_c,
        t_tent=26.0,
        rh_tent=50.0,
        temp_err=1.0,
        vpd_err=0.0,
        vpd_control_active=True,
        rh_excess=0.0,
        rh_deficit=0.0,
        mold_risk=False,
        akf_ceiling_hit=False,
        high_temp_override=False,
        missing_temp_failsafe=False,
        lung_temp_unknown=False,
        need_cooling=True,
        need_heating=False,
        need_drying=False,
        need_humidifying=False,
        can_vent_cool=True,
        can_vent_heat=False,
        can_vent_dry=False,
        cooling_gradient_exhausted=False,
        drying_gradient_exhausted=True,
        intake_worsens_dryness=False,
        cooling_vs_humidity_share=None,
        drying_vs_thermal_share=None,
    )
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


def test_update_exhaust_saturation_non_finite_and_negative_inputs() -> None:
    """Exhaust saturation debounce ignores non-positive/non-finite dt and clamps corrupt prev."""
    import math

    from custom_components.kraut_control.engine.exhaust_and_air import update_exhaust_saturation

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

    # Non-finite desired_exhaust or cap never falsely saturates.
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
