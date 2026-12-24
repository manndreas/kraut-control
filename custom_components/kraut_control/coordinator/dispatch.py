"""Priority-ordered actuator command deduplication and dispatch for the coordinator."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import TYPE_CHECKING

from ..activity_log import is_manual_command_reason
from ..engine import (
    ActuatorCommand,
    ActuatorStateSnapshot,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    PriorityTier,
    TickResult,
    TickSnapshot,
    command_rank,
    deduplicate_commands,
)
from .irrigation import IrrigationZoneRuntime

if TYPE_CHECKING:
    from . import KrautControlCoordinator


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
    is_active = coordinator.stored_state.operating_mode.is_active_control
    eligible_cmds: list[ActuatorCommand] = []
    eligible_meta: dict[int, tuple[str, str]] = {}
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
        # Non-active modes still dispatch manual pulses, pulse-end shutoffs (avoiding
        # stuck-open valves), and P0/P1 or lockout safety cutoffs.
        if not (
            is_active
            or rt.result.status is IrrigationZoneStatus.MANUAL_PULSE
            or had_active_pulse
            or is_safety_cutoff
        ):
            continue
        eligible_cmds.append(cmd)
        eligible_meta[id(cmd)] = (z_id, rt.config.name)
    return [(cmd, *eligible_meta[id(cmd)]) for cmd in deduplicate_commands(eligible_cmds)]


def _is_manual_command(
    coordinator: KrautControlCoordinator,
    cmd: ActuatorCommand,
    now_utc: datetime,
) -> bool:
    maint_until = coordinator.stored_state.maintenance_pause_until
    return is_manual_command_reason(
        cmd.reason_key,
        maintenance_pause_active=maint_until is not None and maint_until > now_utc,
    )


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
    apply_res = await coordinator.activity.async_apply_tracked_command(
        coordinator.hass,
        adapter,
        cmd,
        prev_by_actuator.get(cmd.actuator_id),
        now_utc=now_utc,
        name=coordinator.growbox_display_name(),
        entry_id=coordinator.entry.entry_id,
        manual=_is_manual_command(coordinator, cmd, now_utc),
    )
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
    await coordinator.activity.async_apply_tracked_command(
        coordinator.hass,
        adapter,
        cmd,
        prev_by_actuator.get(cmd.actuator_id),
        now_utc=now_utc,
        name=coordinator.growbox_display_name(),
        entry_id=coordinator.entry.entry_id,
        status_key="irrigation_status",
        subentry_id=z_id,
        detail=z_name,
        manual=_is_manual_command(coordinator, cmd, now_utc),
    )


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

    # Sort P0/P1 buckets strictly by (priority, turn_on) so P0 cutoffs always dispatch ahead
    # of P0 turn-ons and P1 commands (a slow P1 call must never delay a P0 safety shutoff).
    high_irr = sorted(
        (
            item
            for item in irr_entries
            if item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ),
        key=lambda item: (int(item[0].priority), item[0].turn_on),
    )
    low_irr = [
        item
        for item in irr_entries
        if not item[0].priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    ]
    high_tent = sorted(
        (
            cmd
            for cmd in result.commands
            if cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        ),
        key=lambda cmd: (int(cmd.priority), cmd.turn_on),
    )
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
