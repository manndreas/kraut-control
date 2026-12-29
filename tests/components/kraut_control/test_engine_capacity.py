"""Tests for generalized actuator capacity, oversizing, and Lung-Room reconciliation."""

from __future__ import annotations

import math
import sys
from datetime import UTC, datetime, timedelta, timezone

import pytest

from custom_components.kraut_control.const import (
    CLIMATE_RH_EXCESS_TRIGGER_PCT,
    CLIMATE_TEMP_ERR_TRIGGER_C,
    CLIMATE_VPD_ERR_DRY_TRIGGER_KPA,
    DEFAULT_APPLIANCE_SATURATION_SECONDS,
    DEFAULT_OVERSIZING_EXHAUST_MIN_LIT_HOURS,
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
    arbitrate_lung_room,
    evaluate_tick,
    reconcile_lung_room_assist,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.capacity import (
    LUNG_ROOM_ROLE_LOAD_PREFIX,
    ROOM_ASSIST_SATURATION_PREFIX,
    CapacityTickSignals,
    LungAssistCapacityInput,
    evaluate_capacity_diagnostics,
    is_appliance_oversized,
    is_exhaust_oversized,
    lung_room_role_load_key,
    reconcile_lung_assist_capacity,
    room_assist_saturation_key,
)
from custom_components.kraut_control.engine.cycle_guards import (
    REASON_MIN_OFF_CYCLE_GUARD,
    REASON_MIN_ON_CYCLE_GUARD,
)
from custom_components.kraut_control.engine.models import (
    ClimateConflict,
    LimitedActuatorSummary,
    UnmetDemandCounters,
)
from tools.simulate_climate import run_simulation

from ._helpers import make_tick


def _make_signals(
    *,
    commands: tuple[ActuatorCommand, ...] = (),
    actuators: tuple[ActuatorStateSnapshot, ...] = (),
    limited_actuators: tuple[LimitedActuatorSummary, ...] = (),
    climate_conflict: ClimateConflict | None = None,
    has_grow_metrics: bool = True,
    is_lights_on: bool = True,
    need_cooling: bool = False,
    need_heating: bool = False,
    need_drying: bool = False,
    need_humidifying: bool = False,
    temp_err: float = 0.0,
    vpd_err: float = 0.0,
    vpd_control_active: bool = False,
    rh_excess: float = 0.0,
    rh_deficit: float = 0.0,
    can_vent_cool: bool = True,
    can_vent_dry: bool = True,
    exhaust_fan_saturated: bool = False,
    exhaust_at_min_in_band: bool = False,
    exhaust_above_baseline: bool = False,
    exhaust_user_capped: bool = False,
    circ_user_capped: bool = False,
    light_user_capped: bool = False,
    light_ppfd_saturated: bool = False,
    light_thermal_dimming: bool = False,
    tending_active: bool = False,
    dt_seconds: float = 300.0,
    now_utc: datetime | None = None,
) -> CapacityTickSignals:
    """Build a minimal ``CapacityTickSignals`` fixture for direct unit tests."""
    return CapacityTickSignals(
        commands=commands,
        actuators=actuators,
        limited_actuators=limited_actuators,
        climate_conflict=climate_conflict,
        has_grow_metrics=has_grow_metrics,
        is_lights_on=is_lights_on,
        need_cooling=need_cooling,
        need_heating=need_heating,
        need_drying=need_drying,
        need_humidifying=need_humidifying,
        temp_err=temp_err,
        vpd_err=vpd_err,
        vpd_control_active=vpd_control_active,
        rh_excess=rh_excess,
        rh_deficit=rh_deficit,
        can_vent_cool=can_vent_cool,
        can_vent_dry=can_vent_dry,
        exhaust_fan_saturated=exhaust_fan_saturated,
        exhaust_at_min_in_band=exhaust_at_min_in_band,
        exhaust_above_baseline=exhaust_above_baseline,
        exhaust_user_capped=exhaust_user_capped,
        circ_user_capped=circ_user_capped,
        light_user_capped=light_user_capped,
        light_ppfd_saturated=light_ppfd_saturated,
        light_thermal_dimming=light_thermal_dimming,
        tending_active=tending_active,
        dt_seconds=dt_seconds,
        now_utc=now_utc,
    )


def _make_lung_assist_input(
    *,
    heat_assisted: bool = False,
    cool_assisted: bool = False,
    hum_assisted: bool = False,
    dehum_assisted: bool = False,
    active_roles: frozenset[ActuatorRole] = frozenset(),
    req_heat: bool = False,
    req_cool: bool = False,
    req_hum: bool = False,
    req_dehum: bool = False,
    temp_err: float = 0.0,
    rh_excess: float = 0.0,
    rh_deficit: float = 0.0,
    vpd_err: float = 0.0,
    vpd_control_active: bool = False,
    room_vent_oob: bool = False,
    climate_conflict: ClimateConflict | None = None,
    dt_seconds: float = 300.0,
    dt_obs_hours: float = 0.1,
) -> LungAssistCapacityInput:
    """Build a minimal ``LungAssistCapacityInput`` fixture for direct unit tests."""
    return LungAssistCapacityInput(
        heat_assisted=heat_assisted,
        cool_assisted=cool_assisted,
        hum_assisted=hum_assisted,
        dehum_assisted=dehum_assisted,
        active_roles=active_roles,
        req_heat=req_heat,
        req_cool=req_cool,
        req_hum=req_hum,
        req_dehum=req_dehum,
        temp_err=temp_err,
        rh_excess=rh_excess,
        rh_deficit=rh_deficit,
        vpd_err=vpd_err,
        vpd_control_active=vpd_control_active,
        room_vent_oob=room_vent_oob,
        climate_conflict=climate_conflict,
        dt_seconds=dt_seconds,
        dt_obs_hours=dt_obs_hours,
    )


def test_capacity_key_helpers() -> None:
    """Verify Lung-Room role-load and saturation-timer key formatting contracts."""
    assert LUNG_ROOM_ROLE_LOAD_PREFIX == "lung_room:"
    assert ROOM_ASSIST_SATURATION_PREFIX == "room_assist:"
    assert lung_room_role_load_key(ActuatorRole.DEHUMIDIFIER) == "lung_room:dehumidifier"
    assert lung_room_role_load_key(ActuatorRole.COOLER) == "lung_room:cooler"
    assert room_assist_saturation_key(ActuatorRole.HEATER) == "room_assist:heater"
    assert room_assist_saturation_key(ActuatorRole.HUMIDIFIER) == "room_assist:humidifier"


def test_binary_appliance_saturation_debounce_and_2x_decay() -> None:
    """Binary appliances require 30 min continuous ON with persistent error and decay at 2x speed."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    # 1) Dehumidifier running continuously for 4 x 10 min ticks while tent stays humid
    counters = PersistentCounters(run_started_at=now, phase_started_at=now)
    actuators = (
        ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
        ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
    )
    res = None
    expected_timers = (0.0, 600.0, 1200.0, DEFAULT_APPLIANCE_SATURATION_SECONDS)
    for idx, expected_sec in enumerate(expected_timers):
        tick_now = now + timedelta(minutes=10 * idx)
        snap = make_tick(
            tick_now,
            local_time=tick_now.time(),
            targets=veg,
            temp_c=24.0,
            rh_pct=82.0,
            lung_temp_c=24.0,
            lung_rh_pct=80.0,
            actuators=actuators,
            counters=counters,
        )
        res = evaluate_tick(snap)
        counters = res.counters
        assert dict(counters.saturation_active_seconds).get("dehumidifier", 0.0) == pytest.approx(
            expected_sec
        )
        if idx < 3:
            assert dict(res.capacity_states).get("dehumidifier") is None
    assert res is not None
    assert dict(res.capacity_states).get("dehumidifier") == "at_capacity"
    dehum_rl = dict(counters.role_load)["dehumidifier"]
    assert dehum_rl.demand_hours == pytest.approx(0.5, abs=1e-4)
    assert dehum_rl.saturated_hours == pytest.approx(1.0 / 6.0, abs=1e-4)

    # 2) Returning in-band clears at_capacity immediately and decays timer at 2x speed
    #    (5 min calm -> 1800 - 2*300 = 1200 s; another 10 min calm -> pruned at 0 s).
    calm_mid_now = now + timedelta(minutes=35)
    calm_mid_res = evaluate_tick(
        make_tick(
            calm_mid_now,
            local_time=calm_mid_now.time(),
            targets=veg,
            temp_c=24.0,
            rh_pct=62.0,
            lung_temp_c=22.0,
            lung_rh_pct=50.0,
            actuators=actuators,
            counters=counters,
        )
    )
    assert dict(calm_mid_res.capacity_states).get("dehumidifier") is None
    assert dict(calm_mid_res.counters.saturation_active_seconds)["dehumidifier"] == pytest.approx(
        1200.0
    )

    calm_done_now = now + timedelta(minutes=45)
    calm_done_res = evaluate_tick(
        make_tick(
            calm_done_now,
            local_time=calm_done_now.time(),
            targets=veg,
            temp_c=24.0,
            rh_pct=62.0,
            lung_temp_c=22.0,
            lung_rh_pct=50.0,
            actuators=actuators,
            counters=calm_mid_res.counters,
        )
    )
    assert "dehumidifier" not in dict(calm_done_res.counters.saturation_active_seconds)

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
            make_tick(
                now,
                targets=veg,
                temp_c=tent_t,
                rh_pct=60.0,
                lung_temp_c=room_t,
                lung_rh_pct=55.0,
                actuators=(ActuatorStateSnapshot(act_id, role, True),),
                counters=c,
            )
        )
        assert dict(r.capacity_states).get(role.value) == "at_capacity"
        role_rl = dict(r.counters.role_load)[role.value]
        assert role_rl.demand_hours == pytest.approx(1.0 / 6.0, abs=1e-4)
        assert role_rl.saturated_hours == pytest.approx(1.0 / 6.0, abs=1e-4)

    # 4) Humidifier saturation with persistent dry VPD (no cooling conflict)
    c_hum = PersistentCounters(
        run_started_at=now,
        phase_started_at=now,
        last_tick_utc=now - timedelta(minutes=10),
        saturation_active_seconds=((ActuatorRole.HUMIDIFIER.value, 1500.0),),
    )
    r_hum = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=24.5,
            rh_pct=35.0,
            lung_temp_c=23.0,
            lung_rh_pct=35.0,
            actuators=(ActuatorStateSnapshot("switch.hum", ActuatorRole.HUMIDIFIER, True),),
            counters=c_hum,
        )
    )
    assert dict(r_hum.capacity_states).get("humidifier") == "at_capacity"
    hum_rl = dict(r_hum.counters.role_load)["humidifier"]
    assert hum_rl.demand_hours == pytest.approx(1.0 / 6.0, abs=1e-4)
    assert hum_rl.saturated_hours == pytest.approx(1.0 / 6.0, abs=1e-4)


def test_tending_and_degraded_sensors_preserve_load_and_clear_tent_timers() -> None:
    """Tending/degraded ticks preserve role_load & room timers, clear tent timers, keep caps."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    veg = resolve_effective_targets(GrowthPhase.EARLY_VEG)

    prior_load = (("humidifier", RoleLoadCounters(demand_hours=1.25, saturated_hours=0.25)),)
    prior_counters = PersistentCounters(
        run_started_at=now - timedelta(hours=2),
        phase_started_at=now - timedelta(hours=2),
        last_tick_utc=now - timedelta(minutes=10),
        role_load=prior_load,
        saturation_active_seconds=(
            ("humidifier", 1800.0),
            ("room_assist:dehumidifier", 900.0),
            ("", 500.0),
            ("bad_nan", float("nan")),
        ),
    )

    # 1) Degraded sensors via evaluate_tick preserve role_load & room_assist:* and clear tent timer
    degraded_res = evaluate_tick(
        make_tick(
            now,
            targets=veg,
            temp_c=None,
            rh_pct=None,
            actuators=(ActuatorStateSnapshot("switch.hum", ActuatorRole.HUMIDIFIER, True),),
            counters=prior_counters,
        )
    )
    assert degraded_res.counters.role_load == prior_load
    assert dict(degraded_res.counters.saturation_active_seconds) == {
        "room_assist:dehumidifier": 900.0
    }
    assert dict(degraded_res.capacity_states).get("humidifier") is None

    # 2) Both tending_active=True and has_grow_metrics=False still surface relevant user_limited
    for tending_active, has_grow_metrics in ((True, True), (False, False)):
        out = evaluate_capacity_diagnostics(
            prior_counters,
            _make_signals(
                limited_actuators=(
                    LimitedActuatorSummary(
                        role=ActuatorRole.EXHAUST_FAN,
                        actuator_id="fan.exh",
                        kind="user_max",
                        unconstrained_pct=100.0,
                        applied_pct=60.0,
                        relevant=True,
                    ),
                    LimitedActuatorSummary(
                        role=ActuatorRole.CIRCULATION_FAN,
                        actuator_id="fan.circ",
                        kind="user_max",
                        unconstrained_pct=75.0,
                        applied_pct=50.0,
                        relevant=False,
                    ),
                ),
                tending_active=tending_active,
                has_grow_metrics=has_grow_metrics,
            ),
        )
        assert out.role_load == prior_load
        assert dict(out.saturation_active_seconds) == {"room_assist:dehumidifier": 900.0}
        assert dict(out.capacity_states) == {"exhaust_fan": "user_limited"}


def test_exhaust_grow_light_and_circulation_capacity_and_caps() -> None:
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
        make_tick(
            now,
            targets=flower,
            temp_c=30.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
            actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
            counters=c_exh,
        )
    )
    assert dict(r_exh_sat.capacity_states).get("exhaust_fan") == "at_capacity"
    exh_sat_rl = dict(r_exh_sat.counters.role_load)["exhaust_fan"]
    assert exh_sat_rl.saturated_hours == pytest.approx(5.0 / 60.0, abs=1e-4)
    assert exh_sat_rl.demand_hours == pytest.approx(5.0 / 60.0, abs=1e-4)
    assert exh_sat_rl.lights_on_hours == pytest.approx(5.0 / 60.0, abs=1e-4)

    # 2) Same warm tent with max_exhaust_pct=60 -> user_limited, NEVER exhaust saturated_hours
    r_exh_cap = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=30.0,
            rh_pct=50.0,
            lung_temp_c=20.0,
            lung_rh_pct=45.0,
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
    exh_cap_rl = dict(r_exh_cap.counters.role_load)["exhaust_fan"]
    assert exh_cap_rl.saturated_hours == 0.0
    assert exh_cap_rl.user_capped_hours == pytest.approx(10.0 / 60.0, abs=1e-4)

    # 3) Grow light PPFD_TARGET at 100% below target without cap -> light at_capacity
    r_light_weak = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=25.0,
            rh_pct=50.0,
            ppfd_umol=400.0,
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
    light_weak_rl = dict(r_light_weak.counters.role_load)["grow_light"]
    assert light_weak_rl.saturated_hours == pytest.approx(10.0 / 60.0, abs=1e-4)
    assert light_weak_rl.demand_hours == pytest.approx(10.0 / 60.0, abs=1e-4)

    # 4) Same low PPFD with max_light_intensity_pct=70 -> user_limited, NOT at_capacity
    r_light_capped = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=25.0,
            rh_pct=50.0,
            ppfd_umol=400.0,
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
    light_cap_rl = dict(r_light_capped.counters.role_load)["grow_light"]
    assert light_cap_rl.saturated_hours == 0.0
    assert light_cap_rl.user_capped_hours == pytest.approx(10.0 / 60.0, abs=1e-4)

    # 5) Grow light P1 thermal dimming tracks thermal_dimming_hours
    r_light_hot = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=35.0,
            rh_pct=50.0,
            actuators=(ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0),),
            counters=PersistentCounters(
                run_started_at=now,
                phase_started_at=now,
                last_tick_utc=now - timedelta(minutes=10),
            ),
        )
    )
    assert dict(r_light_hot.counters.role_load)["grow_light"].thermal_dimming_hours == (
        pytest.approx(10.0 / 60.0, abs=1e-4)
    )

    # 6) Circulation user_limited tracking
    r_circ_cap = evaluate_tick(
        make_tick(
            now,
            targets=flower,
            temp_c=25.0,
            rh_pct=72.0,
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
    assert dict(r_circ_cap.counters.role_load)["circulation_fan"].user_capped_hours == (
        pytest.approx(10.0 / 60.0, abs=1e-4)
    )


def test_exhaust_and_appliance_saturation_feasibility_vpd_conflict_and_brief_caps() -> None:
    """Verify intake feasibility, VPD persistence gating, mutual conflicts, and non-relevant caps."""
    exh_cmd = (ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=100.0),)

    # 1) Exhaust drying saturation via RH excess or active VPD dry error; gated by can_vent_dry
    out_exh_rh = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=exh_cmd,
            need_drying=True,
            can_vent_dry=True,
            rh_excess=CLIMATE_RH_EXCESS_TRIGGER_PCT,
            exhaust_fan_saturated=True,
            dt_seconds=300.0,
        ),
    )
    assert dict(out_exh_rh.capacity_states) == {"exhaust_fan": "at_capacity"}
    assert dict(out_exh_rh.role_load)["exhaust_fan"].saturated_hours == pytest.approx(
        5.0 / 60.0, abs=1e-4
    )

    out_exh_vpd = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=exh_cmd,
            need_drying=True,
            can_vent_dry=True,
            vpd_control_active=True,
            vpd_err=-CLIMATE_VPD_ERR_DRY_TRIGGER_KPA,
            exhaust_fan_saturated=True,
            dt_seconds=300.0,
        ),
    )
    assert dict(out_exh_vpd.capacity_states) == {"exhaust_fan": "at_capacity"}

    out_exh_vpd_inactive = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=exh_cmd,
            need_drying=True,
            can_vent_dry=True,
            vpd_control_active=False,
            vpd_err=-0.4,
            exhaust_fan_saturated=True,
            dt_seconds=300.0,
        ),
    )
    assert dict(out_exh_vpd_inactive.capacity_states) == {}

    # Physical intake infeasibility blocks exhaust saturation on both cooling and drying axes
    out_exh_infeasible = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=exh_cmd,
            need_cooling=True,
            need_drying=True,
            can_vent_cool=False,
            can_vent_dry=False,
            temp_err=2.5,
            rh_excess=12.0,
            exhaust_fan_saturated=True,
            dt_seconds=300.0,
        ),
    )
    assert dict(out_exh_infeasible.capacity_states) == {}
    assert dict(out_exh_infeasible.role_load)["exhaust_fan"].saturated_hours == 0.0

    # Exhaust cooling threshold is 0.5 C (below 0.5 C does not saturate)
    out_exh_sub_thresh = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=exh_cmd,
            need_cooling=True,
            can_vent_cool=True,
            temp_err=0.49,
            exhaust_fan_saturated=True,
            dt_seconds=300.0,
        ),
    )
    assert dict(out_exh_sub_thresh.capacity_states) == {}

    # 2) Binary appliance VPD error persistence and tent temperature threshold (0.8 C)
    for role, vpd_err in (
        (ActuatorRole.DEHUMIDIFIER, -CLIMATE_VPD_ERR_DRY_TRIGGER_KPA),
        (ActuatorRole.HUMIDIFIER, CLIMATE_VPD_ERR_DRY_TRIGGER_KPA),
    ):
        prev = PersistentCounters(saturation_active_seconds=((role.value, 1500.0),))
        cmd = (ActuatorCommand(f"switch.{role.value}", role, True),)
        act = (ActuatorStateSnapshot(f"switch.{role.value}", role, True),)
        active_out = evaluate_capacity_diagnostics(
            prev,
            _make_signals(
                commands=cmd,
                actuators=act,
                vpd_control_active=True,
                vpd_err=vpd_err,
                dt_seconds=300.0,
            ),
        )
        assert dict(active_out.capacity_states)[role.value] == "at_capacity"

        inactive_out = evaluate_capacity_diagnostics(
            prev,
            _make_signals(
                commands=cmd,
                actuators=act,
                vpd_control_active=False,
                vpd_err=vpd_err,
                dt_seconds=300.0,
            ),
        )
        assert role.value not in dict(inactive_out.capacity_states)
        assert dict(inactive_out.saturation_active_seconds)[role.value] == pytest.approx(900.0)

    # Tent heater requires temp_err <= -0.8 C; -0.79 C decays timer instead of saturating
    out_heat_sub = evaluate_capacity_diagnostics(
        PersistentCounters(saturation_active_seconds=(("heater", 1500.0),)),
        _make_signals(
            commands=(ActuatorCommand("switch.heat", ActuatorRole.HEATER, True),),
            actuators=(ActuatorStateSnapshot("switch.heat", ActuatorRole.HEATER, True),),
            temp_err=-(CLIMATE_TEMP_ERR_TRIGGER_C - 0.01),
            dt_seconds=300.0,
        ),
    )
    assert "heater" not in dict(out_heat_sub.capacity_states)
    assert dict(out_heat_sub.saturation_active_seconds)["heater"] == pytest.approx(900.0)

    # 3) Active mutual climate_conflict suppresses saturation & decays timers on tent + exhaust
    out_conflict = evaluate_capacity_diagnostics(
        PersistentCounters(saturation_active_seconds=(("humidifier", 1800.0),)),
        _make_signals(
            commands=(
                ActuatorCommand("switch.hum", ActuatorRole.HUMIDIFIER, True),
                ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=100.0),
            ),
            actuators=(
                ActuatorStateSnapshot("switch.hum", ActuatorRole.HUMIDIFIER, True),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ),
            climate_conflict="cooling_vs_humidifying",
            need_cooling=True,
            need_humidifying=True,
            temp_err=2.0,
            rh_deficit=12.0,
            exhaust_fan_saturated=True,
            dt_seconds=300.0,
        ),
    )
    assert dict(out_conflict.capacity_states) == {}
    assert dict(out_conflict.role_load)["humidifier"].saturated_hours == 0.0
    assert dict(out_conflict.role_load)["exhaust_fan"].saturated_hours == 0.0
    assert dict(out_conflict.saturation_active_seconds)["humidifier"] == pytest.approx(1200.0)

    # 4) Brief non-relevant user caps (relevant=False) suppress at_capacity WITHOUT user_limited
    out_brief_cap = evaluate_capacity_diagnostics(
        PersistentCounters(saturation_active_seconds=(("heater", 1800.0),)),
        _make_signals(
            commands=(
                ActuatorCommand("switch.heat", ActuatorRole.HEATER, True),
                ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=60.0),
                ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, True, level_pct=70.0),
            ),
            actuators=(
                ActuatorStateSnapshot("switch.heat", ActuatorRole.HEATER, True),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 60.0),
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 70.0),
            ),
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.HEATER,
                    actuator_id="switch.heat",
                    kind="user_max",
                    unconstrained_pct=100.0,
                    applied_pct=50.0,
                    relevant=False,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="fan.exh",
                    kind="user_max",
                    unconstrained_pct=100.0,
                    applied_pct=60.0,
                    relevant=False,
                ),
                LimitedActuatorSummary(
                    role=ActuatorRole.GROW_LIGHT,
                    actuator_id="light.led",
                    kind="user_max",
                    unconstrained_pct=100.0,
                    applied_pct=70.0,
                    relevant=False,
                ),
            ),
            need_heating=True,
            need_cooling=True,
            temp_err=-2.0,
            exhaust_fan_saturated=True,
            light_ppfd_saturated=True,
            dt_seconds=300.0,
        ),
    )
    assert dict(out_brief_cap.capacity_states) == {}
    loads_brief = dict(out_brief_cap.role_load)
    assert loads_brief["heater"].saturated_hours == 0.0
    assert loads_brief["grow_light"].saturated_hours == 0.0
    assert loads_brief["exhaust_fan"].saturated_hours == 0.0
    assert loads_brief["exhaust_fan"].lights_on_hours == pytest.approx(5.0 / 60.0, abs=1e-4)
    assert dict(out_brief_cap.saturation_active_seconds)["heater"] == pytest.approx(1200.0)

    # 5) Dark period skips lights_on_* exhaust counters; light OFF skips demand_hours;
    #    uncapped circulation emits no empty RoleLoadCounters.
    out_dark = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=(
                ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
                ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, False, level_pct=0.0),
                ActuatorCommand("fan.circ", ActuatorRole.CIRCULATION_FAN, True, level_pct=30.0),
            ),
            is_lights_on=False,
            exhaust_at_min_in_band=True,
            dt_seconds=300.0,
        ),
    )
    assert out_dark.role_load == ()
    assert out_dark.capacity_states == ()


def test_oversizing_short_cycling_overshoot_and_exhaust_pinned() -> None:
    """Verify oversizing detection thresholds, historical idle_overshoot, and live guard overshoot."""
    # 1) Appliance short-cycling requires warmup >= 168 h, demand >= 2 h, >= 4 cycles/h, >= 10 hits
    short_rl = RoleLoadCounters(demand_hours=2.0, cycles=8, cycle_guard_hits=10)
    assert is_appliance_oversized(short_rl, observed_hours=167.9) is False
    assert is_appliance_oversized(short_rl, observed_hours=DEFAULT_OVERSIZING_WARMUP_HOURS) is True
    assert (
        is_appliance_oversized(
            RoleLoadCounters(demand_hours=1.99, cycles=100, cycle_guard_hits=50),
            observed_hours=200.0,
        )
        is False
    )
    assert (
        is_appliance_oversized(
            RoleLoadCounters(demand_hours=2.0, cycles=7, cycle_guard_hits=10),
            observed_hours=200.0,
        )
        is False
    )
    assert (
        is_appliance_oversized(
            RoleLoadCounters(demand_hours=2.0, cycles=20, cycle_guard_hits=9),
            observed_hours=200.0,
        )
        is False
    )

    # Idle overshoot requires >= 15% of observed_hours (25.2 / 168 == 15.0%)
    assert (
        is_appliance_oversized(
            RoleLoadCounters(idle_overshoot_hours=25.1),
            observed_hours=DEFAULT_OVERSIZING_WARMUP_HOURS,
        )
        is False
    )
    assert (
        is_appliance_oversized(
            RoleLoadCounters(idle_overshoot_hours=25.2),
            observed_hours=DEFAULT_OVERSIZING_WARMUP_HOURS,
        )
        is True
    )

    # 2) Exhaust oversizing requires warmup >= 168 h, lit >= 72 h, pinned >= 90%,
    #    saturated < 2%, and unmet cool/dehum < 5%.
    min_lit_exh = RoleLoadCounters(
        lights_on_hours=DEFAULT_OVERSIZING_EXHAUST_MIN_LIT_HOURS,
        lights_on_min_hours=65.0,
    )
    assert is_exhaust_oversized(min_lit_exh, observed_hours=100.0) is False
    assert is_exhaust_oversized(min_lit_exh, observed_hours=DEFAULT_OVERSIZING_WARMUP_HOURS) is True
    assert (
        is_exhaust_oversized(
            RoleLoadCounters(lights_on_hours=80.0, lights_on_min_hours=72.0),
            observed_hours=180.0,
        )
        is True
    )
    assert (
        is_exhaust_oversized(
            RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=89.9),
            observed_hours=180.0,
        )
        is False
    )
    assert (
        is_exhaust_oversized(
            RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=-10.0),
            observed_hours=180.0,
        )
        is False
    )
    assert (
        is_exhaust_oversized(
            RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0, saturated_hours=3.6),
            observed_hours=180.0,
        )
        is False
    )
    assert (
        is_exhaust_oversized(
            RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0, saturated_hours=3.5),
            observed_hours=180.0,
        )
        is True
    )
    pinned_exh = RoleLoadCounters(
        lights_on_hours=100.0, lights_on_min_hours=95.0, saturated_hours=-5.0
    )
    assert is_exhaust_oversized(pinned_exh, observed_hours=180.0, unmet_cool_pct=5.0) is False
    assert is_exhaust_oversized(pinned_exh, observed_hours=180.0, unmet_cool_pct=4.9) is True
    assert is_exhaust_oversized(pinned_exh, observed_hours=180.0, unmet_dehum_pct=5.0) is False
    assert is_exhaust_oversized(pinned_exh, observed_hours=180.0, unmet_dehum_pct=4.9) is True

    # 3) Opposite-side min_on_cycle_guard overshoot across all 4 binary appliance roles
    base_counters = PersistentCounters(
        unmet_demand=UnmetDemandCounters(observed_hours=180.0),
        role_load=(
            (
                ActuatorRole.EXHAUST_FAN.value,
                RoleLoadCounters(lights_on_hours=90.0, lights_on_min_hours=85.0),
            ),
        ),
    )
    overshoot_cases: tuple[tuple[ActuatorRole, float, bool, bool], ...] = (
        (ActuatorRole.HEATER, 0.6, False, False),
        (ActuatorRole.COOLER, -0.6, False, False),
        (ActuatorRole.HUMIDIFIER, 0.0, True, False),
        (ActuatorRole.DEHUMIDIFIER, 0.0, False, True),
    )
    for role, temp_err, need_drying, need_humidifying in overshoot_cases:
        outcome = evaluate_capacity_diagnostics(
            base_counters,
            _make_signals(
                commands=(
                    ActuatorCommand(
                        f"switch.{role.value}",
                        role,
                        True,
                        reason_key=REASON_MIN_ON_CYCLE_GUARD,
                    ),
                    ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
                ),
                actuators=(ActuatorStateSnapshot(f"switch.{role.value}", role, True),),
                need_cooling=temp_err > 0.0,
                need_heating=temp_err < 0.0,
                need_drying=need_drying,
                need_humidifying=need_humidifying,
                temp_err=temp_err,
                exhaust_at_min_in_band=True,
                dt_seconds=300.0,
            ),
        )
        assert dict(outcome.capacity_states)[role.value] == "idle_overshoot"
        rl = dict(outcome.role_load)[role.value]
        assert rl.demand_hours == 0.0
        assert rl.cycles == 0
        assert rl.idle_overshoot_hours == pytest.approx(5.0 / 60.0, abs=1e-4)
        assert rl.cycle_guard_hits == 1
        assert dict(outcome.capacity_states)["exhaust_fan"] == "idle_overshoot"

    # 4) Historically oversized binary appliance reports idle_overshoot even on a calm OFF command
    hist_out = evaluate_capacity_diagnostics(
        PersistentCounters(
            unmet_demand=UnmetDemandCounters(observed_hours=200.0),
            role_load=(
                ("heater", RoleLoadCounters(demand_hours=10.0, cycles=60, cycle_guard_hits=20)),
            ),
        ),
        _make_signals(
            commands=(ActuatorCommand("switch.heat", ActuatorRole.HEATER, False),),
            actuators=(ActuatorStateSnapshot("switch.heat", ActuatorRole.HEATER, False),),
            dt_seconds=300.0,
        ),
    )
    assert dict(hist_out.capacity_states) == {"heater": "idle_overshoot"}


def test_oversizing_helpers_non_finite_and_exhaust_unmet_consistency() -> None:
    """Oversizing helpers fail closed on non-finite inputs and live exhaust respects unmet >= 5%."""
    short_rl = RoleLoadCounters(demand_hours=2.0, cycles=8, cycle_guard_hits=10)
    for bad_obs in (0.0, -50.0, float("nan"), float("inf"), float("-inf"), 167.9):
        assert is_appliance_oversized(short_rl, observed_hours=bad_obs) is False

    # Division-by-zero / non-finite demand_hours or overshoot_hours never raise or trigger
    for bad_val in (0.0, -5.0, float("nan"), float("inf")):
        assert (
            is_appliance_oversized(
                RoleLoadCounters(demand_hours=bad_val, cycles=100, cycle_guard_hits=50),
                observed_hours=200.0,
            )
            is False
        )
        assert (
            is_appliance_oversized(
                RoleLoadCounters(idle_overshoot_hours=bad_val),
                observed_hours=200.0,
            )
            is False
        )

    pinned_exh = RoleLoadCounters(lights_on_hours=90.0, lights_on_min_hours=81.0)
    assert is_exhaust_oversized(pinned_exh, observed_hours=DEFAULT_OVERSIZING_WARMUP_HOURS) is True
    for bad_obs in (0.0, -10.0, float("nan"), float("inf"), 167.9):
        assert is_exhaust_oversized(pinned_exh, observed_hours=bad_obs) is False
    for bad_lit in (0.0, -10.0, float("nan"), float("inf"), 71.9):
        assert (
            is_exhaust_oversized(
                RoleLoadCounters(lights_on_hours=bad_lit, lights_on_min_hours=70.0),
                observed_hours=200.0,
            )
            is False
        )
    for bad_metric in (float("nan"), float("inf"), float("-inf")):
        assert (
            is_exhaust_oversized(
                RoleLoadCounters(
                    lights_on_hours=100.0, lights_on_min_hours=95.0, saturated_hours=bad_metric
                ),
                observed_hours=200.0,
            )
            is False
        )
        assert (
            is_exhaust_oversized(
                RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=bad_metric),
                observed_hours=200.0,
            )
            is False
        )
        assert (
            is_exhaust_oversized(pinned_exh, observed_hours=200.0, unmet_cool_pct=bad_metric)
            is False
        )
        assert (
            is_exhaust_oversized(pinned_exh, observed_hours=200.0, unmet_dehum_pct=bad_metric)
            is False
        )

    # Live exhaust capacity diagnostics suppress idle_overshoot when unmet cool or dehum >= 5%
    for unmet_cooling_hours, unmet_dehumidify_hours in ((12.0, 0.0), (0.0, 12.0)):
        counters_with_unmet = PersistentCounters(
            unmet_demand=UnmetDemandCounters(
                observed_hours=200.0,
                unmet_cooling_hours=unmet_cooling_hours,
                unmet_dehumidify_hours=unmet_dehumidify_hours,
            ),
            role_load=(
                (
                    ActuatorRole.EXHAUST_FAN.value,
                    RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0),
                ),
            ),
        )
        out_unmet = evaluate_capacity_diagnostics(
            counters_with_unmet,
            _make_signals(
                commands=(
                    ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
                ),
                exhaust_at_min_in_band=True,
            ),
        )
        assert "exhaust_fan" not in dict(out_unmet.capacity_states)

    # Zero observed_hours with zero dt_seconds avoids division by zero on exhaust diagnostics
    out_zero_obs = evaluate_capacity_diagnostics(
        PersistentCounters(
            unmet_demand=UnmetDemandCounters(observed_hours=0.0, unmet_cooling_hours=1.0),
            role_load=(
                (
                    ActuatorRole.EXHAUST_FAN.value,
                    RoleLoadCounters(lights_on_hours=100.0, lights_on_min_hours=95.0),
                ),
            ),
        ),
        _make_signals(
            commands=(ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),),
            exhaust_at_min_in_band=True,
            dt_seconds=0.0,
        ),
    )
    assert dict(out_zero_obs.capacity_states) == {}


def test_capacity_diagnostics_non_finite_inputs_overflow_and_caps() -> None:
    """Non-finite dt/errors/counters never poison role_load, timers, or capacity states."""
    prev_sat = (
        ("heater", 1800.0),
        ("room_assist:cooler", 1200.0),
        ("", 500.0),
        ("bad_inf", float("inf")),
        ("bad_nan", float("nan")),
    )
    # 1) Non-finite / negative / zero dt_seconds adds zero hours, preserves finite timers,
    #    drops corrupt keys, and normalizes negative zero.
    for bad_dt in (float("nan"), float("inf"), float("-inf"), -300.0, -0.0, 0.0):
        out = evaluate_capacity_diagnostics(
            PersistentCounters(
                unmet_demand=UnmetDemandCounters(observed_hours=10.0),
                role_load=(
                    (
                        "heater",
                        RoleLoadCounters(
                            demand_hours=1.5,
                            saturated_hours=-0.0,
                            cycles=-3,
                            cycle_guard_hits=-2,
                        ),
                    ),
                    ("empty_role", RoleLoadCounters()),
                ),
                saturation_active_seconds=prev_sat,
            ),
            _make_signals(
                commands=(
                    ActuatorCommand("switch.heat", ActuatorRole.HEATER, True),
                    ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=100.0),
                ),
                actuators=(
                    ActuatorStateSnapshot("switch.heat", ActuatorRole.HEATER, True),
                    ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
                ),
                need_heating=True,
                temp_err=-2.0,
                dt_seconds=bad_dt,
            ),
        )
        loads = dict(out.role_load)
        assert loads["heater"].demand_hours == pytest.approx(1.5)
        assert loads["heater"].saturated_hours == 0.0
        assert math.copysign(1.0, loads["heater"].saturated_hours) == 1.0
        assert loads["heater"].cycles == 0
        assert loads["heater"].cycle_guard_hits == 0
        assert "empty_role" not in loads
        sats = dict(out.saturation_active_seconds)
        assert sats == {"heater": 1800.0, "room_assist:cooler": 1200.0}
        assert dict(out.capacity_states) == {"heater": "at_capacity"}

    # 2) Non-finite errors never trigger saturation or overshoot; overflow stays finite
    out_inf = evaluate_capacity_diagnostics(
        PersistentCounters(
            role_load=(
                ("heater", RoleLoadCounters(demand_hours=float("nan"))),
                ("cooler", RoleLoadCounters(demand_hours=sys.float_info.max)),
            ),
            saturation_active_seconds=(("heater", 1800.0), ("cooler", 1800.0)),
        ),
        _make_signals(
            commands=(
                ActuatorCommand(
                    "switch.heat",
                    ActuatorRole.HEATER,
                    True,
                    reason_key=REASON_MIN_ON_CYCLE_GUARD,
                ),
                ActuatorCommand("switch.cool", ActuatorRole.COOLER, True),
                ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=100.0),
            ),
            actuators=(
                ActuatorStateSnapshot("switch.heat", ActuatorRole.HEATER, True),
                ActuatorStateSnapshot("switch.cool", ActuatorRole.COOLER, True),
                ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),
            ),
            need_cooling=True,
            need_drying=True,
            temp_err=float("inf"),
            rh_excess=float("inf"),
            vpd_err=float("-inf"),
            vpd_control_active=True,
            exhaust_fan_saturated=True,
            dt_seconds=1e308,
        ),
    )
    loads_inf = dict(out_inf.role_load)
    assert loads_inf["heater"].demand_hours == 0.0
    assert loads_inf["heater"].idle_overshoot_hours == 0.0
    assert loads_inf["heater"].cycle_guard_hits == 1
    assert loads_inf["cooler"].demand_hours == sys.float_info.max
    assert loads_inf["cooler"].saturated_hours == 0.0
    assert dict(out_inf.capacity_states) == {}

    # 3) Relevant user limit on binary appliance reports user_limited & suppresses saturation;
    #    light_user_capped suppresses light_ppfd_saturated even without limited_actuators entry.
    out_limited = evaluate_capacity_diagnostics(
        PersistentCounters(saturation_active_seconds=(("heater", 1800.0),)),
        _make_signals(
            commands=(
                ActuatorCommand("switch.heat", ActuatorRole.HEATER, True),
                ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, True, level_pct=80.0),
            ),
            actuators=(
                ActuatorStateSnapshot("switch.heat", ActuatorRole.HEATER, True),
                ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 80.0),
            ),
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.HEATER,
                    actuator_id="switch.heat",
                    kind="user_max",
                    unconstrained_pct=100.0,
                    applied_pct=50.0,
                    relevant=True,
                ),
            ),
            need_heating=True,
            temp_err=-2.0,
            light_ppfd_saturated=True,
            light_user_capped=True,
            dt_seconds=300.0,
        ),
    )
    cap_limited = dict(out_limited.capacity_states)
    assert cap_limited == {"heater": "user_limited"}
    assert dict(out_limited.role_load)["grow_light"].saturated_hours == 0.0
    assert dict(out_limited.role_load)["grow_light"].user_capped_hours == pytest.approx(
        5.0 / 60.0, abs=1e-4
    )


def test_capacity_overrides_timed_exclusion_manual_hold_and_shared_entity() -> None:
    """Exclusions, manual holds, and shared dual-mode entities never create phantom cycles."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    cest = timezone(timedelta(hours=2))

    # 1) Active timed exclusion (with timezone offset) suppresses cycles, demand, guard hits,
    #    overshoot state, and decays any prior saturation timer cleanly at 2x speed.
    out_excl = evaluate_capacity_diagnostics(
        PersistentCounters(
            unmet_demand=UnmetDemandCounters(observed_hours=200.0),
            role_load=(
                ("heater", RoleLoadCounters(demand_hours=10.0, cycles=60, cycle_guard_hits=20)),
            ),
            saturation_active_seconds=(("heater", 1500.0),),
        ),
        _make_signals(
            commands=(
                ActuatorCommand(
                    "switch.heat",
                    ActuatorRole.HEATER,
                    True,
                    reason_key=REASON_MIN_OFF_CYCLE_GUARD,
                ),
                ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, True, level_pct=100.0),
            ),
            actuators=(
                ActuatorStateSnapshot(
                    "switch.heat",
                    ActuatorRole.HEATER,
                    is_on=False,
                    excluded=True,
                    excluded_until=datetime(2026, 8, 1, 14, 10, tzinfo=cest),
                ),
                ActuatorStateSnapshot(
                    "fan.exh",
                    ActuatorRole.EXHAUST_FAN,
                    is_on=True,
                    level_pct=100.0,
                    excluded=True,
                    excluded_until=None,
                ),
            ),
            need_heating=True,
            temp_err=-2.5,
            exhaust_fan_saturated=True,
            dt_seconds=300.0,
            now_utc=now,
        ),
    )
    heat_rl = dict(out_excl.role_load)["heater"]
    assert heat_rl.cycles == 60
    assert heat_rl.cycle_guard_hits == 20
    assert heat_rl.demand_hours == pytest.approx(10.0)
    assert dict(out_excl.saturation_active_seconds)["heater"] == pytest.approx(900.0)
    assert dict(out_excl.capacity_states) == {}
    assert "exhaust_fan" not in dict(out_excl.role_load)

    # Timed exclusion without now_utc fails closed (stays blocked)
    out_excl_no_clock = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=(ActuatorCommand("switch.heat", ActuatorRole.HEATER, True),),
            actuators=(
                ActuatorStateSnapshot(
                    "switch.heat",
                    ActuatorRole.HEATER,
                    is_on=False,
                    excluded=True,
                    excluded_until=now + timedelta(minutes=10),
                ),
            ),
            dt_seconds=300.0,
            now_utc=None,
        ),
    )
    assert out_excl_no_clock.role_load == ()

    # 2) Expired timed exclusion at exact boundary (excluded_until == now) resumes counting;
    #    stale future excluded_until with excluded=False never blocks;
    #    P0 OFF bypasses exclusion while P0 ON stays blocked by active exclusion.
    out_expired = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=(
                ActuatorCommand("switch.heat", ActuatorRole.HEATER, True),
                ActuatorCommand("switch.dehum", ActuatorRole.DEHUMIDIFIER, True),
                ActuatorCommand(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    False,
                    priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                    reason_key="emergency_thermal_shutoff",
                ),
                ActuatorCommand(
                    "switch.cool",
                    ActuatorRole.COOLER,
                    True,
                    priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                ),
            ),
            actuators=(
                ActuatorStateSnapshot(
                    "switch.heat",
                    ActuatorRole.HEATER,
                    is_on=False,
                    excluded=True,
                    excluded_until=datetime(2026, 8, 1, 12, 0),  # naive == now
                ),
                ActuatorStateSnapshot(
                    "switch.dehum",
                    ActuatorRole.DEHUMIDIFIER,
                    is_on=False,
                    excluded=False,
                    excluded_until=now + timedelta(minutes=30),
                ),
                ActuatorStateSnapshot(
                    "light.led",
                    ActuatorRole.GROW_LIGHT,
                    is_on=True,
                    excluded=True,
                    excluded_until=None,
                ),
                ActuatorStateSnapshot(
                    "switch.cool",
                    ActuatorRole.COOLER,
                    is_on=False,
                    excluded=True,
                    excluded_until=None,
                ),
            ),
            light_thermal_dimming=True,
            dt_seconds=300.0,
            now_utc=now,
        ),
    )
    loads_exp = dict(out_expired.role_load)
    assert loads_exp["heater"].cycles == 1
    assert loads_exp["dehumidifier"].cycles == 1
    assert loads_exp["grow_light"].thermal_dimming_hours == pytest.approx(5.0 / 60.0, abs=1e-4)
    assert loads_exp["grow_light"].demand_hours == 0.0
    assert "cooler" not in loads_exp

    # 3) Active manual hold suppresses P2/P3 commands (no phantom cycles), P1 bypasses hold,
    #    and an expired manual hold at exact boundary (manual_hold_until == now) resumes counting.
    out_hold = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=(
                ActuatorCommand(
                    "switch.heat",
                    ActuatorRole.HEATER,
                    True,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                ),
                ActuatorCommand(
                    "switch.dehum",
                    ActuatorRole.DEHUMIDIFIER,
                    True,
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                ),
                ActuatorCommand(
                    "switch.cool",
                    ActuatorRole.COOLER,
                    True,
                    priority=PriorityTier.P3_AGRONOMIC_TARGET,
                ),
            ),
            actuators=(
                ActuatorStateSnapshot(
                    "switch.heat",
                    ActuatorRole.HEATER,
                    is_on=False,
                    manual_hold_until=now + timedelta(minutes=15),
                ),
                ActuatorStateSnapshot(
                    "switch.dehum",
                    ActuatorRole.DEHUMIDIFIER,
                    is_on=False,
                    manual_hold_until=now + timedelta(minutes=15),
                ),
                ActuatorStateSnapshot(
                    "switch.cool",
                    ActuatorRole.COOLER,
                    is_on=False,
                    manual_hold_until=now,
                ),
            ),
            dt_seconds=300.0,
            now_utc=now,
        ),
    )
    loads_hold = dict(out_hold.role_load)
    assert "heater" not in loads_hold
    assert loads_hold["dehumidifier"].cycles == 1
    assert loads_hold["cooler"].cycles == 1

    # 4) Shared dual-mode entity (same actuator_id for HEATER is_on=False & COOLER is_on=True):
    #    staying ON in COOLER must NOT count phantom cycles from the HEATER snapshot.
    #    Missing actuator snapshot credits demand_hours with 0 phantom cycles;
    #    min_off_cycle_guard increments cycle_guard_hits without crediting demand_hours.
    out_shared = evaluate_capacity_diagnostics(
        PersistentCounters(),
        _make_signals(
            commands=(
                ActuatorCommand("climate.hvac", ActuatorRole.COOLER, True),
                ActuatorCommand(
                    "climate.hvac",
                    ActuatorRole.HEATER,
                    False,
                    reason_key=REASON_MIN_OFF_CYCLE_GUARD,
                ),
                ActuatorCommand("switch.missing_hum", ActuatorRole.HUMIDIFIER, True),
            ),
            actuators=(
                ActuatorStateSnapshot("climate.hvac", ActuatorRole.COOLER, is_on=True),
                ActuatorStateSnapshot("climate.hvac", ActuatorRole.HEATER, is_on=False),
            ),
            dt_seconds=300.0,
            now_utc=now,
        ),
    )
    loads_shared = dict(out_shared.role_load)
    assert loads_shared["cooler"].cycles == 0
    assert loads_shared["cooler"].demand_hours == pytest.approx(5.0 / 60.0, abs=1e-4)
    assert loads_shared["heater"].cycle_guard_hits == 1
    assert loads_shared["heater"].demand_hours == 0.0
    assert loads_shared["humidifier"].cycles == 0
    assert loads_shared["humidifier"].demand_hours == pytest.approx(5.0 / 60.0, abs=1e-4)


def test_lung_room_assist_reconciliation_stops_hiding_sustained_shortfall() -> None:
    """Verify sustained KWL boost or room appliance shortfalls are never erased."""
    now = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=10)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)

    # 1) KWL cooling boost with residual 0.8 C warm tent (above 0.5 C room-assist threshold):
    #    after 30 min continuous assist, unmet_cooling_hours is preserved & room_ventilation at_capacity
    snap_kwl = make_tick(
        now,
        targets=flower,
        temp_c=25.8,
        rh_pct=51.0,
        lung_temp_c=25.5,
        lung_rh_pct=50.0,
        outdoor_temp_c=18.0,
        outdoor_rh_pct=45.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        counters=PersistentCounters(
            run_started_at=now - timedelta(hours=10),
            phase_started_at=now - timedelta(hours=10),
            last_tick_utc=prev_tick,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            saturation_active_seconds=(("room_assist:cooler", 1500.0),),
            unmet_demand=UnmetDemandCounters(observed_hours=10.0, unmet_cooling_hours=1.0),
        ),
        config=ControllerConfig(max_room_ventilation_pct=100.0),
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
    # Shortfall is NOT erased after 30 min continuous unconstrained KWL boost
    assert rec_kwl.counters.unmet_demand.unmet_cooling_hours > 1.0
    assert dict(rec_kwl.capacity_states).get("room_ventilation") == "at_capacity"
    assert dict(rec_kwl.counters.role_load)["room_ventilation"].saturated_hours == (
        pytest.approx(10.0 / 60.0, abs=1e-4)
    )

    # 1b) With default 75% KWL cap, user_limited takes precedence and suppresses at_capacity
    snap_kwl_capped = make_tick(
        now,
        targets=flower,
        temp_c=25.8,
        rh_pct=51.0,
        lung_temp_c=25.5,
        lung_rh_pct=50.0,
        outdoor_temp_c=18.0,
        outdoor_rh_pct=45.0,
        actuators=(ActuatorStateSnapshot("fan.exh", ActuatorRole.EXHAUST_FAN, True, 100.0),),
        counters=PersistentCounters(
            run_started_at=now - timedelta(hours=10),
            phase_started_at=now - timedelta(hours=10),
            last_tick_utc=prev_tick,
            climate_loop=ClimateLoopState(exhaust_saturated_seconds=180.0),
            limit_binding_seconds=(("room_ventilation", 600.0),),
            saturation_active_seconds=(("room_assist:cooler", 1500.0),),
            unmet_demand=UnmetDemandCounters(observed_hours=10.0, unmet_cooling_hours=1.0),
        ),
        config=ControllerConfig(max_room_ventilation_pct=75.0),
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
    kwl_cap_rl = dict(rec_kwl_cap.counters.role_load)["room_ventilation"]
    assert kwl_cap_rl.saturated_hours == 0.0
    assert kwl_cap_rl.user_capped_hours == pytest.approx(10.0 / 60.0, abs=1e-4)

    # 2) Dedicated room dehumidifier running continuously for 30 min while tent stays humid:
    #    unmet_dehumidify rolls back (hardware IS installed),
    #    role_load['lung_room:dehumidifier'].saturated_hours rises.
    snap_room_dehum = make_tick(
        now,
        targets=flower,
        temp_c=24.0,
        rh_pct=68.0,
        lung_temp_c=24.0,
        lung_rh_pct=66.0,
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
    assert dict(rec_dehum.counters.role_load)["lung_room:dehumidifier"].saturated_hours == (
        pytest.approx(10.0 / 60.0, abs=1e-4)
    )

    # 3) Dedicated room AC running continuously for 30 min while tent stays 0.8 C warm:
    #    credits role_load['lung_room:cooler'].saturated_hours and marks it at_capacity.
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
    assert dict(rec_ac.counters.role_load)["lung_room:cooler"].saturated_hours == (
        pytest.approx(10.0 / 60.0, abs=1e-4)
    )


def test_capacity_advisor_zero_cycles_dual_separation_and_realistic_lung_ratio() -> None:
    """Advisor skips capacity counting; dual tent+room roles stay distinct; room demand tracks active runs."""
    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    prev_tick = now - timedelta(minutes=5)
    flower = resolve_effective_targets(GrowthPhase.EARLY_FLOWER)  # RH 48-52%, max 58%

    # 1) Advisor mode: unsent dehumidifier ON plan must NOT count phantom cycles or demand hours
    advisor_snap = make_tick(
        now,
        operating_mode=OperatingMode.ADVISOR,
        targets=flower,
        temp_c=24.0,
        rh_pct=68.0,
        lung_temp_c=24.0,
        lung_rh_pct=66.0,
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

    # 2) Dual tent + lung-room dehumidifiers: tent credits "dehumidifier", room credits
    #    "lung_room:dehumidifier", and demand_hours accumulates BEFORE 30-min saturation.
    dual_snap_early = make_tick(
        now,
        targets=flower,
        temp_c=24.0,
        rh_pct=68.0,
        lung_temp_c=24.0,
        lung_rh_pct=66.0,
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
    # Tent dehumidifier hit 1800s -> saturated; lung-room dehumidifier is at 600s -> demand > 0, sat == 0
    assert loads_early["dehumidifier"].demand_hours == pytest.approx(5.0 / 60.0, abs=1e-3)
    assert loads_early["dehumidifier"].saturated_hours == pytest.approx(5.0 / 60.0, abs=1e-3)
    assert loads_early["lung_room:dehumidifier"].demand_hours == pytest.approx(5.0 / 60.0, abs=1e-3)
    assert loads_early["lung_room:dehumidifier"].saturated_hours == 0.0

    # Later tick after room dehumidifier hits 1800s -> saturated_hours < demand_hours (< 100% ratio)
    dual_snap_sat = make_tick(
        now + timedelta(minutes=5),
        targets=flower,
        temp_c=24.0,
        rh_pct=68.0,
        lung_temp_c=24.0,
        lung_rh_pct=66.0,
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
    tending_snap = make_tick(
        now + timedelta(minutes=10),
        targets=flower,
        temp_c=24.0,
        rh_pct=68.0,
        lung_temp_c=24.0,
        lung_rh_pct=66.0,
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


def test_reconcile_lung_assist_zero_dt_non_finite_and_multi_axis_kwl() -> None:
    """Zero-dt keeps live at_capacity; non-finite inputs sanitize; dual KWL credits once."""
    # 1) Zero-dt wakeup keeps live at_capacity on dedicated lung_room:cooler without adding hours
    zero_dt_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(
            ("room_assist:cooler", DEFAULT_APPLIANCE_SATURATION_SECONDS),
            ("", 999.0),
            ("bad_inf", float("inf")),
        ),
        capacity_states=(),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(
            cool_assisted=True,
            active_roles=frozenset({ActuatorRole.COOLER}),
            req_cool=True,
            temp_err=1.2,
            dt_seconds=0.0,
            dt_obs_hours=0.0,
        ),
    )
    assert dict(zero_dt_out.capacity_states) == {"lung_room:cooler": "at_capacity"}
    assert zero_dt_out.role_load == ()
    assert dict(zero_dt_out.saturation_active_seconds) == {
        "room_assist:cooler": DEFAULT_APPLIANCE_SATURATION_SECONDS
    }

    # 2) Non-finite dt_obs_hours (NaN/Inf/-0.5) and non-finite errors never poison role_load
    for bad_dt_obs in (float("nan"), float("inf"), -0.5):
        nan_out = reconcile_lung_assist_capacity(
            role_load=(("lung_room:cooler", RoleLoadCounters(demand_hours=2.0)),),
            saturation_active_seconds=(("room_assist:cooler", 1800.0),),
            capacity_states=(),
            room_vent_relevant_limited=False,
            inp=_make_lung_assist_input(
                cool_assisted=True,
                active_roles=frozenset({ActuatorRole.COOLER}),
                req_cool=True,
                temp_err=float("inf"),
                rh_excess=float("nan"),
                room_vent_oob=True,
                dt_seconds=float("nan"),
                dt_obs_hours=bad_dt_obs,
            ),
        )
        assert dict(nan_out.role_load)["lung_room:cooler"].demand_hours == pytest.approx(2.0)
        assert dict(nan_out.capacity_states) == {}

    # 3) Dual KWL-assisted axes (cool + dehum) credit room_ventilation demand/saturation ONCE
    #    and suppress rollback on both roles.
    dual_kwl_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(
            ("room_assist:cooler", 1600.0),
            ("room_assist:dehumidifier", 1600.0),
        ),
        capacity_states=(),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(
            cool_assisted=True,
            dehum_assisted=True,
            req_cool=True,
            req_dehum=True,
            temp_err=1.0,
            rh_excess=6.0,
            dt_seconds=300.0,
            dt_obs_hours=0.1,
        ),
    )
    vent_rl = dict(dual_kwl_out.role_load)["room_ventilation"]
    assert vent_rl.demand_hours == pytest.approx(0.1)
    assert vent_rl.saturated_hours == pytest.approx(0.1)
    assert dict(dual_kwl_out.capacity_states) == {"room_ventilation": "at_capacity"}
    assert dual_kwl_out.suppress_unmet_rollback_roles == frozenset(
        {ActuatorRole.COOLER, ActuatorRole.DEHUMIDIFIER}
    )

    # 4) Pre-existing user_limited on room_ventilation blocks KWL saturation and keeps user_limited
    capped_kwl_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(("room_assist:cooler", 1800.0),),
        capacity_states=(),
        room_vent_relevant_limited=True,
        inp=_make_lung_assist_input(
            cool_assisted=True,
            req_cool=True,
            temp_err=1.0,
            dt_seconds=300.0,
            dt_obs_hours=0.1,
        ),
    )
    assert dict(capped_kwl_out.capacity_states) == {"room_ventilation": "user_limited"}
    assert dict(capped_kwl_out.role_load)["room_ventilation"].saturated_hours == 0.0
    assert dict(capped_kwl_out.saturation_active_seconds)["room_assist:cooler"] == pytest.approx(
        1200.0
    )
    assert capped_kwl_out.suppress_unmet_rollback_roles == frozenset()


def test_reconcile_lung_assist_all_axes_caps_conflicts_and_decay() -> None:
    """Verify heater/humidifier room assist, dedicated cap/conflict suppression, OOB, and decay."""
    # 1) Dedicated room heater (-0.5 C) and humidifier (active VPD +0.15 kPa) saturate cleanly
    heat_hum_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(
            ("room_assist:heater", 1500.0),
            ("room_assist:humidifier", 1500.0),
        ),
        capacity_states=(),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(
            heat_assisted=True,
            hum_assisted=True,
            active_roles=frozenset({ActuatorRole.HEATER, ActuatorRole.HUMIDIFIER}),
            req_heat=True,
            req_hum=True,
            temp_err=-0.5,
            vpd_control_active=True,
            vpd_err=CLIMATE_VPD_ERR_DRY_TRIGGER_KPA,
            dt_seconds=300.0,
            dt_obs_hours=0.1,
        ),
    )
    assert dict(heat_hum_out.capacity_states) == {
        "lung_room:heater": "at_capacity",
        "lung_room:humidifier": "at_capacity",
    }
    hh_loads = dict(heat_hum_out.role_load)
    assert hh_loads["lung_room:heater"].demand_hours == pytest.approx(0.1)
    assert hh_loads["lung_room:heater"].saturated_hours == pytest.approx(0.1)
    assert hh_loads["lung_room:humidifier"].demand_hours == pytest.approx(0.1)
    assert hh_loads["lung_room:humidifier"].saturated_hours == pytest.approx(0.1)
    assert heat_hum_out.suppress_unmet_rollback_roles == frozenset()

    # 2) Pre-existing user_limited on dedicated lung_room:cooler suppresses saturation & decays timer
    ded_cap_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(("room_assist:cooler", 1800.0),),
        capacity_states=(("lung_room:cooler", "user_limited"),),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(
            cool_assisted=True,
            active_roles=frozenset({ActuatorRole.COOLER}),
            req_cool=True,
            temp_err=1.5,
            dt_seconds=300.0,
            dt_obs_hours=0.1,
        ),
    )
    assert dict(ded_cap_out.capacity_states) == {"lung_room:cooler": "user_limited"}
    assert dict(ded_cap_out.role_load)["lung_room:cooler"].demand_hours == pytest.approx(0.1)
    assert dict(ded_cap_out.role_load)["lung_room:cooler"].saturated_hours == 0.0
    assert dict(ded_cap_out.saturation_active_seconds)["room_assist:cooler"] == pytest.approx(
        1200.0
    )

    # 3) room_vent_oob (even without room_vent_relevant_limited) blocks passive KWL saturation
    #    and credits user_capped_hours even when no axis is assisted.
    oob_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(("room_assist:cooler", 1800.0),),
        capacity_states=(),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(
            cool_assisted=True,
            req_cool=True,
            temp_err=1.2,
            room_vent_oob=True,
            dt_seconds=300.0,
            dt_obs_hours=0.1,
        ),
    )
    assert dict(oob_out.capacity_states) == {}
    oob_rl = dict(oob_out.role_load)["room_ventilation"]
    assert oob_rl.demand_hours == pytest.approx(0.1)
    assert oob_rl.saturated_hours == 0.0
    assert oob_rl.user_capped_hours == pytest.approx(0.1)
    assert oob_out.suppress_unmet_rollback_roles == frozenset()

    oob_idle_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(),
        capacity_states=(),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(room_vent_oob=True, dt_seconds=300.0, dt_obs_hours=0.1),
    )
    assert dict(oob_idle_out.role_load)["room_ventilation"].user_capped_hours == pytest.approx(0.1)
    assert dict(oob_idle_out.role_load)["room_ventilation"].demand_hours == 0.0

    # 4) Active climate_conflict suppresses both dedicated room appliance and KWL saturation
    conflict_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(
            ("room_assist:cooler", 1800.0),
            ("room_assist:dehumidifier", 1800.0),
        ),
        capacity_states=(),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(
            cool_assisted=True,
            dehum_assisted=True,
            active_roles=frozenset({ActuatorRole.DEHUMIDIFIER}),
            req_cool=True,
            req_dehum=True,
            temp_err=1.5,
            rh_excess=8.0,
            climate_conflict="shared_lung_room_priority",
            dt_seconds=300.0,
            dt_obs_hours=0.1,
        ),
    )
    assert dict(conflict_out.capacity_states) == {}
    assert conflict_out.suppress_unmet_rollback_roles == frozenset()
    assert dict(conflict_out.role_load)["lung_room:dehumidifier"].saturated_hours == 0.0
    assert dict(conflict_out.role_load)["room_ventilation"].saturated_hours == 0.0
    assert dict(conflict_out.saturation_active_seconds) == {
        "room_assist:cooler": 1200.0,
        "room_assist:dehumidifier": 1200.0,
    }

    # 5) Unrequested or unassisted axis decays timer cleanly to 0 and prunes it without crediting hours
    decay_out = reconcile_lung_assist_capacity(
        role_load=(),
        saturation_active_seconds=(("room_assist:cooler", 500.0),),
        capacity_states=(),
        room_vent_relevant_limited=False,
        inp=_make_lung_assist_input(
            cool_assisted=True,
            req_cool=False,
            temp_err=1.5,
            dt_seconds=300.0,
            dt_obs_hours=0.1,
        ),
    )
    assert decay_out.role_load == ()
    assert decay_out.saturation_active_seconds == ()
    assert decay_out.capacity_states == ()


def test_simulator_24h_reference_has_zero_capacity_false_positives() -> None:
    """Verify the 24 h reference climate simulation reports zero false-positive capacity alerts."""
    summary = run_simulation(phase=GrowthPhase.LATE_FLOWER, hours=24)
    assert summary.at_capacity_ticks == 0
    for role_key, rl in summary.final_role_load:
        assert rl.saturated_hours == 0.0, f"Unexpected saturation on {role_key}: {rl}"
        assert rl.idle_overshoot_hours == 0.0, f"Unexpected overshoot on {role_key}: {rl}"
