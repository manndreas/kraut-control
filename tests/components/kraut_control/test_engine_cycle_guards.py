"""Unit tests for pure cycle-guard and opposing-appliance mutual-exclusion primitives."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

from custom_components.kraut_control.engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    LungRoomDemand,
    OperatingMode,
    PriorityTier,
    SharedLungRoomTargets,
    arbitrate_lung_room,
)
from custom_components.kraut_control.engine.cycle_guards import (
    REASON_MIN_OFF_CYCLE_GUARD,
    REASON_MIN_ON_CYCLE_GUARD,
    REASON_MUTUAL_EXCLUSION_GUARD,
    MutuallyExclusiveSpec,
    apply_cycle_guard,
    compute_mutually_exclusive_pair,
    guard_opposing_room_commands,
    guard_shared_climate_command,
    guarded_appliance_command,
    guarded_binary_command,
    opposing_blocks_start,
)

from ._helpers import make_tick


def test_apply_cycle_guard_cold_start_boundaries_and_safety_bypasses() -> None:
    """Verify cold-start pass-through, exact boundaries, P0/P1 bypass, and P2-P4 enforcement."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=30)
    exact_boundary = now - timedelta(seconds=180)

    off_cmd = ActuatorCommand(
        "switch.heater",
        ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    on_cmd = ActuatorCommand(
        "switch.heater",
        ActuatorRole.HEATER,
        turn_on=True,
        level_pct=24.0,
        preset_mode="heat",
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="heating",
    )
    running = ActuatorStateSnapshot(
        "switch.heater", ActuatorRole.HEATER, is_on=True, level_pct=23.5, last_changed_at=recent
    )
    stopped = ActuatorStateSnapshot(
        "switch.heater", ActuatorRole.HEATER, is_on=False, last_changed_at=recent
    )

    # Cold-start missing state / timestamp / now_utc never blocks.
    assert (
        apply_cycle_guard(off_cmd, state=None, now_utc=now, min_on_s=180.0, min_off_s=180.0)
        is off_cmd
    )
    assert (
        apply_cycle_guard(off_cmd, state=running, now_utc=None, min_on_s=180.0, min_off_s=180.0)
        is off_cmd
    )
    cold_on = ActuatorStateSnapshot(
        "switch.heater", ActuatorRole.HEATER, is_on=True, last_changed_at=None
    )
    assert (
        apply_cycle_guard(off_cmd, state=cold_on, now_utc=now, min_on_s=180.0, min_off_s=180.0)
        is off_cmd
    )

    # Same-direction command passes through without creating false guard hits.
    assert (
        apply_cycle_guard(on_cmd, state=running, now_utc=now, min_on_s=180.0, min_off_s=180.0)
        is on_cmd
    )
    assert (
        apply_cycle_guard(off_cmd, state=stopped, now_utc=now, min_on_s=180.0, min_off_s=180.0)
        is off_cmd
    )

    # Active min-on and min-off enforcement on P2-P4 commands.
    held_on = apply_cycle_guard(
        off_cmd,
        state=running,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        fallback_level_pct=23.5,
    )
    assert held_on.turn_on is True
    assert held_on.level_pct == 23.5
    assert held_on.reason_key == REASON_MIN_ON_CYCLE_GUARD
    assert off_cmd.turn_on is False  # Input command remains immutable.

    held_off = apply_cycle_guard(
        on_cmd,
        state=stopped,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
    )
    assert held_off.turn_on is False
    assert held_off.level_pct is None
    assert held_off.preset_mode is None
    assert held_off.reason_key == REASON_MIN_OFF_CYCLE_GUARD

    # Guard expires cleanly at exact boundary (elapsed == min_on_s / min_off_s).
    at_on_edge = ActuatorStateSnapshot(
        "switch.heater", ActuatorRole.HEATER, is_on=True, last_changed_at=exact_boundary
    )
    at_off_edge = ActuatorStateSnapshot(
        "switch.heater", ActuatorRole.HEATER, is_on=False, last_changed_at=exact_boundary
    )
    assert (
        apply_cycle_guard(off_cmd, state=at_on_edge, now_utc=now, min_on_s=180.0, min_off_s=180.0)
        is off_cmd
    )
    assert (
        apply_cycle_guard(on_cmd, state=at_off_edge, now_utc=now, min_on_s=180.0, min_off_s=180.0)
        is on_cmd
    )

    # P0 and P1 safety commands always bypass both min-on and min-off guards.
    for tier in (PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, PriorityTier.P1_CROP_AND_MOLD_GUARD):
        emerg_off = ActuatorCommand(
            "switch.heater", ActuatorRole.HEATER, turn_on=False, priority=tier, reason_key="cutoff"
        )
        emerg_on = ActuatorCommand(
            "switch.cooler", ActuatorRole.COOLER, turn_on=True, priority=tier, reason_key="purge"
        )
        assert (
            apply_cycle_guard(
                emerg_off, state=running, now_utc=now, min_on_s=180.0, min_off_s=180.0
            )
            is emerg_off
        )
        assert (
            apply_cycle_guard(emerg_on, state=stopped, now_utc=now, min_on_s=180.0, min_off_s=180.0)
            is emerg_on
        )


def test_apply_cycle_guard_clock_step_timezones_and_non_finite_inputs() -> None:
    """Verify backward clock steps, naive/aware datetimes, and non-finite durations/levels."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    future_change = now + timedelta(hours=1)
    running_future = ActuatorStateSnapshot(
        "switch.heater", ActuatorRole.HEATER, is_on=True, last_changed_at=future_change
    )
    stopped_future = ActuatorStateSnapshot(
        "switch.heater", ActuatorRole.HEATER, is_on=False, last_changed_at=future_change
    )
    off_cmd = ActuatorCommand(
        "switch.heater", ActuatorRole.HEATER, turn_on=False, reason_key="idle"
    )
    on_cmd = ActuatorCommand(
        "switch.heater", ActuatorRole.HEATER, turn_on=True, level_pct=24.0, reason_key="heating"
    )

    # Backward clock step (NTP jump) fails open instead of latching ON/OFF for hours.
    assert (
        apply_cycle_guard(
            off_cmd, state=running_future, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is off_cmd
    )
    assert (
        apply_cycle_guard(
            on_cmd, state=stopped_future, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is on_cmd
    )

    # Naive vs aware and non-UTC offsets compute identical elapsed time without TypeError.
    naive_recent = datetime(2026, 6, 15, 11, 59, 0)
    naive_now = datetime(2026, 6, 15, 12, 0, 0)
    cest_recent = datetime(2026, 6, 15, 13, 59, 0, tzinfo=timezone(timedelta(hours=2)))
    for ts_now, ts_changed in (
        (now, naive_recent),
        (naive_now, now - timedelta(seconds=60)),
        (now, cest_recent),
    ):
        snap = ActuatorStateSnapshot(
            "switch.heater", ActuatorRole.HEATER, is_on=True, last_changed_at=ts_changed
        )
        res = apply_cycle_guard(
            off_cmd, state=snap, now_utc=ts_now, min_on_s=180.0, min_off_s=180.0
        )
        assert res.turn_on is True
        assert res.reason_key == REASON_MIN_ON_CYCLE_GUARD

    # Zero, negative, NaN, and +/-inf durations safely disable guarding (never trap forever).
    recent_on = ActuatorStateSnapshot(
        "switch.heater",
        ActuatorRole.HEATER,
        is_on=True,
        last_changed_at=now - timedelta(seconds=10),
    )
    recent_off = ActuatorStateSnapshot(
        "switch.heater",
        ActuatorRole.HEATER,
        is_on=False,
        last_changed_at=now - timedelta(seconds=10),
    )
    for bad_duration in (0.0, -30.0, float("nan"), float("inf"), float("-inf")):
        assert (
            apply_cycle_guard(
                off_cmd, state=recent_on, now_utc=now, min_on_s=bad_duration, min_off_s=180.0
            )
            is off_cmd
        )
        assert (
            apply_cycle_guard(
                on_cmd, state=recent_off, now_utc=now, min_on_s=180.0, min_off_s=bad_duration
            )
            is on_cmd
        )

    # Finite command level takes precedence over fallback; non-finite levels never leak NaN/inf.
    finite_off_cmd = ActuatorCommand(
        "switch.heater", ActuatorRole.HEATER, turn_on=False, level_pct=24.0, reason_key="idle"
    )
    res_cmd_level = apply_cycle_guard(
        finite_off_cmd,
        state=recent_on,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        fallback_level_pct=21.5,
    )
    assert res_cmd_level.level_pct == 24.0

    nan_off_cmd = ActuatorCommand(
        "switch.heater",
        ActuatorRole.HEATER,
        turn_on=False,
        level_pct=float("nan"),
        reason_key="idle",
    )
    res_fallback = apply_cycle_guard(
        nan_off_cmd,
        state=recent_on,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        fallback_level_pct=21.5,
    )
    assert res_fallback.level_pct == 21.5
    res_both_nan = apply_cycle_guard(
        nan_off_cmd,
        state=recent_on,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        fallback_level_pct=float("inf"),
    )
    assert res_both_nan.level_pct is None


def test_guarded_binary_and_appliance_commands_preserve_p0_p1_cutoff_priority() -> None:
    """Verify level fallback/sanitization and P0/P1 priority retention on empty-tank shutoffs."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=30)
    smart_hum = ActuatorStateSnapshot(
        "humidifier.tent",
        ActuatorRole.HUMIDIFIER,
        is_on=True,
        level_pct=58.0,
        last_changed_at=recent,
    )

    # When target_level is omitted (e.g. tending pause), min-on preserves current finite setpoint.
    tending_hold = guarded_binary_command(
        smart_hum,
        desired_on=False,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        reason_key="paused_tending",
    )
    assert tending_hold.turn_on is True
    assert tending_hold.level_pct == 58.0
    assert tending_hold.reason_key == REASON_MIN_ON_CYCLE_GUARD

    # Non-finite target_level is sanitized to None on desired_on=True.
    sanitized_on = guarded_binary_command(
        ActuatorStateSnapshot(
            "humidifier.tent", ActuatorRole.HUMIDIFIER, is_on=False, last_changed_at=None
        ),
        desired_on=True,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="vpd_humidifying",
        target_level=float("nan"),
    )
    assert sanitized_on.turn_on is True
    assert sanitized_on.level_pct is None

    # Empty-tank fault emits P2 when desired_on=True (even for P1 demand), yet preserves
    # P0/P1 emergency cutoff priority when desired_on=False.
    empty_p3_on = guarded_appliance_command(
        smart_hum,
        desired_on=True,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="vpd_humidifying",
        target_level=55.0,
        empty_tank_ids=frozenset({"humidifier.tent"}),
        empty_tank_reason="humidifier_tank_empty_or_idle",
    )
    assert empty_p3_on.turn_on is False
    assert empty_p3_on.priority is PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD

    empty_p0_off = guarded_appliance_command(
        smart_hum,
        desired_on=False,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="idle",
        target_level=55.0,
        empty_tank_ids=frozenset({"humidifier.tent"}),
        empty_tank_reason="humidifier_tank_empty_or_idle",
    )
    assert empty_p0_off.turn_on is False
    assert empty_p0_off.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
    assert empty_p0_off.reason_key == "humidifier_tank_empty_or_idle"

    empty_p1_off = guarded_appliance_command(
        smart_hum,
        desired_on=False,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="idle",
        target_level=55.0,
        empty_tank_ids=frozenset({"humidifier.tent"}),
        empty_tank_reason="humidifier_tank_empty_or_idle",
    )
    assert empty_p1_off.turn_on is False
    assert empty_p1_off.priority is PriorityTier.P1_CROP_AND_MOLD_GUARD


def test_opposing_blocks_start_and_mutually_exclusive_pair_hold_edges() -> None:
    """Verify TZ-safe manual-hold blocking, excluded-ON blocking, and P1 bypass."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    naive_hold_future = datetime(2026, 6, 15, 12, 20, 0)
    old = now - timedelta(minutes=10)

    held_heater = ActuatorStateSnapshot(
        "heater.tent",
        ActuatorRole.HEATER,
        is_on=True,
        last_changed_at=old,
        manual_hold_until=naive_hold_future,
    )
    off_excl_heater = ActuatorStateSnapshot(
        "heater.tent", ActuatorRole.HEATER, is_on=False, excluded=True, last_changed_at=old
    )
    active_timed_excl_heater = ActuatorStateSnapshot(
        "heater.tent",
        ActuatorRole.HEATER,
        is_on=True,
        excluded=True,
        excluded_until=now + timedelta(minutes=10),
        last_changed_at=old,
    )
    expired_timed_excl_heater = ActuatorStateSnapshot(
        "heater.tent",
        ActuatorRole.HEATER,
        is_on=True,
        excluded=True,
        excluded_until=now - timedelta(seconds=1),
        last_changed_at=old,
    )
    idle_off_cmd = ActuatorCommand(
        "heater.tent", ActuatorRole.HEATER, turn_on=False, reason_key="idle"
    )

    assert (
        opposing_blocks_start(
            (active_timed_excl_heater,),
            (idle_off_cmd,),
            now=now,
            requester_prio=PriorityTier.P3_AGRONOMIC_TARGET,
        )
        is True
    )
    assert (
        opposing_blocks_start(
            (expired_timed_excl_heater,),
            (idle_off_cmd,),
            now=now,
            requester_prio=PriorityTier.P3_AGRONOMIC_TARGET,
        )
        is False
    )

    assert (
        opposing_blocks_start(
            (held_heater,),
            (idle_off_cmd,),
            now=now,
            requester_prio=PriorityTier.P3_AGRONOMIC_TARGET,
        )
        is True
    )
    assert (
        opposing_blocks_start(
            (held_heater,),
            (idle_off_cmd,),
            now=now,
            requester_prio=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        )
        is False
    )
    assert (
        opposing_blocks_start(
            (off_excl_heater,),
            (idle_off_cmd,),
            now=now,
            requester_prio=PriorityTier.P3_AGRONOMIC_TARGET,
        )
        is False
    )

    # Both sides idle preserves individual blocked reasons.
    snap = make_tick(
        now,
        actuators=(
            ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False, last_changed_at=old),
            ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False, last_changed_at=old),
        ),
    )
    prim, sec = compute_mutually_exclusive_pair(
        snap,
        MutuallyExclusiveSpec(
            primary_role=ActuatorRole.HEATER,
            secondary_role=ActuatorRole.COOLER,
            want_primary=False,
            want_secondary=False,
            primary_prio=PriorityTier.P3_AGRONOMIC_TARGET,
            secondary_prio=PriorityTier.P3_AGRONOMIC_TARGET,
            primary_active_reason="heating",
            secondary_active_reason="active_cooling",
            target_level=24.0,
            primary_blocked_reason="pre_dark_purge",
            secondary_blocked_reason="idle",
        ),
    )
    assert prim[0].reason_key == "pre_dark_purge"
    assert sec[0].reason_key == "idle"


def test_guard_opposing_room_commands_holds_exclusions_and_arbiter_parity() -> None:
    """Verify Lung-Room mutual exclusion against held/excluded opposing appliances and None cases."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    old = now - timedelta(minutes=10)
    cool_on = ActuatorCommand(
        "climate.room_ac",
        ActuatorRole.COOLER,
        turn_on=True,
        level_pct=20.0,
        preset_mode="cool",
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="arbiter_room_cool",
    )
    heat_off = ActuatorCommand(
        "climate.room_heat",
        ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )

    # Empty / single-command / missing-context shapes.
    assert (
        guard_opposing_room_commands(
            None, None, actuator_states=None, now_utc=None, min_on_s=180.0, min_off_s=180.0
        )
        == []
    )
    assert guard_opposing_room_commands(
        cool_on, None, actuator_states=None, now_utc=None, min_on_s=180.0, min_off_s=180.0
    ) == [cool_on]
    assert guard_opposing_room_commands(
        None, heat_off, actuator_states=None, now_utc=None, min_on_s=180.0, min_off_s=180.0
    ) == [heat_off]

    # Manually held running room heater blocks P3 room AC even after min-on has expired.
    held_states = {
        "climate.room_ac": ActuatorStateSnapshot(
            "climate.room_ac", ActuatorRole.COOLER, is_on=False, last_changed_at=old
        ),
        "climate.room_heat": ActuatorStateSnapshot(
            "climate.room_heat",
            ActuatorRole.HEATER,
            is_on=True,
            level_pct=22.0,
            last_changed_at=old,
            manual_hold_until=now + timedelta(minutes=15),
        ),
    }
    guarded_cool, guarded_heat = guard_opposing_room_commands(
        cool_on,
        heat_off,
        actuator_states=held_states,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
    )
    assert guarded_cool.turn_on is False
    assert guarded_cool.level_pct is None
    assert guarded_cool.preset_mode is None
    assert guarded_cool.reason_key == REASON_MUTUAL_EXCLUSION_GUARD
    assert guarded_heat.turn_on is False

    # Excluded running opposing appliance blocks P3 even when now_utc is None.
    excl_states = {
        "climate.room_heat": ActuatorStateSnapshot(
            "climate.room_heat", ActuatorRole.HEATER, is_on=True, excluded=True
        ),
    }
    blocked_no_clock = guard_opposing_room_commands(
        cool_on,
        heat_off,
        actuator_states=excl_states,
        now_utc=None,
        min_on_s=180.0,
        min_off_s=180.0,
    )
    assert blocked_no_clock[0].turn_on is False
    assert blocked_no_clock[0].reason_key == REASON_MUTUAL_EXCLUSION_GUARD

    # Excluded OFF opposing appliance or expired manual hold does NOT block P3 start.
    expired_states = {
        "climate.room_ac": ActuatorStateSnapshot(
            "climate.room_ac", ActuatorRole.COOLER, is_on=False, last_changed_at=old
        ),
        "climate.room_heat": ActuatorStateSnapshot(
            "climate.room_heat",
            ActuatorRole.HEATER,
            is_on=True,
            last_changed_at=old,
            manual_hold_until=now - timedelta(seconds=1),
        ),
    }
    allowed_cool, _ = guard_opposing_room_commands(
        cool_on,
        heat_off,
        actuator_states=expired_states,
        now_utc=now,
        min_on_s=180.0,
        min_off_s=180.0,
    )
    assert allowed_cool.turn_on is True

    # End-to-end arbiter parity: P3 room AC waits on held heater; P1 cooling emergency overrides.
    targets = SharedLungRoomTargets(cooler_id="climate.room_ac", heater_id="climate.room_heat")
    p3_demand = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        request_cool=True,
        target_room_temp_c=20.0,
    )
    arb_p3 = arbitrate_lung_room((p3_demand,), targets, actuator_states=held_states, now_utc=now)
    p3_by_id = {c.actuator_id: c for c in arb_p3.commands}
    assert p3_by_id["climate.room_ac"].turn_on is False
    assert p3_by_id["climate.room_ac"].reason_key == REASON_MUTUAL_EXCLUSION_GUARD

    p1_demand = LungRoomDemand(
        growbox_id="tent_1",
        operating_mode=OperatingMode.AUTOPILOT,
        phase=GrowthPhase.EARLY_VEG,
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        thermal_priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        request_cool=True,
        target_room_temp_c=19.0,
    )
    arb_p1 = arbitrate_lung_room((p1_demand,), targets, actuator_states=held_states, now_utc=now)
    p1_by_id = {c.actuator_id: c for c in arb_p1.commands}
    assert p1_by_id["climate.room_ac"].turn_on is True
    assert p1_by_id["climate.room_heat"].turn_on is False
    assert p1_by_id["climate.room_heat"].priority is PriorityTier.P1_CROP_AND_MOLD_GUARD


def test_guard_shared_climate_command_edge_cases_and_reversing_valve_protection() -> None:
    """Verify cold start, clock jump, implicit role reversal, mode case/dry, and P1 bypass."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    recent = now - timedelta(seconds=60)

    cool_cmd = ActuatorCommand(
        "climate.split",
        ActuatorRole.COOLER,
        turn_on=True,
        level_pct=20.0,
        preset_mode="cool",
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="arbiter_room_cool",
    )
    idle_cmd = ActuatorCommand(
        "climate.split",
        ActuatorRole.COOLER,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )

    # Cold-start: missing map, missing now_utc, unknown entity, or missing last_changed_at.
    assert (
        guard_shared_climate_command(
            cool_cmd, actuator_states=None, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is cool_cmd
    )
    assert (
        guard_shared_climate_command(
            cool_cmd, actuator_states={}, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is cool_cmd
    )
    cold_snap = {
        "climate.split": ActuatorStateSnapshot(
            "climate.split", ActuatorRole.COOLER, is_on=True, last_changed_at=None
        )
    }
    assert (
        guard_shared_climate_command(
            idle_cmd, actuator_states=cold_snap, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is idle_cmd
    )

    # Backward clock step fails open.
    future_snap = {
        "climate.split": ActuatorStateSnapshot(
            "climate.split",
            ActuatorRole.COOLER,
            is_on=True,
            level_pct=22.0,
            preset_mode="heat",
            last_changed_at=now + timedelta(minutes=30),
        )
    }
    assert (
        guard_shared_climate_command(
            cool_cmd, actuator_states=future_snap, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is cool_cmd
    )

    # Implicit role reversal (cmd.preset_mode=None, role=COOLER while running in heat) is guarded.
    heating_snap = {
        "climate.split": ActuatorStateSnapshot(
            "climate.split",
            ActuatorRole.HEATER,
            is_on=True,
            level_pct=float("nan"),
            preset_mode="HEAT",
            last_changed_at=recent,
        )
    }
    implicit_cool = ActuatorCommand(
        "climate.split",
        ActuatorRole.COOLER,
        turn_on=True,
        level_pct=20.0,
        preset_mode=None,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="arbiter_room_cool",
    )
    guarded_rev = guard_shared_climate_command(
        implicit_cool, actuator_states=heating_snap, now_utc=now, min_on_s=180.0, min_off_s=180.0
    )
    assert guarded_rev.turn_on is True
    assert guarded_rev.role is ActuatorRole.HEATER
    assert guarded_rev.preset_mode == "heat"
    assert guarded_rev.level_pct is None  # Non-finite snapshot level sanitized.
    assert guarded_rev.reason_key == REASON_MIN_ON_CYCLE_GUARD

    # Same-mode command (case-insensitive) passes through with updated setpoint.
    same_heat = ActuatorCommand(
        "climate.split",
        ActuatorRole.HEATER,
        turn_on=True,
        level_pct=23.0,
        preset_mode="heat",
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="arbiter_room_heat",
    )
    assert (
        guard_shared_climate_command(
            same_heat, actuator_states=heating_snap, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is same_heat
    )

    # Non-heat/cool active mode (e.g. dry) preserves its original role and mode during min-on.
    dry_snap = {
        "climate.split": ActuatorStateSnapshot(
            "climate.split",
            ActuatorRole.DEHUMIDIFIER,
            is_on=True,
            level_pct=None,
            preset_mode="dry",
            last_changed_at=recent,
        )
    }
    guarded_dry = guard_shared_climate_command(
        idle_cmd, actuator_states=dry_snap, now_utc=now, min_on_s=180.0, min_off_s=180.0
    )
    assert guarded_dry.turn_on is True
    assert guarded_dry.role is ActuatorRole.DEHUMIDIFIER
    assert guarded_dry.preset_mode == "dry"
    assert guarded_dry.reason_key == REASON_MIN_ON_CYCLE_GUARD

    # OFF -> OFF during min-off does not emit a false min_off_cycle_guard hit.
    off_snap = {
        "climate.split": ActuatorStateSnapshot(
            "climate.split", ActuatorRole.COOLER, is_on=False, last_changed_at=recent
        )
    }
    assert (
        guard_shared_climate_command(
            idle_cmd, actuator_states=off_snap, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is idle_cmd
    )

    # Non-finite min_on / min_off safely disables guarding; P1 always bypasses.
    for bad_duration in (0.0, -10.0, float("nan"), float("inf")):
        assert (
            guard_shared_climate_command(
                idle_cmd,
                actuator_states=heating_snap,
                now_utc=now,
                min_on_s=bad_duration,
                min_off_s=180.0,
            )
            is idle_cmd
        )
        assert (
            guard_shared_climate_command(
                cool_cmd,
                actuator_states=off_snap,
                now_utc=now,
                min_on_s=180.0,
                min_off_s=bad_duration,
            )
            is cool_cmd
        )

    p1_cool = ActuatorCommand(
        "climate.split",
        ActuatorRole.COOLER,
        turn_on=True,
        level_pct=19.0,
        preset_mode="cool",
        priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
        reason_key="arbiter_room_cool",
    )
    assert (
        guard_shared_climate_command(
            p1_cool, actuator_states=heating_snap, now_utc=now, min_on_s=180.0, min_off_s=180.0
        )
        is p1_cool
    )
