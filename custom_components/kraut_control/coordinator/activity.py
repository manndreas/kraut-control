"""Logbook activity and Home Assistant service-context attribution helpers for the coordinator."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.core import Context

from ..activity_log import (
    async_fire_activity_event,
    async_fire_command_event,
    command_state_transition,
    is_manual_command_reason,
    priority_code,
    resolve_device_and_status_entity,
)
from ..engine import ActuatorCommand, ActuatorStateSnapshot, PriorityTier, TickResult

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant

    from . import KrautControlCoordinator
    from .irrigation import IrrigationZoneRuntime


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
    resumed_from_hold = coordinator.activity.resumed_from_hold(cmd.actuator_id)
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
    log_full = coordinator.activity.debouncer.will_log_command(cmd)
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


def emit_safety_and_hold_activities(
    coordinator: KrautControlCoordinator,
    result: TickResult,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    *,
    now_utc: datetime,
) -> None:
    """Emit rising-edge activity events for P0/P1 safety events and manual holds."""
    hass = coordinator.hass
    tracker = coordinator.activity
    name = coordinator.growbox_display_name()
    device_id, status_eid = resolve_device_and_status_entity(
        hass,
        entry_id=coordinator.entry.entry_id,
        status_key="status",
    )
    tracker.logged_safety_codes = _emit_tent_safety_events(
        hass,
        growbox_name=name,
        status_eid=status_eid,
        device_id=device_id,
        result=result,
        logged_codes=tracker.logged_safety_codes,
    )
    tracker.logged_irrigation_safety_codes = _emit_irrigation_safety_events(
        hass,
        entry_id=coordinator.entry.entry_id,
        irrigation_runtimes=irrigation_runtimes,
        logged_codes=tracker.logged_irrigation_safety_codes,
    )
    tracker.emit_new_manual_holds(
        hass,
        active_holds=coordinator.stored_state.manual_holds,
        adapters=coordinator.adapters,
        now_utc=now_utc,
        name=name,
        status_eid=status_eid,
        device_id=device_id,
    )
    tracker.logged_action_hint_codes = _emit_action_hint_events(
        hass,
        growbox_name=name,
        status_eid=status_eid,
        device_id=device_id,
        result=result,
        logged_codes=tracker.logged_action_hint_codes,
    )


def _emit_tent_safety_events(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    status_eid: str | None,
    device_id: str | None,
    result: TickResult,
    logged_codes: set[str],
) -> set[str]:
    active_high_codes: set[str] = set()
    for ev in result.safety_events:
        if not ev.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
            continue
        active_high_codes.add(ev.code)
        if ev.code not in logged_codes:
            async_fire_activity_event(
                hass,
                name=growbox_name,
                kind="safety",
                reason_key=ev.code,
                entity_id=status_eid,
                device_id=device_id,
                priority=priority_code(ev.priority),
            )
    return active_high_codes


def _emit_irrigation_safety_events(
    hass: HomeAssistant,
    *,
    entry_id: str,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    logged_codes: set[tuple[str, str]],
) -> set[tuple[str, str]]:
    active_irr_codes: set[tuple[str, str]] = set()
    for z_id, rt in irrigation_runtimes.items():
        for ev in rt.result.safety_events:
            if not ev.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
                continue
            irr_key = (z_id, ev.code)
            active_irr_codes.add(irr_key)
            if irr_key not in logged_codes:
                z_dev_id, z_status_eid = resolve_device_and_status_entity(
                    hass,
                    entry_id=entry_id,
                    status_key="irrigation_status",
                    subentry_id=z_id,
                )
                async_fire_activity_event(
                    hass,
                    name=rt.config.name,
                    kind="safety",
                    reason_key=ev.code,
                    entity_id=z_status_eid,
                    device_id=z_dev_id,
                    priority=priority_code(ev.priority),
                )
    return active_irr_codes


def _emit_action_hint_events(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    status_eid: str | None,
    device_id: str | None,
    result: TickResult,
    logged_codes: set[str],
) -> set[str]:
    """Emit rising-edge debounced Logbook events for active live action hints."""
    active_codes: set[str] = set()
    for hint in result.action_hints:
        active_codes.add(hint.code)
        if hint.code not in logged_codes:
            async_fire_activity_event(
                hass,
                name=growbox_name,
                kind="action_hint",
                reason_key=hint.code,
                entity_id=status_eid,
                device_id=device_id,
                detail=hint.detail_target,
            )
    return active_codes
