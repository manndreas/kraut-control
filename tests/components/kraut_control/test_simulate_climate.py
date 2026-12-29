"""Comprehensive tests for the closed-loop coupled climate simulator."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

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
    PriorityTier,
    SharedLungRoomTargets,
    TickResult,
    TickSnapshot,
    absolute_humidity_g_m3,
)
from custom_components.kraut_control.engine.models import ActionHint
from tools import simulate_climate
from tools.simulate_climate import (
    SimulationSummary,
    _apply_sim_commands,
    _rh_from_ah,
    _step_lung_room_ac,
    main,
    run_simulation,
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
    """Psychrometric inverse clamps to [1, 100]% and drops as temperature rises at constant AH."""
    assert _rh_from_ah(22.0, 0.0) == 1.0
    assert _rh_from_ah(22.0, -5.0) == 1.0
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
    assert assisted.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0) < (
        unassisted.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0)
    )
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
    # 1h outage at 120s steps produces at least 30 sensor-degraded out_of_range ticks.
    assert partial_outage.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0) >= 30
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
    assert full_outage.status_counts.get(ControllerStatus.OUT_OF_RANGE.value, 0) == 12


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

    # Restore real run_simulation to verify non-positive --hours propagates ValueError.
    monkeypatch.undo()
    with pytest.raises(ValueError, match="hours must be > 0"):
        main(["--hours", "0"])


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
