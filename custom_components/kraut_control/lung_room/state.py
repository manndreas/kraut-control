"""Shared Lung-Room runtime state, fire-latch merging, hold/exclusion registry, and diagnostics."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime

from homeassistant.core import HomeAssistant

from ..activity_log import ActuatorActivityTracker
from ..adapters import (
    HardwareAdapter,
    ManualOverrideTracker,
    RoomVentilationAdapter,
)
from ..coercion import dedupe_entity_ids, ensure_utc, opt_str
from ..engine import (
    FireShutdownLatch,
    LungRoomArbitrationResult,
    LungRoomDemand,
    SharedLungRoomTargets,
    ZoneKind,
    evaluate_actuator_power_faults,
)
from ..entity_state import is_missing_or_unavailable
from .config import _RoomConfigSignature

__all__ = [
    "merge_fire_shutdown_latches",
]


def merge_fire_shutdown_latches(
    existing: FireShutdownLatch | None,
    incoming: FireShutdownLatch | None,
    *,
    room_key: str | None = None,
) -> FireShutdownLatch | None:
    """Return the fail-safe union of two optional P0 fire shutdown latches."""
    left = existing if (isinstance(existing, FireShutdownLatch) and existing.active) else None
    right = incoming if (isinstance(incoming, FireShutdownLatch) and incoming.active) else None
    if left is None and right is None:
        return None
    if left is None:
        assert right is not None
        return replace(
            right,
            triggered_at_utc=(
                ensure_utc(right.triggered_at_utc) if right.triggered_at_utc is not None else None
            ),
            triggered_by_entities=dedupe_entity_ids(right.triggered_by_entities),
            room_key=room_key if room_key is not None else right.room_key,
        )
    if right is None:
        return replace(
            left,
            triggered_at_utc=(
                ensure_utc(left.triggered_at_utc) if left.triggered_at_utc is not None else None
            ),
            triggered_by_entities=dedupe_entity_ids(left.triggered_by_entities),
            room_key=room_key if room_key is not None else left.room_key,
        )
    left_ts = ensure_utc(left.triggered_at_utc) if left.triggered_at_utc is not None else None
    right_ts = ensure_utc(right.triggered_at_utc) if right.triggered_at_utc is not None else None
    if left_ts is None:
        earliest = right_ts
    elif right_ts is None:
        earliest = left_ts
    else:
        earliest = min(left_ts, right_ts)
    return FireShutdownLatch(
        active=True,
        triggered_at_utc=earliest,
        triggered_by_entities=dedupe_entity_ids(
            left.triggered_by_entities, right.triggered_by_entities
        ),
        origin_zone=left.origin_zone or right.origin_zone,
        source_growbox_id=left.source_growbox_id or right.source_growbox_id,
        room_key=room_key or left.room_key or right.room_key,
    )


@dataclass(slots=True)
class _SharedRoomRuntime:
    """Shared adapters and active per-growbox demands for one Lung Room."""

    room_key: str
    targets: SharedLungRoomTargets
    active_config: _RoomConfigSignature
    override_tracker: ManualOverrideTracker
    adapters: dict[str, HardwareAdapter]
    ventilation_adapter: RoomVentilationAdapter | None
    demands: dict[str, LungRoomDemand]
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    registered_entries: set[str] = field(default_factory=set)
    member_subentries: dict[str, tuple[str, str]] = field(default_factory=dict)
    member_configs: dict[str, _RoomConfigSignature] = field(default_factory=dict)
    member_refresh_callbacks: dict[str, Callable[[], object]] = field(default_factory=dict)
    activity: ActuatorActivityTracker = field(default_factory=ActuatorActivityTracker)
    safety_codes_by_entry: dict[str, set[str]] = field(default_factory=dict)
    was_standby: bool = True
    last_result: LungRoomArbitrationResult | None = None
    room_fire_latch: FireShutdownLatch | None = None


def resolve_room_actuator_id(
    room: _SharedRoomRuntime,
    actuator_id: str,
) -> str | None:
    """Resolve ``actuator_id`` against ``room.adapters`` (case- and whitespace-insensitive)."""
    if actuator_id in room.adapters:
        return actuator_id
    cleaned = opt_str(actuator_id)
    if cleaned is not None and (normalized := cleaned.lower()) in room.adapters:
        return normalized
    return None


def room_display_name(
    room: _SharedRoomRuntime,
    primary_entry_id: str | None = None,
) -> str | None:
    """Return the user-facing display name for ``room`` from its member subentries."""
    if primary_entry_id is not None and primary_entry_id in room.member_subentries:
        return room.member_subentries[primary_entry_id][1]
    if room.member_subentries:
        return next(iter(room.member_subentries.values()))[1]
    return None


def set_room_exclusion_on_runtime(
    room: _SharedRoomRuntime,
    actuator_id: str,
    until_utc: datetime | None,
) -> bool:
    """Exclude one actuator on ``room`` until ``until_utc`` (or indefinitely)."""
    resolved_id = resolve_room_actuator_id(room, actuator_id)
    if resolved_id is None:
        return False
    room.override_tracker.set_exclusion(
        resolved_id,
        ensure_utc(until_utc) if until_utc is not None else None,
    )
    room.activity.forget_actuator(resolved_id)
    # Drop any saved pre-override snapshot so exiting standby won't overwrite manual control.
    if room.ventilation_adapter is not None and room.targets.ventilation_id == resolved_id:
        room.ventilation_adapter.clear_transient_snapshot()
    return True


def clear_room_exclusion_on_runtime(
    room: _SharedRoomRuntime,
    actuator_id: str | None = None,
) -> bool:
    """Clear exclusion and manual hold on one actuator (or all) on ``room``."""
    resolved_id: str | None = None
    if actuator_id is not None:
        resolved_id = resolve_room_actuator_id(room, actuator_id)
        if resolved_id is None:
            return False
    room.override_tracker.clear_exclusion(resolved_id)
    room.override_tracker.clear_hold(resolved_id)
    if resolved_id is not None:
        room.activity.forget_actuator(resolved_id)
    else:
        room.activity.reset()
    return True


def restore_room_exclusions_on_runtime(
    room: _SharedRoomRuntime,
    exclusions: Mapping[str, datetime | None],
    *,
    now_utc: datetime,
) -> None:
    """Restore persisted exclusions for actuators belonging to ``room``."""
    now = ensure_utc(now_utc)
    scoped: dict[str, datetime | None] = {}
    for aid, until in exclusions.items():
        resolved_id = resolve_room_actuator_id(room, aid)
        if resolved_id is None:
            continue
        norm_until = ensure_utc(until) if until is not None else None
        # Keep indefinite (None) or the latest expiry if mixed-case duplicate keys exist.
        if resolved_id in scoped:
            prev = scoped[resolved_id]
            if prev is None or (norm_until is not None and prev >= norm_until):
                continue
        scoped[resolved_id] = norm_until
    if scoped:
        room.override_tracker.restore_exclusions(scoped, now_utc=now)


def is_primary_room_entry_on_runtime(room: _SharedRoomRuntime, entry_id: str) -> bool:
    """Return True when ``entry_id`` owns shared Lung-Room repair issues for ``room``."""
    # Preserve registration order (preferring active-control members over standby tents) so
    # repair ownership stays stable when additional growboxes join the shared room.
    for eid in room.member_subentries:
        demand = room.demands.get(eid)
        if demand is not None and demand.operating_mode.is_active_control:
            return eid == entry_id
    return next(iter(room.member_subentries), entry_id) == entry_id


def detach_room_member(room: _SharedRoomRuntime, entry_id: str) -> bool:
    """Remove ``entry_id`` from all membership maps; return True if it was present."""
    was_member = (
        entry_id in room.registered_entries
        or entry_id in room.member_subentries
        or entry_id in room.member_configs
        or entry_id in room.member_refresh_callbacks
        or entry_id in room.demands
        or entry_id in room.safety_codes_by_entry
    )
    room.registered_entries.discard(entry_id)
    room.member_subentries.pop(entry_id, None)
    room.member_configs.pop(entry_id, None)
    room.member_refresh_callbacks.pop(entry_id, None)
    room.demands.pop(entry_id, None)
    room.safety_codes_by_entry.pop(entry_id, None)
    room.activity.logged_safety_codes = (
        set().union(*room.safety_codes_by_entry.values()) if room.safety_codes_by_entry else set()
    )
    return was_member


def iter_unavailable_watched(
    hass: HomeAssistant,
    room: _SharedRoomRuntime,
) -> Iterator[tuple[str, str]]:
    """Yield ``(actuator_id, watched_entity_id)`` pairs whose HA state is unavailable."""
    for act_id, adapter in room.adapters.items():
        for eid in adapter.watched_entity_ids:
            if is_missing_or_unavailable(hass, eid):
                yield act_id, eid


def failed_room_entities_for_runtime(room: _SharedRoomRuntime) -> tuple[str, ...]:
    """Return watched entity IDs on ``room`` actuators whose last command failed."""
    return tuple(
        dict.fromkeys(
            eid
            for adapter in room.adapters.values()
            if adapter.last_dispatch_failed
            for eid in adapter.watched_entity_ids
        )
    )


def power_fault_room_entities_for_runtime(
    room: _SharedRoomRuntime,
    *,
    now_utc: datetime,
) -> tuple[str, ...]:
    """Return ``room`` actuator entity IDs commanded on but drawing near-zero watts."""
    last_res = room.last_result
    if last_res is None or last_res.all_standby or last_res.window_open_paused:
        return ()
    now = ensure_utc(now_utc)
    snapshots = tuple(adapter.read_snapshot(now_utc=now) for adapter in room.adapters.values())
    events = evaluate_actuator_power_faults(
        snapshots,
        last_res.commands,
        now,
        zone=ZoneKind.LUNG_ROOM,
    )
    return tuple(dict.fromkeys(ev.target_id for ev in events if ev.target_id))
