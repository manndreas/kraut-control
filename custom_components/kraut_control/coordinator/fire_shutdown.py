"""P0 fire-shutdown inspection, sibling latch synchronization, and admin acknowledgement."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError

from ..coercion import ensure_utc, iter_entity_ids
from ..const import (
    CONF_FIRE_DETECTORS,
    CONF_ROOM_FIRE_DETECTORS,
    DOMAIN,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from ..engine import (
    FireShutdownLatch,
    FireShutdownOriginZone,
)
from ..frontend import async_notify_frontend_update
from ..identifiers import friendly_entity_name
from ..lung_room import merge_fire_shutdown_latches
from ..lung_room_siblings import iter_lung_room_siblings, lung_room_key
from ..models import KrautControlRuntimeData
from ..persistence import KrautControlStore
from ..telemetry import read_fire_detectors

if TYPE_CHECKING:
    from . import KrautControlCoordinator

__all__ = (
    "FireShutdownInspection",
    "async_acknowledge_fire_shutdown",
    "async_collect_sibling_unavailable_fire_triggers",
    "collect_entry_scope_fire_detectors",
    "inspect_entry_fire_shutdown_state",
    "inspect_fire_shutdown_state",
)


@dataclass(frozen=True, slots=True)
class FireShutdownInspection:
    """Single-source-of-truth P0 fire shutdown state for entities, repairs, actions, and UI."""

    active: bool
    latch: FireShutdownLatch | None
    origin_zone: FireShutdownOriginZone | None
    triggered_at_utc: datetime | None
    triggered_by_entities: tuple[str, ...]
    bound_detector_entities: tuple[str, ...]
    active_alarm_entities: tuple[str, ...]
    unavailable_detector_entities: tuple[str, ...]
    unavailable_trigger_entities: tuple[str, ...]
    can_acknowledge: bool
    requires_unavailable_confirm: bool


async def _async_clear_stored_fire_latch(coord: KrautControlCoordinator) -> None:
    """Clear ``coord.stored_state.fire_shutdown`` atomically with rollback on save error."""
    prev_latch = coord.stored_state.fire_shutdown
    coord.stored_state.fire_shutdown = None
    try:
        await coord.store.async_save(coord.stored_state)
    except BaseException:
        coord.stored_state.fire_shutdown = prev_latch
        raise


def collect_entry_scope_fire_detectors(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    room_key: str | None = None,
) -> tuple[str, ...]:
    """Collect deduplicated bound fire detectors across ``entry``, its Lung Room, and siblings."""
    collected: list[str] = list(iter_entity_ids(entry.options.get(CONF_FIRE_DETECTORS)))
    resolved_room_key = room_key if isinstance(room_key, str) and room_key.strip() else None
    raw_subentries = getattr(entry, "subentries", None)
    if isinstance(raw_subentries, Mapping):
        for sub in raw_subentries.values():
            if sub.subentry_type == SUBENTRY_TYPE_LUNG_ROOM:
                collected.extend(iter_entity_ids(sub.data.get(CONF_ROOM_FIRE_DETECTORS)))
                if resolved_room_key is None:
                    resolved_room_key = lung_room_key(sub)
                break
    if resolved_room_key is not None:
        config_entries = getattr(hass, "config_entries", None)
        if config_entries is not None and callable(getattr(config_entries, "async_entries", None)):
            for other_entry, other_sub in iter_lung_room_siblings(
                hass, exclude_entry_id=entry.entry_id, room_keys={resolved_room_key}
            ):
                collected.extend(iter_entity_ids(other_entry.options.get(CONF_FIRE_DETECTORS)))
                collected.extend(iter_entity_ids(other_sub.data.get(CONF_ROOM_FIRE_DETECTORS)))
    return iter_entity_ids(collected)


def _resolve_origin_zone_for_entry(
    entry_id: str,
    local_latch: FireShutdownLatch | None,
    effective_latch: FireShutdownLatch | None,
    *,
    entry_fire_ids: Sequence[str],
    active_alarm_ids: Sequence[str],
) -> FireShutdownOriginZone | None:
    """Resolve user-facing origin scope (growbox, lung_room, or sibling_growbox)."""
    if effective_latch is not None and effective_latch.active:
        if local_latch is not None and local_latch.active and local_latch.origin_zone is not None:
            return local_latch.origin_zone
        if (
            effective_latch.origin_zone == "growbox"
            and effective_latch.source_growbox_id is not None
            and effective_latch.source_growbox_id != entry_id
        ):
            return "sibling_growbox"
        if effective_latch.origin_zone is not None:
            return effective_latch.origin_zone
    if active_alarm_ids:
        entry_lower = {eid.lower() for eid in entry_fire_ids}
        if any(eid.lower() in entry_lower for eid in active_alarm_ids):
            return "growbox"
        return "lung_room"
    return None


def inspect_entry_fire_shutdown_state(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    *,
    stored_latch: FireShutdownLatch | None,
    result_latch: FireShutdownLatch | None = None,
    room_latch: FireShutdownLatch | None = None,
    room_key: str | None = None,
) -> FireShutdownInspection:
    """Inspect effective P0 fire shutdown state and live detectors for ``entry``."""
    merged_latch = merge_fire_shutdown_latches(
        merge_fire_shutdown_latches(stored_latch, result_latch, room_key=room_key),
        room_latch,
        room_key=room_key,
    )
    bound_ids = collect_entry_scope_fire_detectors(hass, entry, room_key=room_key)
    alarm_on, active_alarm_ids, unavailable_ids = read_fire_detectors(hass, bound_ids)

    latch_active = merged_latch is not None and merged_latch.active
    active = latch_active or alarm_on
    triggered_by = iter_entity_ids(
        (
            *(merged_latch.triggered_by_entities if merged_latch is not None else ()),
            *active_alarm_ids,
        )
    )
    triggered_lower = {eid.lower() for eid in triggered_by}
    unavailable_triggers = tuple(
        eid for eid in unavailable_ids if not triggered_lower or eid.lower() in triggered_lower
    )
    entry_own_detectors = iter_entity_ids(entry.options.get(CONF_FIRE_DETECTORS))
    origin_zone = (
        _resolve_origin_zone_for_entry(
            entry.entry_id,
            stored_latch,
            merged_latch,
            entry_fire_ids=entry_own_detectors,
            active_alarm_ids=active_alarm_ids,
        )
        if active
        else None
    )
    can_acknowledge = active and not active_alarm_ids
    requires_unavail_confirm = can_acknowledge and bool(unavailable_triggers)
    return FireShutdownInspection(
        active=active,
        latch=merged_latch if latch_active else None,
        origin_zone=origin_zone,
        triggered_at_utc=(
            ensure_utc(merged_latch.triggered_at_utc)
            if (merged_latch is not None and merged_latch.triggered_at_utc is not None)
            else None
        ),
        triggered_by_entities=triggered_by,
        bound_detector_entities=bound_ids,
        active_alarm_entities=active_alarm_ids,
        unavailable_detector_entities=unavailable_ids,
        unavailable_trigger_entities=unavailable_triggers,
        can_acknowledge=can_acknowledge,
        requires_unavailable_confirm=requires_unavail_confirm,
    )


def inspect_fire_shutdown_state(coord: KrautControlCoordinator) -> FireShutdownInspection:
    """Return single-source-of-truth P0 fire shutdown state for a loaded coordinator."""
    result_latch = coord.data.result.fire_shutdown_latch if coord.data is not None else None
    room_latch = coord.domain_arbiter.room_fire_latch(coord.room_key)
    return inspect_entry_fire_shutdown_state(
        coord.hass,
        coord.entry,
        stored_latch=coord.stored_state.fire_shutdown,
        result_latch=result_latch,
        room_latch=room_latch,
        room_key=coord.room_key,
    )


def _format_detector_list(hass: HomeAssistant, entity_ids: Sequence[str]) -> str:
    """Format human-readable detector labels for validation errors."""
    return ", ".join(friendly_entity_name(hass, eid) for eid in entity_ids)


async def async_collect_sibling_unavailable_fire_triggers(
    hass: HomeAssistant,
    entry: ConfigEntry[Any],
    room_key: str | None,
) -> tuple[str, ...]:
    """Return unavailable trigger detectors across sharing siblings' own persisted latches."""
    if not isinstance(room_key, str) or not room_key.strip():
        return ()
    unavailable: list[str] = []
    seen_ids: set[str] = set()
    for other_entry, _other_sub in iter_lung_room_siblings(
        hass, exclude_entry_id=entry.entry_id, room_keys={room_key}
    ):
        if other_entry.entry_id in seen_ids:
            continue
        seen_ids.add(other_entry.entry_id)
        runtime: object = (
            getattr(other_entry, "runtime_data", None)
            if other_entry.state is ConfigEntryState.LOADED
            else None
        )
        if isinstance(runtime, KrautControlRuntimeData) and not runtime.coordinator.is_unloading:
            other_coord = runtime.coordinator
            other_latch = other_coord.stored_state.fire_shutdown
            other_result_latch = (
                other_coord.data.result.fire_shutdown_latch
                if other_coord.data is not None
                else None
            )
        else:
            other_store = KrautControlStore(hass, other_entry.entry_id)
            other_state = await other_store.async_load(persist_migration=False)
            other_latch = other_state.fire_shutdown
            other_result_latch = None
        if other_latch is None and other_result_latch is None:
            continue
        other_inspection = inspect_entry_fire_shutdown_state(
            hass,
            other_entry,
            stored_latch=other_latch,
            result_latch=other_result_latch,
            room_latch=None,
            room_key=room_key,
        )
        if other_inspection.requires_unavailable_confirm:
            unavailable.extend(other_inspection.unavailable_trigger_entities)
    return iter_entity_ids(unavailable)


async def _async_clear_sibling_fire_latches(
    coord: KrautControlCoordinator,
    room_key: str,
    *,
    allow_unavailable: bool = False,
) -> list[KrautControlCoordinator]:
    """Clear persisted fire latches on sharing siblings whose own detectors allow ack."""
    loaded_to_refresh: list[KrautControlCoordinator] = []
    seen_ids: set[str] = set()
    for other_entry, _other_sub in iter_lung_room_siblings(
        coord.hass, exclude_entry_id=coord.entry.entry_id, room_keys={room_key}
    ):
        if other_entry.entry_id in seen_ids:
            continue
        seen_ids.add(other_entry.entry_id)
        runtime: object = (
            getattr(other_entry, "runtime_data", None)
            if other_entry.state is ConfigEntryState.LOADED
            else None
        )
        if isinstance(runtime, KrautControlRuntimeData) and not runtime.coordinator.is_unloading:
            other_coord = runtime.coordinator
            async with other_coord.tick_lock:
                other_inspection = inspect_entry_fire_shutdown_state(
                    coord.hass,
                    other_entry,
                    stored_latch=other_coord.stored_state.fire_shutdown,
                    result_latch=(
                        other_coord.data.result.fire_shutdown_latch
                        if other_coord.data is not None
                        else None
                    ),
                    room_latch=None,
                    room_key=room_key,
                )
                if other_inspection.active_alarm_entities or (
                    not allow_unavailable and other_inspection.requires_unavailable_confirm
                ):
                    continue
                if other_coord.stored_state.fire_shutdown is not None:
                    await _async_clear_stored_fire_latch(other_coord)
                other_coord.activity.logged_safety_codes.discard("emergency_fire_shutdown")
                other_coord.emit_lifecycle_activity(
                    kind="fire_shutdown_acknowledged",
                    reason_key="fire_shutdown_acknowledged",
                )
            loaded_to_refresh.append(other_coord)
        else:
            # Also clear unloaded/disabled siblings' persisted store so re-enabling them later
            # does not re-introduce a stale acknowledged shared-room latch.
            other_store = KrautControlStore(coord.hass, other_entry.entry_id)
            other_state = await other_store.async_load(persist_migration=False)
            other_inspection = inspect_entry_fire_shutdown_state(
                coord.hass,
                other_entry,
                stored_latch=other_state.fire_shutdown,
                room_latch=None,
                room_key=room_key,
            )
            if other_inspection.active_alarm_entities or (
                not allow_unavailable and other_inspection.requires_unavailable_confirm
            ):
                continue
            if other_state.fire_shutdown is not None:
                other_state.fire_shutdown = None
                await other_store.async_save(other_state)
    return loaded_to_refresh


async def async_acknowledge_fire_shutdown(
    coord: KrautControlCoordinator,
    *,
    allow_unavailable: bool = False,
) -> None:
    """Manually acknowledge and clear a latched P0 fire shutdown after physical inspection."""
    growbox_name = coord.growbox_display_name()
    cleared_room_key: str | None = None
    async with coord.tick_lock:
        inspection = inspect_fire_shutdown_state(coord)
        if inspection.active_alarm_entities:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="fire_detector_still_active",
                translation_placeholders={
                    "growbox": growbox_name,
                    "detectors": _format_detector_list(
                        coord.hass, inspection.active_alarm_entities
                    ),
                },
            )
        if not inspection.active:
            return
        if not allow_unavailable:
            sibling_unavail = await async_collect_sibling_unavailable_fire_triggers(
                coord.hass,
                coord.entry,
                coord.room_key,
            )
            blocked_unavail = iter_entity_ids(
                (*inspection.unavailable_trigger_entities, *sibling_unavail)
            )
            if blocked_unavail:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="fire_detector_unavailable_ack_blocked",
                    translation_placeholders={
                        "growbox": growbox_name,
                        "detectors": _format_detector_list(coord.hass, blocked_unavail),
                    },
                )
        await _async_clear_stored_fire_latch(coord)
        coord.domain_arbiter.clear_room_fire_latch(coord.room_key)
        coord.activity.logged_safety_codes.discard("emergency_fire_shutdown")
        coord.emit_lifecycle_activity(
            kind="fire_shutdown_acknowledged",
            reason_key="fire_shutdown_acknowledged",
        )
        cleared_room_key = coord.room_key

    # Clear sharing siblings outside coord.tick_lock so lock ordering can never deadlock.
    siblings_to_refresh: list[KrautControlCoordinator] = []
    if cleared_room_key is not None:
        siblings_to_refresh = await _async_clear_sibling_fire_latches(
            coord,
            cleared_room_key,
            allow_unavailable=allow_unavailable,
        )

    await coord.async_refresh()
    async_notify_frontend_update(coord.hass, entry_id=coord.entry.entry_id, topic="tick")
    for sibling_coord in siblings_to_refresh:
        if not sibling_coord.is_unloading:
            await sibling_coord.async_refresh()
            async_notify_frontend_update(
                coord.hass, entry_id=sibling_coord.entry.entry_id, topic="tick"
            )
