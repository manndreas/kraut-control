"""Priority-ordered actuator command deduplication and dispatch for the coordinator."""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping
from datetime import datetime
from typing import TYPE_CHECKING

from ..activity_log import is_manual_command_reason
from ..coercion import ensure_utc
from ..engine import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    PriorityTier,
    TickResult,
    TickSnapshot,
    command_rank,
    deduplicate_commands,
)
from .irrigation import IrrigationZoneRuntime

if TYPE_CHECKING:
    from ..adapters import AdapterWriteResult, HardwareAdapter
    from . import KrautControlCoordinator

__all__ = (
    "async_dispatch_irrigation_entry",
    "async_dispatch_tent_command",
    "async_dispatch_tick_commands",
    "select_winning_irrigation_commands",
    "select_winning_tent_commands",
)

_LOGGER = logging.getLogger(__name__)

type _IrrigationDispatchEntry = tuple[ActuatorCommand, str, str]


def _normalized_watched_ids(adapter: HardwareAdapter) -> tuple[str, ...]:
    """Return stripped, lowercased watched entity IDs for ``adapter``."""
    return tuple(norm for raw in adapter.watched_entity_ids if (norm := raw.strip().lower()))


def _is_advisor_allowed_tent_command(cmd: ActuatorCommand) -> bool:
    """Return True when ``cmd`` is a P0 cutoff permissible in read-only Advisor mode."""
    return cmd.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not cmd.turn_on


def _eligible_tent_commands(
    coordinator: KrautControlCoordinator,
    commands: Iterable[ActuatorCommand],
    *,
    dark_guard_active: bool = False,
) -> list[ActuatorCommand]:
    """Filter tent commands by Advisor read-only and flowering dark-period guard invariants."""
    is_advisor = coordinator.stored_state.operating_mode is OperatingMode.ADVISOR
    eligible: list[ActuatorCommand] = []
    for cmd in commands:
        if is_advisor and not _is_advisor_allowed_tent_command(cmd):
            continue
        if dark_guard_active and cmd.role is ActuatorRole.GROW_LIGHT and cmd.turn_on:
            _LOGGER.warning(
                "Blocked grow_light turn-on for %s (%s) during guarded flowering dark period",
                cmd.actuator_id,
                cmd.reason_key,
            )
            continue
        eligible.append(cmd)
    return eligible


def _merge_entity_winners(
    coordinator: KrautControlCoordinator,
    commands: Iterable[ActuatorCommand],
    winning_by_entity: dict[str, ActuatorCommand],
) -> None:
    """Merge ``commands`` into ``winning_by_entity``, keeping lowest ``command_rank`` per entity."""
    for cmd in commands:
        adapter = coordinator.adapters.get(cmd.actuator_id)
        if adapter is None:
            continue
        for eid in _normalized_watched_ids(adapter):
            prev_cmd = winning_by_entity.get(eid)
            if prev_cmd is None or command_rank(cmd) < command_rank(prev_cmd):
                winning_by_entity[eid] = cmd


def _owns_all_watched_entities(
    adapter: HardwareAdapter,
    cmd: ActuatorCommand,
    winning_by_entity: Mapping[str, ActuatorCommand],
) -> bool:
    """Return True when ``cmd`` won every watched entity of ``adapter``."""
    for raw_eid in adapter.watched_entity_ids:
        norm_eid = raw_eid.strip().lower()
        if not norm_eid:
            continue
        winner = winning_by_entity.get(norm_eid)
        if winner is None:
            winner = winning_by_entity.get(raw_eid)
        if winner is not cmd:
            return False
    return True


def select_winning_tent_commands(
    coordinator: KrautControlCoordinator,
    commands: tuple[ActuatorCommand, ...],
) -> dict[str, ActuatorCommand]:
    """Deduplicate tent commands competing for the same underlying entity ID."""
    winning_by_entity: dict[str, ActuatorCommand] = {}
    _merge_entity_winners(
        coordinator,
        _eligible_tent_commands(coordinator, commands),
        winning_by_entity,
    )
    return winning_by_entity


def _is_irrigation_command_eligible(
    *,
    mode: OperatingMode,
    rt: IrrigationZoneRuntime,
    prev_z: IrrigationZonePersistentState | None,
) -> bool:
    """Return True when an irrigation zone command is allowed to dispatch in ``mode``."""
    cmd = rt.result.command
    if not cmd.actuator_id.strip():
        return False
    if mode.is_active_control:
        return True
    # Only a real active pulse (pulse_started_at set) needs a pulse-end shutoff; ignore stray
    # pulse_is_manual flags so corrupt state cannot close an externally running pump.
    had_active_pulse = prev_z is not None and prev_z.pulse_started_at is not None
    is_safety_cutoff = not cmd.turn_on and (
        cmd.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        or rt.result.state.locked_status is not None
    )
    if is_safety_cutoff or (had_active_pulse and not cmd.turn_on):
        return True
    # Standby still allows explicit manual Water Now pulses; Advisor stays strictly read-only.
    return (
        mode is not OperatingMode.ADVISOR and rt.result.status is IrrigationZoneStatus.MANUAL_PULSE
    )


def select_winning_irrigation_commands(
    coordinator: KrautControlCoordinator,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    prev_zone_states: Mapping[str, IrrigationZonePersistentState],
) -> list[_IrrigationDispatchEntry]:
    """Select priority-winning irrigation commands eligible for dispatch."""
    mode = coordinator.stored_state.operating_mode
    eligible_cmds: list[ActuatorCommand] = []
    eligible_meta: dict[int, tuple[str, str]] = {}
    for z_id, rt in irrigation_runtimes.items():
        if not _is_irrigation_command_eligible(
            mode=mode,
            rt=rt,
            prev_z=prev_zone_states.get(z_id),
        ):
            continue
        cmd = rt.result.command
        eligible_cmds.append(cmd)
        eligible_meta.setdefault(id(cmd), (z_id, rt.config.name))
    return [(cmd, *eligible_meta[id(cmd)]) for cmd in deduplicate_commands(eligible_cmds)]


def _is_manual_command(
    coordinator: KrautControlCoordinator,
    cmd: ActuatorCommand,
    now_utc: datetime,
) -> bool:
    maint_until = coordinator.stored_state.maintenance_pause_until
    return is_manual_command_reason(
        cmd.reason_key,
        maintenance_pause_active=maint_until is not None and ensure_utc(maint_until) > now_utc,
    )


def _sync_sibling_adapters(
    coordinator: KrautControlCoordinator,
    adapter: HardwareAdapter,
    cmd: ActuatorCommand,
    apply_res: AdapterWriteResult,
) -> None:
    """Propagate applied commands and P0/P1 emergency hold clears to shared-entity siblings."""
    # Skip failed writes (including coalesced dispatch_backoff) and rate-limited skips where
    # hardware state and adapter._last_applied_command did not advance to cmd.
    if apply_res.failed or not (
        apply_res.dispatched or (apply_res.coalesced and apply_res.reason != "rate_limited")
    ):
        return
    watched_set = set(_normalized_watched_ids(adapter))
    if not watched_set:
        return
    clear_emergency_hold = apply_res.dispatched and cmd.priority.outranks_or_equals(
        PriorityTier.P1_CROP_AND_MOLD_GUARD
    )
    for other in coordinator.adapters.values():
        if other is adapter or not watched_set.intersection(_normalized_watched_ids(other)):
            continue
        # Clear sibling manual holds on P0/P1 emergency dispatch before syncing command state
        # so an emergency takeover on a dual-role entity never leaves the sibling role held.
        if clear_emergency_hold:
            coordinator.override_tracker.clear_hold(other.actuator_id)
        try:
            other.sync_sibling_command(cmd)
        except Exception:
            _LOGGER.exception(
                "Unexpected error syncing sibling adapter %s after %s command",
                other.actuator_id,
                cmd.actuator_id,
            )


async def _async_apply_and_sync(
    coordinator: KrautControlCoordinator,
    adapter: HardwareAdapter,
    cmd: ActuatorCommand,
    *,
    now_utc: datetime,
    prev_by_actuator: Mapping[str, ActuatorStateSnapshot],
    status_key: str = "status",
    subentry_id: str | None = None,
    detail: str | None = None,
) -> None:
    """Apply one actuator command with exception isolation and sibling synchronization."""
    try:
        apply_res = await coordinator.activity.async_apply_tracked_command(
            coordinator.hass,
            adapter,
            cmd,
            prev_by_actuator.get(cmd.actuator_id),
            now_utc=now_utc,
            name=coordinator.growbox_display_name(),
            entry_id=coordinator.entry.entry_id,
            status_key=status_key,
            subentry_id=subentry_id,
            detail=detail,
            manual=_is_manual_command(coordinator, cmd, now_utc),
        )
    except Exception:
        _LOGGER.exception(
            "Unexpected error dispatching %s command to %s (%s); continuing remaining commands",
            cmd.role.value,
            cmd.actuator_id,
            cmd.reason_key,
        )
        return
    _sync_sibling_adapters(coordinator, adapter, cmd, apply_res)


async def async_dispatch_tent_command(
    coordinator: KrautControlCoordinator,
    cmd: ActuatorCommand,
    *,
    now_utc: datetime,
    winning_by_entity: Mapping[str, ActuatorCommand],
    prev_by_actuator: Mapping[str, ActuatorStateSnapshot],
) -> None:
    """Apply one winning tent actuator command and sync sibling adapters."""
    if (
        coordinator.stored_state.operating_mode is OperatingMode.ADVISOR
        and not _is_advisor_allowed_tent_command(cmd)
    ):
        return
    adapter = coordinator.adapters.get(cmd.actuator_id)
    if adapter is None:
        return
    # Skip if any watched entity of a multi-entity adapter was won by another role.
    if not _owns_all_watched_entities(adapter, cmd, winning_by_entity):
        return
    await _async_apply_and_sync(
        coordinator,
        adapter,
        cmd,
        now_utc=ensure_utc(now_utc),
        prev_by_actuator=prev_by_actuator,
    )


async def async_dispatch_irrigation_entry(
    coordinator: KrautControlCoordinator,
    entry_tuple: _IrrigationDispatchEntry,
    *,
    now_utc: datetime,
    prev_by_actuator: Mapping[str, ActuatorStateSnapshot],
    winning_by_entity: Mapping[str, ActuatorCommand] | None = None,
) -> None:
    """Apply one irrigation zone actuator command with zone-scoped logbook attribution."""
    cmd, z_id, z_name = entry_tuple
    if coordinator.stored_state.operating_mode is OperatingMode.ADVISOR and cmd.turn_on:
        return
    adapter = coordinator.adapters.get(cmd.actuator_id)
    if adapter is None:
        return
    if winning_by_entity is not None and not _owns_all_watched_entities(
        adapter, cmd, winning_by_entity
    ):
        return
    await _async_apply_and_sync(
        coordinator,
        adapter,
        cmd,
        now_utc=ensure_utc(now_utc),
        prev_by_actuator=prev_by_actuator,
        status_key="irrigation_status",
        subentry_id=z_id,
        detail=z_name,
    )


def _dispatch_sort_key(cmd: ActuatorCommand) -> tuple[int, bool]:
    """Sort commands by priority tier first, then cutoffs (OFF) ahead of turn-ons (ON)."""
    return (int(cmd.priority), cmd.turn_on)


def _partition_priority_buckets[ItemT](
    items: Iterable[ItemT],
    cmd_of: Callable[[ItemT], ActuatorCommand],
) -> tuple[list[ItemT], list[ItemT]]:
    """Split ``items`` into sorted P0/P1 safety and P2-P4 routine dispatch buckets."""
    high: list[ItemT] = []
    low: list[ItemT] = []
    for item in items:
        if cmd_of(item).priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
            high.append(item)
        else:
            low.append(item)
    high.sort(key=lambda item: _dispatch_sort_key(cmd_of(item)))
    low.sort(key=lambda item: _dispatch_sort_key(cmd_of(item)))
    return high, low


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
    now = ensure_utc(now_utc)
    dark_guard_active = snapshot.targets.dark_period_light_leak_guard and not result.is_lights_on
    tent_commands = deduplicate_commands(
        _eligible_tent_commands(
            coordinator,
            result.commands,
            dark_guard_active=dark_guard_active,
        )
    )
    irr_entries = select_winning_irrigation_commands(
        coordinator, irrigation_runtimes, prev_zone_states
    )
    # Register irrigation commands first so equal-rank P0 leak cutoffs preserve zone-scoped
    # irrigation Logbook attribution while higher-rank tent cutoffs still preempt lower-rank
    # irrigation pulses sharing the same valve or power relay.
    winning_by_entity: dict[str, ActuatorCommand] = {}
    _merge_entity_winners(
        coordinator,
        (item[0] for item in irr_entries),
        winning_by_entity,
    )
    _merge_entity_winners(coordinator, tent_commands, winning_by_entity)
    prev_by_actuator = {a.actuator_id: a for a in snapshot.actuators}

    high_irr, low_irr = _partition_priority_buckets(irr_entries, lambda item: item[0])
    high_tent, low_tent = _partition_priority_buckets(tent_commands, lambda cmd: cmd)

    # Safety-critical dispatch order: P0/P1 irrigation valve cutoffs first (flood/leak),
    # then P0/P1 tent cutoffs, then P2-P4 tent climate commands, then P2-P4 watering pulses.
    for item in high_irr:
        await async_dispatch_irrigation_entry(
            coordinator,
            item,
            now_utc=now,
            prev_by_actuator=prev_by_actuator,
            winning_by_entity=winning_by_entity,
        )
    for cmd in high_tent:
        await async_dispatch_tent_command(
            coordinator,
            cmd,
            now_utc=now,
            winning_by_entity=winning_by_entity,
            prev_by_actuator=prev_by_actuator,
        )
    for cmd in low_tent:
        await async_dispatch_tent_command(
            coordinator,
            cmd,
            now_utc=now,
            winning_by_entity=winning_by_entity,
            prev_by_actuator=prev_by_actuator,
        )
    for item in low_irr:
        await async_dispatch_irrigation_entry(
            coordinator,
            item,
            now_utc=now,
            prev_by_actuator=prev_by_actuator,
            winning_by_entity=winning_by_entity,
        )
