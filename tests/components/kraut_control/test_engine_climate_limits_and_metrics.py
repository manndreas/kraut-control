"""Tests for actuator limit tracking, drying equilibrium, curing alerts, and stability metrics."""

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
    GrowthPhase,
    LightIntensityMode,
    LimitInfo,
    LungRoomAssistContext,
    LungRoomDemand,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PhotoperiodWindow,
    PriorityTier,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    compute_psychrometrics,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
    resolve_manual_targets,
)
from custom_components.kraut_control.engine.counters import (
    CounterUpdateInput,
    drying_equilibrium_state,
    evaluate_limited_actuators,
    update_counters,
)
from custom_components.kraut_control.engine.lighting import LightScheduleDecision
from custom_components.kraut_control.engine.models import (
    LimitedActuatorSummary,
    SafetyEvent,
    advance_hysteresis_timer,
)
from custom_components.kraut_control.engine.tick_status import (
    HeadlineSignals,
    TickContext,
    capped_tick_dt_seconds,
    compute_climate_errors,
    compute_raw_dt_seconds,
    compute_stability_breakdown,
    debounced_contact_open,
    evaluate_curing_containers,
    format_advisor_summary,
    resolve_headline_status,
    resolve_result_temp_band,
    resolve_transition_temp_band,
    zone_metrics,
)

from ._helpers import make_tick


def _cmd_for_role(
    commands: Sequence[ActuatorCommand],
    role: ActuatorRole,
) -> ActuatorCommand:
    """Return the unique command matching ``role``."""
    matches = [cmd for cmd in commands if cmd.role is role]
    assert len(matches) == 1, f"Expected 1 command for {role.value}, got {len(matches)}"
    return matches[0]


def _limit_for_role(
    summaries: Sequence[LimitedActuatorSummary],
    role: ActuatorRole,
) -> LimitedActuatorSummary:
    """Return the unique limited-actuator summary matching ``role``."""
    matches = [summary for summary in summaries if summary.role is role]
    assert len(matches) == 1, f"Expected 1 limited summary for {role.value}, got {len(matches)}"
    return matches[0]


def _make_tick_context(
    snap: TickSnapshot,
    *,
    dt_seconds: float,
    minutes_into_period: float = 360.0,
    crossed_lights_on: bool = False,
    elapsed_since_lights_on_s: float = 0.0,
    elapsed_into_dark_s: float | None = None,
    thermal_shutoff_active: bool = False,
    is_lights_on: bool = True,
    current_light_pct: float | None = 80.0,
    grow_temp_c: float = 24.5,
    grow_rh_pct: float = 50.0,
) -> TickContext:
    """Build a deterministic ``TickContext`` for direct counter-integrator unit tests."""
    lights = tuple(a for a in snap.actuators if a.role is ActuatorRole.GROW_LIGHT)
    resolved_current_light_pct = current_light_pct if lights else None
    return TickContext(
        snapshot=snap,
        growbox_id="tent_1",
        photo_win=PhotoperiodWindow(
            is_lights_on=is_lights_on,
            minutes_into_period=minutes_into_period,
            minutes_until_transition=360.0,
            in_pre_dark_purge=False,
        ),
        light_actuators=lights,
        light_decision=LightScheduleDecision(
            turn_on=is_lights_on and not thermal_shutoff_active,
            level_pct=0.0 if thermal_shutoff_active else 80.0,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="photoperiod_day",
            thermal_shutoff_active=thermal_shutoff_active,
        ),
        current_light_pct=resolved_current_light_pct,
        grow_metrics=compute_psychrometrics(grow_temp_c, grow_rh_pct),
        lung_metrics=None,
        dt_seconds=dt_seconds,
        crossed_lights_on=crossed_lights_on,
        elapsed_since_lights_on_s=elapsed_since_lights_on_s,
        elapsed_into_dark_s=elapsed_into_dark_s,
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
        next_wakeup=snap.now_utc + timedelta(seconds=30),
        next_light_transition_utc=None,
        safety_events=(),
    )


def test_stability_score_breakdown_mold_penalty_and_dropout_freeze() -> None:
    """Verify breakdown attributes, RH-ceiling / condensation penalties, and dropout EMA freeze."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)  # day 22-24 °C, max RH 52%

    # 1) Optimal conditions -> 100 instant_score, limiting_factor="optimal"
    res_opt = evaluate_tick(make_tick(now, targets=late_flower, temp_c=23.5, rh_pct=42.0))
    assert res_opt.stability_breakdown is not None
    assert res_opt.stability_breakdown.instant_score == pytest.approx(100.0)
    assert res_opt.stability_breakdown.temp_penalty == 0.0
    assert res_opt.stability_breakdown.vpd_penalty == 0.0
    assert res_opt.stability_breakdown.mold_penalty == 0.0
    assert res_opt.stability_breakdown.limiting_factor == "optimal"

    # 2) RH ceiling breach (> effective_max_rh_pct) while temp & VPD are in-band -> humidity_ceiling
    # Seedling with AKF caps RH at 68% (day 24-25 °C, VPD 0.4-0.8 kPa). At 25.0 °C / 74% RH:
    # temp_penalty=0, vpd_penalty=0 (Leaf VPD ~0.55 kPa), mold_penalty=(74-68)*5=30.0.
    seedling_akf = resolve_effective_targets(GrowthPhase.SEEDLING, carbon_filter_installed=True)
    res_ceil = evaluate_tick(make_tick(now, targets=seedling_akf, temp_c=25.0, rh_pct=74.0))
    assert res_ceil.stability_breakdown is not None
    assert res_ceil.stability_breakdown.temp_penalty == 0.0
    assert res_ceil.stability_breakdown.vpd_penalty == 0.0
    assert res_ceil.stability_breakdown.mold_penalty == pytest.approx(30.0)
    assert res_ceil.stability_breakdown.limiting_factor == "humidity_ceiling"
    assert res_ceil.stability_breakdown.instant_score == pytest.approx(70.0)

    # 3) Condensation risk -> +35 mold penalty on top of RH-ceiling excess & limiting_factor="mold_risk"
    res_cond = evaluate_tick(make_tick(now, targets=late_flower, temp_c=23.0, rh_pct=88.0))
    assert res_cond.growbox_metrics is not None
    assert res_cond.growbox_metrics.condensation_risk is True
    assert res_cond.stability_breakdown is not None
    assert res_cond.stability_breakdown.mold_penalty == pytest.approx((88.0 - 52.0) * 5.0 + 35.0)
    assert res_cond.stability_breakdown.limiting_factor == "mold_risk"
    assert res_cond.stability_breakdown.instant_score == pytest.approx(0.0)

    # 4) Pure temperature deviation -> limiting_factor="temperature"
    res_temp = evaluate_tick(make_tick(now, targets=late_flower, temp_c=20.0, rh_pct=42.0))
    assert res_temp.stability_breakdown is not None
    assert res_temp.stability_breakdown.temp_penalty == pytest.approx(36.0)
    assert res_temp.stability_breakdown.mold_penalty == 0.0
    assert res_temp.stability_breakdown.limiting_factor == "temperature"
    assert res_temp.stability_breakdown.instant_score is not None
    assert res_temp.stability_breakdown.instant_score < 100.0

    # 5) Pure VPD deviation (in-band temp, very dry air) -> limiting_factor="vpd"
    res_vpd = evaluate_tick(make_tick(now, targets=late_flower, temp_c=23.0, rh_pct=22.0))
    assert res_vpd.stability_breakdown is not None
    assert res_vpd.stability_breakdown.temp_penalty == 0.0
    assert res_vpd.stability_breakdown.vpd_penalty > 0.0
    assert res_vpd.stability_breakdown.mold_penalty == 0.0
    assert res_vpd.stability_breakdown.limiting_factor == "vpd"
    assert res_vpd.stability_breakdown.instant_score is not None
    assert res_vpd.stability_breakdown.instant_score < 100.0

    # 6) Curing (no VPD target) humidity deviation -> limiting_factor="humidity"
    res_cure = evaluate_tick(
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            phase=GrowthPhase.CURING,
            temp_c=19.0,
            rh_pct=45.0,
        )
    )
    assert res_cure.stability_breakdown is not None
    assert res_cure.stability_breakdown.temp_penalty == 0.0
    assert res_cure.stability_breakdown.vpd_penalty == pytest.approx(52.0)
    assert res_cure.stability_breakdown.mold_penalty == 0.0
    assert res_cure.stability_breakdown.limiting_factor == "humidity"
    assert res_cure.stability_breakdown.instant_score == pytest.approx(48.0)

    # 7) Sensor dropout (grow_metrics is None) -> freezes EMA instead of drifting toward 100.0
    res_drop = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            temp_c=None,
            rh_pct=None,
            counters=PersistentCounters(
                stability_score_ema=72.5,
                run_stability_sum_hours=145.0,
                run_stability_hours=2.0,
                last_tick_utc=now - timedelta(minutes=5),
            ),
        )
    )
    assert res_drop.counters.stability_score_ema == pytest.approx(72.5)
    assert res_drop.counters.run_stability_sum_hours == pytest.approx(145.0)
    assert res_drop.counters.run_stability_hours == pytest.approx(2.0)
    assert res_drop.stability_breakdown is not None
    assert res_drop.stability_breakdown.instant_score is None
    assert res_drop.stability_breakdown.limiting_factor == "sensor_unavailable"


def test_drying_equilibrium_effort_check_aligned_band_and_soft_pause() -> None:
    """Verify aligned 55-62% drying band, exhaust-effort check, soft pause, and high-RH reset."""
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    exh_only = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 25.0),)

    # 1) Aligned band (55-62%): 56.5% RH at passive min exhaust accrues equilibrium hours!
    aligned_hold = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=18.5,
            rh_pct=56.5,
            lung_temp_c=18.5,
            lung_rh_pct=55.0,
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
        make_tick(
            now,
            targets=drying,
            temp_c=18.5,
            rh_pct=61.0,
            lung_temp_c=18.5,
            lung_rh_pct=42.0,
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
        make_tick(
            now,
            targets=drying,
            temp_c=18.5,
            rh_pct=61.0,
            lung_temp_c=18.5,
            lung_rh_pct=42.0,
            actuators=exh_only,
            counters=PersistentCounters(
                drying_equilibrium_hours=12.0,
                drying_intervention_seconds=660.0,
                last_tick_utc=now - timedelta(minutes=5),
                climate_loop=ClimateLoopState(pi_integral_error=6.0),
            ),
        )
    )
    assert active_exh_reset.active_moisture_intervention is True
    assert active_exh_reset.counters.drying_equilibrium_hours == 0.0
    assert active_exh_reset.counters.drying_intervention_seconds == 0.0

    # 3) High-RH spike (> 64%) resets both counters immediately without soft-pause grace
    high_rh_reset = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=18.5,
            rh_pct=65.0,
            actuators=exh_only,
            counters=PersistentCounters(
                drying_equilibrium_hours=15.0,
                drying_intervention_seconds=450.0,
                last_tick_utc=now - timedelta(minutes=1),
            ),
        )
    )
    assert high_rh_reset.counters.drying_equilibrium_hours == 0.0
    assert high_rh_reset.counters.drying_intervention_seconds == 0.0


def test_curing_over_dry_jar_alert_and_burp_coexistence() -> None:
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
        make_tick(
            now,
            operating_mode=OperatingMode.STANDBY,
            targets=curing,
            temp_c=19.0,
            rh_pct=58.0,
            curing_containers=jars,
        )
    )
    assert res.curing_burp_container_ids == ("jar_wet",)
    dry_events = [ev for ev in res.safety_events if ev.code == "curing_jar_too_dry"]
    assert len(dry_events) == 1
    assert dry_events[0].priority is PriorityTier.P3_AGRONOMIC_TARGET
    assert dry_events[0].target_id == "jar_dry"
    assert dry_events[0].message_key == "curing_jar_humidity_low_rehydrate"


def _standard_limit_actuators() -> tuple[ActuatorStateSnapshot, ...]:
    """Return nominal grow light, exhaust fan, and circulation fan snapshots for limit tests."""
    return (
        ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 70.0),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 45.0),
        ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0),
    )


def test_limit_info_exhaust_safety_purge_pre_dark_and_user_min() -> None:
    """Verify exhaust/circulation LimitInfo across P0/P1 safety purges, pre-dark purge, and min floor."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C, RH 48-52, max 58
    late_flower = resolve_effective_targets(GrowthPhase.LATE_FLOWER)
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    acts = _standard_limit_actuators()

    # 1) P0 emergency thermal purge capped by max_exhaust_pct=60 -> safety_purge_capped & relevant
    p0_capped = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=44.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=ControllerConfig(max_exhaust_pct=60.0, max_circulation_pct=55.0),
        )
    )
    p0_exh = _cmd_for_role(p0_capped.commands, ActuatorRole.EXHAUST_FAN)
    assert p0_exh.limit is not None
    assert p0_exh.limit.kind == "user_max"
    assert p0_exh.limit.unconstrained_pct == 100.0
    assert p0_exh.limit.applied_pct == 60.0
    assert p0_exh.limit.safety_purge_capped is True
    p0_lim = _limit_for_role(p0_capped.limited_actuators, ActuatorRole.EXHAUST_FAN)
    assert p0_lim.relevant is True
    assert p0_lim.safety_purge_capped is True
    # High-temp circulation boost also reports user_max (not safety_purge_capped)
    p0_circ = _cmd_for_role(p0_capped.commands, ActuatorRole.CIRCULATION_FAN)
    assert p0_circ.limit is not None
    assert p0_circ.limit.kind == "user_max"
    assert p0_circ.limit.applied_pct == 55.0
    assert p0_circ.limit.safety_purge_capped is False

    # 2) P1 mold_guard_purge capped by max_exhaust_pct=65 -> safety_purge_capped=True
    p1_mold = evaluate_tick(
        make_tick(
            now,
            targets=late_flower,
            temp_c=23.0,
            rh_pct=62.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
            actuators=acts,
            config=ControllerConfig(max_exhaust_pct=65.0, max_circulation_pct=60.0),
        )
    )
    mold_exh = _cmd_for_role(p1_mold.commands, ActuatorRole.EXHAUST_FAN)
    assert mold_exh.limit is not None
    assert mold_exh.limit.kind == "user_max"
    assert mold_exh.limit.unconstrained_pct == 100.0
    assert mold_exh.limit.applied_pct == 65.0
    assert mold_exh.limit.safety_purge_capped is True
    mold_circ = _cmd_for_role(p1_mold.commands, ActuatorRole.CIRCULATION_FAN)
    assert mold_circ.limit is not None
    assert mold_circ.limit.kind == "user_max"
    assert mold_circ.limit.applied_pct == 60.0
    assert mold_circ.limit.safety_purge_capped is False

    # 3) P1 missing_temp_failsafe capped by max_exhaust_pct=40 -> user_max (non-purge)
    missing_t = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                climate_loop=ClimateLoopState(missing_temp_since_utc=now - timedelta(seconds=60))
            ),
            config=ControllerConfig(max_exhaust_pct=40.0),
        )
    )
    mt_exh = _cmd_for_role(missing_t.commands, ActuatorRole.EXHAUST_FAN)
    assert mt_exh.reason_key == "missing_temp_failsafe_exhaust"
    assert mt_exh.limit is not None
    assert mt_exh.limit.kind == "user_max"
    assert mt_exh.limit.unconstrained_pct == pytest.approx(60.0)
    assert mt_exh.limit.applied_pct == pytest.approx(40.0)
    assert mt_exh.limit.safety_purge_capped is False

    # 4) P2 pre_dark_purge capped by quiet_hours (and without quiet by user_max)
    p2_quiet = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=25.0,
            rh_pct=52.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
            actuators=acts,
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(17, 0),
                quiet_hours_end=time(23, 0),
                quiet_max_fan_pct=40.0,
            ),
        )
    )
    p2q_exh = _cmd_for_role(p2_quiet.commands, ActuatorRole.EXHAUST_FAN)
    assert p2q_exh.reason_key == "pre_dark_purge"
    assert p2q_exh.limit is not None
    assert p2q_exh.limit.kind == "quiet_hours"
    assert p2q_exh.limit.applied_pct == pytest.approx(40.0)
    assert p2q_exh.limit.unconstrained_pct > 40.0

    p2_max = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=25.0,
            rh_pct=52.0,
            lung_temp_c=20.0,
            lung_rh_pct=40.0,
            actuators=acts,
            config=ControllerConfig(max_exhaust_pct=45.0),
        )
    )
    p2m_exh = _cmd_for_role(p2_max.commands, ActuatorRole.EXHAUST_FAN)
    assert p2m_exh.reason_key == "pre_dark_purge"
    assert p2m_exh.limit is not None
    assert p2m_exh.limit.kind == "user_max"
    assert p2m_exh.limit.applied_pct == pytest.approx(45.0)
    assert p2m_exh.limit.unconstrained_pct > 45.0

    # 5) P3 retain_heat_or_moisture -> user_min
    cold_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=19.0,
            rh_pct=48.0,
            lung_temp_c=18.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=ControllerConfig(min_exhaust_pct=25.0),
        )
    )
    cold_exh = _cmd_for_role(cold_res.commands, ActuatorRole.EXHAUST_FAN)
    assert cold_exh.limit is not None
    assert cold_exh.limit.kind == "user_min"
    assert cold_exh.limit.unconstrained_pct == 0.0
    assert cold_exh.limit.applied_pct == 25.0


def test_limit_info_relevance_hysteresis_and_drying_circulation_caps() -> None:
    """Verify 10-min limit relevance filter, user_capped_*_hours accumulation, and drying caps."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    acts = _standard_limit_actuators()
    veg_targets = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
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
        make_tick(
            t1,
            local_time=time(12, 5),
            targets=veg_targets,
            temp_c=28.5,
            rh_pct=66.0,
            lung_temp_c=20.0,
            lung_rh_pct=65.0,
            actuators=acts,
            counters=counters,
            config=quiet_cfg,
        )
    )
    r1_exh_lim = _limit_for_role(r1.limited_actuators, ActuatorRole.EXHAUST_FAN)
    assert r1_exh_lim.kind == "quiet_hours"
    assert r1_exh_lim.relevant is False
    assert r1.counters.unmet_demand.user_capped_exhaust_hours == pytest.approx(5 / 60, abs=1e-4)
    assert r1.counters.unmet_demand.user_capped_circulation_hours == pytest.approx(5 / 60, abs=1e-4)

    # Another 5 min out of band (total 10 min) -> becomes relevant!
    t2 = t1 + timedelta(minutes=5)
    r2 = evaluate_tick(
        make_tick(
            t2,
            local_time=time(12, 10),
            targets=veg_targets,
            temp_c=28.5,
            rh_pct=66.0,
            lung_temp_c=20.0,
            lung_rh_pct=65.0,
            actuators=acts,
            counters=r1.counters,
            config=quiet_cfg,
        )
    )
    r2_exh_lim = _limit_for_role(r2.limited_actuators, ActuatorRole.EXHAUST_FAN)
    assert r2_exh_lim.relevant is True
    r2_circ_lim = _limit_for_role(r2.limited_actuators, ActuatorRole.CIRCULATION_FAN)
    assert r2_circ_lim.kind == "quiet_hours"
    assert r2_circ_lim.relevant is True
    assert r2.counters.unmet_demand.user_capped_exhaust_hours == pytest.approx(10 / 60, abs=1e-4)
    assert r2.counters.unmet_demand.user_capped_circulation_hours == pytest.approx(
        10 / 60, abs=1e-4
    )

    # Drying circulation cap (drying_cap & quiet_hours during drying)
    dry_cap_res = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=20.0,
            rh_pct=64.0,
            lung_temp_c=18.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=ControllerConfig(max_circulation_pct=75.0, drying_circulation_pct=25.0),
        )
    )
    dc_circ = _cmd_for_role(dry_cap_res.commands, ActuatorRole.CIRCULATION_FAN)
    assert dc_circ.limit is not None
    assert dc_circ.limit.kind == "drying_cap"
    assert dc_circ.limit.applied_pct == pytest.approx(25.0)
    assert dc_circ.limit.unconstrained_pct > 25.0

    dry_quiet_res = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=23.0,
            rh_pct=58.0,
            lung_temp_c=22.5,
            lung_rh_pct=50.0,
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
    dq_circ = _cmd_for_role(dry_quiet_res.commands, ActuatorRole.CIRCULATION_FAN)
    assert dq_circ.limit is not None
    assert dq_circ.limit.kind == "quiet_hours"
    assert dq_circ.limit.applied_pct == pytest.approx(15.0)
    assert dq_circ.limit.unconstrained_pct > 15.0


def test_limit_info_grow_light_ppfd_preset_ramp_and_heat_dimming() -> None:
    """Verify grow light LimitInfo across PPFD_TARGET, MANUAL_PERCENT, PHASE_PRESET, ramp, & heat."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    t1 = now + timedelta(minutes=5)
    t2 = t1 + timedelta(minutes=5)
    acts = _standard_limit_actuators()

    # PPFD_TARGET light_max & light_min_dim
    ppfd_low = evaluate_tick(
        make_tick(
            t2,
            local_time=time(12, 0),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            ppfd_umol=500.0,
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
    pl_cmd = _cmd_for_role(ppfd_low.commands, ActuatorRole.GROW_LIGHT)
    assert pl_cmd.limit is not None
    assert pl_cmd.limit.kind == "light_max"
    assert pl_cmd.limit.applied_pct == pytest.approx(70.0)
    assert pl_cmd.limit.unconstrained_pct > 70.0
    pl_sum = _limit_for_role(ppfd_low.limited_actuators, ActuatorRole.GROW_LIGHT)
    assert pl_sum.relevant is True
    assert ppfd_low.counters.unmet_demand.user_capped_light_hours == pytest.approx(5 / 60, abs=1e-4)

    ppfd_high = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            ppfd_umol=1400.0,
            actuators=acts,
            counters=PersistentCounters(ppfd_target_dim_pct=15.0),
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PPFD_TARGET,
                min_dim_percent=15.0,
            ),
        )
    )
    ph_cmd = _cmd_for_role(ppfd_high.commands, ActuatorRole.GROW_LIGHT)
    assert ph_cmd.limit is not None
    assert ph_cmd.limit.kind == "light_min_dim"
    assert ph_cmd.limit.applied_pct == pytest.approx(15.0)
    assert ph_cmd.limit.unconstrained_pct < 15.0

    # Manual 80% without PPFD sensor -> NO limit (zero alarm fatigue)
    manual_no_ppfd = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=acts,
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.MANUAL_PERCENT,
                max_light_intensity_pct=80.0,
            ),
        )
    )
    assert _cmd_for_role(manual_no_ppfd.commands, ActuatorRole.GROW_LIGHT).limit is None

    # PHASE_PRESET capped without PPFD -> row limit set, decay hysteresis clears relevance
    preset_capped = evaluate_tick(
        make_tick(
            t2,
            local_time=time(12, 0),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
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
    pc_cmd = _cmd_for_role(preset_capped.commands, ActuatorRole.GROW_LIGHT)
    assert pc_cmd.limit is not None
    assert pc_cmd.limit.kind == "light_max"
    assert pc_cmd.limit.applied_pct == pytest.approx(70.0)
    assert pc_cmd.limit.unconstrained_pct == pytest.approx(100.0)
    pc_sum = _limit_for_role(preset_capped.limited_actuators, ActuatorRole.GROW_LIGHT)
    assert pc_sum.relevant is False
    assert "grow_light" not in dict(preset_capped.counters.limit_binding_seconds)
    assert preset_capped.counters.unmet_demand.user_capped_light_hours == 0.0

    # Sunrise ramp floored by min_dim_percent -> light_min_dim
    ramp_res = evaluate_tick(
        make_tick(
            now,
            local_time=time(6, 1),
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            actuators=acts,
            config=ControllerConfig(min_dim_percent=20.0, sunrise_ramp_minutes=20.0),
        )
    )
    ramp_cmd = _cmd_for_role(ramp_res.commands, ActuatorRole.GROW_LIGHT)
    assert ramp_cmd.limit is not None
    assert ramp_cmd.limit.kind == "light_min_dim"
    assert ramp_cmd.limit.applied_pct == pytest.approx(24.0)
    assert ramp_cmd.limit.unconstrained_pct == pytest.approx(5.0)

    # P3 heat_limited_light_dimming clears any light limit so it isn't misreported as user cap
    heat_cut_res = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            ppfd_umol=500.0,
            lung_temp_c=27.0,
            lung_rh_pct=50.0,
            actuators=acts,
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.MANUAL_PERCENT,
                max_light_intensity_pct=80.0,
                heat_limited_light_max_cut_pct=15.0,
            ),
        )
    )
    hc_cmd = _cmd_for_role(heat_cut_res.commands, ActuatorRole.GROW_LIGHT)
    assert hc_cmd.reason_key == "heat_limited_light_dimming"
    assert hc_cmd.limit is None


def test_limit_info_lung_room_kwl_quiet_hours_cap_and_humidification_floor() -> None:
    """Verify Lung-Room KWL quiet_hours, lung_room_cap ceiling/floor, and reconciliation merge."""
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    t1 = now + timedelta(minutes=5)
    t2 = t1 + timedelta(minutes=5)
    acts = _standard_limit_actuators()

    lung_snap = make_tick(
        t2,
        local_time=time(23, 0),
        targets=flower,
        temp_c=29.0,
        rh_pct=50.0,
        lung_temp_c=28.5,
        lung_rh_pct=45.0,
        outdoor_temp_c=16.0,
        outdoor_rh_pct=45.0,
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
    kwl_cmd = _cmd_for_role(arb_quiet.commands, ActuatorRole.ROOM_VENTILATION)
    assert kwl_cmd.limit is not None
    assert kwl_cmd.limit.kind == "quiet_hours"
    assert kwl_cmd.limit.applied_pct == pytest.approx(25.0)
    assert kwl_cmd.limit.unconstrained_pct == pytest.approx(75.0)
    reconciled = reconcile_lung_room_assist(
        lung_tick,
        snapshot=lung_snap,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb_quiet),
    )
    room_lim = _limit_for_role(reconciled.limited_actuators, ActuatorRole.ROOM_VENTILATION)
    assert room_lim.kind == "quiet_hours"
    assert room_lim.relevant is True
    assert reconciled.counters.unmet_demand.user_capped_lung_ventilation_hours == pytest.approx(
        5 / 60, abs=1e-4
    )

    # Without quiet hours, max_room_ventilation_pct=75 caps KWL boost -> lung_room_cap
    lung_no_quiet_demand = replace(lung_tick.lung_room_demand, quiet_hours_active=False)
    arb_cap = arbitrate_lung_room([lung_no_quiet_demand], room_targets)
    kwl_cap_cmd = _cmd_for_role(arb_cap.commands, ActuatorRole.ROOM_VENTILATION)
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
    thr_cmd = _cmd_for_role(arb_thr.commands, ActuatorRole.ROOM_VENTILATION)
    assert thr_cmd.limit is not None and thr_cmd.limit.kind == "lung_room_cap"
    assert thr_cmd.limit.unconstrained_pct == 0.0
    assert thr_cmd.limit.applied_pct == 20.0


def test_advance_hysteresis_timer_accumulate_cap_decay_and_non_finite_dt() -> None:
    """Verify shared hysteresis timer accumulation, capping, decay rates, and non-finite guards."""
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
        make_tick(
            now,
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            temp_c=18.5,
            rh_pct=60.0,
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
        make_tick(
            t2,
            local_time=time(12, 5),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            temp_c=18.5,
            rh_pct=60.0,
            actuators=dehum_off,
            counters=c1_on.counters,
        )
    )
    assert c1_off.counters.drying_intervention_seconds == pytest.approx(300.0)
    assert c1_off.counters.drying_equilibrium_hours == pytest.approx(10.0 + 5 / 60, abs=1e-4)

    # 1 min in waiting_rh (< 55% RH): also decays linearly (300 -> 240) without advancing hours.
    t3 = t2 + timedelta(minutes=1)
    c_wait = evaluate_tick(
        make_tick(
            t3,
            local_time=time(12, 6),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            temp_c=18.5,
            rh_pct=52.0,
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
        make_tick(
            t4,
            local_time=time(12, 16),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            temp_c=18.5,
            rh_pct=60.0,
            actuators=dehum_on,
            counters=c_wait.counters,
        )
    )
    assert c2_on.counters.drying_intervention_seconds == pytest.approx(840.0)
    assert c2_on.counters.drying_equilibrium_hours == pytest.approx(
        c_wait.counters.drying_equilibrium_hours
    )

    t5 = t4 + timedelta(minutes=2)
    c2_reset = evaluate_tick(
        make_tick(
            t5,
            local_time=time(12, 18),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            temp_c=18.5,
            rh_pct=60.0,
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
        make_tick(
            now + timedelta(minutes=10),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            temp_c=18.5,
            rh_pct=60.0,
            actuators=dehum_off,
            counters=calm_start,
        )
    )
    assert calm_mid.counters.drying_intervention_seconds == pytest.approx(100.0)
    calm_done = evaluate_tick(
        make_tick(
            now + timedelta(minutes=15),
            operating_mode=OperatingMode.ADVISOR,
            targets=drying,
            temp_c=18.5,
            rh_pct=60.0,
            actuators=dehum_off,
            counters=calm_mid.counters,
        )
    )
    assert calm_done.counters.drying_intervention_seconds == 0.0


def test_limit_binding_timer_soft_decays_on_brief_unbinding_dropout() -> None:
    """Brief 1-tick limit unbinding must decay at 2x speed instead of hard-resetting 590s -> 0s."""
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
        make_tick(
            now,
            targets=flower,
            growbox=env,
            counters=PersistentCounters(stability_score_ema=88.5, last_tick_utc=now),
        )
    )
    assert zero_dt.counters.stability_score_ema == 88.5

    # dt == 30.0 matches prev * 0.9 + instant * 0.1 identically.
    single_30s = evaluate_tick(
        make_tick(
            now + timedelta(seconds=30),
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
            make_tick(ts, local_time=ts.time(), targets=flower, growbox=env, counters=counters)
        )
        counters = res.counters
    assert counters.stability_score_ema == pytest.approx(expected_30s, abs=0.1)


def test_drying_equilibrium_state_classification_and_unavailable_humidity_hold() -> None:
    """Verify drying_equilibrium_state for all bands/non-finite inputs and hold on missing RH."""
    assert drying_equilibrium_state(None, ready=True, active_moisture_intervention=True) == "ready"
    assert (
        drying_equilibrium_state(None, ready=False, active_moisture_intervention=False)
        == "unavailable"
    )
    for bad_rh in (math.nan, math.inf, -math.inf):
        assert (
            drying_equilibrium_state(bad_rh, ready=False, active_moisture_intervention=True)
            == "unavailable"
        )
    assert (
        drying_equilibrium_state(64.1, ready=False, active_moisture_intervention=True)
        == "reset_high_rh"
    )
    assert (
        drying_equilibrium_state(60.0, ready=False, active_moisture_intervention=True)
        == "paused_intervention"
    )
    assert (
        drying_equilibrium_state(55.0, ready=False, active_moisture_intervention=False) == "holding"
    )
    assert (
        drying_equilibrium_state(62.0, ready=False, active_moisture_intervention=False) == "holding"
    )
    assert (
        drying_equilibrium_state(54.9, ready=False, active_moisture_intervention=False)
        == "waiting_rh"
    )

    # Missing humidity during Drying holds both equilibrium hours and intervention timer.
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    res_missing = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=18.5,
            rh_pct=None,
            counters=PersistentCounters(
                drying_equilibrium_hours=11.25,
                drying_intervention_seconds=420.0,
                last_tick_utc=now - timedelta(minutes=5),
            ),
        )
    )
    assert res_missing.counters.drying_equilibrium_hours == pytest.approx(11.25)
    assert res_missing.counters.drying_intervention_seconds == pytest.approx(420.0)


def test_counter_integrators_guard_non_finite_negative_zero_and_overflow() -> None:
    """Verify counter integrators guard non-finite/negative dt, -0.0, overflow, and corrupt state."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    light_act = ActuatorStateSnapshot(
        "light.led", ActuatorRole.GROW_LIGHT, True, level_pct=80.0, power_w=200.0
    )
    base_counters = PersistentCounters(
        accumulated_dli_mol_m2_d=5.0,
        carbon_filter_wear_hours=10.0,
        stability_score_ema=90.0,
        energy=EnergyCounters(
            energy_kwh_current_run=1.5,
            lifetime_energy_kwh=20.0,
            phase_energy_kwh=1.5,
            phase_energy_hours=4.0,
            role_energy_kwh=(("grow_light", 1.5),),
            light_dim_curve=((80, 200.0),),
            light_dim_stable_bucket=80,
            light_dim_stable_seconds=240.0,
        ),
    )
    snap_base = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
        actuators=(light_act,),
        counters=base_counters,
    )
    inp_on = CounterUpdateInput(
        is_lights_on=True,
        light_level_pct=80.0,
        exhaust_on=True,
        active_moisture_intervention=False,
        tending_active=False,
        ppfd_target_dim_pct=None,
    )

    # 1) Negative, zero, -0.0, NaN, and +Inf dt_seconds never decrease/corrupt counters and hold
    #    in-progress dim-curve stability instead of wiping it or jumping to 300s.
    for bad_dt in (-60.0, -0.0, 0.0, math.nan, math.inf):
        updated, _ = update_counters(_make_tick_context(snap_base, dt_seconds=bad_dt), inp_on)
        assert updated.energy.energy_kwh_current_run == pytest.approx(1.5)
        assert updated.energy.lifetime_energy_kwh == pytest.approx(20.0)
        assert updated.energy.phase_energy_kwh == pytest.approx(1.5)
        assert updated.energy.phase_energy_hours == pytest.approx(4.0)
        assert updated.energy.light_dim_stable_bucket == 80
        assert updated.energy.light_dim_stable_seconds == pytest.approx(240.0)
        assert dict(updated.energy.light_dim_curve) == {80: 200.0}
        assert updated.carbon_filter_wear_hours == pytest.approx(10.0)
        assert updated.stability_score_ema == pytest.approx(90.0)
        assert updated.accumulated_dli_mol_m2_d == pytest.approx(5.0)

    # 2) Extreme wattage/level_pct overflow does not crash or poison energy/dim-curve counters,
    #    and sub-centiwatt readings do not insert 0.0 W buckets into light_dim_curve.
    huge_lights = (
        ActuatorStateSnapshot("light.a", ActuatorRole.GROW_LIGHT, True, 1e308, 1e308),
        ActuatorStateSnapshot("light.b", ActuatorRole.GROW_LIGHT, True, 1e308, 1e308),
    )
    snap_overflow = replace(
        snap_base,
        actuators=huge_lights,
        counters=replace(
            base_counters,
            energy=replace(
                base_counters.energy,
                energy_kwh_current_run=1e308,
                role_energy_kwh=(("grow_light", 1e308), ("corrupt", math.inf)),
            ),
        ),
    )
    res_overflow, _ = update_counters(_make_tick_context(snap_overflow, dt_seconds=60.0), inp_on)
    assert math.isfinite(res_overflow.energy.energy_kwh_current_run)
    assert res_overflow.energy.light_dim_stable_bucket is None
    assert all(math.isfinite(v) for _, v in res_overflow.energy.light_dim_curve)

    # Finite wattage added to a near-max kWh base guards base + delta overflow cleanly.
    snap_sum_overflow = replace(
        snap_base,
        actuators=(ActuatorStateSnapshot("light.a", ActuatorRole.GROW_LIGHT, True, 100.0, 1e308),),
        counters=replace(
            base_counters,
            energy=replace(
                base_counters.energy,
                energy_kwh_current_run=1.7976931348623157e308,
                role_energy_kwh=(("grow_light", 1.7976931348623157e308),),
            ),
        ),
    )
    res_sum_ovf, _ = update_counters(
        _make_tick_context(snap_sum_overflow, dt_seconds=3600.0), inp_on
    )
    assert math.isfinite(res_sum_ovf.energy.energy_kwh_current_run)

    # Sub-centiwatt light reading (rounds to 0.00 W) does not write a 0.0 entry into dim curve.
    tiny_light = (ActuatorStateSnapshot("light.tiny", ActuatorRole.GROW_LIGHT, True, 50.0, 0.001),)
    snap_tiny = replace(
        snap_base,
        actuators=tiny_light,
        counters=replace(
            base_counters,
            energy=EnergyCounters(
                light_dim_curve=((80, math.nan),),
                light_dim_stable_bucket=50,
                light_dim_stable_seconds=300.0,
            ),
        ),
    )
    res_tiny, _ = update_counters(_make_tick_context(snap_tiny, dt_seconds=30.0), inp_on)
    assert res_tiny.energy.light_dim_curve == ()

    # 3) Corrupted NaN/Inf/-0.0 state recovers cleanly (stability, lamp warmup, DLI elapsed_on).
    snap_corrupt = replace(
        snap_base,
        counters=PersistentCounters(
            carbon_filter_wear_hours=-0.0,
            stability_score_ema=math.nan,
            lamp_warmup_rise_c=math.nan,
            lights_on_start_temp_c=math.nan,
            energy=EnergyCounters(energy_kwh_current_run=-0.0),
        ),
    )
    res_corrupt, _ = update_counters(
        _make_tick_context(
            snap_corrupt,
            dt_seconds=30.0,
            minutes_into_period=30.0,
            crossed_lights_on=True,
            elapsed_since_lights_on_s=math.nan,
        ),
        replace(inp_on, exhaust_on=False),
    )
    assert math.isfinite(res_corrupt.stability_score_ema)
    assert res_corrupt.lamp_warmup_rise_c is None
    assert res_corrupt.lights_on_start_temp_c is None
    assert res_corrupt.accumulated_dli_mol_m2_d == 0.0
    assert math.copysign(1.0, res_corrupt.carbon_filter_wear_hours) == 1.0

    # 4) Thermal shutoff at lights-on boundary clears stale lights_on_start_temp_c.
    snap_stale_start = replace(
        snap_base,
        counters=PersistentCounters(lamp_warmup_rise_c=3.2, lights_on_start_temp_c=19.0),
    )
    res_shutoff_start, _ = update_counters(
        _make_tick_context(
            snap_stale_start,
            dt_seconds=30.0,
            minutes_into_period=1.0,
            crossed_lights_on=True,
            thermal_shutoff_active=True,
        ),
        replace(inp_on, is_lights_on=False, light_level_pct=0.0),
    )
    assert res_shutoff_start.lamp_warmup_rise_c == pytest.approx(3.2)
    assert res_shutoff_start.lights_on_start_temp_c is None

    # 5) evaluate_limited_actuators strips empty/non-finite unmanaged keys and caps huge timers.
    managed = frozenset({ActuatorRole.EXHAUST_FAN.value, ActuatorRole.CIRCULATION_FAN.value})
    _, timers = evaluate_limited_actuators(
        (),
        prev_binding_seconds=(
            ("", 100.0),
            ("room_ventilation", math.inf),
            ("room_ventilation", 120.0),
            ("exhaust_fan", math.inf),
            ("circulation_fan", 9999.0),
        ),
        out_of_band_by_role={},
        dt_seconds=30.0,
        managed_roles=managed,
    )
    assert dict(timers) == {"circulation_fan": 540.0, "room_ventilation": 120.0}


def test_counter_dli_lights_off_straddle_energy_dedup_dim_curve_and_lamp_warmup() -> None:
    """Verify lights-off DLI split, shared power dedup, dim-curve EMA, and lamp warmup learning."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    light_80 = ActuatorStateSnapshot(
        "light.led", ActuatorRole.GROW_LIGHT, True, level_pct=80.0, power_w=240.0
    )

    # 1) Partial tick straddling lights-off credits only the lit fraction (dt - elapsed_into_dark_s).
    snap_straddle = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
        ppfd_umol=1000.0,
        actuators=(light_80,),
        counters=PersistentCounters(accumulated_dli_mol_m2_d=10.0),
    )
    res_straddle, _ = update_counters(
        _make_tick_context(
            snap_straddle,
            dt_seconds=300.0,
            is_lights_on=False,
            elapsed_into_dark_s=100.0,
            current_light_pct=80.0,
        ),
        CounterUpdateInput(
            is_lights_on=False,
            light_level_pct=0.0,
            exhaust_on=False,
            active_moisture_intervention=False,
            tending_active=False,
            ppfd_target_dim_pct=None,
        ),
    )
    # 200 lit seconds at 1000 umol/m2/s = 0.2 mol/m2 added to 10.0.
    assert res_straddle.accumulated_dli_mol_m2_d == pytest.approx(10.2)

    # 2) Shared power sensors deduplicate by sensor ID and bucket into "other"; valid 0 W idle
    #    readings still advance phase_energy_hours.
    shared_actuators = (
        ActuatorStateSnapshot(
            "light.led",
            ActuatorRole.GROW_LIGHT,
            True,
            level_pct=80.0,
            power_w=300.0,
            power_sensor_id="sensor.plug_shared",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            True,
            level_pct=50.0,
            power_w=300.0,
            power_sensor_id="sensor.plug_shared",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "valve.z1",
            ActuatorRole.IRRIGATION_VALVE,
            True,
            level_pct=100.0,
            power_w=50.0,
            power_sensor_id="sensor.valve_w",
        ),
        ActuatorStateSnapshot(
            "fan.circ",
            ActuatorRole.CIRCULATION_FAN,
            False,
            level_pct=0.0,
            power_w=0.0,
            power_sensor_id="sensor.circ_w",
        ),
        ActuatorStateSnapshot(
            "heater.tent",
            ActuatorRole.HEATER,
            False,
            power_w=None,
        ),
    )
    snap_energy = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
        actuators=shared_actuators,
        counters=PersistentCounters(energy=EnergyCounters(phase_energy_hours=1.0)),
    )
    inp_lit = CounterUpdateInput(
        is_lights_on=True,
        light_level_pct=80.0,
        exhaust_on=True,
        active_moisture_intervention=False,
        tending_active=False,
        ppfd_target_dim_pct=None,
    )
    res_energy, _ = update_counters(_make_tick_context(snap_energy, dt_seconds=3600.0), inp_lit)
    # 300 W (deduped once) + 50 W (untracked role -> other) + 0 W = 350 W over 1 h = 0.35 kWh.
    assert res_energy.energy.energy_kwh_current_run == pytest.approx(0.35)
    assert dict(res_energy.energy.role_energy_kwh) == {"other": pytest.approx(0.35)}
    assert res_energy.energy.phase_energy_hours == pytest.approx(2.0)

    # Zero-watt valid sensor reading alone still advances phase_energy_hours with 0.0 kWh delta.
    snap_idle_power = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
        actuators=(
            ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, False, power_w=0.0),
        ),
        counters=PersistentCounters(energy=EnergyCounters(phase_energy_hours=2.0)),
    )
    res_idle_power, _ = update_counters(
        _make_tick_context(snap_idle_power, dt_seconds=1800.0), inp_lit
    )
    assert res_idle_power.energy.energy_kwh_current_run == 0.0
    assert res_idle_power.energy.phase_energy_hours == pytest.approx(2.5)

    # 3) Dim-curve learning: bucket shift resets dwell, sub-threshold dwells, >=300s learns & EMAs.
    snap_dim_shift = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
        actuators=(light_80,),
        counters=PersistentCounters(
            energy=EnergyCounters(light_dim_stable_bucket=60, light_dim_stable_seconds=200.0)
        ),
    )
    res_dim_shift, _ = update_counters(_make_tick_context(snap_dim_shift, dt_seconds=60.0), inp_lit)
    assert res_dim_shift.energy.light_dim_stable_bucket == 80
    assert res_dim_shift.energy.light_dim_stable_seconds == 0.0
    assert res_dim_shift.energy.light_dim_curve == ()

    res_dim_dwell, _ = update_counters(
        _make_tick_context(replace(snap_dim_shift, counters=res_dim_shift), dt_seconds=120.0),
        inp_lit,
    )
    assert res_dim_dwell.energy.light_dim_stable_bucket == 80
    assert res_dim_dwell.energy.light_dim_stable_seconds == pytest.approx(120.0)
    assert res_dim_dwell.energy.light_dim_curve == ()

    res_dim_learn, _ = update_counters(
        _make_tick_context(replace(snap_dim_shift, counters=res_dim_dwell), dt_seconds=180.0),
        inp_lit,
    )
    assert res_dim_learn.energy.light_dim_stable_seconds == pytest.approx(300.0)
    assert dict(res_dim_learn.energy.light_dim_curve) == {80: pytest.approx(240.0)}

    light_80_warmer = ActuatorStateSnapshot(
        "light.led", ActuatorRole.GROW_LIGHT, True, level_pct=80.0, power_w=200.0
    )
    res_dim_ema, _ = update_counters(
        _make_tick_context(
            replace(snap_dim_shift, actuators=(light_80_warmer,), counters=res_dim_learn),
            dt_seconds=30.0,
        ),
        inp_lit,
    )
    # EMA alpha=0.25 -> 240.0 * 0.75 + 200.0 * 0.25 = 230.0 W.
    assert dict(res_dim_ema.energy.light_dim_curve) == {80: pytest.approx(230.0)}

    # 4) Lamp warmup learning: captures start temp at lights-on, learns rise at 30 min, blends EMA,
    #    and clears start temp without learning if light is off during the observation window.
    snap_wu_start = make_tick(
        now,
        targets=flower,
        temp_c=20.0,
        rh_pct=50.0,
        actuators=(light_80,),
        counters=PersistentCounters(),
    )
    res_wu_start, _ = update_counters(
        _make_tick_context(
            snap_wu_start,
            dt_seconds=30.0,
            minutes_into_period=1.0,
            crossed_lights_on=True,
            grow_temp_c=20.0,
        ),
        inp_lit,
    )
    assert res_wu_start.lights_on_start_temp_c == pytest.approx(20.0)
    assert res_wu_start.lamp_warmup_rise_c is None

    res_wu_first, _ = update_counters(
        _make_tick_context(
            make_tick(
                now + timedelta(minutes=29),
                targets=flower,
                temp_c=24.0,
                rh_pct=50.0,
                actuators=(light_80,),
                counters=res_wu_start,
            ),
            dt_seconds=30.0,
            minutes_into_period=30.0,
            grow_temp_c=24.0,
        ),
        inp_lit,
    )
    assert res_wu_first.lamp_warmup_rise_c == pytest.approx(4.0)
    assert res_wu_first.lights_on_start_temp_c is None

    res_wu_ema, _ = update_counters(
        _make_tick_context(
            make_tick(
                now + timedelta(days=1, minutes=30),
                targets=flower,
                temp_c=22.0,
                rh_pct=50.0,
                actuators=(light_80,),
                counters=replace(res_wu_first, lights_on_start_temp_c=20.0),
            ),
            dt_seconds=30.0,
            minutes_into_period=30.0,
            grow_temp_c=22.0,
        ),
        inp_lit,
    )
    # EMA: 0.7 * 4.0 + 0.3 * 2.0 = 3.4 °C.
    assert res_wu_ema.lamp_warmup_rise_c == pytest.approx(3.4)
    assert res_wu_ema.lights_on_start_temp_c is None

    res_wu_unlit, _ = update_counters(
        _make_tick_context(
            make_tick(
                now + timedelta(days=2, minutes=30),
                targets=flower,
                temp_c=21.0,
                rh_pct=50.0,
                actuators=(light_80,),
                counters=replace(res_wu_ema, lights_on_start_temp_c=20.0),
            ),
            dt_seconds=30.0,
            minutes_into_period=30.0,
            grow_temp_c=21.0,
        ),
        replace(inp_lit, is_lights_on=False, light_level_pct=0.0),
    )
    assert res_wu_unlit.lamp_warmup_rise_c == pytest.approx(3.4)
    assert res_wu_unlit.lights_on_start_temp_c is None


def test_exhaust_and_circulation_limit_attribution_edge_cases() -> None:
    """Verify no phantom failsafe cap, tight-quiet user_max fallback, high-temp cap, & drying cap."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # day 24-25 °C, RH 48-52
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    acts = _standard_limit_actuators()

    # 1) Missing-temp failsafe with max_exhaust=100%, proportional=0, and stale pi_integral=40
    #    must NOT emit a phantom user_max LimitInfo when nothing is actually capped.
    no_phantom = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=None,
            rh_pct=50.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(
                    pi_integral_error=40.0,
                    missing_temp_since_utc=now - timedelta(seconds=60),
                ),
            ),
            config=ControllerConfig(max_exhaust_pct=100.0),
        )
    )
    np_exh = _cmd_for_role(no_phantom.commands, ActuatorRole.EXHAUST_FAN)
    assert np_exh.reason_key == "missing_temp_failsafe_exhaust"
    assert np_exh.level_pct == pytest.approx(60.0)
    assert np_exh.limit is None

    # 2) Pre-dark purge with small purge floor + PI pinned at quiet cap still reports quiet_hours.
    purge_pi_capped = evaluate_tick(
        make_tick(
            now,
            local_time=time(17, 50),
            targets=flower,
            temp_c=25.5,
            rh_pct=47.0,
            lung_temp_c=20.0,
            lung_rh_pct=35.0,
            actuators=acts,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(seconds=30),
                climate_loop=ClimateLoopState(pi_integral_error=10.0),
            ),
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(17, 0),
                quiet_hours_end=time(23, 0),
                quiet_max_fan_pct=40.0,
                max_exhaust_pct=100.0,
            ),
        )
    )
    pp_exh = _cmd_for_role(purge_pi_capped.commands, ActuatorRole.EXHAUST_FAN)
    assert pp_exh.reason_key == "pre_dark_purge"
    assert pp_exh.level_pct == pytest.approx(40.0)
    assert pp_exh.limit is not None
    assert pp_exh.limit.kind == "quiet_hours"

    # 3) High-temp override with thermal_dim_start_c <= temp_band.high anchors cooldown error to
    #    release_c (dim_start_c - 0.5) so mild over-dim temps modulate smoothly without spiking
    #    to 100%, while larger thermal excess hits max_exhaust_pct=60 and reports user_max.
    ht_taper = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=acts,
            config=ControllerConfig(
                max_exhaust_pct=60.0,
                thermal_dim_start_c=24.0,
                thermal_critical_shutoff_c=35.0,
            ),
        )
    )
    ht_taper_exh = _cmd_for_role(ht_taper.commands, ActuatorRole.EXHAUST_FAN)
    assert ht_taper_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert ht_taper_exh.level_pct is not None and 35.0 < ht_taper_exh.level_pct < 60.0
    assert ht_taper_exh.limit is None

    ht_capped = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=27.5,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=48.0,
            actuators=acts,
            config=ControllerConfig(
                max_exhaust_pct=60.0,
                thermal_dim_start_c=24.0,
                thermal_critical_shutoff_c=35.0,
            ),
        )
    )
    ht_exh = _cmd_for_role(ht_capped.commands, ActuatorRole.EXHAUST_FAN)
    assert ht_exh.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD
    assert ht_exh.limit is not None
    assert ht_exh.limit.kind == "user_max"
    assert ht_exh.limit.unconstrained_pct > 65.0
    assert ht_exh.limit.applied_pct == pytest.approx(60.0)

    # 4) Quiet hours tighter than max_exhaust by < 5 pp (50% vs 48%) falls through to user_max.
    tight_quiet = evaluate_tick(
        make_tick(
            now,
            local_time=time(23, 0),
            targets=flower,
            temp_c=25.0,
            rh_pct=50.0,
            lung_temp_c=18.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=ControllerConfig(
                max_exhaust_pct=50.0,
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=48.0,
            ),
        )
    )
    tq_exh = _cmd_for_role(tight_quiet.commands, ActuatorRole.EXHAUST_FAN)
    assert tq_exh.level_pct == pytest.approx(48.0)
    assert tq_exh.limit is not None
    assert tq_exh.limit.kind == "user_max"

    # 5) Drying mold boost where user max_circulation_pct == drying_circulation_pct (25%)
    #    falls through drying_cap check and attributes the cap to user_max.
    dry_user_max = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=19.0,
            rh_pct=68.0,
            lung_temp_c=18.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=ControllerConfig(
                min_circulation_pct=20.0,
                max_circulation_pct=25.0,
                drying_circulation_pct=25.0,
            ),
        )
    )
    dum_circ = _cmd_for_role(dry_user_max.commands, ActuatorRole.CIRCULATION_FAN)
    assert dum_circ.level_pct == pytest.approx(25.0)
    assert dum_circ.limit is not None
    assert dum_circ.limit.kind == "user_max"
    assert dum_circ.limit.unconstrained_pct == pytest.approx(100.0)


def test_tending_pause_preserves_limit_binding_seconds_and_drying_guards() -> None:
    """Verify tending freezes limit timers, caps drying breeze, and guards empty/running tanks."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    drying = resolve_effective_targets(GrowthPhase.DRYING)
    acts = _standard_limit_actuators()

    # 1) Brief door-open tending preserves valid limit_binding_seconds (including room_ventilation),
    #    sanitizes non-finite/non-positive/over-cap entries, and avoids instant wipe on reconcile.
    tending_snap = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
        contact_open=True,
        actuators=acts,
        counters=PersistentCounters(
            last_tick_utc=now - timedelta(seconds=30),
            limit_binding_seconds=(
                ("exhaust_fan", 540.0),
                ("grow_light", 900.0),
                ("room_ventilation", 420.0),
                ("circulation_fan", math.nan),
                ("", 100.0),
                ("zero_role", 0.0),
            ),
            saturation_active_seconds=(
                ("room_assist:dehumidifier", 1200.0),
                ("room_assist:cooler", math.inf),
                ("dehumidifier", 600.0),
            ),
        ),
        config=ControllerConfig(auto_tending_enabled=True),
    )
    tending_res = evaluate_tick(tending_snap, growbox_id="tent_1")
    assert tending_res.status is ControllerStatus.PAUSED_DOOR_OPEN
    assert dict(tending_res.counters.limit_binding_seconds) == {
        "exhaust_fan": 540.0,
        "grow_light": 600.0,
        "room_ventilation": 420.0,
    }
    assert dict(tending_res.counters.saturation_active_seconds) == {
        "room_assist:dehumidifier": 1200.0,
    }
    assert tending_res.lung_room_demand is not None
    room_targets = SharedLungRoomTargets(ventilation_id="fan.kwl")
    arb = arbitrate_lung_room([tending_res.lung_room_demand], room_targets)
    reconciled = reconcile_lung_room_assist(
        tending_res,
        snapshot=tending_snap,
        assist=LungRoomAssistContext(targets=room_targets, arbitration=arb),
    )
    # Tent timers stay frozen; room_ventilation decays smoothly (420 - 2*30 = 360) instead of 0.
    assert dict(reconciled.counters.limit_binding_seconds) == {
        "exhaust_fan": 540.0,
        "grow_light": 600.0,
        "room_ventilation": 360.0,
    }

    # 2) Drying-phase tending caps circulation at drying_circulation_pct, bypasses min-on for
    #    empty-tank humidifiers, and tracks min-on dehumidifier tail as active moisture intervention.
    empty_hum = ActuatorStateSnapshot(
        "hum.tent",
        ActuatorRole.HUMIDIFIER,
        is_on=True,
        power_w=0.4,
        last_changed_at=now - timedelta(seconds=150),
    )
    running_dehum = ActuatorStateSnapshot(
        "dehum.tent",
        ActuatorRole.DEHUMIDIFIER,
        is_on=True,
        power_w=240.0,
        last_changed_at=now - timedelta(seconds=30),
    )
    drying_tending = evaluate_tick(
        make_tick(
            now,
            targets=drying,
            temp_c=18.5,
            rh_pct=59.0,
            actuators=(*acts, empty_hum, running_dehum),
            counters=PersistentCounters(
                drying_equilibrium_hours=10.0,
                last_tick_utc=now - timedelta(minutes=5),
            ),
            maintenance_pause_until=now + timedelta(minutes=15),
            config=ControllerConfig(
                min_circulation_pct=45.0,
                drying_circulation_pct=20.0,
                min_cycle_on_seconds=300.0,
            ),
        )
    )
    assert drying_tending.status is ControllerStatus.PAUSED_MAINTENANCE
    by_role_cmd = {c.role: c for c in drying_tending.commands}
    assert by_role_cmd[ActuatorRole.CIRCULATION_FAN].level_pct == pytest.approx(20.0)
    assert by_role_cmd[ActuatorRole.HUMIDIFIER].turn_on is False
    assert by_role_cmd[ActuatorRole.HUMIDIFIER].reason_key == "humidifier_tank_empty_or_idle"
    assert by_role_cmd[ActuatorRole.DEHUMIDIFIER].turn_on is True
    assert by_role_cmd[ActuatorRole.DEHUMIDIFIER].reason_key == "min_on_cycle_guard"
    assert drying_tending.active_moisture_intervention is True
    assert drying_tending.counters.drying_equilibrium_hours == pytest.approx(10.0)


def test_climate_plan_normalizes_exhaust_and_circulation_bounds() -> None:
    """Verify out-of-range and non-finite exhaust/circulation config bounds are safely normalized."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    acts = _standard_limit_actuators()

    # 1) Tending clamps min_exhaust > 100 to 100 and negative to 0, and defaults NaN to safe floors.
    over_tending = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=acts,
            maintenance_pause_until=now + timedelta(minutes=10),
            config=ControllerConfig(min_exhaust_pct=150.0, min_circulation_pct=130.0),
        )
    )
    over_cmds = {c.role: c for c in over_tending.commands}
    assert over_cmds[ActuatorRole.EXHAUST_FAN].level_pct == pytest.approx(100.0)
    assert over_cmds[ActuatorRole.CIRCULATION_FAN].level_pct == pytest.approx(100.0)

    neg_tending = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=acts,
            maintenance_pause_until=now + timedelta(minutes=10),
            config=ControllerConfig(min_exhaust_pct=-15.0, min_circulation_pct=-5.0),
        )
    )
    neg_cmds = {c.role: c for c in neg_tending.commands}
    assert neg_cmds[ActuatorRole.EXHAUST_FAN].turn_on is False
    assert neg_cmds[ActuatorRole.EXHAUST_FAN].level_pct == pytest.approx(0.0)
    assert neg_cmds[ActuatorRole.CIRCULATION_FAN].turn_on is False
    assert neg_cmds[ActuatorRole.CIRCULATION_FAN].level_pct == pytest.approx(0.0)

    nan_tending = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=24.0,
            rh_pct=50.0,
            actuators=acts,
            maintenance_pause_until=now + timedelta(minutes=10),
            config=ControllerConfig(min_exhaust_pct=math.nan, min_circulation_pct=math.nan),
        )
    )
    nan_cmds = {c.role: c for c in nan_tending.commands}
    assert nan_cmds[ActuatorRole.EXHAUST_FAN].level_pct == pytest.approx(25.0)
    assert nan_cmds[ActuatorRole.CIRCULATION_FAN].level_pct == pytest.approx(30.0)

    # 2) P0 thermal shutoff with NaN max_exhaust_pct must default to 100%, never throttle to min.
    p0_nan_max = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=44.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=ControllerConfig(min_exhaust_pct=25.0, max_exhaust_pct=math.nan),
        )
    )
    p0_exh = _cmd_for_role(p0_nan_max.commands, ActuatorRole.EXHAUST_FAN)
    assert p0_exh.level_pct == pytest.approx(100.0)
    assert p0_exh.limit is None

    # 3) Quiet hours with NaN quiet_max_fan_pct falls back to default 45%.
    quiet_nan = evaluate_tick(
        make_tick(
            now,
            local_time=time(23, 0),
            targets=flower,
            temp_c=29.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=acts,
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=math.nan,
            ),
        )
    )
    qn_exh = _cmd_for_role(quiet_nan.commands, ActuatorRole.EXHAUST_FAN)
    assert qn_exh.level_pct == pytest.approx(45.0)
    assert qn_exh.limit is not None and qn_exh.limit.kind == "quiet_hours"


def test_climate_plan_respects_timed_actuator_exclusion_expiry() -> None:
    """Verify expired timed exclusions act as active roles while unexpired exclusions stay inactive."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    expired_utc = now - timedelta(minutes=10)
    future_utc = now + timedelta(minutes=30)

    # 1) Exhaust with expired timed exclusion enables passive cooling & COOLING_PASSIVE status.
    expired_exh = ActuatorStateSnapshot(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        is_on=True,
        level_pct=40.0,
        excluded=True,
        excluded_until=expired_utc,
    )
    res_exh_expired = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=28.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(expired_exh,),
        )
    )
    assert res_exh_expired.status is ControllerStatus.COOLING_PASSIVE

    active_excl_exh = replace(expired_exh, excluded_until=future_utc)
    res_exh_active = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=28.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(active_excl_exh,),
        )
    )
    assert res_exh_active.status is ControllerStatus.OUT_OF_RANGE

    perm_excl_exh = replace(expired_exh, excluded_until=None)
    res_exh_perm = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=28.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(perm_excl_exh,),
        )
    )
    assert res_exh_perm.status is ControllerStatus.OUT_OF_RANGE

    # 2) Heater with expired timed exclusion reports HEATING instead of OUT_OF_RANGE.
    expired_heater = ActuatorStateSnapshot(
        "switch.heater",
        ActuatorRole.HEATER,
        is_on=False,
        excluded=True,
        excluded_until=now - timedelta(seconds=1),
    )
    res_heat_expired = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=19.0,
            rh_pct=50.0,
            lung_temp_c=18.0,
            lung_rh_pct=45.0,
            actuators=(expired_heater,),
        )
    )
    assert res_heat_expired.status is ControllerStatus.HEATING

    # 3) Dehumidifier with expired timed exclusion surfaces dehumidifying_heat_trap conflict.
    expired_dehum = ActuatorStateSnapshot(
        "switch.dehum",
        ActuatorRole.DEHUMIDIFIER,
        is_on=False,
        excluded=True,
        excluded_until=now - timedelta(minutes=1),
    )
    res_dehum_expired = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=26.5,
            rh_pct=58.0,
            lung_temp_c=26.0,
            lung_rh_pct=55.0,
            actuators=(expired_dehum,),
        )
    )
    assert res_dehum_expired.climate_conflict == "dehumidifying_heat_trap"


def test_zero_exhaust_cap_and_passive_heating_limit_diagnostics() -> None:
    """Verify 0%-capped exhaust never claims passive conditioning and capped warm intake logs limit."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    seedling = resolve_effective_targets(
        GrowthPhase.SEEDLING
    )  # enforce_odor_negative_pressure=False
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    exh_only = (ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 0.0),)

    # 1) Exhaust capped to 0% must report OUT_OF_RANGE and unmet cooling (never COOLING_PASSIVE).
    zero_cap_cool = evaluate_tick(
        make_tick(
            now,
            targets=seedling,
            temp_c=29.0,
            rh_pct=62.0,
            lung_temp_c=20.0,
            lung_rh_pct=55.0,
            actuators=exh_only,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=5)),
            config=ControllerConfig(min_exhaust_pct=0.0, max_exhaust_pct=0.0),
        )
    )
    assert zero_cap_cool.status is ControllerStatus.OUT_OF_RANGE
    assert zero_cap_cool.reason_key == "out_of_range_too_warm"
    assert zero_cap_cool.counters.unmet_demand.unmet_cooling_hours == pytest.approx(
        5 / 60, abs=1e-4
    )

    # 2) Cold tent passively heating via warm Lung Room capped by quiet_hours accrues user cap.
    capped_passive_heat = evaluate_tick(
        make_tick(
            now,
            local_time=time(23, 0),
            targets=flower,
            temp_c=16.5,
            rh_pct=50.0,
            lung_temp_c=23.0,
            lung_rh_pct=45.0,
            actuators=exh_only,
            counters=PersistentCounters(
                last_tick_utc=now - timedelta(minutes=5),
                limit_binding_seconds=(("exhaust_fan", 400.0),),
            ),
            config=ControllerConfig(
                quiet_hours_enabled=True,
                quiet_hours_start=time(22, 0),
                quiet_hours_end=time(7, 0),
                quiet_max_fan_pct=35.0,
            ),
        )
    )
    heat_exh = _cmd_for_role(capped_passive_heat.commands, ActuatorRole.EXHAUST_FAN)
    assert heat_exh.reason_key == "passive_exhaust_heating"
    assert heat_exh.limit is not None
    assert heat_exh.limit.kind == "quiet_hours"
    assert heat_exh.limit.applied_pct == pytest.approx(35.0)
    heat_lim = _limit_for_role(capped_passive_heat.limited_actuators, ActuatorRole.EXHAUST_FAN)
    assert heat_lim.relevant is True
    assert capped_passive_heat.counters.unmet_demand.user_capped_exhaust_hours == pytest.approx(
        5 / 60, abs=1e-4
    )


def test_climate_plan_leak_override_and_thermodynamic_conflict_classification() -> None:
    """Verify P0 leak lockout overrides tending and thermodynamic conflicts classify accurately."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    early_veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)
    acts = _standard_limit_actuators()

    # 1) P0 water leak overrides active maintenance tending and locks irrigation valves off.
    valve = ActuatorStateSnapshot("valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0)
    leak_res = evaluate_tick(
        make_tick(
            now,
            targets=early_veg,
            temp_c=25.0,
            rh_pct=62.0,
            leak_detected=True,
            actuators=(*acts, valve),
            maintenance_pause_until=now + timedelta(minutes=15),
        )
    )
    assert leak_res.status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT
    assert leak_res.active_priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    valve_cmd = _cmd_for_role(leak_res.commands, ActuatorRole.IRRIGATION_VALVE)
    assert valve_cmd.turn_on is False
    assert valve_cmd.level_pct == 0.0
    assert valve_cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert valve_cmd.reason_key == "emergency_leak_lockout"

    # 2) Hot + dry tent with cooler/very-dry lung intake classifies cooling_vs_humidifying conflict.
    cool_hum_res = evaluate_tick(
        make_tick(
            now,
            targets=early_veg,
            temp_c=27.5,
            rh_pct=55.0,
            lung_temp_c=24.0,
            lung_rh_pct=25.0,
            actuators=acts,
            counters=PersistentCounters(last_tick_utc=now - timedelta(minutes=5)),
        )
    )
    assert cool_hum_res.climate_conflict == "cooling_vs_humidifying"
    assert cool_hum_res.counters.unmet_demand.heat_humidity_conflict_hours == pytest.approx(
        5 / 60, abs=1e-4
    )

    # 3) Warm + humid tent with hotter/drier lung intake classifies drying_vs_hot_intake conflict.
    dry_hot_res = evaluate_tick(
        make_tick(
            now,
            targets=early_veg,
            temp_c=26.5,
            rh_pct=66.0,
            lung_temp_c=29.0,
            lung_rh_pct=40.0,
            actuators=acts,
        )
    )
    assert dry_hot_res.climate_conflict == "drying_vs_hot_intake"

    # 4) Cold + humid tent without warm lung intake classifies heating_vs_dehumidifying conflict.
    heat_dehum_res = evaluate_tick(
        make_tick(
            now,
            targets=early_veg,
            temp_c=22.0,
            rh_pct=66.0,
            lung_temp_c=18.0,
            lung_rh_pct=50.0,
            actuators=acts,
        )
    )
    assert heat_dehum_res.climate_conflict == "heating_vs_dehumidifying"


def test_tick_status_dt_and_contact_debounce_edge_cases() -> None:
    """Verify tz-mixed/backward tick dt capping and fail-safe contact debounce behavior."""
    now_utc = datetime(2026, 7, 10, 12, 0, 0, tzinfo=UTC)
    naive_prev = datetime(2026, 7, 10, 11, 59, 15)  # naive UTC -> 45s earlier
    tz_plus2_prev = datetime(2026, 7, 10, 13, 59, 0, tzinfo=timezone(timedelta(hours=2)))  # 60s

    assert compute_raw_dt_seconds(now_utc, None) == 0.0
    assert compute_raw_dt_seconds(now_utc, naive_prev) == pytest.approx(45.0)
    assert compute_raw_dt_seconds(datetime(2026, 7, 10, 12, 0, 0), tz_plus2_prev) == pytest.approx(
        60.0
    )
    assert compute_raw_dt_seconds(now_utc, now_utc + timedelta(seconds=30)) == 0.0
    assert compute_raw_dt_seconds(now_utc, now_utc - timedelta(hours=2)) == pytest.approx(7200.0)

    capped_snap = make_tick(
        now_utc,
        counters=PersistentCounters(last_tick_utc=now_utc - timedelta(hours=2)),
    )
    assert capped_tick_dt_seconds(capped_snap) == pytest.approx(600.0)
    backward_snap = make_tick(
        now_utc,
        counters=PersistentCounters(last_tick_utc=now_utc + timedelta(minutes=5)),
    )
    assert capped_tick_dt_seconds(backward_snap) == 0.0

    # Closed or missing zone -> not open, no wakeup.
    assert debounced_contact_open(None, now_utc=now_utc, delay_seconds=30.0) == (False, None)
    closed_zone = ZoneEnvironment(
        ZoneKind.LUNG_ROOM,
        22.0,
        50.0,
        contact_open=False,
        contact_open_since_utc=now_utc - timedelta(minutes=5),
    )
    assert debounced_contact_open(closed_zone, now_utc=now_utc, delay_seconds=30.0) == (False, None)

    # Open contact with naive timestamp vs aware now_utc: pending -> exact UTC wakeup; past -> True.
    naive_opened = datetime(2026, 7, 10, 11, 59, 50)
    pending_zone = ZoneEnvironment(
        ZoneKind.LUNG_ROOM,
        22.0,
        50.0,
        contact_open=True,
        contact_open_since_utc=naive_opened,
    )
    assert debounced_contact_open(pending_zone, now_utc=now_utc, delay_seconds=30.0) == (
        False,
        datetime(2026, 7, 10, 12, 0, 20, tzinfo=UTC),
    )
    assert debounced_contact_open(pending_zone, now_utc=now_utc, delay_seconds=10.0) == (True, None)

    # Fail-safe cases: missing timestamp, non-positive/non-finite/overflowing delay, future skew.
    no_ts_zone = ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 50.0, contact_open=True)
    assert debounced_contact_open(no_ts_zone, now_utc=now_utc, delay_seconds=10.0) == (True, None)
    for bad_delay in (0.0, -5.0, math.nan, math.inf, -math.inf, 1e20):
        assert debounced_contact_open(pending_zone, now_utc=now_utc, delay_seconds=bad_delay) == (
            True,
            None,
        )

    future_zone = ZoneEnvironment(
        ZoneKind.LUNG_ROOM,
        22.0,
        50.0,
        contact_open=True,
        contact_open_since_utc=now_utc + timedelta(seconds=15),
    )
    assert debounced_contact_open(future_zone, now_utc=now_utc, delay_seconds=30.0) == (True, None)


def test_tick_status_non_finite_metrics_errors_and_transition_band() -> None:
    """Verify non-finite telemetry guards in zone_metrics, climate errors, and temp transitions."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) zone_metrics rejects None, NaN, +/-Inf, and temperatures at/below Magnus pole (-243.04 C).
    for bad_t, bad_rh in (
        (None, 50.0),
        (24.0, None),
        (math.nan, 50.0),
        (math.inf, 50.0),
        (-math.inf, 50.0),
        (24.0, math.nan),
        (24.0, math.inf),
        (24.0, -math.inf),
        (-250.0, 50.0),
    ):
        snap = make_tick(now, targets=flower, temp_c=bad_t, rh_pct=bad_rh)
        assert zone_metrics(snap, is_lights_on=True, minutes_into_period=60.0) is None

    # Non-finite leaf_temperature_c falls back to effective_leaf_temperature_c (-1.5 C daytime).
    bad_leaf_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 50.0, leaf_temperature_c=math.nan),
    )
    zm = zone_metrics(bad_leaf_snap, is_lights_on=True, minutes_into_period=60.0)
    assert zm is not None
    assert zm.leaf_temp_c == pytest.approx(23.5)

    # 2) compute_climate_errors never raises ValueError on non-finite snapshot or metric fields.
    corrupt_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(
            ZoneKind.GROWBOX,
            math.nan,
            math.inf,
            thermal_temperature_c=math.inf,
        ),
    )
    err_corrupt = compute_climate_errors(
        corrupt_snap,
        None,
        is_lights_on=True,
        temp_band=flower.day_temp_c,
        use_raw_growbox_fallback=True,
    )
    assert err_corrupt.thermal_temp_c is None
    assert err_corrupt.high_temp_override is False
    assert err_corrupt.temp_err == 0.0
    assert err_corrupt.rh_excess == 0.0
    assert err_corrupt.rh_deficit == 0.0
    assert err_corrupt.vpd_err == 0.0

    # End-to-end evaluate_tick with non-finite telemetry completes cleanly without crashing.
    tick_res = evaluate_tick(corrupt_snap)
    assert tick_res.growbox_metrics is None

    # Non-finite thermal_temperature_c must not blind P1 override when air_temp_c is overheating.
    hot_snap = make_tick(
        now,
        targets=flower,
        growbox=ZoneEnvironment(
            ZoneKind.GROWBOX,
            35.0,
            50.0,
            thermal_temperature_c=math.nan,
        ),
        config=ControllerConfig(
            thermal_dim_start_c=math.nan,
            thermal_critical_shutoff_c=math.inf,
        ),
    )
    hot_gm = compute_psychrometrics(35.0, 50.0)
    err_hot = compute_climate_errors(
        hot_snap,
        hot_gm,
        is_lights_on=True,
        temp_band=flower.day_temp_c,
    )
    assert err_hot.thermal_temp_c == pytest.approx(35.0)
    assert err_hot.high_temp_override is True
    assert err_hot.temp_err == pytest.approx(35.0 - flower.day_temp_c.high)

    # Synthetic PsychrometricMetrics with non-finite fields & non-finite effective_max_rh_pct.
    rh_only = replace(
        resolve_manual_targets(
            flower,
            target_mode=ManualTargetMode.VPD_ONLY,
            target_temp_c=24.0,
            target_rh_pct=50.0,
            target_vpd_kpa=1.2,
        ),
        effective_max_rh_pct=math.nan,
    )
    bad_gm = replace(
        hot_gm, air_temp_c=math.nan, relative_humidity_pct=math.inf, leaf_vpd_kpa=math.nan
    )
    err_bad_gm = compute_climate_errors(
        make_tick(now, targets=rh_only, temp_c=24.0, rh_pct=50.0),
        bad_gm,
        is_lights_on=True,
        temp_band=rh_only.day_temp_c,
    )
    assert err_bad_gm.temp_err == 0.0
    assert err_bad_gm.rh_excess == 0.0
    assert err_bad_gm.vpd_err == 0.0

    # 3) resolve_transition_temp_band fails closed to steady_band on NaN / +/-Inf / negative mins.
    for bad_mins in (math.nan, math.inf, -math.inf, -5.0):
        assert (
            resolve_transition_temp_band(flower, is_lights_on=True, minutes_into_period=bad_mins)
            == flower.day_temp_c
        )
        assert (
            resolve_transition_temp_band(flower, is_lights_on=False, minutes_into_period=bad_mins)
            == flower.night_temp_c
        )
    mid_day = resolve_transition_temp_band(flower, is_lights_on=True, minutes_into_period=22.5)
    assert mid_day.low == pytest.approx((flower.night_temp_c.low + flower.day_temp_c.low) / 2.0)
    assert (
        resolve_transition_temp_band(
            flower, is_lights_on=True, minutes_into_period=10.0, effective_hours_on=24.0
        )
        == flower.day_temp_c
    )

    # resolve_result_temp_band honors completed_lights_on_time=time(0, 0) (midnight).
    midnight_snap = make_tick(
        datetime(2026, 7, 10, 0, 15, tzinfo=UTC),
        local_time=time(0, 15),
        targets=flower,
        temp_c=23.0,
        rh_pct=50.0,
        config=ControllerConfig(lights_on_time=time(6, 0)),
    )
    midnight_res = replace(
        evaluate_tick(midnight_snap),
        is_lights_on=True,
        completed_lights_on_time=time(0, 0),
    )
    ramped = resolve_result_temp_band(midnight_snap, midnight_res)
    assert flower.night_temp_c.low < ramped.low < flower.day_temp_c.low

    # When result.is_lights_on disagrees with schedule (e.g., thermal shutoff), return steady band.
    forced_off_res = replace(midnight_res, is_lights_on=False)
    assert resolve_result_temp_band(midnight_snap, forced_off_res) == flower.night_temp_c


def test_tick_status_stability_curing_headline_and_advisor_summary() -> None:
    """Verify stability non-finite guards, curing filters, headline tz-safety, and advisor units."""
    now = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)
    valid_gm = compute_psychrometrics(24.5, 50.0)

    # 1) compute_stability_breakdown handles non-finite metrics, non-finite max_rh, and temp_only.
    for bad_gm in (
        replace(valid_gm, air_temp_c=math.nan),
        replace(valid_gm, relative_humidity_pct=math.inf),
        replace(valid_gm, leaf_vpd_kpa=-math.inf),
    ):
        sb = compute_stability_breakdown(
            make_tick(now, targets=flower, temp_c=24.5, rh_pct=50.0),
            photo_is_day=True,
            grow_metrics=bad_gm,
        )
        assert sb.instant_score is None
        assert sb.limiting_factor == "sensor_unavailable"

    temp_only = replace(
        resolve_manual_targets(
            flower,
            target_mode=ManualTargetMode.TEMP_ONLY,
            target_temp_c=24.5,
            target_rh_pct=50.0,
            target_vpd_kpa=1.2,
        ),
        effective_max_rh_pct=math.nan,
    )
    sb_temp_only = compute_stability_breakdown(
        make_tick(now, targets=temp_only, temp_c=24.5, rh_pct=50.0),
        photo_is_day=True,
        grow_metrics=valid_gm,
    )
    assert sb_temp_only.vpd_penalty == 0.0
    assert sb_temp_only.mold_penalty == 0.0
    assert sb_temp_only.limiting_factor == "optimal"

    # 2) evaluate_curing_containers skips non-finite humidity and uses default thresholds on NaN.
    curing_events: list[SafetyEvent] = []
    burp_ids = evaluate_curing_containers(
        (
            CuringContainerSnapshot("jar_nan", "NaN", humidity_pct=math.nan),
            CuringContainerSnapshot("jar_inf", "Inf", humidity_pct=math.inf),
            CuringContainerSnapshot("jar_ninf", "NegInf", humidity_pct=-math.inf),
            CuringContainerSnapshot(
                "jar_bad_thresh_wet",
                "WetDefault",
                humidity_pct=65.0,
                burp_alert_rh_pct=math.nan,
                dry_alert_rh_pct=math.nan,
            ),
            CuringContainerSnapshot(
                "jar_bad_thresh_dry",
                "DryDefault",
                humidity_pct=50.0,
                burp_alert_rh_pct=math.nan,
                dry_alert_rh_pct=math.nan,
            ),
        ),
        curing_events,
    )
    assert burp_ids == ("jar_bad_thresh_wet",)
    assert [(ev.target_id, ev.code) for ev in curing_events] == [
        ("jar_bad_thresh_wet", "curing_burp_needed"),
        ("jar_bad_thresh_dry", "curing_jar_too_dry"),
    ]

    # 3) resolve_headline_status safely compares naive manual_hold_until against aware now_utc.
    naive_hold_snap = make_tick(
        now,
        targets=flower,
        temp_c=24.5,
        rh_pct=50.0,
        actuators=(
            ActuatorStateSnapshot(
                "fan.exh",
                ActuatorRole.EXHAUST_FAN,
                True,
                50.0,
                manual_hold_until=datetime(2026, 7, 10, 12, 15, 0),  # naive future UTC
            ),
        ),
    )
    status_hold, reason_hold, prio_hold = resolve_headline_status(
        HeadlineSignals(
            snapshot=naive_hold_snap,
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
        )
    )
    assert status_hold is ControllerStatus.MANUAL_OVERRIDE
    assert reason_hold == "manual_actuator_hold_active"
    assert prio_hold is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD

    # 4) format_advisor_summary formats thermal setpoints in C, levels in %, guards NaN/-0.0.
    summary = format_advisor_summary(
        ControllerStatus.HEATING,
        "active_heating_engaged",
        (
            ActuatorCommand("climate.heat", ActuatorRole.HEATER, True, 24.5),
            ActuatorCommand("climate.cool", ActuatorRole.COOLER, False, None),
            ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, -0.0),
            ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, True, 75.0),
            ActuatorCommand("switch.hum", ActuatorRole.HUMIDIFIER, True, math.nan),
            ActuatorCommand("switch.dehum", ActuatorRole.DEHUMIDIFIER, True, None),
        ),
    )
    assert summary == (
        "heating (active_heating_engaged) · heater=24.5°C · cooler=off · "
        "exhaust_fan=0% · grow_light=75% · humidifier=on · dehumidifier=on"
    )


def test_compute_delta_kwh_by_role_dual_role_climate_and_case_insensitive_dedup() -> None:
    """Dual-role climate energy credits active role, idle/ambiguous -> other, dedup is case-insensitive."""
    from custom_components.kraut_control.engine.counters import _compute_delta_kwh_by_role

    # 1) Dual-role split-AC actively cooling (HEATER listed first, is_on=False; COOLER is_on=True)
    #    with mixed-case & whitespace-padded sensor IDs -> credited to "cooler" once.
    cooling_snaps = (
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.HEATER,
            False,
            power_w=800.0,
            power_sensor_id="  Sensor.Split_AC_Power  ",
            power_sensor_shared=False,
        ),
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.COOLER,
            True,
            power_w=800.0,
            power_sensor_id="sensor.split_ac_power",
            power_sensor_shared=False,
        ),
    )
    total_cool, by_role_cool, any_cool = _compute_delta_kwh_by_role(cooling_snaps, 1.0)
    assert any_cool is True
    assert total_cool == pytest.approx(0.8)
    assert by_role_cool == {"cooler": pytest.approx(0.8)}

    # 2) Dual-role split-AC actively heating -> credited to "heater".
    heating_snaps = (
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.HEATER,
            True,
            power_w=1200.0,
            power_sensor_id="sensor.split_ac_power",
            power_sensor_shared=False,
        ),
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.COOLER,
            False,
            power_w=1200.0,
            power_sensor_id="SENSOR.SPLIT_AC_POWER",
            power_sensor_shared=False,
        ),
    )
    total_heat, by_role_heat, any_heat = _compute_delta_kwh_by_role(heating_snaps, 1.0)
    assert any_heat is True
    assert total_heat == pytest.approx(1.2)
    assert by_role_heat == {"heater": pytest.approx(1.2)}

    # 3) Dual-role split-AC idle standby draw (both off) -> credited to "other".
    idle_snaps = (
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.HEATER,
            False,
            power_w=20.0,
            power_sensor_id="sensor.split_ac_power",
            power_sensor_shared=False,
        ),
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.COOLER,
            False,
            power_w=20.0,
            power_sensor_id="sensor.split_ac_power",
            power_sensor_shared=False,
        ),
    )
    total_idle, by_role_idle, any_idle = _compute_delta_kwh_by_role(idle_snaps, 1.0)
    assert any_idle is True
    assert total_idle == pytest.approx(0.02)
    assert by_role_idle == {"other": pytest.approx(0.02)}

    # 4) Dual-role split-AC ambiguous (both on simultaneously) -> credited to "other".
    both_on_snaps = (
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.HEATER,
            True,
            power_w=900.0,
            power_sensor_id="sensor.split_ac_power",
            power_sensor_shared=False,
        ),
        ActuatorStateSnapshot(
            "climate.split_ac",
            ActuatorRole.COOLER,
            True,
            power_w=900.0,
            power_sensor_id="sensor.split_ac_power",
            power_sensor_shared=False,
        ),
    )
    total_both, by_role_both, any_both = _compute_delta_kwh_by_role(both_on_snaps, 1.0)
    assert any_both is True
    assert total_both == pytest.approx(0.9)
    assert by_role_both == {"other": pytest.approx(0.9)}

    # 5) Mixed-case shared multi-device sensor deduplicates once into "other".
    shared_mixed_case = (
        ActuatorStateSnapshot(
            "light.main",
            ActuatorRole.GROW_LIGHT,
            True,
            power_w=400.0,
            power_sensor_id="Sensor.Tent_Plug_W",
            power_sensor_shared=True,
        ),
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            False,
            power_w=400.0,
            power_sensor_id="sensor.tent_plug_w",
            power_sensor_shared=True,
        ),
    )
    total_sh, by_role_sh, any_sh = _compute_delta_kwh_by_role(shared_mixed_case, 1.0)
    assert any_sh is True
    assert total_sh == pytest.approx(0.4)
    assert by_role_sh == {"other": pytest.approx(0.4)}
