"""Unit tests for pure actuator power-plausibility and empty-tank fault checks."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, cast

import pytest

from custom_components.kraut_control.const import (
    DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
    DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
    DEFAULT_EMPTY_TANK_MIN_WATTS,
    DEFAULT_FAN_FAULT_MIN_WATTS,
    DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    PriorityTier,
    SafetyEvent,
    ZoneKind,
)
from custom_components.kraut_control.engine.power_faults import (
    _eligible_power_w,
    check_empty_tank_wattage,
    evaluate_actuator_power_faults,
)

_NOW = datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)
_SETTLED = _NOW - timedelta(seconds=120)


@pytest.mark.parametrize(
    ("zone", "role", "min_watts", "settle_s", "expected_code", "expected_msg"),
    [
        (
            ZoneKind.GROWBOX,
            ActuatorRole.EXHAUST_FAN,
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "exhaust_fan_failure",
            "exhaust_fan_zero_wattage_while_active",
        ),
        (
            ZoneKind.GROWBOX,
            ActuatorRole.CIRCULATION_FAN,
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "circulation_fan_failure",
            "circulation_fan_zero_wattage_while_active",
        ),
        (
            ZoneKind.GROWBOX,
            ActuatorRole.HEATER,
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "heater_no_power",
            "heater_zero_wattage_while_active",
        ),
        (
            ZoneKind.GROWBOX,
            ActuatorRole.COOLER,
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "cooler_no_power",
            "cooler_zero_wattage_while_active",
        ),
        (
            ZoneKind.LUNG_ROOM,
            ActuatorRole.ROOM_VENTILATION,
            DEFAULT_FAN_FAULT_MIN_WATTS,
            DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (
            ZoneKind.LUNG_ROOM,
            ActuatorRole.DEHUMIDIFIER,
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (
            ZoneKind.LUNG_ROOM,
            ActuatorRole.HUMIDIFIER,
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (
            ZoneKind.LUNG_ROOM,
            ActuatorRole.COOLER,
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
        (
            ZoneKind.LUNG_ROOM,
            ActuatorRole.HEATER,
            DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
            DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
            "lung_room_actuator_no_power",
            "lung_room_actuator_zero_wattage_while_active",
        ),
    ],
)
def test_actuator_power_fault_policy_thresholds_and_settle_boundaries(
    zone: ZoneKind,
    role: ActuatorRole,
    min_watts: float,
    settle_s: float,
    expected_code: str,
    expected_msg: str,
) -> None:
    """Every monitored (zone, role) respects its exact wattage floor and settle boundary."""
    cmd = ActuatorCommand("act.unit", role, turn_on=True, level_pct=50.0)

    # Just before settle completes: suppressed.
    settling = ActuatorStateSnapshot(
        "act.unit",
        role,
        is_on=True,
        power_w=0.0,
        last_changed_at=_NOW - timedelta(seconds=settle_s - 0.5),
    )
    assert evaluate_actuator_power_faults((settling,), (cmd,), _NOW, zone=zone) == ()

    # At exact settle boundary and below wattage floor: emits fault.
    faulted = ActuatorStateSnapshot(
        "act.unit",
        role,
        is_on=True,
        power_w=min_watts - 0.01,
        last_changed_at=_NOW - timedelta(seconds=settle_s),
    )
    events = evaluate_actuator_power_faults((faulted,), (cmd,), _NOW, zone=zone)
    assert events == (
        SafetyEvent(
            code=expected_code,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key=expected_msg,
            zone=zone,
            target_id="act.unit",
        ),
    )

    # At exact wattage floor: healthy (no fault).
    healthy = ActuatorStateSnapshot(
        "act.unit",
        role,
        is_on=True,
        power_w=min_watts,
        last_changed_at=_SETTLED,
    )
    assert evaluate_actuator_power_faults((healthy,), (cmd,), _NOW, zone=zone) == ()


def test_unmonitored_roles_and_empty_inputs_return_no_events() -> None:
    """Dedicated-guard roles, shading covers, outdoor zone, and empty commands emit nothing."""
    unmonitored_pairs = (
        (ZoneKind.GROWBOX, ActuatorRole.GROW_LIGHT),
        (ZoneKind.GROWBOX, ActuatorRole.HUMIDIFIER),
        (ZoneKind.GROWBOX, ActuatorRole.DEHUMIDIFIER),
        (ZoneKind.GROWBOX, ActuatorRole.IRRIGATION_VALVE),
        (ZoneKind.GROWBOX, ActuatorRole.SHADING_COVER),
        (ZoneKind.LUNG_ROOM, ActuatorRole.SHADING_COVER),
        (ZoneKind.OUTDOOR, ActuatorRole.EXHAUST_FAN),
    )
    for zone, role in unmonitored_pairs:
        act = ActuatorStateSnapshot(
            "act.x", role, is_on=True, power_w=0.0, last_changed_at=_SETTLED
        )
        cmd = ActuatorCommand("act.x", role, turn_on=True, level_pct=100.0)
        assert evaluate_actuator_power_faults((act,), (cmd,), _NOW, zone=zone) == ()

    fan = ActuatorStateSnapshot(
        "fan.exh", ActuatorRole.EXHAUST_FAN, is_on=True, power_w=0.0, last_changed_at=_SETTLED
    )
    fan_cmd = ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, turn_on=True, level_pct=40.0)
    assert evaluate_actuator_power_faults((fan,), (), _NOW) == ()
    assert evaluate_actuator_power_faults((), (fan_cmd,), _NOW) == ()

    # Unmatched snapshot alongside an active monitored command is ignored cleanly.
    other_fan = ActuatorStateSnapshot(
        "fan.other", ActuatorRole.EXHAUST_FAN, is_on=True, power_w=0.0, last_changed_at=_SETTLED
    )
    assert evaluate_actuator_power_faults((other_fan,), (fan_cmd,), _NOW) == ()


def test_invalid_negative_and_non_finite_wattage_and_settle_durations() -> None:
    """Reject negative/non-finite/bool power readings while keeping 0.0/-0.0 and safe settle bounds."""
    fan_cmd = ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, turn_on=True, level_pct=50.0)

    # Negative wattage (e.g. reversed CT clamp), NaN, +/-inf, None, and bool never falsely fault.
    for bad_watts in (None, -0.1, -120.0, math.nan, math.inf, -math.inf, cast(Any, False)):
        fan = ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=bad_watts,
            last_changed_at=_SETTLED,
        )
        assert evaluate_actuator_power_faults((fan,), (fan_cmd,), _NOW) == ()

        hum = ActuatorStateSnapshot(
            "switch.hum",
            ActuatorRole.HUMIDIFIER,
            is_on=True,
            power_w=bad_watts,
            last_changed_at=_SETTLED,
        )
        events: list[SafetyEvent] = []
        assert check_empty_tank_wattage((hum,), _NOW, events) == frozenset()
        assert events == []

    # 0.0 and -0.0 are valid zero-power readings and must still trip faults.
    for zero_watts in (0.0, -0.0):
        fan = ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=zero_watts,
            last_changed_at=_SETTLED,
        )
        assert len(evaluate_actuator_power_faults((fan,), (fan_cmd,), _NOW)) == 1

    # Zero, negative, and non-finite settle durations clamp to 0.0 (never permanently suppress).
    recent_fan = ActuatorStateSnapshot(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        is_on=True,
        power_w=0.0,
        last_changed_at=_NOW - timedelta(seconds=5),
    )
    for bad_settle in (0.0, -30.0, math.nan, math.inf, -math.inf):
        assert _eligible_power_w(recent_fan, _NOW, bad_settle) == 0.0

    # Missing last_changed_at is immediately eligible (fail-safe).
    unknown_change = ActuatorStateSnapshot(
        "fan.exh", ActuatorRole.EXHAUST_FAN, is_on=True, power_w=0.0, last_changed_at=None
    )
    assert len(evaluate_actuator_power_faults((unknown_change,), (fan_cmd,), _NOW)) == 1


def test_backward_clock_step_and_timezone_normalization() -> None:
    """Handle backward NTP steps without blinding watchdogs and mix naive/aware datetimes safely."""
    fan_cmd = ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, turn_on=True, level_pct=50.0)

    # Backward clock step (last_changed_at in future) must NOT suppress power-loss or empty-tank checks.
    future_change = _NOW + timedelta(hours=1)
    future_fan = ActuatorStateSnapshot(
        "fan.exh",
        ActuatorRole.EXHAUST_FAN,
        is_on=True,
        power_w=0.0,
        last_changed_at=future_change,
    )
    assert len(evaluate_actuator_power_faults((future_fan,), (fan_cmd,), _NOW)) == 1

    future_hum = ActuatorStateSnapshot(
        "switch.hum",
        ActuatorRole.HUMIDIFIER,
        is_on=True,
        power_w=0.2,
        last_changed_at=future_change,
    )
    tank_events: list[SafetyEvent] = []
    assert check_empty_tank_wattage((future_hum,), _NOW, tank_events) == frozenset({"switch.hum"})
    assert len(tank_events) == 1

    # Naive vs aware and non-UTC offsets compute identical settle intervals without TypeError.
    naive_now = datetime(2026, 6, 15, 12, 0, 0)
    naive_recent = datetime(2026, 6, 15, 11, 59, 30)
    naive_settled = datetime(2026, 6, 15, 11, 58, 0)
    cest = timezone(timedelta(hours=2))
    cest_recent = datetime(2026, 6, 15, 13, 59, 30, tzinfo=cest)
    cest_settled = datetime(2026, 6, 15, 13, 58, 0, tzinfo=cest)

    for ts_now, ts_changed in (
        (_NOW, naive_recent),
        (naive_now, _NOW - timedelta(seconds=30)),
        (_NOW, cest_recent),
    ):
        snap = ActuatorStateSnapshot(
            "fan.exh", ActuatorRole.EXHAUST_FAN, is_on=True, power_w=0.0, last_changed_at=ts_changed
        )
        assert evaluate_actuator_power_faults((snap,), (fan_cmd,), ts_now) == ()

    for ts_now, ts_changed in (
        (_NOW, naive_settled),
        (naive_now, _SETTLED),
        (_NOW, cest_settled),
    ):
        snap = ActuatorStateSnapshot(
            "fan.exh", ActuatorRole.EXHAUST_FAN, is_on=True, power_w=0.0, last_changed_at=ts_changed
        )
        assert len(evaluate_actuator_power_faults((snap,), (fan_cmd,), ts_now)) == 1


def test_manual_hold_exclusion_and_shared_sensor_boundaries() -> None:
    """Verify active/expired holds, indefinite/timed exclusions, off state, and shared sensors."""
    fan_cmd = ActuatorCommand("fan.exh", ActuatorRole.EXHAUST_FAN, turn_on=True, level_pct=50.0)
    cest = timezone(timedelta(hours=2))

    suppressed_cases = (
        # Actuator physically OFF -> not eligible.
        ActuatorStateSnapshot(
            "fan.exh", ActuatorRole.EXHAUST_FAN, is_on=False, power_w=0.0, last_changed_at=_SETTLED
        ),
        # Shared power sensor cannot isolate a single failed actuator.
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=0.0,
            last_changed_at=_SETTLED,
            power_sensor_shared=True,
        ),
        # Indefinite exclusion.
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=0.0,
            last_changed_at=_SETTLED,
            excluded=True,
            excluded_until=None,
        ),
        # Active timed exclusion (naive timestamp).
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=0.0,
            last_changed_at=_SETTLED,
            excluded=True,
            excluded_until=datetime(2026, 6, 15, 12, 5, 0),
        ),
        # Active manual hold (CEST +02:00 offset).
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=0.0,
            last_changed_at=_SETTLED,
            manual_hold_until=datetime(2026, 6, 15, 14, 5, 0, tzinfo=cest),
        ),
    )
    for snap in suppressed_cases:
        assert evaluate_actuator_power_faults((snap,), (fan_cmd,), _NOW) == ()

    faulting_cases = (
        # Timed exclusion expired at exact boundary (excluded_until == now).
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=0.0,
            last_changed_at=_SETTLED,
            excluded=True,
            excluded_until=_NOW,
        ),
        # Stale future excluded_until with excluded=False must NOT suppress faults.
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=0.0,
            last_changed_at=_SETTLED,
            excluded=False,
            excluded_until=_NOW + timedelta(minutes=10),
        ),
        # Manual hold expired at exact boundary (naive timestamp equal to _NOW).
        ActuatorStateSnapshot(
            "fan.exh",
            ActuatorRole.EXHAUST_FAN,
            is_on=True,
            power_w=0.0,
            last_changed_at=_SETTLED,
            manual_hold_until=datetime(2026, 6, 15, 12, 0, 0),
        ),
    )
    for snap in faulting_cases:
        assert len(evaluate_actuator_power_faults((snap,), (fan_cmd,), _NOW)) == 1


def test_command_activity_asymmetric_kwl_and_priority_deduplication() -> None:
    """Honor asymmetric KWL extract channels, reject malformed levels, and match dispatch priority."""
    kwl = ActuatorStateSnapshot(
        "fan.kwl_supply",
        ActuatorRole.ROOM_VENTILATION,
        is_on=True,
        level_pct=10.0,
        power_w=0.0,
        last_changed_at=_SETTLED,
    )

    # Asymmetric HRV odor negative pressure: supply=0%, extract=10% -> actively drawing power.
    asym_on = ActuatorCommand(
        "fan.kwl_supply",
        ActuatorRole.ROOM_VENTILATION,
        turn_on=True,
        level_pct=0.0,
        secondary_level_pct=10.0,
    )
    events = evaluate_actuator_power_faults((kwl,), (asym_on,), _NOW, zone=ZoneKind.LUNG_ROOM)
    assert [(ev.code, ev.target_id) for ev in events] == [
        ("lung_room_actuator_no_power", "fan.kwl_supply")
    ]

    # Inactive command forms: turn_on=False, 0% on both channels, negative, or non-finite level.
    for inactive_cmd in (
        ActuatorCommand(
            "fan.kwl_supply", ActuatorRole.ROOM_VENTILATION, turn_on=False, level_pct=50.0
        ),
        ActuatorCommand(
            "fan.kwl_supply",
            ActuatorRole.ROOM_VENTILATION,
            turn_on=True,
            level_pct=0.0,
            secondary_level_pct=0.0,
        ),
        ActuatorCommand(
            "fan.kwl_supply", ActuatorRole.ROOM_VENTILATION, turn_on=True, level_pct=-5.0
        ),
        ActuatorCommand(
            "fan.kwl_supply", ActuatorRole.ROOM_VENTILATION, turn_on=True, level_pct=math.nan
        ),
        ActuatorCommand(
            "fan.kwl_supply", ActuatorRole.ROOM_VENTILATION, turn_on=True, level_pct=math.inf
        ),
    ):
        assert (
            evaluate_actuator_power_faults((kwl,), (inactive_cmd,), _NOW, zone=ZoneKind.LUNG_ROOM)
            == ()
        )

    # Command deduplication follows command_rank regardless of input order:
    # P3 ON beats P3 idle OFF, while P0 safety cutoff OFF beats P3 ON.
    heater = ActuatorStateSnapshot(
        "switch.heater",
        ActuatorRole.HEATER,
        is_on=True,
        power_w=0.0,
        last_changed_at=_SETTLED,
    )
    p3_on = ActuatorCommand(
        "switch.heater",
        ActuatorRole.HEATER,
        turn_on=True,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="heating",
    )
    p3_idle_off = ActuatorCommand(
        "switch.heater",
        ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key="idle",
    )
    p0_cutoff = ActuatorCommand(
        "switch.heater",
        ActuatorRole.HEATER,
        turn_on=False,
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        reason_key="emergency_thermal_cutoff",
    )
    assert len(evaluate_actuator_power_faults((heater,), (p3_on, p3_idle_off), _NOW)) == 1
    assert len(evaluate_actuator_power_faults((heater,), (p3_idle_off, p3_on), _NOW)) == 1
    assert evaluate_actuator_power_faults((heater,), (p0_cutoff, p3_on), _NOW) == ()
    assert evaluate_actuator_power_faults((heater,), (p3_on, p0_cutoff), _NOW) == ()


def test_multiple_same_role_actuators_dual_mode_and_snapshot_dedup() -> None:
    """Keep distinct same-role events, support dual-mode split AC, and deduplicate repeated IDs."""
    # Multiple actuators of the same role each emit their own target_id in snapshot order.
    circ_1 = ActuatorStateSnapshot(
        "fan.circ_1",
        ActuatorRole.CIRCULATION_FAN,
        is_on=True,
        power_w=0.0,
        last_changed_at=_SETTLED,
    )
    circ_2 = ActuatorStateSnapshot(
        "fan.circ_2",
        ActuatorRole.CIRCULATION_FAN,
        is_on=True,
        power_w=0.1,
        last_changed_at=_SETTLED,
    )
    circ_cmds = (
        ActuatorCommand("fan.circ_1", ActuatorRole.CIRCULATION_FAN, turn_on=True, level_pct=40.0),
        ActuatorCommand("fan.circ_2", ActuatorRole.CIRCULATION_FAN, turn_on=True, level_pct=40.0),
    )
    circ_events = evaluate_actuator_power_faults((circ_1, circ_2), circ_cmds, _NOW)
    assert [(ev.code, ev.target_id) for ev in circ_events] == [
        ("circulation_fan_failure", "fan.circ_1"),
        ("circulation_fan_failure", "fan.circ_2"),
    ]

    # Duplicate snapshots for the same actuator_id emit only one event.
    dup_events = evaluate_actuator_power_faults((circ_1, circ_1), (circ_cmds[0],), _NOW)
    assert len(dup_events) == 1

    # Shared multi-role snapshots prefer the snapshot matching cmd.role and never emit both roles.
    combo_cool = ActuatorStateSnapshot(
        "climate.combo", ActuatorRole.COOLER, is_on=True, power_w=0.0, last_changed_at=_SETTLED
    )
    combo_heat = ActuatorStateSnapshot(
        "climate.combo", ActuatorRole.HEATER, is_on=True, power_w=0.0, last_changed_at=_SETTLED
    )
    heat_cmd = ActuatorCommand(
        "climate.combo", ActuatorRole.HEATER, turn_on=True, level_pct=24.0, preset_mode="heat"
    )
    cool_idle = ActuatorCommand(
        "climate.combo", ActuatorRole.COOLER, turn_on=False, reason_key="idle"
    )
    combo_events = evaluate_actuator_power_faults(
        (combo_cool, combo_heat), (heat_cmd, cool_idle), _NOW, zone=ZoneKind.GROWBOX
    )
    assert [(ev.code, ev.target_id) for ev in combo_events] == [
        ("heater_no_power", "climate.combo")
    ]

    # Single-adapter dual-mode Lung-Room split AC (snapshot=COOLER, cmd=HEATER or DEHUMIDIFIER).
    room_ac = ActuatorStateSnapshot(
        "climate.room_ac", ActuatorRole.COOLER, is_on=True, power_w=0.0, last_changed_at=_SETTLED
    )
    for cmd_role in (ActuatorRole.HEATER, ActuatorRole.DEHUMIDIFIER):
        ac_cmd = ActuatorCommand("climate.room_ac", cmd_role, turn_on=True, level_pct=22.0)
        ac_events = evaluate_actuator_power_faults(
            (room_ac,), (ac_cmd,), _NOW, zone=ZoneKind.LUNG_ROOM
        )
        assert [(ev.code, ev.target_id) for ev in ac_events] == [
            ("lung_room_actuator_no_power", "climate.room_ac")
        ]


def test_check_empty_tank_wattage_multi_unit_boundary_and_dedup() -> None:
    """Detect all empty humidifiers/dehumidifiers, accept lists, ignore others, and dedup IDs."""
    hum_1 = ActuatorStateSnapshot(
        "switch.hum_1",
        ActuatorRole.HUMIDIFIER,
        is_on=True,
        power_w=DEFAULT_EMPTY_TANK_MIN_WATTS - 0.1,
        last_changed_at=_SETTLED,
    )
    hum_ok = ActuatorStateSnapshot(
        "switch.hum_ok",
        ActuatorRole.HUMIDIFIER,
        is_on=True,
        power_w=DEFAULT_EMPTY_TANK_MIN_WATTS,
        last_changed_at=_SETTLED,
    )
    dehum_1 = ActuatorStateSnapshot(
        "switch.dehum_1",
        ActuatorRole.DEHUMIDIFIER,
        is_on=True,
        power_w=0.5,
        last_changed_at=_SETTLED,
    )
    heater = ActuatorStateSnapshot(
        "switch.heater",
        ActuatorRole.HEATER,
        is_on=True,
        power_w=0.0,
        last_changed_at=_SETTLED,
    )
    prior_event = SafetyEvent(
        code="water_leak_detected",
        priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        message_key="emergency_water_leak_lockout",
    )
    events = [prior_event]

    # Pass a list (Sequence) with a duplicate snapshot of switch.hum_1.
    fault_ids = check_empty_tank_wattage([hum_1, hum_1, hum_ok, dehum_1, heater], _NOW, events)
    assert fault_ids == frozenset({"switch.hum_1", "switch.dehum_1"})
    assert events == [
        prior_event,
        SafetyEvent(
            code="humidifier_tank_empty_or_idle",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="appliance_low_wattage_check_tank",
            target_id="switch.hum_1",
        ),
        SafetyEvent(
            code="dehumidifier_tank_empty_or_idle",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="appliance_low_wattage_check_tank",
            target_id="switch.dehum_1",
        ),
    ]
