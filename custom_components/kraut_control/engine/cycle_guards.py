"""Shared pure cycle-guard and opposing-appliance mutual-exclusion primitives."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, replace
from datetime import datetime

from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    PriorityTier,
    TickSnapshot,
)
from .tick_status import by_role


@dataclass(frozen=True, slots=True)
class MutuallyExclusiveSpec:
    """Configuration for a cycle-guarded opposing actuator pair (e.g. heat/cool)."""

    primary_role: ActuatorRole
    secondary_role: ActuatorRole
    want_primary: bool
    want_secondary: bool
    primary_prio: PriorityTier
    secondary_prio: PriorityTier
    primary_active_reason: str
    secondary_active_reason: str
    target_level: float
    empty_tank_ids: frozenset[str] = frozenset()
    primary_empty_reason: str | None = None
    secondary_empty_reason: str | None = None
    primary_blocked_reason: str | None = None
    secondary_blocked_reason: str | None = None


def apply_cycle_guard(
    cmd: ActuatorCommand,
    *,
    state: ActuatorStateSnapshot | None,
    now_utc: datetime | None,
    min_on_s: float,
    min_off_s: float,
    fallback_level_pct: float | None = None,
) -> ActuatorCommand:
    """Enforce min-on/min-off cycle protection on P2-P4 commands (P0/P1 safety bypasses)."""
    if (
        state is None
        or now_utc is None
        or state.last_changed_at is None
        or cmd.turn_on == state.is_on
        or cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ):
        return cmd
    elapsed = max(0.0, (now_utc - state.last_changed_at).total_seconds())
    if state.is_on and elapsed < min_on_s:
        return replace(
            cmd,
            turn_on=True,
            level_pct=cmd.level_pct if cmd.level_pct is not None else fallback_level_pct,
            reason_key="min_on_cycle_guard",
        )
    if not state.is_on and elapsed < min_off_s:
        return replace(
            cmd,
            turn_on=False,
            level_pct=None,
            reason_key="min_off_cycle_guard",
        )
    return cmd


def guarded_binary_command(
    actuator: ActuatorStateSnapshot,
    *,
    desired_on: bool,
    now_utc: datetime,
    min_on_s: float,
    min_off_s: float,
    priority: PriorityTier,
    reason_key: str,
    target_level: float | None = None,
) -> ActuatorCommand:
    """Build a binary/relay command protected by min-on and min-off cycle guards."""
    rounded_level = round(target_level, 1) if target_level is not None else None
    base = ActuatorCommand(
        actuator_id=actuator.actuator_id,
        role=actuator.role,
        turn_on=desired_on,
        level_pct=rounded_level if desired_on else None,
        priority=priority,
        reason_key=reason_key,
    )
    return apply_cycle_guard(
        base,
        state=actuator,
        now_utc=now_utc,
        min_on_s=min_on_s,
        min_off_s=min_off_s,
        fallback_level_pct=rounded_level,
    )


def guarded_appliance_command(
    act: ActuatorStateSnapshot,
    *,
    desired_on: bool,
    now_utc: datetime,
    min_on_s: float,
    min_off_s: float,
    priority: PriorityTier,
    reason_key: str,
    target_level: float,
    empty_tank_ids: frozenset[str] = frozenset(),
    empty_tank_reason: str | None = None,
) -> ActuatorCommand:
    """Emit empty-tank shutoff or cycle-guarded binary command for a climate appliance."""
    # Bypass min-on cycle guard on empty-tank faults to stop dry-running elements immediately.
    if empty_tank_reason is not None and act.actuator_id in empty_tank_ids:
        return ActuatorCommand(
            actuator_id=act.actuator_id,
            role=act.role,
            turn_on=False,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            reason_key=empty_tank_reason,
        )
    return guarded_binary_command(
        act,
        desired_on=desired_on,
        now_utc=now_utc,
        min_on_s=min_on_s,
        min_off_s=min_off_s,
        priority=priority,
        reason_key=reason_key,
        target_level=target_level,
    )


def opposing_blocks_start(
    actuators: tuple[ActuatorStateSnapshot, ...],
    cmds: list[ActuatorCommand],
    *,
    now: datetime,
    requester_prio: PriorityTier,
) -> bool:
    """Return True if an opposing actuator remains ON (via cycle guard or P3 hold/exclusion)."""
    if any(c.turn_on for c in cmds):
        return True
    # P3 avoids fighting manually held/excluded opposing appliances; P0/P1 safety still engages.
    if requester_prio.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
        return False
    return any(
        act.is_on
        and (act.excluded or (act.manual_hold_until is not None and act.manual_hold_until > now))
        for act in actuators
    )


def compute_mutually_exclusive_pair(
    snapshot: TickSnapshot,
    spec: MutuallyExclusiveSpec,
) -> tuple[list[ActuatorCommand], list[ActuatorCommand]]:
    """Evaluate two opposing tent actuator roles with cycle-guard mutual exclusion."""
    cfg = snapshot.config
    now = snapshot.now_utc
    primaries = by_role(snapshot.actuators, spec.primary_role)
    secondaries = by_role(snapshot.actuators, spec.secondary_role)

    if spec.want_primary:
        secondary_cmds = [
            guarded_appliance_command(
                act,
                desired_on=False,
                now_utc=now,
                min_on_s=cfg.min_cycle_on_seconds,
                min_off_s=cfg.min_cycle_off_seconds,
                priority=spec.secondary_prio,
                reason_key=spec.secondary_blocked_reason or "idle",
                target_level=spec.target_level,
                empty_tank_ids=spec.empty_tank_ids,
                empty_tank_reason=spec.secondary_empty_reason,
            )
            for act in secondaries
        ]
        eff_primary = not opposing_blocks_start(
            secondaries, secondary_cmds, now=now, requester_prio=spec.primary_prio
        )
        primary_cmds = [
            guarded_appliance_command(
                act,
                desired_on=eff_primary,
                now_utc=now,
                min_on_s=cfg.min_cycle_on_seconds,
                min_off_s=cfg.min_cycle_off_seconds,
                priority=spec.primary_prio,
                reason_key=spec.primary_active_reason if eff_primary else "mutual_exclusion_guard",
                target_level=spec.target_level,
                empty_tank_ids=spec.empty_tank_ids,
                empty_tank_reason=spec.primary_empty_reason,
            )
            for act in primaries
        ]
        return primary_cmds, secondary_cmds

    primary_cmds = [
        guarded_appliance_command(
            act,
            desired_on=False,
            now_utc=now,
            min_on_s=cfg.min_cycle_on_seconds,
            min_off_s=cfg.min_cycle_off_seconds,
            priority=spec.primary_prio,
            reason_key=spec.primary_blocked_reason or "idle",
            target_level=spec.target_level,
            empty_tank_ids=spec.empty_tank_ids,
            empty_tank_reason=spec.primary_empty_reason,
        )
        for act in primaries
    ]
    eff_secondary = spec.want_secondary and not opposing_blocks_start(
        primaries, primary_cmds, now=now, requester_prio=spec.secondary_prio
    )
    secondary_cmds = [
        guarded_appliance_command(
            act,
            desired_on=eff_secondary,
            now_utc=now,
            min_on_s=cfg.min_cycle_on_seconds,
            min_off_s=cfg.min_cycle_off_seconds,
            priority=spec.secondary_prio,
            reason_key=(
                spec.secondary_active_reason
                if eff_secondary
                else (
                    "mutual_exclusion_guard"
                    if spec.want_secondary
                    else (spec.secondary_blocked_reason or "idle")
                )
            ),
            target_level=spec.target_level,
            empty_tank_ids=spec.empty_tank_ids,
            empty_tank_reason=spec.secondary_empty_reason,
        )
        for act in secondaries
    ]
    return primary_cmds, secondary_cmds


def _guard_room_cmd(
    cmd: ActuatorCommand,
    *,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None,
    now_utc: datetime | None,
    min_on_s: float,
    min_off_s: float,
) -> ActuatorCommand:
    if actuator_states is None or now_utc is None:
        return cmd
    snap = actuator_states.get(cmd.actuator_id)
    return apply_cycle_guard(
        cmd,
        state=snap,
        now_utc=now_utc,
        min_on_s=min_on_s,
        min_off_s=min_off_s,
        fallback_level_pct=snap.level_pct if snap is not None else None,
    )


def _guard_active_against_inactive(
    active_cmd: ActuatorCommand,
    inactive_cmd: ActuatorCommand,
    *,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None,
    now_utc: datetime | None,
    min_on_s: float,
    min_off_s: float,
) -> tuple[ActuatorCommand, ActuatorCommand]:
    """Guard the OFF side first so a min-on tail blocks a P3 opposing start."""
    guarded_inactive = _guard_room_cmd(
        inactive_cmd,
        actuator_states=actuator_states,
        now_utc=now_utc,
        min_on_s=min_on_s,
        min_off_s=min_off_s,
    )
    if guarded_inactive.turn_on and not active_cmd.priority.outranks_or_equals(
        PriorityTier.P1_CROP_AND_MOLD_GUARD
    ):
        guarded_active = replace(
            active_cmd,
            turn_on=False,
            level_pct=None,
            reason_key="mutual_exclusion_guard",
        )
    else:
        guarded_active = _guard_room_cmd(
            active_cmd,
            actuator_states=actuator_states,
            now_utc=now_utc,
            min_on_s=min_on_s,
            min_off_s=min_off_s,
        )
    return guarded_active, guarded_inactive


def guard_opposing_room_commands(
    first_cmd: ActuatorCommand | None,
    second_cmd: ActuatorCommand | None,
    *,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None,
    now_utc: datetime | None,
    min_on_s: float,
    min_off_s: float,
) -> list[ActuatorCommand]:
    """Apply cycle guards to an opposing room pair while preserving strict mutual exclusion."""
    if first_cmd is None:
        return (
            []
            if second_cmd is None
            else [
                _guard_room_cmd(
                    second_cmd,
                    actuator_states=actuator_states,
                    now_utc=now_utc,
                    min_on_s=min_on_s,
                    min_off_s=min_off_s,
                )
            ]
        )
    if second_cmd is None:
        return [
            _guard_room_cmd(
                first_cmd,
                actuator_states=actuator_states,
                now_utc=now_utc,
                min_on_s=min_on_s,
                min_off_s=min_off_s,
            )
        ]

    if first_cmd.turn_on and not second_cmd.turn_on:
        guarded_first, guarded_second = _guard_active_against_inactive(
            first_cmd,
            second_cmd,
            actuator_states=actuator_states,
            now_utc=now_utc,
            min_on_s=min_on_s,
            min_off_s=min_off_s,
        )
        return [guarded_first, guarded_second]

    if second_cmd.turn_on and not first_cmd.turn_on:
        guarded_second, guarded_first = _guard_active_against_inactive(
            second_cmd,
            first_cmd,
            actuator_states=actuator_states,
            now_utc=now_utc,
            min_on_s=min_on_s,
            min_off_s=min_off_s,
        )
        return [guarded_first, guarded_second]

    return [
        _guard_room_cmd(
            first_cmd,
            actuator_states=actuator_states,
            now_utc=now_utc,
            min_on_s=min_on_s,
            min_off_s=min_off_s,
        ),
        _guard_room_cmd(
            second_cmd,
            actuator_states=actuator_states,
            now_utc=now_utc,
            min_on_s=min_on_s,
            min_off_s=min_off_s,
        ),
    ]


def guard_shared_climate_command(
    cmd: ActuatorCommand,
    *,
    actuator_states: Mapping[str, ActuatorStateSnapshot] | None,
    now_utc: datetime | None,
    min_on_s: float,
    min_off_s: float,
) -> ActuatorCommand:
    """Enforce compressor/reversing-valve min-on/min-off on a shared dual-mode climate entity."""
    if (
        actuator_states is None
        or now_utc is None
        or cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ):
        return cmd
    snap = actuator_states.get(cmd.actuator_id)
    if snap is None or snap.last_changed_at is None:
        return cmd
    elapsed = max(0.0, (now_utc - snap.last_changed_at).total_seconds())
    if snap.is_on and elapsed < min_on_s:
        cur_mode = snap.preset_mode or ("heat" if snap.role is ActuatorRole.HEATER else "cool")
        cur_role = ActuatorRole.HEATER if cur_mode == "heat" else ActuatorRole.COOLER
        if not cmd.turn_on or (cmd.preset_mode is not None and cmd.preset_mode != cur_mode):
            return replace(
                cmd,
                role=cur_role,
                turn_on=True,
                level_pct=snap.level_pct,
                preset_mode=cur_mode,
                reason_key="min_on_cycle_guard",
            )
    elif not snap.is_on and cmd.turn_on and elapsed < min_off_s:
        return replace(
            cmd,
            turn_on=False,
            level_pct=None,
            preset_mode=None,
            reason_key="min_off_cycle_guard",
        )
    return cmd
