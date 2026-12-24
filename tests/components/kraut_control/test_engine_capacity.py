"""Tests for generalized actuator capacity, oversizing, and Lung-Room reconciliation."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta

import pytest

from custom_components.kraut_control.const import (
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_OVERSIZING_WARMUP_HOURS,
)
from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerConfig,
    GrowthPhase,
    LightIntensityMode,
    LungRoomArbitrationResult,
    LungRoomAssistContext,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    RoleLoadCounters,
    SharedLungRoomTargets,
    TickSnapshot,
    ZoneEnvironment,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.capacity import (
    CapacityTickSignals,
    evaluate_capacity_diagnostics,
    is_appliance_oversized,
    is_exhaust_oversized,
)
from custom_components.kraut_control.engine.models import UnmetDemandCounters
from tools.simulate_climate import run_simulation


def test_binary_appliance_saturation_debounce_decay_and_suppression() -> None:
    """Binary appliances require 30 min continuous ON with persistent error and no conflict/cap."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Dehumidifier running continuously for 4 x 10 min ticks while tent stays humid
    counters = PersistentCounters(run_started_at=now, phase_started_at=now)
    actuators = (
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
    )
    res = None
    for idx in range(4):
        tick_now = now + timedelta(minutes=10 * idx)
        snap = TickSnapshot(
            now_utc=tick_now,
            local_time=tick_now.time(),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 82.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 80.0),
            actuators=actuators,
            counters=counters,
        )
        res = evaluate_tick(snap)
        counters = res.counters
        if idx < 3:
            assert dict(res.capacity_states).get("dehumidifier") is None
    assert res is not None
    assert dict(res.capacity_states).get("dehumidifier") == "at_capacity"
    dehum_rl = dict(counters.role_load)["dehumidifier"]
    assert dehum_rl.saturated_hours > 0.0
    assert dehum_rl.demand_hours > 0.0

    # 2) Returning in-band decays the saturation timer at 2x speed and clears at_capacity
    calm_now = now + timedelta(minutes=45)
    calm_res = evaluate_tick(
        TickSnapshot(
            now_utc=calm_now,
            local_time=calm_now.time(),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 62.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 22.0, 50.0),
            actuators=actuators,
            counters=counters,
        )
    )
    assert dict(calm_res.capacity_states).get("dehumidifier") is None
    assert dict(calm_res.counters.saturation_active_seconds).get("dehumidifier", 0.0) < (
        DEFAULT_APPLIANCE_SATURATION_SECONDS
    )

    # 3) Heater & cooler saturation after 30 min continuous ON
    for role, act_id, tent_t, room_t in (
        (ActuatorRole.HEATER, "switch.heater", 15.0, 15.0),
        (ActuatorRole.COOLER, "switch.cooler", 31.0, 31.0),
    ):
        c = PersistentCounters(
            run_started_at=now,
            phase_started_at=now,
            last_tick_utc=now - timedelta(minutes=10),
            saturation_active_seconds=((role.value, 1500.0),),
        )
        r = evaluate_tick(
            TickSnapshot(
                now_utc=now,
                local_time=time(12, 0),
                operating_mode=OperatingMode.AUTOPILOT,
                targets=veg,
                growbox=ZoneEnvironment(ZoneKind.GROWBOX, tent_t, 60.0),
                lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, room_t, 55.0),
                actuators=(ActuatorStateSnapshot(act_id, role, True),),
                counters=c,
            )
        )
        assert dict(r.capacity_states).get(role.value) == "at_capacity"
        assert dict(r.counters.role_load)[role.value].saturated_hours > 0.0

    # 4) Humidifier saturation with persistent dry VPD (no cooling conflict!)
    c_hum = PersistentCounters(
        run_started_at=now,
        phase_started_at=now,
        last_tick_utc=now - timedelta(minutes=10),
        saturation_active_seconds=((ActuatorRole.HUMIDIFIER.value, 1500.0),),
    )
    r_hum = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.5, 35.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 23.0, 35.0),
            actuators=(ActuatorStateSnapshot("switch.hum", ActuatorRole.HUMIDIFIER, True),),
            counters=c_hum,
        )
    )
    assert dict(r_hum.capacity_states).get("humidifier") == "at_capacity"
    assert dict(r_hum.counters.role_load)["humidifier"].saturated_hours > 0.0

    # 5) Tending & degraded sensors preserve role_load without advancing saturation
    degraded_res = evaluate_tick(
        TickSnapshot(
            now_utc=now + timedelta(minutes=10),
            local_time=time(12, 10),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=veg,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, None, None),
            actuators=(ActuatorStateSnapshot("switch.hum", ActuatorRole.HUMIDIFIER, True),),
            counters=r_hum.counters,
        )
    )
    assert degraded_res.counters.role_load == r_hum.counters.role_load
    assert dict(degraded_res.capacity_states).get("humidifier") is None


def test_exhaust_and_grow_light_capacity_and_user_cap_suppression() -> None:
    """Exhaust & light saturation respect user-cap suppression and track thermal dimming."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) Exhaust at 100% (unconstrained) with cool intake -> at_capacity after 3-min debounce
    c_exh = PersistentCounters(
        run_started_at=now,
        phase_started_at=now,
        last_tick_utc=now - timedelta(minutes=5),
        climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
    )
    r_exh_sat = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 30.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
            counters=c_exh,
        )
    )
    assert dict(r_exh_sat.capacity_states).get("exhaust_fan") == "at_capacity"
    assert dict(r_exh_sat.counters.role_load)["exhaust_fan"].saturated_hours > 0.0

    # 2) Same warm tent with max_exhaust_pct=60 -> user_limited, NEVER exhaust saturated_hours!
    r_exh_cap = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 30.0, 50.0),
            lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 20.0, 45.0),
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 60.0),),
            counters=PersistentCounters(
                run_started_at=now,
                phase_started_at=now,
                last_tick_utc=now - timedelta(minutes=10),
                climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
                limit_binding_seconds=(("exhaust_fan", 600.0),),
            ),
            config=ControllerConfig(max_exhaust_pct=60.0),
        )
    )
    assert dict(r_exh_cap.capacity_states).get("exhaust_fan") == "user_limited"
    assert dict(r_exh_cap.counters.role_load)["exhaust_fan"].saturated_hours == 0.0
    assert dict(r_exh_cap.counters.role_load)["exhaust_fan"].user_capped_hours > 0.0

    # 3) Grow light PPFD_TARGET at 100% below target without cap -> light at_capacity
    r_light_weak = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 50.0, ppfd_umol=400.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),),
            counters=PersistentCounters(
                run_started_at=now,
                phase_started_at=now,
                last_tick_utc=now - timedelta(minutes=10),
                ppfd_target_dim_pct=100.0,
            ),
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PPFD_TARGET,
                max_light_intensity_pct=100.0,
            ),
        )
    )
    assert dict(r_light_weak.capacity_states).get("grow_light") == "at_capacity"
    assert dict(r_light_weak.counters.role_load)["grow_light"].saturated_hours > 0.0

    # 4) Same low PPFD with max_light_intensity_pct=70 -> user_limited, NOT light_too_weak
    r_light_capped = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 50.0, ppfd_umol=400.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 70.0),),
            counters=PersistentCounters(
                run_started_at=now,
                phase_started_at=now,
                last_tick_utc=now - timedelta(minutes=10),
                ppfd_target_dim_pct=70.0,
                limit_binding_seconds=(("grow_light", 600.0),),
            ),
            config=ControllerConfig(
                light_intensity_mode=LightIntensityMode.PPFD_TARGET,
                max_light_intensity_pct=70.0,
            ),
        )
    )
    assert dict(r_light_capped.capacity_states).get("grow_light") == "user_limited"
    assert dict(r_light_capped.counters.role_load)["grow_light"].saturated_hours == 0.0
    assert dict(r_light_capped.counters.role_load)["grow_light"].user_capped_hours > 0.0

    # 5) Grow light P1 thermal dimming tracks thermal_dimming_hours
    r_light_hot = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 35.0, 50.0),
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0),),
            counters=PersistentCounters(
                run_started_at=now,
                phase_started_at=now,
                last_tick_utc=now - timedelta(minutes=10),
            ),
        )
    )
    assert dict(r_light_hot.counters.role_load)["grow_light"].thermal_dimming_hours > 0.0

    # 6) Circulation user_limited tracking
    r_circ_cap = evaluate_tick(
        TickSnapshot(
            now_utc=now,
            local_time=time(12, 0),
            operating_mode=OperatingMode.AUTOPILOT,
            targets=flower,
            growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.0, 72.0),
            actuators=(
                ActuatorStateSnapshot("fan.circ", ActuatorRole.CIRCULATION_FAN, True, 50.0),
            ),
            counters=PersistentCounters(
                run_started_at=now,
                phase_started_at=now,
                last_tick_utc=now - timedelta(minutes=10),
                limit_binding_seconds=(("circulation_fan", 600.0),),
            ),
            config=ControllerConfig(max_circulation_pct=50.0),
        )
    )
    assert dict(r_circ_cap.capacity_states).get("circulation_fan") == "user_limited"
    assert dict(r_circ_cap.counters.role_load)["circulation_fan"].user_capped_hours > 0.0


def test_oversizing_stage2_short_cycling_overshoot_and_exhaust_pinned() -> None:
    """Verify oversizing detection helpers and live idle_overshoot state."""
    # Below 168 h warmup -> never oversized
    short_rl = RoleLoadCounters(demand_hours=10.0, cycles=60, cycle_guard_hits=20)
    assert is_appliance_oversized(short_rl, observed_hours=100.0) is False
    assert is_appliance_oversized(short_rl, observed_hours=DEFAULT_OVERSIZING_WARMUP_HOURS) is True

    overshoot_rl = RoleLoadCounters(idle_overshoot_hours=30.0)
    assert (
        is_appliance_oversized(overshoot_rl, observed_hours=DEFAULT_OVERSIZING_WARMUP_HOURS) is True
    )

    pinned_exh = RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0)
    assert is_exhaust_oversized(pinned_exh, observed_hours=100.0) is False
    assert is_exhaust_oversized(pinned_exh, observed_hours=180.0) is True
    assert is_exhaust_oversized(pinned_exh, observed_hours=180.0, unmet_cool_pct=6.0) is False
    assert (
        is_exhaust_oversized(
            RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0, saturated_hours=5.0),
            observed_hours=180.0,
        )
        is False
    )

    # Opposite-side min_on_cycle_guard overshoot across all 4 binary appliance roles
    base_counters = PersistentCounters(
        unmet_demand=UnmetDemandCounters(observed_hours=180.0),
        role_load=(
            (
                ActuatorRole.EXHAUST_FAN.value,
                RoleLoadCounters(lights_on_hours=90.0, lights_on_min_hours=85.0),
            ),
        ),
    )
    for role, extra in (
        (ActuatorRole.HEATER, {"temp_err": 0.6}),
        (ActuatorRole.COOLER, {"temp_err": -0.6}),
        (ActuatorRole.HUMIDIFIER, {"need_drying": True}),
        (ActuatorRole.DEHUMIDIFIER, {"need_humidifying": True}),
    ):
        outcome = evaluate_capacity_diagnostics(
            base_counters,
            CapacityTickSignals(
                commands=(
                    ActuatorCommand(
                        f"switch.{role.value}",
                        role,
                        True,
                        reason_key="min_on_cycle_guard",
                    ),
                    ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
                ),
                actuators=(ActuatorStateSnapshot(f"switch.{role.value}", role, True),),
                limited_actuators=(),
                climate_conflict=None,
                has_grow_metrics=True,
                is_lights_on=True,
                need_cooling=bool(extra.get("temp_err", 0.0) > 0.0),
                need_heating=bool(extra.get("temp_err", 0.0) < 0.0),
                need_drying=bool(extra.get("need_drying", False)),
                need_humidifying=bool(extra.get("need_humidifying", False)),
                temp_err=float(extra.get("temp_err", 0.0)),
                vpd_err=0.0,
                vpd_control_active=False,
                rh_excess=0.0,
                rh_deficit=0.0,
                can_vent_cool=True,
                can_vent_dry=True,
                exhaust_fan_saturated=False,
                exhaust_at_min_in_band=True,
                exhaust_above_baseline=False,
                exhaust_user_capped=False,
                circ_user_capped=False,
                light_user_capped=False,
                light_ppfd_saturated=False,
                light_thermal_dimming=False,
                tending_active=False,
                dt_seconds=300.0,
            ),
        )
        assert dict(outcome.capacity_states)[role.value] == "idle_overshoot"
        assert dict(outcome.role_load)[role.value].idle_overshoot_hours > 0.0
        assert dict(outcome.role_load)[role.value].cycle_guard_hits == 1
        assert dict(outcome.capacity_states)["exhaust_fan"] == "idle_overshoot"


def test_lung_room_assist_reconciliation_stops_hiding_sustained_shortfall() -> None:
    """Verify sustained KWL boost or room appliance shortfalls are never erased."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=10)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) KWL cooling boost with residual 0.8 C warm tent (inside old 0.5-1.2 C blind spot!):
    #    after 30 min continuous assist, unmet_cooling_hours is preserved & room_ventilation at_capacity
    snap_kwl = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.8, 51.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.5, 50.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 45.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        config=ControllerConfig(max_room_ventilation_pct=100.0),
        counters=PersistentCounters(
            run_started_at=now - timedelta(hours=10),
            phase_started_at=now - timedelta(hours=10),
            last_tick_utc=prev_tick,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            saturation_active_seconds=(("room_assist:cooler", 1500.0),),
            unmet_demand=UnmetDemandCounters(observed_hours=10.0, unmet_cooling_hours=1.0),
        ),
    )
    raw_kwl = evaluate_tick(snap_kwl, growbox_id="tent_a")
    assert raw_kwl.lung_room_demand is not None
    assert raw_kwl.lung_room_demand.request_cool is True
    kwl_targets = SharedLungRoomTargets(ventilation_id="fan.kwl")
    arb_kwl = arbitrate_lung_room((raw_kwl.lung_room_demand,), kwl_targets)
    rec_kwl = reconcile_lung_room_assist(
        raw_kwl,
        snapshot=snap_kwl,
        assist=LungRoomAssistContext(targets=kwl_targets, arbitration=arb_kwl),
    )
    # Shortfall is NOT erased after 30 min continuous unconstrained KWL boost!
    assert rec_kwl.counters.unmet_demand.unmet_cooling_hours > 1.0
    assert dict(rec_kwl.capacity_states).get("room_ventilation") == "at_capacity"
    assert dict(rec_kwl.counters.role_load)["room_ventilation"].saturated_hours > 0.0

    # 1b) With default 75% KWL cap, user_limited takes precedence and suppresses at_capacity
    snap_kwl_capped = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 25.8, 51.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 25.5, 50.0),
        outdoor=ZoneEnvironment(ZoneKind.OUTDOOR, 18.0, 45.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        config=ControllerConfig(max_room_ventilation_pct=75.0),
        counters=PersistentCounters(
            run_started_at=now - timedelta(hours=10),
            phase_started_at=now - timedelta(hours=10),
            last_tick_utc=prev_tick,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            limit_binding_seconds=(("room_ventilation", 600.0),),
            saturation_active_seconds=(("room_assist:cooler", 1500.0),),
            unmet_demand=UnmetDemandCounters(observed_hours=10.0, unmet_cooling_hours=1.0),
        ),
    )
    raw_kwl_cap = evaluate_tick(snap_kwl_capped, growbox_id="tent_a")
    assert raw_kwl_cap.lung_room_demand is not None
    arb_kwl_cap = arbitrate_lung_room((raw_kwl_cap.lung_room_demand,), kwl_targets)
    rec_kwl_cap = reconcile_lung_room_assist(
        raw_kwl_cap,
        snapshot=snap_kwl_capped,
        assist=LungRoomAssistContext(targets=kwl_targets, arbitration=arb_kwl_cap),
    )
    assert dict(rec_kwl_cap.capacity_states).get("room_ventilation") == "user_limited"
    assert dict(rec_kwl_cap.counters.role_load)["room_ventilation"].user_capped_hours > 0.0

    # 2) Dedicated room dehumidifier running continuously for 30 min while tent stays humid:
    #    unmet_dehumidify rolls back (hardware IS installed), role_load['dehumidifier'].saturated_hours rises!
    snap_room_dehum = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 68.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 66.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        counters=PersistentCounters(
            run_started_at=now - timedelta(hours=10),
            phase_started_at=now - timedelta(hours=10),
            last_tick_utc=prev_tick,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            saturation_active_seconds=(("room_assist:dehumidifier", 1500.0),),
            unmet_demand=UnmetDemandCounters(observed_hours=10.0, unmet_dehumidify_hours=2.0),
        ),
    )
    raw_dehum = evaluate_tick(snap_room_dehum, growbox_id="tent_a")
    assert raw_dehum.lung_room_demand is not None
    dehum_targets = SharedLungRoomTargets(dehumidifier_id="humidifier.room_dehum")
    arb_dehum = arbitrate_lung_room((raw_dehum.lung_room_demand,), dehum_targets)
    rec_dehum = reconcile_lung_room_assist(
        raw_dehum,
        snapshot=snap_room_dehum,
        assist=LungRoomAssistContext(targets=dehum_targets, arbitration=arb_dehum),
    )
    assert rec_dehum.counters.unmet_demand.unmet_dehumidify_hours == pytest.approx(2.0)
    assert dict(rec_dehum.capacity_states).get("lung_room:dehumidifier") == "at_capacity"
    assert dict(rec_dehum.counters.role_load)["lung_room:dehumidifier"].saturated_hours > 0.0

    # 3) Dedicated room AC running continuously for 30 min while tent stays 0.8 C warm:
    #    credits role_load['cooler'].saturated_hours and marks cooler at_capacity.
    ac_targets = SharedLungRoomTargets(cooler_id="climate.room_ac")
    arb_ac = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_a",
        winning_priority=PriorityTier.P3_AGRONOMIC_TARGET,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "climate.room_ac",
                ActuatorRole.COOLER,
                True,
                level_pct=19.0,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="arbiter_room_cooling",
            ),
        ),
        status=LungRoomStatus.COOLING,
    )
    rec_ac = reconcile_lung_room_assist(
        raw_kwl,
        snapshot=snap_kwl,
        assist=LungRoomAssistContext(targets=ac_targets, arbitration=arb_ac),
    )
    assert rec_ac.counters.unmet_demand.unmet_cooling_hours == pytest.approx(1.0)
    assert dict(rec_ac.capacity_states).get("lung_room:cooler") == "at_capacity"
    assert dict(rec_ac.counters.role_load)["lung_room:cooler"].saturated_hours > 0.0


def test_simulator_24h_reference_has_zero_capacity_false_positives() -> None:
    """Verify the 24 h reference climate simulation reports zero false-positive capacity alerts."""
    summary = run_simulation(phase=GrowthPhase.LATE_FLOWER, hours=24)
    assert summary.at_capacity_ticks == 0
    for role_key, rl in summary.final_role_load:
        assert rl.saturated_hours == 0.0, f"Unexpected saturation on {role_key}: {rl}"
        assert rl.idle_overshoot_hours == 0.0, f"Unexpected overshoot on {role_key}: {rl}"


def test_capacity_advisor_zero_cycles_dual_separation_and_realistic_lung_ratio() -> None:
    """Advisor skips capacity counting; dual tent+room roles stay distinct; room demand_hours tracks active runs."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=5)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # RH 48-52%, max 58%

    # 1) Advisor mode: unsent dehumidifier ON plan must NOT count phantom cycles or demand hours
    advisor_snap = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.ADVISOR,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 68.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 66.0),
        actuators=(
            ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        ),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            saturation_active_seconds=(("room_assist:dehumidifier", 1500.0),),
        ),
    )
    adv_raw = evaluate_tick(advisor_snap, growbox_id="tent_a")
    assert adv_raw.counters.role_load == ()
    assert adv_raw.capacity_states == ()
    dehum_targets = SharedLungRoomTargets(dehumidifier_id="humidifier.room_dehum")
    arb_dehum = LungRoomArbitrationResult(
        all_standby=False,
        winning_growbox_id="tent_a",
        winning_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        effective_max_room_rh_pct=62.0,
        window_open_paused=False,
        transient_ventilation_throttled=False,
        commands=(
            ActuatorCommand(
                "humidifier.room_dehum",
                ActuatorRole.DEHUMIDIFIER,
                True,
                level_pct=45.0,
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="arbiter_room_dehumidify",
            ),
        ),
        status=LungRoomStatus.DEHUMIDIFYING,
    )
    adv_rec = reconcile_lung_room_assist(
        adv_raw,
        snapshot=advisor_snap,
        assist=LungRoomAssistContext(targets=dehum_targets, arbitration=arb_dehum),
    )
    assert adv_rec.counters.role_load == ()
    assert dict(adv_rec.counters.saturation_active_seconds) == {"room_assist:dehumidifier": 1500.0}

    # 2) Dual tent + lung-room dehumidifiers: tent credits "dehumidifier", room credits "lung_room:dehumidifier",
    #    and demand_hours accumulates BEFORE 30-min saturation so saturation ratio stays < 100%!
    dual_snap_early = TickSnapshot(
        now_utc=now,
        local_time=time(12, 0),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 68.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 66.0),
        actuators=(
            ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
        ),
        counters=PersistentCounters(
            last_tick_utc=prev_tick,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            saturation_active_seconds=(
                ("dehumidifier", 1500.0),
                ("room_assist:dehumidifier", 300.0),
            ),
            unmet_demand=UnmetDemandCounters(observed_hours=10.0),
        ),
    )
    raw_early = evaluate_tick(dual_snap_early, growbox_id="tent_a")
    rec_early = reconcile_lung_room_assist(
        raw_early,
        snapshot=dual_snap_early,
        assist=LungRoomAssistContext(targets=dehum_targets, arbitration=arb_dehum),
    )
    loads_early = dict(rec_early.counters.role_load)
    # Tent dehumidifier hit 1800s -> saturated; lung-room dehumidifier is at 600s -> demand > 0, sat == 0!
    assert loads_early["dehumidifier"].demand_hours == pytest.approx(5.0 / 60.0, abs=1e-3)
    assert loads_early["dehumidifier"].saturated_hours == pytest.approx(5.0 / 60.0, abs=1e-3)
    assert loads_early["lung_room:dehumidifier"].demand_hours == pytest.approx(5.0 / 60.0, abs=1e-3)
    assert loads_early["lung_room:dehumidifier"].saturated_hours == 0.0

    # Later tick after room dehumidifier hits 1800s -> saturated_hours < demand_hours (< 100% ratio)
    dual_snap_sat = TickSnapshot(
        now_utc=now + timedelta(minutes=5),
        local_time=time(12, 5),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 68.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 66.0),
        actuators=(
            ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
        ),
        counters=PersistentCounters(
            last_tick_utc=now,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            role_load=rec_early.counters.role_load,
            saturation_active_seconds=(
                ("dehumidifier", 1800.0),
                ("room_assist:dehumidifier", 1500.0),
            ),
            unmet_demand=rec_early.counters.unmet_demand,
        ),
    )
    raw_sat = evaluate_tick(dual_snap_sat, growbox_id="tent_a")
    rec_sat = reconcile_lung_room_assist(
        raw_sat,
        snapshot=dual_snap_sat,
        assist=LungRoomAssistContext(targets=dehum_targets, arbitration=arb_dehum),
    )
    room_rl = dict(rec_sat.counters.role_load)["lung_room:dehumidifier"]
    assert room_rl.demand_hours == pytest.approx(10.0 / 60.0, abs=1e-3)
    assert room_rl.saturated_hours == pytest.approx(5.0 / 60.0, abs=1e-3)
    assert room_rl.saturated_hours < room_rl.demand_hours
    assert dict(rec_sat.capacity_states)["dehumidifier"] == "at_capacity"
    assert dict(rec_sat.capacity_states)["lung_room:dehumidifier"] == "at_capacity"

    # 3) Tending pause preserves room_assist:* timer across both evaluate_tick and reconcile_lung_room_assist
    tending_snap = TickSnapshot(
        now_utc=now + timedelta(minutes=10),
        local_time=time(12, 10),
        operating_mode=OperatingMode.AUTOPILOT,
        targets=flower,
        growbox=ZoneEnvironment(ZoneKind.GROWBOX, 24.0, 68.0),
        lung_room=ZoneEnvironment(ZoneKind.LUNG_ROOM, 24.0, 66.0),
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        counters=PersistentCounters(
            last_tick_utc=now + timedelta(minutes=5),
            saturation_active_seconds=(("room_assist:dehumidifier", 1200.0),),
        ),
        maintenance_pause_until=now + timedelta(minutes=30),
    )
    tend_raw = evaluate_tick(tending_snap, growbox_id="tent_a")
    tend_rec = reconcile_lung_room_assist(
        tend_raw,
        snapshot=tending_snap,
        assist=LungRoomAssistContext(targets=dehum_targets, arbitration=arb_dehum),
    )
    assert dict(tend_rec.counters.saturation_active_seconds) == {"room_assist:dehumidifier": 1200.0}
