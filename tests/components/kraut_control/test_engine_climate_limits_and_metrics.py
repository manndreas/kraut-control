"""Tests for actuator limit tracking, drying equilibrium, curing alerts, and stability metrics."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    CuringContainerSnapshot,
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


def test_idea25_limit_info_exhaust_circulation_light_and_relevance_hysteresis() -> None:
    """Verify LimitInfo across exhaust, circulation, light, KWL, 10-min hysteresis & counters (#25)."""
    from custom_components.kraut_control.engine import (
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
