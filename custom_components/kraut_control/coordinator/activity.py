"""Coordinator Logbook lifecycle, safety, manual-hold, and action-hint activity helpers."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from collections.abc import Set as AbstractSet
from datetime import datetime
from typing import TYPE_CHECKING, Final

from ..activity_log import (
    async_fire_activity_event,
    priority_code,
    resolve_device_and_status_entity,
)
from ..coercion import ensure_utc, opt_str
from ..const import CONF_ROOM_NAME
from ..engine import ControllerStatus, PriorityTier, TickResult, ZoneKind
from ..identifiers import friendly_entity_name

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant

    from ..engine.models import SafetyEvent
    from . import KrautControlCoordinator
    from .irrigation import IrrigationZoneRuntime

__all__ = [
    "emit_lifecycle_activity",
    "emit_safety_and_hold_activities",
]

_GROWBOX_STATUS_KEY: Final = "status"
_IRRIGATION_STATUS_KEY: Final = "irrigation_status"
_LUNG_ROOM_STATUS_KEY: Final = "lung_room_status"


def emit_lifecycle_activity(
    coordinator: KrautControlCoordinator,
    *,
    kind: str,
    reason_key: str,
    from_state: str | int | float | None = None,
    to_state: str | int | float | None = None,
    detail: str | None = None,
) -> None:
    """Fire a lifecycle logbook activity event for this growbox."""
    clean_kind = opt_str(kind)
    if clean_kind is None:
        return
    clean_reason = opt_str(reason_key) or clean_kind
    device_id, status_eid = resolve_device_and_status_entity(
        coordinator.hass,
        entry_id=coordinator.entry.entry_id,
        status_key=_GROWBOX_STATUS_KEY,
    )
    async_fire_activity_event(
        coordinator.hass,
        name=coordinator.growbox_display_name(),
        kind=clean_kind,
        reason_key=clean_reason,
        entity_id=status_eid,
        device_id=device_id,
        from_state=from_state,
        to_state=to_state,
        detail=detail,
        entry_id=coordinator.entry.entry_id,
    )


def emit_safety_and_hold_activities(
    coordinator: KrautControlCoordinator,
    result: TickResult,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    *,
    now_utc: datetime,
) -> None:
    """Emit rising-edge activity events for P0/P1 safety alerts, manual holds, and action hints."""
    hass = coordinator.hass
    tracker = coordinator.activity
    now = ensure_utc(now_utc)
    name = coordinator.growbox_display_name()
    device_id, status_eid = resolve_device_and_status_entity(
        hass,
        entry_id=coordinator.entry.entry_id,
        status_key=_GROWBOX_STATUS_KEY,
    )
    lung_sub = coordinator.lung_room_subentry
    tent_safety_events = (
        tuple(ev for ev in result.safety_events if ev.zone is not ZoneKind.LUNG_ROOM)
        if lung_sub is not None
        else result.safety_events
    )
    room_safety_events = (
        tuple(ev for ev in result.safety_events if ev.zone is ZoneKind.LUNG_ROOM)
        if lung_sub is not None
        else ()
    )
    tent_logged = _emit_tent_safety_events(
        hass,
        growbox_name=name,
        status_eid=status_eid,
        device_id=device_id,
        result=result,
        events=tent_safety_events,
        logged_codes=tracker.logged_safety_codes,
        entry_id=coordinator.entry.entry_id,
    )
    if lung_sub is not None:
        lr_name = opt_str(lung_sub.data.get(CONF_ROOM_NAME)) or opt_str(lung_sub.title) or name
        room_logged = coordinator.domain_arbiter.room_logged_safety_codes(coordinator.room_key)
        if room_logged is not None:
            lr_active = _emit_lung_room_safety_events(
                hass,
                entry_id=coordinator.entry.entry_id,
                subentry_id=lung_sub.subentry_id,
                room_name=lr_name,
                events=room_safety_events,
                logged_codes=room_logged,
            )
            if lr_active or result.status is not ControllerStatus.STANDBY:
                coordinator.domain_arbiter.update_room_safety_codes(
                    coordinator.room_key,
                    coordinator.entry.entry_id,
                    lr_active,
                )
            tracker.logged_safety_codes = tent_logged
        else:
            lr_active = _emit_lung_room_safety_events(
                hass,
                entry_id=coordinator.entry.entry_id,
                subentry_id=lung_sub.subentry_id,
                room_name=lr_name,
                events=room_safety_events,
                logged_codes=tracker.logged_safety_codes,
            )
            tracker.logged_safety_codes = tent_logged | lr_active
    else:
        tracker.logged_safety_codes = tent_logged
    tracker.logged_irrigation_safety_codes = _emit_irrigation_safety_events(
        hass,
        entry_id=coordinator.entry.entry_id,
        growbox_name=name,
        irrigation_runtimes=irrigation_runtimes,
        logged_codes=tracker.logged_irrigation_safety_codes,
    )
    # Emit against stored_state.manual_holds (pre-post_holds sync) so tick.py's post-dispatch
    # retain_holds() remains the single sync point when P0/P1 clears a hold mid-tick.
    active_holds = {
        act_id: until
        for act_id, until in coordinator.stored_state.manual_holds.items()
        if act_id.strip()
    }
    tracker.emit_new_manual_holds(
        hass,
        active_holds=active_holds,
        adapters=coordinator.adapters,
        now_utc=now,
        name=name,
        status_eid=status_eid,
        device_id=device_id,
        entry_id=coordinator.entry.entry_id,
    )
    tracker.logged_action_hint_codes = _emit_action_hint_events(
        hass,
        growbox_name=name,
        status_eid=status_eid,
        device_id=device_id,
        result=result,
        logged_codes=tracker.logged_action_hint_codes,
        entry_id=coordinator.entry.entry_id,
    )


def _collect_high_priority_codes(
    events: Iterable[SafetyEvent],
) -> dict[str, PriorityTier]:
    """Collect active P0/P1 safety codes in first-seen order, keeping highest urgency per code."""
    active: dict[str, PriorityTier] = {}
    for ev in events:
        if not ev.priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
            continue
        code = opt_str(ev.code)
        if code is None:
            continue
        prev_priority = active.get(code)
        # Keep the most urgent tier (lower IntEnum value) when duplicate codes appear in one tick.
        if prev_priority is None or ev.priority < prev_priority:
            active[code] = ev.priority
    return active


def _format_fire_detector_detail(hass: HomeAssistant, result: TickResult) -> str | None:
    """Return comma-separated friendly names for detectors that triggered fire shutdown."""
    latch = result.fire_shutdown_latch
    if latch is None or not latch.triggered_by_entities:
        return None
    names = [friendly_entity_name(hass, eid) for eid in latch.triggered_by_entities]
    return ", ".join(names) if names else None


def _emit_tent_safety_events(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    status_eid: str | None,
    device_id: str | None,
    result: TickResult,
    events: Iterable[SafetyEvent],
    logged_codes: AbstractSet[str],
    entry_id: str | None = None,
) -> set[str]:
    active_by_code = _collect_high_priority_codes(events)
    for code, priority in active_by_code.items():
        if code not in logged_codes:
            detail = (
                _format_fire_detector_detail(hass, result)
                if code == "emergency_fire_shutdown"
                else None
            )
            async_fire_activity_event(
                hass,
                name=growbox_name,
                kind="safety",
                reason_key=code,
                entity_id=status_eid,
                device_id=device_id,
                priority=priority_code(priority),
                detail=detail,
                entry_id=entry_id,
            )
    return set(active_by_code)


def _emit_lung_room_safety_events(
    hass: HomeAssistant,
    *,
    entry_id: str,
    subentry_id: str,
    room_name: str,
    events: Iterable[SafetyEvent],
    logged_codes: AbstractSet[str],
) -> set[str]:
    """Emit rising-edge Lung-Room safety events on ``lung_room_status``."""
    active_by_code = _collect_high_priority_codes(events)
    new_events = [
        (code, priority) for code, priority in active_by_code.items() if code not in logged_codes
    ]
    if new_events:
        lr_dev_id, lr_status_eid = resolve_device_and_status_entity(
            hass,
            entry_id=entry_id,
            status_key=_LUNG_ROOM_STATUS_KEY,
            subentry_id=subentry_id,
        )
        for code, priority in new_events:
            async_fire_activity_event(
                hass,
                name=room_name,
                kind="safety",
                reason_key=code,
                entity_id=lr_status_eid,
                device_id=lr_dev_id,
                priority=priority_code(priority),
                entry_id=entry_id,
                subentry_id=subentry_id,
            )
    return set(active_by_code)


def _emit_irrigation_safety_events(
    hass: HomeAssistant,
    *,
    entry_id: str,
    growbox_name: str,
    irrigation_runtimes: Mapping[str, IrrigationZoneRuntime],
    logged_codes: AbstractSet[tuple[str, str]],
) -> set[tuple[str, str]]:
    active_irr_codes: set[tuple[str, str]] = set()
    for z_id, rt in irrigation_runtimes.items():
        if not z_id.strip():
            continue
        zone_active = _collect_high_priority_codes(rt.result.safety_events)
        active_irr_codes.update((z_id, code) for code in zone_active)
        new_events = [
            (code, priority)
            for code, priority in zone_active.items()
            if (z_id, code) not in logged_codes
        ]
        if not new_events:
            continue
        z_dev_id, z_status_eid = resolve_device_and_status_entity(
            hass,
            entry_id=entry_id,
            status_key=_IRRIGATION_STATUS_KEY,
            subentry_id=z_id,
        )
        zone_name = opt_str(rt.config.name) or growbox_name
        for code, priority in new_events:
            async_fire_activity_event(
                hass,
                name=zone_name,
                kind="safety",
                reason_key=code,
                entity_id=z_status_eid,
                device_id=z_dev_id,
                priority=priority_code(priority),
                entry_id=entry_id,
                subentry_id=z_id,
            )
    return active_irr_codes


def _emit_action_hint_events(
    hass: HomeAssistant,
    *,
    growbox_name: str,
    status_eid: str | None,
    device_id: str | None,
    result: TickResult,
    logged_codes: AbstractSet[str],
    entry_id: str | None = None,
) -> set[str]:
    """Emit rising-edge debounced Logbook events for active live action hints."""
    active_by_code: dict[str, str | None] = {}
    for hint in result.action_hints:
        code = opt_str(hint.code)
        if code is None:
            continue
        detail = opt_str(hint.detail_target)
        if code not in active_by_code or (active_by_code[code] is None and detail is not None):
            active_by_code[code] = detail
    for code, detail in active_by_code.items():
        if code not in logged_codes:
            async_fire_activity_event(
                hass,
                name=growbox_name,
                kind="action_hint",
                reason_key=code,
                entity_id=status_eid,
                device_id=device_id,
                detail=detail,
                entry_id=entry_id,
            )
    return set(active_by_code)
