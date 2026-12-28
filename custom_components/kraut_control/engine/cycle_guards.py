"""Shared pure cycle-guard and opposing-appliance mutual-exclusion primitives."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Final

from ..coercion import clamp_finite_float, ensure_utc, opt_str, strict_finite_float
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    PriorityTier,
    TickSnapshot,
)
from .tick_status import by_role

REASON_MIN_ON_CYCLE_GUARD: Final = "min_on_cycle_guard"
REASON_MIN_OFF_CYCLE_GUARD: Final = "min_off_cycle_guard"
REASON_MUTUAL_EXCLUSION_GUARD: Final = "mutual_exclusion_guard"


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


def _elapsed_since_change(
    now_utc: datetime,
    last_changed_at: datetime | None,
) -> float | None:
    """Return elapsed seconds since ``last_changed_at``, or None when unknown or in the future."""
    if last_changed_at is None:
        return None
    elapsed = (ensure_utc(now_utc) - ensure_utc(last_changed_at)).total_seconds()
    # Fail open on backward clock steps (NTP jump) so guards never latch an appliance for hours.
    if elapsed < 0.0:
        return None
    return elapsed


def _is_held_or_excluded(act: ActuatorStateSnapshot, now_utc: datetime | None) -> bool:
    """Return True when ``act`` has an active exclusion or manual hold at ``now_utc``."""
    if act.excluded and (
        act.excluded_until is None
        or now_utc is None
        or ensure_utc(act.excluded_until) > ensure_utc(now_utc)
    ):
        return True
    return (
        now_utc is not None
        and act.manual_hold_until is not None
        and ensure_utc(act.manual_hold_until) > ensure_utc(now_utc)
    )


def _resolve_climate_mode(preset_mode: str | None, role: ActuatorRole) -> str:
    """Resolve effective lowercase HVAC mode for a dual-mode climate command or snapshot."""
    if (mode := opt_str(preset_mode)) is not None:
        return mode.lower()
    return "heat" if role is ActuatorRole.HEATER else "cool"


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
        or cmd.turn_on == state.is_on
        or cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ):
        return cmd
    elapsed = _elapsed_since_change(now_utc, state.last_changed_at)
    if elapsed is None:
        return cmd
    if state.is_on:
        if elapsed < clamp_finite_float(min_on_s, minimum=0.0):
            level = strict_finite_float(cmd.level_pct)
            if level is None:
                level = strict_finite_float(fallback_level_pct)
            return replace(
                cmd,
                turn_on=True,
                level_pct=level,
                reason_key=REASON_MIN_ON_CYCLE_GUARD,
            )
    elif elapsed < clamp_finite_float(min_off_s, minimum=0.0):
        return replace(
            cmd,
            turn_on=False,
            level_pct=None,
            preset_mode=None,
            reason_key=REASON_MIN_OFF_CYCLE_GUARD,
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
    finite_target = strict_finite_float(target_level)
    rounded_level = round(finite_target, 1) if finite_target is not None else None
    fallback_level = (
        rounded_level if rounded_level is not None else strict_finite_float(actuator.level_pct)
    )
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
        fallback_level_pct=fallback_level,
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
        # Never downgrade an active P0/P1 safety cutoff (e.g. thermal shutoff or mold guard)
        # to P2, or Advisor P0 dispatch and adapter hold/exclusion overrides would be weakened.
        fault_prio = (
            priority
            if (not desired_on and priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD))
            else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        )
        return ActuatorCommand(
            actuator_id=act.actuator_id,
            role=act.role,
            turn_on=False,
            priority=fault_prio,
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
    actuators: Sequence[ActuatorStateSnapshot],
    cmds: Sequence[ActuatorCommand],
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
    now_u = ensure_utc(now)
    return any(act.is_on and _is_held_or_excluded(act, now_u) for act in actuators)


def compute_mutually_exclusive_pair(
    snapshot: TickSnapshot,
    spec: MutuallyExclusiveSpec,
) -> tuple[list[ActuatorCommand], list[ActuatorCommand]]:
    """Evaluate two opposing tent actuator roles with cycle-guard mutual exclusion."""
    cfg = snapshot.config
    now = snapshot.now_utc
    primaries = by_role(snapshot.actuators, spec.primary_role)
    secondaries = by_role(snapshot.actuators, spec.secondary_role)

    def _eval_side(
        actuators: tuple[ActuatorStateSnapshot, ...],
        *,
        desired_on: bool,
        prio: PriorityTier,
        reason_key: str,
        empty_reason: str | None,
    ) -> list[ActuatorCommand]:
        return [
            guarded_appliance_command(
                act,
                desired_on=desired_on,
                now_utc=now,
                min_on_s=cfg.min_cycle_on_seconds,
                min_off_s=cfg.min_cycle_off_seconds,
                priority=prio,
                reason_key=reason_key,
                target_level=spec.target_level,
                empty_tank_ids=spec.empty_tank_ids,
                empty_tank_reason=empty_reason,
            )
            for act in actuators
        ]

    if spec.want_primary:
        secondary_cmds = _eval_side(
            secondaries,
            desired_on=False,
            prio=spec.secondary_prio,
            reason_key=spec.secondary_blocked_reason or "idle",
            empty_reason=spec.secondary_empty_reason,
        )
        eff_primary = not opposing_blocks_start(
            secondaries, secondary_cmds, now=now, requester_prio=spec.primary_prio
        )
        primary_cmds = _eval_side(
            primaries,
            desired_on=eff_primary,
            prio=spec.primary_prio,
            reason_key=(
                spec.primary_active_reason if eff_primary else REASON_MUTUAL_EXCLUSION_GUARD
            ),
            empty_reason=spec.primary_empty_reason,
        )
        return primary_cmds, secondary_cmds

    primary_cmds = _eval_side(
        primaries,
        desired_on=False,
        prio=spec.primary_prio,
        reason_key=spec.primary_blocked_reason or "idle",
        empty_reason=spec.primary_empty_reason,
    )
    eff_secondary = spec.want_secondary and not opposing_blocks_start(
        primaries, primary_cmds, now=now, requester_prio=spec.secondary_prio
    )
    secondary_cmds = _eval_side(
        secondaries,
        desired_on=eff_secondary,
        prio=spec.secondary_prio,
        reason_key=(
            spec.secondary_active_reason
            if eff_secondary
            else (
                REASON_MUTUAL_EXCLUSION_GUARD
                if spec.want_secondary
                else (spec.secondary_blocked_reason or "idle")
            )
        ),
        empty_reason=spec.secondary_empty_reason,
    )
    return primary_cmds, secondary_cmds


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

    def _guard(cmd: ActuatorCommand) -> ActuatorCommand:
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
    ) -> tuple[ActuatorCommand, ActuatorCommand]:
        """Guard the OFF side first so a min-on tail or P3 hold blocks an opposing start."""
        guarded_inactive = _guard(inactive_cmd)
        inactive_snap = (
            actuator_states.get(inactive_cmd.actuator_id) if actuator_states is not None else None
        )
        inactive_held_on = (
            inactive_snap is not None
            and inactive_snap.is_on
            and _is_held_or_excluded(inactive_snap, now_utc)
        )
        if not active_cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD) and (
            guarded_inactive.turn_on or inactive_held_on
        ):
            guarded_active = replace(
                active_cmd,
                turn_on=False,
                level_pct=None,
                preset_mode=None,
                reason_key=REASON_MUTUAL_EXCLUSION_GUARD,
            )
        else:
            guarded_active = _guard(active_cmd)
        return guarded_active, guarded_inactive

    if first_cmd is None:
        return [] if second_cmd is None else [_guard(second_cmd)]
    if second_cmd is None:
        return [_guard(first_cmd)]
    if first_cmd.turn_on and not second_cmd.turn_on:
        return list(_guard_active_against_inactive(first_cmd, second_cmd))
    if second_cmd.turn_on and not first_cmd.turn_on:
        guarded_second, guarded_first = _guard_active_against_inactive(second_cmd, first_cmd)
        return [guarded_first, guarded_second]
    return [_guard(first_cmd), _guard(second_cmd)]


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
    if snap is None:
        return cmd
    elapsed = _elapsed_since_change(now_utc, snap.last_changed_at)
    if elapsed is None:
        return cmd
    if snap.is_on:
        if elapsed < clamp_finite_float(min_on_s, minimum=0.0):
            cur_mode = _resolve_climate_mode(snap.preset_mode, snap.role)
            desired_mode = _resolve_climate_mode(cmd.preset_mode, cmd.role)
            if not cmd.turn_on or desired_mode != cur_mode:
                cur_role = (
                    ActuatorRole.HEATER
                    if cur_mode == "heat"
                    else (ActuatorRole.COOLER if cur_mode == "cool" else snap.role)
                )
                return replace(
                    cmd,
                    role=cur_role,
                    turn_on=True,
                    level_pct=strict_finite_float(snap.level_pct),
                    preset_mode=cur_mode,
                    reason_key=REASON_MIN_ON_CYCLE_GUARD,
                )
    elif cmd.turn_on and elapsed < clamp_finite_float(min_off_s, minimum=0.0):
        return replace(
            cmd,
            turn_on=False,
            level_pct=None,
            preset_mode=None,
            reason_key=REASON_MIN_OFF_CYCLE_GUARD,
        )
    return cmd
