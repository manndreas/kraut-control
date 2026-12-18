"""Priority-ordered actuator command deduplication and dispatch for the coordinator."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING

from ..engine import (
    ActuatorCommand,
    ActuatorStateSnapshot,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    PriorityTier,
    TickResult,
    TickSnapshot,
)
from .activity import build_command_before_dispatch
from .irrigation import IrrigationZoneRuntime

if TYPE_CHECKING:
    from . import KrautControlCoordinator


def command_rank(cmd: ActuatorCommand) -> tuple[int, int, int]:
    """Return comparison key where lower wins on a shared entity (P0/P1 safety, then ON > OFF)."""
    is_emerg = cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    # Collapse P2-P4 to bucket 10 so active ON demand beats idle OFF on a shared multi-role
    # entity, while P0/P1 safety cutoffs (buckets 0/1) always outrank normal ON commands.
    return (int(cmd.priority) if is_emerg else 10, 0 if cmd.turn_on else 1, int(cmd.priority))


def select_winning_tent_commands(
    coordinator: KrautControlCoordinator,
    commands: tuple[ActuatorCommand, ...],
) -> dict[str, ActuatorCommand]:
    """Deduplicate tent commands competing for the same underlying entity ID."""
    winning_by_entity: dict[str, ActuatorCommand] = {}
    for cmd in commands:
        adapter = coordinator.adapters.get(cmd.actuator_id)
        if adapter is None:
            continue
        for eid in adapter.watched_entity_ids:
            prev_cmd = winning_by_entity.get(eid)
            if prev_cmd is None or command_rank(cmd) < command_rank(prev_cmd):
                winning_by_entity[eid] = cmd
    return winning_by_entity


def select_winning_irrigation_commands(
    coordinator: KrautControlCoordinator,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    prev_zone_states: Mapping[str, IrrigationZonePersistentState],
) -> list[tuple[ActuatorCommand, str, str]]:
    """Select priority-winning irrigation commands eligible for dispatch."""
    is_autopilot = coordinator.stored_state.operating_mode is OperatingMode.AUTOPILOT
    irr_winning: dict[str, tuple[ActuatorCommand, str, str]] = {}
    for z_id, rt in irrigation_runtimes.items():
        cmd = rt.result.command
        prev_z = prev_zone_states.get(z_id)
        had_active_pulse = bool(
            prev_z is not None and (prev_z.pulse_is_manual or prev_z.pulse_started_at is not None)
        )
        is_safety_cutoff = not cmd.turn_on and (
            cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
            or rt.result.state.locked_status is not None
        )
        # Non-Autopilot modes still dispatch manual pulses, pulse-end shutoffs (avoiding
        # stuck-open valves), and P0/P1 or lockout safety cutoffs.
        if not (
            is_autopilot
            or rt.result.status is IrrigationZoneStatus.MANUAL_PULSE
            or had_active_pulse
            or is_safety_cutoff
        ):
            continue
        prev_entry = irr_winning.get(cmd.actuator_id)
        if prev_entry is None or command_rank(cmd) < command_rank(prev_entry[0]):
            irr_winning[cmd.actuator_id] = (cmd, z_id, rt.config.name)
    return list(irr_winning.values())


async def async_dispatch_tent_command(
    coordinator: KrautControlCoordinator,
    cmd: ActuatorCommand,
    *,
    now_utc: datetime,
    winning_by_entity: Mapping[str, ActuatorCommand],
    prev_by_actuator: Mapping[str, ActuatorStateSnapshot],
) -> None:
    """Apply one winning tent actuator command and sync sibling adapters."""
    adapter = coordinator.adapters.get(cmd.actuator_id)
    if adapter is None:
        return
    # Skip if any watched entity of a multi-entity adapter was won by another role.
    if any(winning_by_entity.get(eid) is not cmd for eid in adapter.watched_entity_ids):
        return
    log_full, before_dispatch = build_command_before_dispatch(
        coordinator,
        cmd,
        prev_by_actuator.get(cmd.actuator_id),
        now_utc=now_utc,
    )
    apply_res = await adapter.async_apply(
        cmd,
        now_utc=now_utc,
        before_dispatch=before_dispatch,
    )
    # Clear hold-release tag on coalesce too, but only advance debouncer on real dispatch.
    if apply_res.dispatched or apply_res.coalesced:
        coordinator._pending_hold_release_log.discard(cmd.actuator_id)
    if apply_res.dispatched and log_full:
        coordinator._activity_debouncer.record_logged_command(cmd)
    # Keep _last_applied_command aligned on sibling adapters sharing an entity so their
    # convergence and fault checks do not treat the winning role's state as drift.
    if apply_res.dispatched or apply_res.coalesced:
        watched_set = set(adapter.watched_entity_ids)
        for other in coordinator.adapters.values():
            if other is not adapter and watched_set.intersection(other.watched_entity_ids):
                other.sync_sibling_command(cmd)


async def async_dispatch_irrigation_entry(
    coordinator: KrautControlCoordinator,
    entry_tuple: tuple[ActuatorCommand, str, str],
    *,
    now_utc: datetime,
    prev_by_actuator: Mapping[str, ActuatorStateSnapshot],
) -> None:
    """Apply one irrigation zone actuator command with zone-scoped logbook attribution."""
    cmd, z_id, z_name = entry_tuple
    adapter = coordinator.adapters.get(cmd.actuator_id)
    if adapter is None:
        return
    log_full, before_dispatch = build_command_before_dispatch(
        coordinator,
        cmd,
        prev_by_actuator.get(cmd.actuator_id),
        now_utc=now_utc,
        subentry_id=z_id,
        status_key="irrigation_status",
        detail=z_name,
    )
    irr_res = await adapter.async_apply(
        cmd,
        now_utc=now_utc,
        before_dispatch=before_dispatch,
    )
    if irr_res.dispatched or irr_res.coalesced:
        coordinator._pending_hold_release_log.discard(cmd.actuator_id)
    if irr_res.dispatched and log_full:
        coordinator._activity_debouncer.record_logged_command(cmd)


async def async_dispatch_tick_commands(
    coordinator: KrautControlCoordinator,
    *,
    now_utc: datetime,
    snapshot: TickSnapshot,
    result: TickResult,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    prev_zone_states: Mapping[str, IrrigationZonePersistentState],
) -> None:
    """Deduplicate shared-entity commands and dispatch P0/P1 safety cutoffs first."""
    winning_by_entity = select_winning_tent_commands(coordinator, result.commands)
    irr_entries = select_winning_irrigation_commands(
        coordinator, irrigation_runtimes, prev_zone_states
    )
    prev_by_actuator = {a.actuator_id: a for a in snapshot.actuators}

    high_irr = [
        item
        for item in irr_entries
        if item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ]
    low_irr = [
        item
        for item in irr_entries
        if not item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ]
    high_tent = [
        cmd
        for cmd in result.commands
        if cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ]
    low_tent = [
        cmd
        for cmd in result.commands
        if not cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ]
    # Safety-critical dispatch order: P0/P1 irrigation valve cutoffs first (flood/leak),
    # then P0/P1 tent cutoffs, then normal tent climate commands, then normal watering pulses.
    for item in high_irr:
        await async_dispatch_irrigation_entry(
            coordinator, item, now_utc=now_utc, prev_by_actuator=prev_by_actuator
        )
    for cmd in high_tent:
        await async_dispatch_tent_command(
            coordinator,
            cmd,
            now_utc=now_utc,
            winning_by_entity=winning_by_entity,
            prev_by_actuator=prev_by_actuator,
        )
    for cmd in low_tent:
        await async_dispatch_tent_command(
            coordinator,
            cmd,
            now_utc=now_utc,
            winning_by_entity=winning_by_entity,
            prev_by_actuator=prev_by_actuator,
        )
    for item in low_irr:
        await async_dispatch_irrigation_entry(
            coordinator, item, now_utc=now_utc, prev_by_actuator=prev_by_actuator
        )
