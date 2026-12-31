"""Comprehensive tests for the closed-loop coupled climate simulator."""

from __future__ import annotations

from dataclasses import FrozenInstanceError
from datetime import UTC, datetime, time, timedelta
from functools import cache
from types import MappingProxyType
from typing import cast

import pytest

from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerConfig,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    LungRoomDemand,
    ManualTargetMode,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    SharedLungRoomTargets,
    TickResult,
    TickSnapshot,
    absolute_humidity_g_m3,
    resolve_effective_targets,
)
from custom_components.kraut_control.engine.models import ActionHint, PsychrometricMetrics
from tools import simulate_climate
from tools.simulate_climate import (
    MAX_SIMULATION_HOURS,
    MAX_SIMULATION_STEPS,
    MAX_STEP_SECONDS,
    SCENARIOS,
    ActuatorFault,
    ActuatorFaultKind,
    DoorOpenWindow,
    HaOutageWindow,
    LungRoomEvent,
    LungRoomProfile,
    PhaseTransition,
    SensorFault,
    SensorFaultKind,
    SimulationConfig,
    SimulationSummary,
    _apply_fault_overrides,
    _apply_sim_commands,
    _clamp_euler_dt_min,
    _compute_total_steps,
    _evaluate_dynamic_lung_ambient,
    _in_post_outage_startup_grace,
    _integrate_lung_ah,
    _integrate_lung_temp,
    _is_in_sunrise_window,
    _is_in_target_band,
    _rh_from_ah,
    _step_lung_room_ac,
    _step_tent_physics,
    main,
    run_scenario,
    run_simulation,
    run_simulation_config,
)


@pytest.mark.parametrize(
    ("temp_c", "rh_pct"),
    [
        (15.0, 40.0),
        (22.0, 52.0),
        (26.0, 65.0),
        (30.0, 80.0),
    ],
)
def test_rh_from_ah_round_trips_absolute_humidity(temp_c: float, rh_pct: float) -> None:
    """Inverse psychrometric conversion round-trips absolute_humidity_g_m3 accurately."""
    ah = absolute_humidity_g_m3(temp_c, rh_pct)
    assert _rh_from_ah(temp_c, ah) == pytest.approx(rh_pct, abs=0.05)


def test_rh_from_ah_clamps_bounds_and_decreases_with_temperature() -> None:
    """Psychrometric inverse clamps to [1, 100]%, handles non-finite inputs, and drops with T."""
    assert _rh_from_ah(22.0, 0.0) == 1.0
    assert _rh_from_ah(22.0, -5.0) == 1.0
    assert _rh_from_ah(22.0, float("nan")) == 1.0
    assert _rh_from_ah(22.0, float("inf")) == 1.0
    assert _rh_from_ah(float("nan"), 10.0) == 1.0
    assert _rh_from_ah(-250.0, 10.0) == 1.0
    # Below ~-237 °C Magnus SVP underflows to 0.0; positive moisture clamps cleanly to 100% RH.
    assert _rh_from_ah(-240.0, 0.1) == 100.0
    assert _rh_from_ah(20.0, 100.0) == 100.0

    ah = absolute_humidity_g_m3(22.0, 60.0)
    assert _rh_from_ah(28.0, ah) < _rh_from_ah(22.0, ah) < _rh_from_ah(18.0, ah)


def test_step_lung_room_ac_cools_until_setpoint_and_tracks_transitions() -> None:
    """Lung-Room AC toggles ON on cool demand, cools above setpoint, and idles at setpoint."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    cfg = ControllerConfig(min_cycle_on_seconds=120.0, min_cycle_off_seconds=120.0)
    room_targets = SharedLungRoomTargets(cooler_id="climate.room_ac")
    demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        target_room_temp_c=21.0,
    )
    ac_off = ActuatorStateSnapshot(
        "climate.room_ac",
        ActuatorRole.COOLER,
        False,
        None,
        last_changed_at=now - timedelta(minutes=10),
    )

    next_state, next_temp, transitioned, arb = _step_lung_room_ac(
        demand,
        room_targets,
        ac_off,
        now=now,
        cfg=cfg,
        cur_lung_temp=24.0,
        baseline_lung_temp=24.0,
        dt_min=1.0,
    )
    assert transitioned is True
    assert next_state.is_on is True
    assert next_state.level_pct == 21.0
    assert next_state.last_changed_at == now
    assert next_temp == pytest.approx(24.0 - 0.18, abs=1e-6)
    assert any(cmd.actuator_id == "climate.room_ac" for cmd in arb.commands)

    # Once lung temperature drops below setpoint while AC stays ON, no transition occurs and
    # active cooling pauses while passive thermal drift relaxes toward baseline_lung_temp.
    later = now + timedelta(minutes=5)
    steady_state, drifted_temp, steady_transitioned, _ = _step_lung_room_ac(
        demand,
        room_targets,
        next_state,
        now=later,
        cfg=cfg,
        cur_lung_temp=20.5,
        baseline_lung_temp=24.0,
        dt_min=1.0,
    )
    assert steady_transitioned is False
    assert steady_state.is_on is True
    assert steady_state.last_changed_at == now
    assert drifted_temp == pytest.approx(20.5 + (24.0 - 20.5) * 0.03, abs=1e-6)


def test_step_lung_room_ac_preserves_state_when_no_command_is_emitted() -> None:
    """When arbitration emits no room AC command, prior state persists and physics still integrates."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    cfg = ControllerConfig(min_cycle_on_seconds=120.0, min_cycle_off_seconds=120.0)
    room_targets = SharedLungRoomTargets(cooler_id="climate.room_ac")
    standby_demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.STANDBY,
        phase=GrowthPhase.LATE_FLOWER,
        priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        request_cool=True,
        target_room_temp_c=20.0,
    )
    ac_on_unbounded = ActuatorStateSnapshot(
        "climate.room_ac",
        ActuatorRole.COOLER,
        True,
        None,
        last_changed_at=now - timedelta(minutes=3),
    )

    next_state, next_temp, transitioned, arb = _step_lung_room_ac(
        standby_demand,
        room_targets,
        ac_on_unbounded,
        now=now,
        cfg=cfg,
        cur_lung_temp=23.0,
        baseline_lung_temp=24.0,
        dt_min=2.0,
    )
    assert arb.commands == ()
    assert transitioned is False
    assert next_state == ac_on_unbounded
    assert next_temp == pytest.approx(23.0 + ((24.0 - 23.0) * 0.03 - 0.18) * 2.0, abs=1e-6)


def test_apply_sim_commands_respects_manual_hold_and_priority_bypass() -> None:
    """P2/P3 commands skip actuators under active manual hold, while P1/P0 and expired holds apply."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    hold_future = now + timedelta(minutes=15)
    act_state: dict[str, ActuatorStateSnapshot] = {
        "fan.exhaust": ActuatorStateSnapshot(
            "fan.exhaust",
            ActuatorRole.EXHAUST_FAN,
            True,
            25.0,
            last_changed_at=now - timedelta(minutes=5),
            manual_hold_until=hold_future,
        ),
        "heater.tent": ActuatorStateSnapshot(
            "heater.tent",
            ActuatorRole.HEATER,
            False,
            None,
            last_changed_at=now - timedelta(minutes=5),
            manual_hold_until=now,
        ),
    }

    p3_skip = ActuatorCommand(
        actuator_id="fan.exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        turn_on=True,
        level_pct=85.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    p3_expired = ActuatorCommand(
        actuator_id="heater.tent",
        role=ActuatorRole.HEATER,
        turn_on=True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    toggles = _apply_sim_commands(act_state, (p3_skip, p3_expired), now=now)
    assert toggles == 0
    assert act_state["fan.exhaust"].level_pct == 25.0
    assert act_state["heater.tent"].is_on is True
    assert act_state["heater.tent"].last_changed_at == now

    p1_override = ActuatorCommand(
        actuator_id="fan.exhaust",
        role=ActuatorRole.EXHAUST_FAN,
        turn_on=True,
        level_pct=100.0,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    _apply_sim_commands(act_state, (p1_override,), now=now)
    assert act_state["fan.exhaust"].level_pct == 100.0
    assert act_state["fan.exhaust"].manual_hold_until == hold_future


def test_apply_sim_commands_tracks_cooler_toggles_and_grow_light_power() -> None:
    """Cooler ON/OFF transitions are counted and grow light power scales linearly with dim level."""
    t0 = datetime(2026, 12, 10, 6, 0, tzinfo=UTC)
    t1 = t0 + timedelta(minutes=2)
    act_state: dict[str, ActuatorStateSnapshot] = {
        "cooler.tent": ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
        "light.led": ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
    }

    toggles_1 = _apply_sim_commands(
        act_state,
        (
            ActuatorCommand("cooler.tent", ActuatorRole.COOLER, True),
            ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, True, level_pct=60.0),
        ),
        now=t0,
    )
    assert toggles_1 == 1
    assert act_state["cooler.tent"].last_changed_at == t0
    assert act_state["light.led"].power_w == pytest.approx(180.0)

    # Repeating cooler ON does not count as a toggle and preserves last_changed_at;
    # grow light with level_pct=None defaults to full 300 W.
    toggles_2 = _apply_sim_commands(
        act_state,
        (
            ActuatorCommand("cooler.tent", ActuatorRole.COOLER, True),
            ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, True, level_pct=None),
        ),
        now=t1,
    )
    assert toggles_2 == 0
    assert act_state["cooler.tent"].last_changed_at == t0
    assert act_state["light.led"].power_w == pytest.approx(300.0)

    # Turning grow light OFF clears power_w and turning cooler OFF counts as a toggle.
    toggles_3 = _apply_sim_commands(
        act_state,
        (
            ActuatorCommand("cooler.tent", ActuatorRole.COOLER, False),
            ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, False, level_pct=0.0),
        ),
        now=t1,
    )
    assert toggles_3 == 1
    assert act_state["cooler.tent"].last_changed_at == t1
    assert act_state["light.led"].power_w is None


@pytest.mark.parametrize(
    ("hours", "step_seconds", "match"),
    [
        (0, 60, "hours must be > 0"),
        (-3, 60, "hours must be > 0"),
        (1, 0, "step_seconds must be > 0"),
        (1, -60, "step_seconds must be > 0"),
    ],
)
def test_run_simulation_rejects_non_positive_duration_or_step(
    hours: int,
    step_seconds: int,
    match: str,
) -> None:
    """run_simulation raises ValueError when hours or step_seconds is <= 0."""
    with pytest.raises(ValueError, match=match):
        run_simulation(hours=hours, step_seconds=step_seconds)


def test_run_simulation_is_deterministic() -> None:
    """Identical simulation inputs yield bit-for-bit identical SimulationSummary results."""
    first = run_simulation(
        phase=GrowthPhase.EARLY_VEG,
        hours=4,
        step_seconds=120,
        include_lung_room_ac=True,
    )
    second = run_simulation(
        phase=GrowthPhase.EARLY_VEG,
        hours=4,
        step_seconds=120,
        include_lung_room_ac=True,
    )
    assert first == second


def test_run_simulation_reconciles_lung_room_ac_assist() -> None:
    """Lung-Room AC assist reconciles status and role load in coupled simulation."""
    assisted = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.5,
        lung_rh_pct=46.0,
        include_tent_cooler=False,
        include_lung_room_ac=True,
        led_heat_c_min=1.25,
    )
    unassisted = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=8,
        step_seconds=60,
        lung_temp_c=23.5,
        lung_rh_pct=46.0,
        include_tent_cooler=False,
        include_lung_room_ac=False,
        led_heat_c_min=1.25,
    )

    assert assisted.steps == 480
    assert sum(assisted.status_counts.values()) == assisted.steps
    assert assisted.simultaneous_heat_and_cool_ticks == 0
    assert assisted.simultaneous_hum_and_dehum_ticks == 0
    assert assisted.lung_cool_request_ticks > 0
    assert assisted.lung_ac_transitions > 0
    assert assisted.min_lung_cool_setpoint_c is not None
    assert assisted.status_counts.get(ControllerStatus.COOLING_ACTIVE.value, 0) > 0
    assert assisted.at_capacity_ticks < unassisted.at_capacity_ticks
    assert assisted.in_target_band_ticks > unassisted.in_target_band_ticks
    assert assisted.final_stability_score > unassisted.final_stability_score
    assert assisted.max_temp_c < unassisted.max_temp_c


def test_run_simulation_tent_cooler_latent_dehumidification() -> None:
    """Active tent cooler removes latent moisture alongside sensible heat."""
    with_cooler = run_simulation(
        phase=GrowthPhase.LATE_FLOWER,
        hours=6,
        step_seconds=60,
        lung_temp_c=25.5,
        lung_rh_pct=58.0,
        include_tent_cooler=True,
        include_lung_room_ac=False,
        led_heat_c_min=1.1,
    )
    without_cooler = run_simulation(
        phase=GrowthPhase.LATE_FLOWER,
        hours=6,
        step_seconds=60,
        lung_temp_c=25.5,
        lung_rh_pct=58.0,
        include_tent_cooler=False,
        include_lung_room_ac=False,
        led_heat_c_min=1.1,
    )

    assert with_cooler.cooler_on_ticks > 0
    assert with_cooler.cooler_transitions > 0
    assert without_cooler.cooler_on_ticks == 0
    assert without_cooler.cooler_transitions == 0
    assert with_cooler.simultaneous_heat_and_cool_ticks == 0
    assert with_cooler.simultaneous_hum_and_dehum_ticks == 0
    assert with_cooler.max_temp_c < without_cooler.max_temp_c
    # Sensible cooling alone would raise RH; latent condensate removal keeps peak RH controlled.
    assert with_cooler.max_rh_pct <= without_cooler.max_rh_pct + 2.0


@pytest.mark.parametrize(
    ("phase", "genetics", "expect_light_dli"),
    [
        (GrowthPhase.SEEDLING, GeneticsType.PHOTOPERIOD, True),
        (GrowthPhase.EARLY_VEG, GeneticsType.AUTOFLOWER, True),
        (GrowthPhase.LATE_FLOWER, GeneticsType.PHOTOPERIOD, True),
        (GrowthPhase.DRYING, GeneticsType.PHOTOPERIOD, False),
        (GrowthPhase.CURING, GeneticsType.PHOTOPERIOD, False),
    ],
)
def test_run_simulation_preserves_invariants_across_phases(
    phase: GrowthPhase,
    genetics: GeneticsType,
    expect_light_dli: bool,
) -> None:
    """All lifecycle phases maintain valid psychrometrics, step counts, and zero conflicts."""
    summary = run_simulation(phase=phase, genetics=genetics, hours=4, step_seconds=120)

    assert summary.steps == 120
    assert summary.simulated_hours == 4.0
    assert sum(summary.status_counts.values()) == summary.steps
    assert summary.simultaneous_heat_and_cool_ticks == 0
    assert summary.simultaneous_hum_and_dehum_ticks == 0
    assert 10.0 <= summary.min_temp_c <= summary.max_temp_c <= 40.0
    assert 1.0 <= summary.min_rh_pct <= summary.max_rh_pct <= 100.0
    if expect_light_dli:
        assert summary.final_dli_mol_m2_d > 0.0
    else:
        assert summary.final_dli_mol_m2_d == 0.0


def test_run_simulation_manual_and_standby_modes() -> None:
    """MANUAL target modes converge conflict-free and STANDBY emits no active commands."""
    manual_summary = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        operating_mode=OperatingMode.MANUAL,
        manual_target_mode=ManualTargetMode.TEMP_RH,
        manual_target_temp_c=23.0,
        manual_target_rh_pct=52.0,
        manual_night_temp_drop_c=2.0,
        hours=4,
        step_seconds=120,
    )
    assert manual_summary.simultaneous_heat_and_cool_ticks == 0
    assert manual_summary.simultaneous_hum_and_dehum_ticks == 0
    assert 18.0 <= manual_summary.min_temp_c <= manual_summary.max_temp_c <= 28.0

    standby_summary = run_simulation(
        phase=GrowthPhase.LATE_FLOWER,
        operating_mode=OperatingMode.STANDBY,
        hours=2,
        step_seconds=120,
        include_lung_room_ac=True,
    )
    assert standby_summary.steps == 60
    assert standby_summary.max_exhaust_pct == 0.0
    assert standby_summary.cooler_on_ticks == 0
    assert standby_summary.lung_ac_transitions == 0
    assert standby_summary.status_counts.get(ControllerStatus.STANDBY.value, 0) == 60


def test_run_simulation_handles_sensor_outage_missing_lung_rh_and_exhaust_hold() -> None:
    """Sensor outages, missing lung RH, and exhaust manual holds execute safely."""
    partial_outage = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=3,
        step_seconds=120,
        temp_sensor_outage_hours=(1.0, 2.0),
        lung_rh_available=False,
        exhaust_hold_pct=20.0,
        led_heat_c_min=0.9,
    )
    assert partial_outage.steps == 90
    assert sum(partial_outage.status_counts.values()) == 90
    # 1h outage at 120s steps: 1st tick debounces under manual hold, remaining 29 trigger P1 out_of_range.
    assert partial_outage.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0) >= 29
    assert partial_outage.mean_leaf_vpd_kpa > 0.0
    assert partial_outage.cooler_on_ticks > 0
    assert partial_outage.simultaneous_heat_and_cool_ticks == 0

    full_outage = run_simulation(
        phase=GrowthPhase.EARLY_FLOWER,
        hours=1,
        step_seconds=300,
        temp_sensor_outage_hours=(0.0, 1.0),
        exhaust_hold_pct=0.0,
    )
    assert full_outage.steps == 12
    assert full_outage.mean_leaf_vpd_kpa == 0.0
    assert sum(full_outage.status_counts.values()) == 12
    # Tick 1 debounces under exhaust_hold_pct=0.0 (manual_override), then P1 failsafe/mold_guard own the rest.
    assert full_outage.status_counts.get(ControllerStatus.MANUAL_OVERRIDE.value, 0) == 1
    assert full_outage.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0) >= 10


def test_run_simulation_large_step_clamps_to_at_least_one_step() -> None:
    """When step_seconds exceeds hours*3600, run_simulation still executes one step safely."""
    summary = run_simulation(phase=GrowthPhase.DRYING, hours=1, step_seconds=7200)
    assert summary.steps == 1
    assert summary.simulated_hours == 2.0
    assert sum(summary.status_counts.values()) == 1


def test_run_simulation_tracks_conflict_and_edge_telemetry_counters(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Simulator counters accurately record conflicts, capacity, hints, and exhaust min drops."""

    def _synthetic_evaluate_tick(snap: TickSnapshot) -> TickResult:
        return TickResult(
            status=ControllerStatus.OUT_OF_RANGE,
            reason_key="synthetic_conflict",
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            commands=(
                ActuatorCommand("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, level_pct=10.0),
                ActuatorCommand("heater.tent", ActuatorRole.HEATER, True),
                ActuatorCommand("cooler.tent", ActuatorRole.COOLER, True),
                ActuatorCommand("hum.tent", ActuatorRole.HUMIDIFIER, True),
                ActuatorCommand("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
            ),
            safety_events=(),
            next_wakeup_utc=snap.now_utc + timedelta(minutes=1),
            counters=snap.counters,
            is_lights_on=True,
            lung_room_demand=LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=None,
            ),
            capacity_states=(("cooler", "at_capacity"),),
            action_hints=(ActionHint(code="open_window_cool", severity="warning"),),
        )

    monkeypatch.setattr(simulate_climate, "evaluate_tick", _synthetic_evaluate_tick)
    summary = run_simulation(
        operating_mode=OperatingMode.MANUAL,
        manual_target_mode=ManualTargetMode.TEMP_RH,
        manual_target_temp_c=19.0,
        manual_target_rh_pct=55.0,
        lung_temp_c=18.0,
        hours=1,
        step_seconds=3600,
    )

    assert summary.steps == 1
    assert summary.simultaneous_heat_and_cool_ticks == 1
    assert summary.simultaneous_hum_and_dehum_ticks == 1
    assert summary.exhaust_min_drop_while_warm_ticks == 1
    assert summary.sunrise_heater_ticks == 1
    assert summary.lung_cool_request_ticks == 1
    assert summary.min_lung_cool_setpoint_c is None
    assert summary.at_capacity_ticks == 1
    assert summary.action_hint_ticks == 1
    assert summary.cooler_on_ticks == 1
    assert summary.cooler_transitions == 1


def test_main_cli_formats_summary_and_returns_zero(capsys: pytest.CaptureFixture[str]) -> None:
    """CLI prints the formatted climate summary line and exits 0 when conflict-free."""
    rc = main(["--phase", "early_veg", "--hours", "1"])
    captured = capsys.readouterr()

    assert rc == 0
    assert "Phase=early_veg Hours=1.0 " in captured.out
    assert "Temp=[" in captured.out
    assert "]°C RH=[" in captured.out
    assert "]% MeanLeafVPD=" in captured.out
    assert " kPa DLI=" in captured.out
    assert " mol/m²/d Stability=" in captured.out
    assert "% Status=optimal:" in captured.out
    assert "ERROR:" not in captured.out


def test_main_cli_uses_expected_defaults_and_rejects_invalid_args(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """CLI defaults to late_flower/24h and rejects invalid phase or hour arguments."""
    recorded: list[tuple[GrowthPhase, int]] = []

    def _stub_run_simulation(*, phase: GrowthPhase, hours: int) -> SimulationSummary:
        recorded.append((phase, hours))
        return SimulationSummary(
            steps=1,
            simulated_hours=float(hours),
            min_temp_c=21.0,
            max_temp_c=24.0,
            min_rh_pct=45.0,
            max_rh_pct=55.0,
            mean_leaf_vpd_kpa=1.1,
            final_dli_mol_m2_d=30.0,
            final_stability_score=95.0,
            simultaneous_heat_and_cool_ticks=0,
            simultaneous_hum_and_dehum_ticks=0,
            status_counts={ControllerStatus.OPTIMAL.value: 1},
        )

    monkeypatch.setattr(simulate_climate, "run_simulation", _stub_run_simulation)
    assert main([]) == 0
    assert recorded == [(GrowthPhase.LATE_FLOWER, 24)]

    with pytest.raises(SystemExit) as bad_phase:
        main(["--phase", "invalid_phase"])
    assert bad_phase.value.code == 2

    with pytest.raises(SystemExit) as bad_hours:
        main(["--hours", "not_an_int"])
    assert bad_hours.value.code == 2

    # CLI argparse rejects non-positive, overflowing, non-finite, and abbreviated flags with exit 2.
    monkeypatch.undo()
    for bad_argv in (
        ["--hours", "0"],
        ["--hours", "-5"],
        ["--hours", str(MAX_SIMULATION_HOURS + 1)],
        ["--hours", "nan"],
        ["--hours", "inf"],
        ["--hours", "1.5"],
        ["--ho", "1"],
        ["--ph", "early_veg"],
    ):
        with pytest.raises(SystemExit) as exc_info:
            main(bad_argv)
        assert exc_info.value.code == 2

    # Sequence[str] argv (e.g. tuple) is accepted cleanly.
    monkeypatch.setattr(simulate_climate, "run_simulation", _stub_run_simulation)
    recorded.clear()
    assert main(("--phase", "early_veg", "--hours", str(MAX_SIMULATION_HOURS))) == 0
    assert recorded == [(GrowthPhase.EARLY_VEG, MAX_SIMULATION_HOURS)]


def test_step_lung_room_ac_uses_configured_cooler_id_and_handles_missing_cooler() -> None:
    """Lung-room AC stepping honors custom room_targets.cooler_id and safely handles None."""
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    cfg = ControllerConfig(min_cycle_on_seconds=120.0, min_cycle_off_seconds=120.0)
    custom_id = "climate.custom_lung_ac"
    demand = LungRoomDemand(
        growbox_id="tent_a",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_FLOWER,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        target_room_temp_c=21.0,
    )
    ac_off = ActuatorStateSnapshot(
        custom_id,
        ActuatorRole.COOLER,
        False,
        None,
        last_changed_at=now - timedelta(minutes=10),
    )

    next_state, next_temp, transitioned, arb = _step_lung_room_ac(
        demand,
        SharedLungRoomTargets(cooler_id=custom_id),
        ac_off,
        now=now,
        cfg=cfg,
        cur_lung_temp=24.0,
        baseline_lung_temp=24.0,
        dt_min=1.0,
    )
    assert transitioned is True
    assert next_state.actuator_id == custom_id
    assert next_state.is_on is True
    assert next_state.level_pct == 21.0
    assert next_temp == pytest.approx(24.0 - 0.18, abs=1e-6)
    assert any(cmd.actuator_id == custom_id for cmd in arb.commands)

    # Without a configured cooler_id, state is preserved and temperature drifts passively.
    no_cooler_state, drifted_temp, no_cooler_transitioned, no_cooler_arb = _step_lung_room_ac(
        demand,
        SharedLungRoomTargets(cooler_id=None),
        next_state,
        now=now + timedelta(minutes=5),
        cfg=cfg,
        cur_lung_temp=21.0,
        baseline_lung_temp=24.0,
        dt_min=1.0,
    )
    assert no_cooler_transitioned is False
    assert no_cooler_state == next_state
    assert no_cooler_arb.commands == ()
    assert drifted_temp == pytest.approx(21.0 + (24.0 - 21.0) * 0.03, abs=1e-6)


def test_euler_step_and_total_steps_clamp_non_finite_negative_and_extreme_inputs() -> None:
    """Euler step integration and step counts clamp invalid/extreme values without divergence."""
    assert _clamp_euler_dt_min(0.0) == 0.0
    assert _clamp_euler_dt_min(-5.0) == 0.0
    assert _clamp_euler_dt_min(float("nan")) == 0.0
    assert _clamp_euler_dt_min(float("inf")) == 0.0
    assert _clamp_euler_dt_min(float("-inf")) == 0.0
    assert _clamp_euler_dt_min(2.5) == 2.5
    assert _clamp_euler_dt_min(120.0) == 15.0

    assert _compute_total_steps(0, 60) == 1
    assert _compute_total_steps(-4, 60) == 1
    assert _compute_total_steps(1, 0) == 1
    assert _compute_total_steps(1, -60) == 1
    assert _compute_total_steps(True, 60) == 1
    assert _compute_total_steps(24, False) == 1
    assert _compute_total_steps(float("nan"), 60) == 1
    assert _compute_total_steps(24, float("inf")) == 1
    assert _compute_total_steps(1e308, 1.0, max_steps=500) == 500
    assert _compute_total_steps(1, 7200) == 1
    assert _compute_total_steps(720, 1) == MAX_SIMULATION_STEPS
    assert _compute_total_steps(24, 60, max_steps=0) == 1

    # Invalid/zero dt is a pure clamped no-op even if baseline_lung_temp were non-finite.
    assert _integrate_lung_temp(23.5, baseline_lung_temp=float("inf"), dt_min=0.0) == 23.5
    assert _integrate_lung_temp(23.5, baseline_lung_temp=24.0, dt_min=-2.0) == 23.5
    assert _integrate_lung_temp(23.5, baseline_lung_temp=24.0, dt_min=float("nan")) == 23.5

    # Coarse dt relaxes smoothly without overshooting ambient or the AC thermostat setpoint.
    assert _integrate_lung_temp(20.0, baseline_lung_temp=24.0, dt_min=120.0) == pytest.approx(
        20.0 + (24.0 - 20.0) * (0.03 * 15.0),
        abs=1e-6,
    )
    ac_setpoint = ActuatorStateSnapshot("climate.ac", ActuatorRole.COOLER, True, 21.0)
    assert _integrate_lung_temp(
        21.2,
        baseline_lung_temp=24.0,
        dt_min=120.0,
        ac_state=ac_setpoint,
    ) == pytest.approx(21.0, abs=1e-6)

    # Non-finite AC setpoint falls back to passive drift instead of producing NaN.
    ac_nan_setpoint = ActuatorStateSnapshot("climate.ac", ActuatorRole.COOLER, True, float("nan"))
    assert _integrate_lung_temp(
        21.0,
        baseline_lung_temp=24.0,
        dt_min=1.0,
        ac_state=ac_nan_setpoint,
    ) == pytest.approx(21.0 + (24.0 - 21.0) * 0.03, abs=1e-6)

    # Coarse tent physics step stays bounded rather than exploding linearly with raw dt.
    act_state = {
        "light.led": ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, True, 100.0),
        "fan.exhaust": ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 50.0),
        "heater.tent": ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        "hum.tent": ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False),
        "dehum.tent": ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, False),
        "cooler.tent": ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False),
    }
    next_temp, next_ah = _step_tent_physics(
        22.0,
        10.0,
        lung_temp_c=20.0,
        lung_ah_g_m3=8.0,
        act_state=act_state,
        led_heat_c_min=0.42,
        dt_min=120.0,
    )
    assert next_temp == pytest.approx(20.0 + 0.42 * 15.0, abs=1e-6)
    assert next_ah == pytest.approx(8.0 + 0.32 * 15.0, abs=1e-6)


def test_sunrise_window_derives_from_lights_on_time_including_midnight_wrap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Sunrise heater tracking follows cfg.lights_on_time across arbitrary schedules and midnight."""
    assert _is_in_sunrise_window(time(6, 0), lights_on_time=time(6, 0), window_minutes=30.0)
    assert _is_in_sunrise_window(time(6, 29, 59), lights_on_time=time(6, 0), window_minutes=30.0)
    assert not _is_in_sunrise_window(time(6, 30), lights_on_time=time(6, 0), window_minutes=30.0)
    assert _is_in_sunrise_window(time(0, 10), lights_on_time=time(23, 45), window_minutes=30.0)
    assert not _is_in_sunrise_window(time(0, 15), lights_on_time=time(23, 45), window_minutes=30.0)
    assert not _is_in_sunrise_window(time(6, 10), lights_on_time=time(20, 0), window_minutes=30.0)
    assert not _is_in_sunrise_window(time(6, 10), lights_on_time=time(6, 0), window_minutes=0.0)
    assert not _is_in_sunrise_window(
        time(6, 10), lights_on_time=time(6, 0), window_minutes=float("nan")
    )

    def _heater_always_on(snap: TickSnapshot) -> TickResult:
        return TickResult(
            status=ControllerStatus.HEATING,
            reason_key="synthetic_heat",
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            commands=(ActuatorCommand("heater.tent", ActuatorRole.HEATER, True),),
            safety_events=(),
            next_wakeup_utc=snap.now_utc + timedelta(minutes=10),
            counters=snap.counters,
            is_lights_on=True,
        )

    monkeypatch.setattr(simulate_climate, "evaluate_tick", _heater_always_on)
    # 2 hours at 10-minute steps starting at 23:45 (tz-aware input normalized to naive 23:45):
    # ticks at 23:45, 23:55, 00:05 are inside [0, 30) min; 00:15..01:35 are outside.
    summary = run_simulation(
        hours=2,
        step_seconds=600,
        lights_on_time=time(23, 45, tzinfo=UTC),
    )
    assert summary.steps == 12
    assert summary.sunrise_heater_ticks == 3


def test_lung_temp_relaxes_when_lung_room_demand_is_none(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Missing lung_room_demand relaxes cur_lung_temp toward AC setpoint or ambient instead of freezing."""
    observed_lung_temps_ac_on: list[float] = []
    tick_counter = 0

    def _cool_then_drop_demand(snap: TickSnapshot) -> TickResult:
        nonlocal tick_counter
        assert snap.lung_room is not None
        assert snap.lung_room.temperature_c is not None
        observed_lung_temps_ac_on.append(snap.lung_room.temperature_c)
        demand = (
            LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=20.0,
            )
            if tick_counter == 0
            else None
        )
        tick_counter += 1
        return TickResult(
            status=ControllerStatus.COOLING_ACTIVE,
            reason_key="synthetic_lung_drop",
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            commands=(),
            safety_events=(),
            next_wakeup_utc=snap.now_utc + timedelta(minutes=1),
            counters=snap.counters,
            is_lights_on=True,
            lung_room_demand=demand,
        )

    monkeypatch.setattr(simulate_climate, "evaluate_tick", _cool_then_drop_demand)
    run_simulation(
        hours=1,
        step_seconds=600,
        lung_temp_c=24.0,
        include_lung_room_ac=True,
        lung_room_cooler_id="climate.custom_ac",
    )
    # Tick 0 cools from 24.0 -> 22.2; subsequent demand=None ticks keep cooling toward the 20.0
    # setpoint without overshooting below it, then cycle passively once at setpoint.
    assert observed_lung_temps_ac_on[0] == 24.0
    assert observed_lung_temps_ac_on[1] < observed_lung_temps_ac_on[0]
    assert observed_lung_temps_ac_on[2] < observed_lung_temps_ac_on[1]
    assert observed_lung_temps_ac_on[3] < observed_lung_temps_ac_on[2]
    assert min(observed_lung_temps_ac_on) == pytest.approx(20.0, abs=0.05)
    assert observed_lung_temps_ac_on[-1] > 20.0

    # When AC turns OFF and demand subsequently drops to None, cur_lung_temp relaxes back to ambient.
    observed_lung_temps_ac_off: list[float] = []
    off_tick = 0

    def _cool_turn_off_then_drop_demand(snap: TickSnapshot) -> TickResult:
        nonlocal off_tick
        assert snap.lung_room is not None
        assert snap.lung_room.temperature_c is not None
        observed_lung_temps_ac_off.append(snap.lung_room.temperature_c)
        if off_tick == 0:
            demand: LungRoomDemand | None = LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=20.0,
            )
        elif off_tick == 1:
            demand = LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=False,
            )
        else:
            demand = None
        off_tick += 1
        return TickResult(
            status=ControllerStatus.OPTIMAL,
            reason_key="synthetic_lung_idle",
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            commands=(),
            safety_events=(),
            next_wakeup_utc=snap.now_utc + timedelta(minutes=10),
            counters=snap.counters,
            is_lights_on=True,
            lung_room_demand=demand,
        )

    monkeypatch.setattr(simulate_climate, "evaluate_tick", _cool_turn_off_then_drop_demand)
    run_simulation(
        hours=1,
        step_seconds=600,
        lung_temp_c=24.0,
        include_lung_room_ac=True,
    )
    # Tick 0 cools below 24.0; tick 1 turns AC off; ticks 2..5 drift monotonically back toward 24.0.
    assert observed_lung_temps_ac_off[1] < 24.0
    assert observed_lung_temps_ac_off[2] > observed_lung_temps_ac_off[1]
    assert observed_lung_temps_ac_off[-1] > observed_lung_temps_ac_off[2]
    assert observed_lung_temps_ac_off[-1] < 24.0


def test_config_and_summary_are_immutable_and_validate_parameters() -> None:
    """SimulationConfig and SimulationSummary enforce immutability and parameter bounds."""
    cfg = SimulationConfig(
        phase=GrowthPhase.EARLY_VEG,
        hours=2,
        step_seconds=120,
        lung_room_cooler_id="  climate.trimmed_ac  ",
    )
    assert cfg.lung_room_cooler_id == "climate.trimmed_ac"
    assert run_simulation_config(cfg) == run_simulation(
        phase=GrowthPhase.EARLY_VEG,
        hours=2,
        step_seconds=120,
        lung_room_cooler_id="climate.trimmed_ac",
    )

    with pytest.raises(FrozenInstanceError):
        setattr(cfg, "hours", 10)

    source_counts = {ControllerStatus.OPTIMAL.value: 3}
    summary = SimulationSummary(
        steps=3,
        simulated_hours=1.0,
        min_temp_c=21.0,
        max_temp_c=24.0,
        min_rh_pct=45.0,
        max_rh_pct=55.0,
        mean_leaf_vpd_kpa=1.1,
        final_dli_mol_m2_d=10.0,
        final_stability_score=90.0,
        simultaneous_heat_and_cool_ticks=0,
        simultaneous_hum_and_dehum_ticks=0,
        status_counts=source_counts,
    )
    source_counts["injected"] = 99
    assert isinstance(summary.status_counts, MappingProxyType)
    assert summary.status_counts == {ControllerStatus.OPTIMAL.value: 3}
    with pytest.raises(TypeError):
        cast(dict[str, int], summary.status_counts)["mutated"] = 1
    with pytest.raises(FrozenInstanceError):
        setattr(summary, "steps", 99)

    with pytest.raises(ValueError, match="hours must be > 0"):
        SimulationConfig(hours=cast(int, True))
    with pytest.raises(ValueError, match="hours must be > 0"):
        SimulationConfig(hours=cast(int, float("nan")))
    with pytest.raises(ValueError, match="hours must be <="):
        SimulationConfig(hours=MAX_SIMULATION_HOURS + 1)
    with pytest.raises(ValueError, match="step_seconds must be <="):
        SimulationConfig(step_seconds=MAX_STEP_SECONDS + 1)
    with pytest.raises(ValueError, match="lung_temp_c must be a finite number"):
        SimulationConfig(lung_temp_c=float("nan"))
    with pytest.raises(ValueError, match="lung_temp_c must be a finite number"):
        SimulationConfig(lung_temp_c=cast(float, True))
    with pytest.raises(ValueError, match="lung_temp_c must be >="):
        SimulationConfig(lung_temp_c=-50.0)
    with pytest.raises(ValueError, match="lung_temp_c must be <="):
        SimulationConfig(lung_temp_c=70.0)
    with pytest.raises(ValueError, match="lung_rh_pct must be >="):
        SimulationConfig(lung_rh_pct=0.0)
    with pytest.raises(ValueError, match="led_heat_c_min must be >="):
        SimulationConfig(led_heat_c_min=-0.1)
    with pytest.raises(ValueError, match="exhaust_hold_pct must be <="):
        SimulationConfig(exhaust_hold_pct=120.0)
    with pytest.raises(ValueError, match="temp_sensor_outage_hours\\[0\\] must be >="):
        SimulationConfig(temp_sensor_outage_hours=(-1.0, 2.0))
    with pytest.raises(ValueError, match="temp_sensor_outage_hours start"):
        SimulationConfig(temp_sensor_outage_hours=(3.0, 1.0))
    with pytest.raises(ValueError, match="lung_room_cooler_id must be a non-empty string"):
        SimulationConfig(lung_room_cooler_id="   ")


def test_run_simulation_ignores_non_finite_synthetic_metrics_and_setpoints(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Non-finite synthetic VPD metrics and room cool setpoints do not poison summary aggregates."""

    def _nan_metrics_tick(snap: TickSnapshot) -> TickResult:
        return TickResult(
            status=ControllerStatus.OPTIMAL,
            reason_key="synthetic_nan",
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            commands=(),
            safety_events=(),
            next_wakeup_utc=snap.now_utc + timedelta(minutes=1),
            counters=snap.counters,
            growbox_metrics=PsychrometricMetrics(
                air_temp_c=22.0,
                relative_humidity_pct=52.0,
                leaf_temp_c=20.0,
                saturation_vapor_pressure_air_kpa=2.6,
                actual_vapor_pressure_kpa=1.3,
                air_vpd_kpa=1.3,
                leaf_vpd_kpa=float("nan"),
                dew_point_c=11.0,
                air_dew_point_spread_c=11.0,
                leaf_dew_point_spread_c=9.0,
                absolute_humidity_g_m3=10.0,
                condensation_risk=False,
            ),
            lung_room_demand=LungRoomDemand(
                growbox_id="tent_a",
                operating_mode=OperatingMode.AUTOPILOT,
                phase=GrowthPhase.EARLY_FLOWER,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                request_cool=True,
                target_room_temp_c=float("nan"),
            ),
            is_lights_on=True,
        )

    monkeypatch.setattr(simulate_climate, "evaluate_tick", _nan_metrics_tick)
    summary = run_simulation(hours=1, step_seconds=3600)
    assert summary.mean_leaf_vpd_kpa == 0.0
    assert summary.min_lung_cool_setpoint_c is None
    assert summary.lung_cool_request_ticks == 1


@pytest.mark.parametrize(
    ("heat_cool", "hum_dehum"),
    [
        (1, 0),
        (0, 2),
        (3, 4),
    ],
)
def test_main_cli_returns_nonzero_on_mutual_exclusion_conflict(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    heat_cool: int,
    hum_dehum: int,
) -> None:
    """CLI reports mutual-exclusion conflicts on stdout and returns exit code 1."""

    def _conflicting_summary(*, phase: GrowthPhase, hours: int) -> SimulationSummary:
        return SimulationSummary(
            steps=10,
            simulated_hours=float(hours),
            min_temp_c=20.0,
            max_temp_c=25.0,
            min_rh_pct=40.0,
            max_rh_pct=60.0,
            mean_leaf_vpd_kpa=1.0,
            final_dli_mol_m2_d=12.0,
            final_stability_score=70.0,
            simultaneous_heat_and_cool_ticks=heat_cool,
            simultaneous_hum_and_dehum_ticks=hum_dehum,
            status_counts={ControllerStatus.OPTIMAL.value: 5},
        )

    monkeypatch.setattr(simulate_climate, "run_simulation", _conflicting_summary)
    rc = main(["--phase", "late_flower", "--hours", "1"])
    captured = capsys.readouterr()

    assert rc == 1
    assert (
        f"ERROR: mutual-exclusion conflict detected (heat/cool={heat_cool}, hum/dehum={hum_dehum})"
    ) in captured.out


def test_scenario_dataclasses_validate_bounds_and_freeze_summary_mappings() -> None:
    """Scenario parameter dataclasses reject invalid bounds and freeze summary aggregates."""
    trans = PhaseTransition(
        at_hour=12.0,
        phase=GrowthPhase.EARLY_FLOWER,
        lights_on_time=time(7, 0, tzinfo=UTC),
    )
    assert trans.lights_on_time == time(7, 0)

    with pytest.raises(ValueError, match="at_hour must be >="):
        PhaseTransition(at_hour=-1.0, phase=GrowthPhase.EARLY_FLOWER)
    with pytest.raises(ValueError, match="start_hour .* must be <= end_hour"):
        LungRoomEvent(start_hour=5.0, end_hour=2.0)
    with pytest.raises(ValueError, match="temp_delta_c must be <="):
        LungRoomEvent(start_hour=1.0, end_hour=2.0, temp_delta_c=60.0)
    with pytest.raises(ValueError, match="diurnal_temp_amplitude_c must be <="):
        LungRoomProfile(diurnal_temp_amplitude_c=40.0)
    with pytest.raises(ValueError, match="actuator_id must be a non-empty string"):
        ActuatorFault(actuator_id="   ", kind="stuck_on")
    with pytest.raises(ValueError, match="kind must be one of"):
        ActuatorFault(actuator_id="heater.tent", kind=cast(ActuatorFaultKind, "broken"))
    with pytest.raises(ValueError, match="start_hour .* must be <= end_hour"):
        ActuatorFault(actuator_id="heater.tent", kind="stuck_on", start_hour=4.0, end_hour=2.0)
    with pytest.raises(ValueError, match="stuck_level_pct must be <="):
        ActuatorFault(actuator_id="light.led", kind="stuck_on", stuck_level_pct=150.0)
    with pytest.raises(ValueError, match="start_hour .* must be < end_hour"):
        HaOutageWindow(start_hour=2.0, end_hour=2.0)
    with pytest.raises(ValueError, match="startup_grace_seconds must be >="):
        HaOutageWindow(start_hour=1.0, end_hour=2.0, startup_grace_seconds=-5.0)
    with pytest.raises(ValueError, match="exhaust_capacity_scale must be >="):
        SimulationConfig(exhaust_capacity_scale=-0.1)
    with pytest.raises(ValueError, match="dehum_capacity_scale must be <="):
        SimulationConfig(dehum_capacity_scale=10.0)
    with pytest.raises(ValueError, match="Duplicate phase_transitions at_hour"):
        SimulationConfig(
            phase_transitions=(
                PhaseTransition(at_hour=4.0, phase=GrowthPhase.EARLY_FLOWER),
                PhaseTransition(at_hour=4.0, phase=GrowthPhase.LATE_FLOWER),
            )
        )

    # Transitions and HA outage windows are canonically sorted on config construction.
    ordered_cfg = SimulationConfig(
        phase_transitions=(
            PhaseTransition(at_hour=10.0, phase=GrowthPhase.LATE_FLOWER),
            PhaseTransition(at_hour=4.0, phase=GrowthPhase.EARLY_FLOWER),
        ),
        ha_outage_windows=(
            HaOutageWindow(start_hour=8.0, end_hour=9.0),
            HaOutageWindow(start_hour=2.0, end_hour=3.0),
        ),
    )
    assert [t.at_hour for t in ordered_cfg.phase_transitions] == [4.0, 10.0]
    assert [w.start_hour for w in ordered_cfg.ha_outage_windows] == [2.0, 8.0]

    cycles_src = {"heater.tent": 3}
    events_src = {"botrytis_mold_ceiling": 2}
    summary = SimulationSummary(
        steps=10,
        simulated_hours=1.0,
        min_temp_c=20.0,
        max_temp_c=25.0,
        min_rh_pct=40.0,
        max_rh_pct=55.0,
        mean_leaf_vpd_kpa=1.2,
        final_dli_mol_m2_d=12.0,
        final_stability_score=90.0,
        simultaneous_heat_and_cool_ticks=0,
        simultaneous_hum_and_dehum_ticks=0,
        status_counts={ControllerStatus.OPTIMAL.value: 10},
        evaluated_ticks=0,
        post_outage_ticks=0,
        appliance_on_cycles=cycles_src,
        safety_event_counts=events_src,
    )
    cycles_src["injected"] = 99
    events_src["injected"] = 99
    assert isinstance(summary.appliance_on_cycles, MappingProxyType)
    assert isinstance(summary.safety_event_counts, MappingProxyType)
    assert summary.appliance_on_cycles == {"heater.tent": 3}
    assert summary.safety_event_counts == {"botrytis_mold_ceiling": 2}
    assert summary.in_target_band_ratio == 0.0
    assert summary.post_outage_in_band_ratio == 0.0

    with pytest.raises(ValueError, match="Unknown scenario"):
        run_scenario("does_not_exist")


def test_dynamic_lung_ambient_fault_overrides_and_band_helpers() -> None:
    """Dynamic Lung-Room, fault override, startup grace, and target-band helpers handle edges."""
    profile_cfg = SimulationConfig(
        lung_temp_c=20.0,
        lung_rh_pct=50.0,
        lung_room_profile=LungRoomProfile(
            diurnal_temp_amplitude_c=3.0,
            diurnal_rh_amplitude_pct=5.0,
            peak_hour=9.0,
            events=(
                LungRoomEvent(start_hour=8.0, end_hour=10.0, temp_delta_c=4.0, rh_delta_pct=-3.0),
            ),
        ),
    )
    peak_temp, peak_rh = _evaluate_dynamic_lung_ambient(profile_cfg, 9.0)
    assert peak_temp == pytest.approx(27.0)
    assert peak_rh == pytest.approx(42.0)
    trough_temp, trough_rh = _evaluate_dynamic_lung_ambient(profile_cfg, 21.0)
    assert trough_temp == pytest.approx(17.0)
    assert trough_rh == pytest.approx(55.0)
    assert _integrate_lung_ah(10.0, baseline_lung_ah=14.0, dt_min=0.0) == 10.0
    assert _integrate_lung_ah(10.0, baseline_lung_ah=14.0, dt_min=1.0) == pytest.approx(
        10.0 + (14.0 - 10.0) * 0.03
    )

    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    act_state: dict[str, ActuatorStateSnapshot] = {
        "light.led": ActuatorStateSnapshot("light.led", ActuatorRole.GROW_LIGHT, False, 0.0),
        "fan.exhaust": ActuatorStateSnapshot("fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 50.0),
        "heater.tent": ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False),
        "dehum.tent": ActuatorStateSnapshot("dehum.tent", ActuatorRole.DEHUMIDIFIER, True),
    }
    _apply_fault_overrides(
        act_state,
        {
            "light.led": ActuatorFault("light.led", "stuck_on", stuck_level_pct=60.0),
            "fan.exhaust": ActuatorFault("fan.exhaust", "stuck_off"),
            "heater.tent": ActuatorFault("heater.tent", "stuck_on"),
            "dehum.tent": ActuatorFault("dehum.tent", "unavailable"),
            "missing.entity": ActuatorFault("missing.entity", "unavailable"),
        },
        now=now,
    )
    assert act_state["light.led"].is_on is True
    assert act_state["light.led"].level_pct == 60.0
    assert act_state["light.led"].power_w == pytest.approx(180.0)
    assert act_state["fan.exhaust"].is_on is False
    assert act_state["fan.exhaust"].level_pct == 0.0
    assert act_state["heater.tent"].is_on is True
    assert act_state["heater.tent"].level_pct is None
    assert act_state["dehum.tent"].is_on is False
    assert act_state["dehum.tent"].level_pct is None
    assert act_state["dehum.tent"].last_changed_at is None

    windows = (HaOutageWindow(start_hour=2.0, end_hour=3.0, startup_grace_seconds=90.0),)
    assert _in_post_outage_startup_grace(windows, 3.0) is True
    assert _in_post_outage_startup_grace(windows, 3.0 + 100.0 / 3600.0) is False

    # Target-band classifier handles missing metrics, emergency status, RH-only, and VPD-free nights.
    drying_targets = resolve_effective_targets(GrowthPhase.DRYING)
    base_res = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="optimal",
        active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now + timedelta(minutes=1),
        counters=PersistentCounters(),
        growbox_metrics=None,
        is_lights_on=False,
    )
    assert _is_in_target_band(base_res, drying_targets) is False
    hot_metrics = PsychrometricMetrics(
        air_temp_c=19.0,
        relative_humidity_pct=58.0,
        leaf_temp_c=19.0,
        saturation_vapor_pressure_air_kpa=2.2,
        actual_vapor_pressure_kpa=1.3,
        air_vpd_kpa=0.9,
        leaf_vpd_kpa=0.9,
        dew_point_c=10.5,
        air_dew_point_spread_c=8.5,
        leaf_dew_point_spread_c=8.5,
        absolute_humidity_g_m3=9.5,
        condensation_risk=False,
    )
    assert (
        _is_in_target_band(
            TickResult(
                status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
                reason_key="emergency",
                active_priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                commands=(),
                safety_events=(),
                next_wakeup_utc=now + timedelta(minutes=1),
                counters=PersistentCounters(),
                growbox_metrics=hot_metrics,
                is_lights_on=False,
            ),
            drying_targets,
        )
        is False
    )
    assert (
        _is_in_target_band(
            TickResult(
                status=ControllerStatus.OPTIMAL,
                reason_key="optimal",
                active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                commands=(),
                safety_events=(),
                next_wakeup_utc=now + timedelta(minutes=1),
                counters=PersistentCounters(),
                growbox_metrics=hot_metrics,
                is_lights_on=False,
            ),
            drying_targets,
        )
        is True
    )
    curing_targets = resolve_effective_targets(GrowthPhase.CURING)
    assert (
        _is_in_target_band(
            TickResult(
                status=ControllerStatus.OPTIMAL,
                reason_key="optimal",
                active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
                commands=(),
                safety_events=(),
                next_wakeup_utc=now + timedelta(minutes=1),
                counters=PersistentCounters(),
                growbox_metrics=hot_metrics,
                is_lights_on=False,
            ),
            curing_targets,
        )
        is True
    )


def test_simulator_catches_synthetic_dark_period_light_violation_and_cli_flags(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Synthetic controller dark-period light-on command is flagged by simulator and CLI."""

    def _violating_tick(snap: TickSnapshot) -> TickResult:
        return TickResult(
            status=ControllerStatus.OPTIMAL,
            reason_key="synthetic_dark_violation",
            active_priority=PriorityTier.P3_AGRONOMIC_TARGET,
            commands=(
                ActuatorCommand("light.led", ActuatorRole.GROW_LIGHT, True, level_pct=100.0),
            ),
            safety_events=(),
            next_wakeup_utc=snap.now_utc + timedelta(minutes=1),
            counters=snap.counters,
            is_lights_on=False,
        )

    monkeypatch.setattr(simulate_climate, "evaluate_tick", _violating_tick)
    summary = run_simulation(phase=GrowthPhase.LATE_FLOWER, hours=1, step_seconds=3600)
    assert summary.dark_period_light_violations == 1

    monkeypatch.undo()
    monkeypatch.setattr(simulate_climate, "run_scenario", lambda _name: summary)
    rc = main(["--scenario", "baseline_late_flower"])
    captured = capsys.readouterr()
    assert rc == 1
    assert "ERROR: flowering dark-period light violation detected (ticks=1)" in captured.out

    # --all-scenarios executes every registered scenario cleanly.
    ok_summary = SimulationSummary(
        steps=10,
        simulated_hours=1.0,
        min_temp_c=20.0,
        max_temp_c=24.0,
        min_rh_pct=44.0,
        max_rh_pct=50.0,
        mean_leaf_vpd_kpa=1.3,
        final_dli_mol_m2_d=25.0,
        final_stability_score=95.0,
        simultaneous_heat_and_cool_ticks=0,
        simultaneous_hum_and_dehum_ticks=0,
        status_counts={ControllerStatus.OPTIMAL.value: 10},
    )
    called_scenarios: list[str] = []

    def _record_scenario(name: str) -> SimulationSummary:
        called_scenarios.append(name)
        return ok_summary

    monkeypatch.setattr(simulate_climate, "run_scenario", _record_scenario)
    assert main(["--all-scenarios"]) == 0
    assert called_scenarios == list(SCENARIOS)


def test_mid_run_phase_transition_supports_lights_on_time_override() -> None:
    """Mid-run phase transition updates both targets and optional lights-on schedule."""
    summary = run_simulation(
        phase=GrowthPhase.LATE_VEG,
        hours=6,
        step_seconds=300,
        lights_on_time=time(6, 0),
        phase_transitions=(
            PhaseTransition(
                at_hour=2.0,
                phase=GrowthPhase.EARLY_FLOWER,
                lights_on_time=time(10, 0),
            ),
        ),
    )
    assert summary.steps == 72
    assert summary.dark_period_light_violations == 0
    assert summary.simultaneous_heat_and_cool_ticks == 0
    assert summary.simultaneous_hum_and_dehum_ticks == 0


@cache
def _cached_scenario(name: str) -> SimulationSummary:
    """Run each deterministic regression scenario once per worker process."""
    return run_scenario(name)


@pytest.mark.parametrize("scenario_name", tuple(SCENARIOS))
def test_named_scenario_universal_safety_and_stability_invariants(scenario_name: str) -> None:
    """Every registered closed-loop scenario obeys mutual exclusion, dark guard, and anti-chatter."""
    summary = _cached_scenario(scenario_name)

    assert summary.steps > 0
    assert summary.evaluated_ticks + summary.outage_ticks == summary.steps
    assert sum(summary.status_counts.values()) == summary.evaluated_ticks
    assert summary.simultaneous_heat_and_cool_ticks == 0
    assert summary.simultaneous_hum_and_dehum_ticks == 0
    # Strict zero flowering dark-period light violations across every scenario.
    assert summary.dark_period_light_violations == 0
    # Cycle guards prevent rapid appliance chattering across all operating regimes.
    assert summary.max_appliance_cycles_per_hour <= 12.0
    assert 5.0 <= summary.min_temp_c <= summary.max_temp_c <= 50.0
    assert 1.0 <= summary.min_rh_pct <= summary.max_rh_pct <= 100.0


def test_scenario_regression_baseline_and_mid_run_phase_flip() -> None:
    """Baseline Late Flower and Late Veg -> Early Flower flip hold tight band with low cycling."""
    baseline = _cached_scenario("baseline_late_flower")
    assert baseline.in_target_band_ratio >= 0.80
    assert baseline.final_stability_score >= 90.0
    assert baseline.max_appliance_cycles_per_hour <= 8.0
    assert baseline.dark_period_light_violations == 0

    flip = _cached_scenario("veg_to_flower_flip")
    assert flip.in_target_band_ratio >= 0.85
    assert flip.max_appliance_cycles_per_hour <= 8.0
    assert flip.dark_period_light_violations == 0
    assert 19.0 <= flip.final_temp_c <= 26.0
    assert 40.0 <= flip.final_rh_pct <= 58.0


def test_scenario_regression_dynamic_lung_room_heatwave_and_cold_night() -> None:
    """Dynamic Lung-Room heat-wave and cold-night profiles ride through safely without conflicts."""
    heatwave = _cached_scenario("summer_heatwave_lung_room")
    assert heatwave.lung_cool_request_ticks > 0
    assert heatwave.lung_ac_transitions > 0
    assert heatwave.in_target_band_ratio >= 0.60
    assert heatwave.max_appliance_cycles_per_hour <= 8.0
    assert heatwave.dark_period_light_violations == 0

    cold_night = _cached_scenario("cold_night_drop")
    assert cold_night.appliance_on_cycles.get("heater.tent", 0) > 0
    assert cold_night.in_target_band_ratio >= 0.60
    assert cold_night.max_appliance_cycles_per_hour <= 8.0
    assert cold_night.dark_period_light_violations == 0


def test_scenario_regression_actuator_faults_escalation_and_capacity_saturation() -> None:
    """Stuck-on faults, unavailable actuators, and undersized gear escalate P0/P1 and recover."""
    heater_stuck = _cached_scenario("stuck_on_heater_thermal_shutoff")
    assert heater_stuck.safety_event_counts.get("high_temperature_dimming", 0) > 0
    assert heater_stuck.safety_event_counts.get("critical_over_temperature", 0) > 0
    assert heater_stuck.status_counts.get(ControllerStatus.EMERGENCY_THERMAL_CUTOFF.value, 0) > 0
    assert heater_stuck.max_temp_c <= 45.0
    assert heater_stuck.final_temp_c <= 27.0

    hum_stuck = _cached_scenario("stuck_on_humidifier_mold_guard")
    assert hum_stuck.safety_event_counts.get("botrytis_mold_ceiling", 0) > 0
    assert hum_stuck.max_exhaust_pct >= 90.0
    assert hum_stuck.final_rh_pct <= 52.0

    unavail = _cached_scenario("unavailable_exhaust_and_dehum_degradation")
    assert unavail.in_target_band_ratio >= 0.55
    assert unavail.final_temp_c <= 25.0
    assert unavail.final_rh_pct <= 52.0
    assert unavail.max_appliance_cycles_per_hour <= 6.0

    undersized = _cached_scenario("undersized_exhaust_and_dehum_saturation")
    assert undersized.at_capacity_ticks > 0
    assert undersized.action_hint_ticks > 0
    assert bool(undersized.final_role_load)

    sensor_outage = _cached_scenario("sensor_outage_failsafe")
    assert sensor_outage.safety_event_counts.get("canopy_temp_sensor_missing", 0) > 0
    assert sensor_outage.in_target_band_ratio >= 0.55
    assert 23.0 <= sensor_outage.final_temp_c <= 26.0


def test_scenario_regression_ha_downtime_restart_recovery() -> None:
    """Mid-run HA downtime across lights-off and daytime heat-rise recovers cleanly into band."""
    dark_recovery = _cached_scenario("ha_outage_lights_off_recovery")
    assert dark_recovery.outage_ticks == 60
    assert dark_recovery.startup_grace_ticks >= 1
    assert dark_recovery.safety_event_counts.get("flowering_dark_period_light_on", 0) >= 1
    assert dark_recovery.dark_period_light_violations == 0
    assert dark_recovery.post_outage_in_band_ratio >= 0.90
    assert 17.5 <= dark_recovery.final_temp_c <= 21.0

    heat_recovery = _cached_scenario("ha_outage_daytime_heat_recovery")
    assert heat_recovery.outage_ticks == 60
    assert heat_recovery.startup_grace_ticks >= 1
    assert heat_recovery.max_temp_c > 25.0
    assert heat_recovery.post_outage_in_band_ratio >= 0.85
    assert 23.0 <= heat_recovery.final_temp_c <= 26.0


def test_scenario_regression_sensor_plausibility_guards() -> None:
    """Closed-loop sensor plausibility scenarios verify saturation, fallback, flatline, jump, and dome."""
    sat_guard = _cached_scenario("saturated_rh_sensor_guard")
    assert sat_guard.plausibility_fault_counts.get("saturated_rh", 0) >= 150
    assert sat_guard.rh_implausible_ticks >= 150
    assert sat_guard.dehum_paused_implausible_ticks >= 150
    assert sat_guard.safety_event_counts.get("sensor_implausible", 0) >= 150
    assert sat_guard.min_rh_pct >= 35.0
    assert 19.0 <= sat_guard.final_temp_c <= 26.0

    multi_fallback = _cached_scenario("saturated_rh_multi_probe_fallback")
    assert multi_fallback.plausibility_fault_counts.get("saturated_rh", 0) >= 150
    assert multi_fallback.rh_implausible_ticks == 0
    assert multi_fallback.dehum_paused_implausible_ticks == 0
    assert multi_fallback.in_target_band_ratio >= 0.50

    flatline = _cached_scenario("flatline_sensor_guard")
    assert flatline.plausibility_fault_counts.get("flatline", 0) >= 50
    assert flatline.safety_event_counts.get("canopy_temp_sensor_missing", 0) >= 50
    assert 19.0 <= flatline.final_temp_c <= 26.0

    jump_safe = _cached_scenario("implausible_jump_door_safe")
    # 4 rejected ticks on the +8 °C step before bounded 5-min plateau re-baseline,
    # plus 4 rejected ticks on the -8 °C return step (no permanent lockout).
    assert jump_safe.plausibility_fault_counts.get("implausible_jump", 0) == 8
    assert jump_safe.dark_period_light_violations == 0

    dome_safe = _cached_scenario("propagation_dome_high_rh_safe")
    assert dome_safe.plausibility_fault_counts.get("saturated_rh", 0) == 0
    assert dome_safe.rh_implausible_ticks == 0
    assert dome_safe.dehum_paused_implausible_ticks == 0

    prop_safe = _cached_scenario("propagation_clone_rooting_safe")
    assert prop_safe.plausibility_fault_counts.get("saturated_rh", 0) == 0
    assert prop_safe.rh_implausible_ticks == 0
    assert prop_safe.dehum_paused_implausible_ticks == 0
    assert prop_safe.final_stability_score >= 90.0
    assert prop_safe.simultaneous_heat_and_cool_ticks == 0
    assert prop_safe.simultaneous_hum_and_dehum_ticks == 0

    # Domed Propagation at 84.5% RH lights-on: zero false condensation_risk / mold_guard_purge.
    domed_845 = _cached_scenario("propagation_domed_high_rh_no_false_condensation")
    assert domed_845.plausibility_fault_counts.get("saturated_rh", 0) == 0
    assert domed_845.plausibility_fault_counts.get("flatline", 0) == 0
    assert domed_845.max_exhaust_pct < 60.0
    assert domed_845.dehum_on_ticks == 0
    assert domed_845.safety_event_counts == {}
    assert domed_845.final_stability_score >= 90.0

    # Undomed carbon-filter-capped Propagation stabilizes smoothly without P3 <-> P1 chattering.
    undomed_cap = _cached_scenario("propagation_undomed_akf_capped_stable")
    assert undomed_cap.simultaneous_hum_and_dehum_ticks == 0
    assert undomed_cap.simultaneous_heat_and_cool_ticks == 0
    assert undomed_cap.max_rh_pct <= 68.0
    assert undomed_cap.max_exhaust_pct < 60.0
    assert undomed_cap.appliance_on_cycles.get("dehum.tent", 0) <= 6
    assert undomed_cap.final_stability_score >= 95.0
    assert undomed_cap.in_target_band_ratio >= 0.90

    # Manual mode with propagation_dome_used=True forwards dome relaxation cleanly.
    manual_dome_summary = run_simulation_config(
        SimulationConfig(
            phase=GrowthPhase.PROPAGATION,
            operating_mode=OperatingMode.MANUAL,
            manual_target_mode=ManualTargetMode.TEMP_RH,
            manual_target_temp_c=25.0,
            manual_target_rh_pct=78.0,
            propagation_dome_used=True,
            hours=2,
            step_seconds=120,
            lung_temp_c=23.0,
            lung_rh_pct=60.0,
        )
    )
    assert manual_dome_summary.simultaneous_hum_and_dehum_ticks == 0
    assert manual_dome_summary.max_rh_pct > 68.0

    # Early Veg with +3.5% RH lower/controller probe spread and 10-stepped exhaust:
    # zero P1 mold-guard bang-bang spikes, smooth max exhaust well below 80%, high stability.
    spread_stepped = _cached_scenario("early_veg_dark_sensor_spread_stepped_exhaust")
    assert spread_stepped.simultaneous_heat_and_cool_ticks == 0
    assert spread_stepped.simultaneous_hum_and_dehum_ticks == 0
    assert spread_stepped.safety_event_counts == {}
    assert spread_stepped.max_exhaust_pct <= 50.0
    assert spread_stepped.max_rh_pct <= 66.0
    assert spread_stepped.final_stability_score >= 92.0
    assert spread_stepped.in_target_band_ratio >= 0.90
    assert spread_stepped.exhaust_step_changes > 0


def test_sensor_fault_and_door_open_window_validation() -> None:
    """SensorFault and DoorOpenWindow reject invalid bounds, metrics, and fault kinds."""
    with pytest.raises(ValueError, match="sensor_id must be a non-empty string"):
        SensorFault(sensor_id="   ", metric="rh", kind="saturated_rh")
    with pytest.raises(ValueError, match="metric must be one of"):
        SensorFault(sensor_id="sensor.h", metric="vpd", kind="saturated_rh")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="kind must be one of"):
        SensorFault(
            sensor_id="sensor.h",
            metric="rh",
            kind=cast(SensorFaultKind, "bogus"),
        )
    with pytest.raises(ValueError, match="start_hour .* must be <= end_hour"):
        SensorFault(
            sensor_id="sensor.h",
            metric="rh",
            kind="flatline",
            start_hour=2.0,
            end_hour=1.0,
        )
    with pytest.raises(ValueError, match="ramp_minutes must be >= 0.0"):
        SensorFault(
            sensor_id="sensor.h",
            metric="rh",
            kind="saturated_rh",
            ramp_minutes=-1.0,
        )
    with pytest.raises(ValueError, match="start_hour .* must be < end_hour"):
        DoorOpenWindow(start_hour=1.0, end_hour=1.0)
    with pytest.raises(ValueError, match="force_tent_rh_pct must be <="):
        SimulationConfig(force_tent_rh_pct=150.0)
    with pytest.raises(ValueError, match="min_exhaust_pct .* must be <= max_exhaust_pct"):
        SimulationConfig(min_exhaust_pct=70.0, max_exhaust_pct=50.0)
    with pytest.raises(ValueError, match="lower_rh_offset_pct must be <="):
        SimulationConfig(lower_rh_offset_pct=60.0)
    with pytest.raises(ValueError, match="exhaust_step_pct must be >="):
        SimulationConfig(exhaust_step_pct=0.5)


def test_quantize_exhaust_level_pct_hysteresis_and_bypasses() -> None:
    """Simulator exhaust quantization matches Schmitt hysteresis and P1/endpoint bypasses."""
    p3_16 = ActuatorCommand(
        "fan.exhaust",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=16.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    p3_18 = ActuatorCommand(
        "fan.exhaust",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=18.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )
    p1_16 = ActuatorCommand(
        "fan.exhaust",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=16.0,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
    )
    p3_off = ActuatorCommand("fan.exhaust", ActuatorRole.EXHAUST_FAN, False, level_pct=0.0)
    p3_low_snap = ActuatorCommand(
        "fan.exhaust",
        ActuatorRole.EXHAUST_FAN,
        True,
        level_pct=1.5,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
    )

    assert simulate_climate._quantize_exhaust_level_pct(10.0, p3_16, step_pct=None) == 16.0
    assert simulate_climate._quantize_exhaust_level_pct(10.0, p3_off, step_pct=10.0) == 0.0
    # Holds Step 1 (10%) inside ±7% Schmitt band for P3, moves at 18%, and bypasses on P1.
    assert simulate_climate._quantize_exhaust_level_pct(10.0, p3_16, step_pct=10.0) == 10.0
    assert simulate_climate._quantize_exhaust_level_pct(10.0, p3_18, step_pct=10.0) == 20.0
    assert simulate_climate._quantize_exhaust_level_pct(10.0, p1_16, step_pct=10.0) == 20.0
    # Active ON low-endpoint snap floors at 1 step (10.0%), never 0.0% OFF airflow.
    assert simulate_climate._quantize_exhaust_level_pct(20.0, p3_low_snap, step_pct=10.0) == 10.0
