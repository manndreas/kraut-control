"""Logbook activity and Home Assistant service-context attribution helpers for the coordinator."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.core import Context

from ..engine import ActuatorCommand, ActuatorStateSnapshot
from ..logbook import (
    async_fire_activity_event,
    async_fire_command_event,
    command_state_transition,
    is_manual_command_reason,
    priority_code,
    resolve_device_and_status_entity,
)

if TYPE_CHECKING:
    from . import KrautControlCoordinator


def emit_lifecycle_activity(
    coordinator: KrautControlCoordinator,
    *,
    kind: str,
    reason_key: str,
    from_state: str | None = None,
    to_state: str | None = None,
    detail: str | None = None,
) -> None:
    """Fire a lifecycle logbook activity event for this growbox."""
    device_id, status_eid = resolve_device_and_status_entity(
        coordinator.hass,
        entry_id=coordinator.entry.entry_id,
        status_key="status",
    )
    async_fire_activity_event(
        coordinator.hass,
        name=coordinator.growbox_display_name(),
        kind=kind,
        reason_key=reason_key,
        entity_id=status_eid,
        device_id=device_id,
        from_state=from_state,
        to_state=to_state,
        detail=detail,
    )


def emit_command_activity(
    coordinator: KrautControlCoordinator,
    cmd: ActuatorCommand,
    prev_snap: ActuatorStateSnapshot | None,
    *,
    subentry_id: str | None = None,
    status_key: str = "status",
    detail: str | None = None,
    manual: bool = False,
    context: Context | None = None,
) -> None:
    """Emit a full actuator logbook activity event linked to ``context``."""
    device_id, status_eid = resolve_device_and_status_entity(
        coordinator.hass,
        entry_id=coordinator.entry.entry_id,
        status_key=status_key,
        subentry_id=subentry_id,
    )
    from_st, to_st = command_state_transition(cmd, prev_snap)
    # Peek only; dispatch.py clears the flag once async_apply dispatches or coalesces.
    resumed_from_hold = cmd.actuator_id in coordinator._pending_hold_release_log
    async_fire_activity_event(
        coordinator.hass,
        name=coordinator.growbox_display_name(),
        kind="actuator",
        reason_key=cmd.reason_key,
        entity_id=status_eid,
        device_id=device_id,
        role=cmd.role.value,
        target_entity_id=cmd.actuator_id,
        from_state=from_st,
        to_state=to_st,
        priority=priority_code(cmd.priority),
        detail=detail,
        from_manual_hold=resumed_from_hold,
        manual=manual,
        context=context,
    )


def build_command_before_dispatch(
    coordinator: KrautControlCoordinator,
    cmd: ActuatorCommand,
    prev_snap: ActuatorStateSnapshot | None,
    *,
    now_utc: datetime,
    subentry_id: str | None = None,
    status_key: str = "status",
    detail: str | None = None,
) -> tuple[bool, Callable[[Context], None]]:
    """Create a pre-dispatch Logbook attribution hook sharing the service call ``Context``."""
    # Peek only; caller records in the debouncer after async_apply confirms dispatch.
    log_full = coordinator._activity_debouncer.will_log_command(cmd)
    maint_until = coordinator.stored_state.maintenance_pause_until
    manual = is_manual_command_reason(
        cmd.reason_key,
        maintenance_pause_active=maint_until is not None and maint_until > now_utc,
    )

    # Fire using the service call's Context so HA Logbook attributes the entity state change;
    # debounced ticks still emit the lightweight command event without spamming activity cards.
    def _before_dispatch(ctx: Context) -> None:
        if log_full:
            emit_command_activity(
                coordinator,
                cmd,
                prev_snap,
                subentry_id=subentry_id,
                status_key=status_key,
                detail=detail,
                manual=manual,
                context=ctx,
            )
        else:
            async_fire_command_event(
                coordinator.hass,
                name=coordinator.growbox_display_name(),
                role=cmd.role.value,
                reason_key=cmd.reason_key,
                target_entity_id=cmd.actuator_id,
                detail=detail,
                manual=manual,
                context=ctx,
            )

    return log_full, _before_dispatch
