"""Actuator exclusion mutations and shared Lung-Room exclusion sibling sync."""

from __future__ import annotations

import logging
from collections.abc import Iterable, Mapping
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.util import dt as dt_util

from ..activity_log import async_fire_activity_event, resolve_device_and_status_entity
from ..coercion import ensure_utc, opt_str
from ..const import CONF_ROOM_NAME, DOMAIN
from ..identifiers import strip_actuator_role_prefix
from ..models import KrautControlRuntimeData
from .config import sanitize_duration_minutes

if TYPE_CHECKING:
    from ..adapters import HardwareAdapter
    from . import KrautControlCoordinator

__all__ = (
    "async_set_actuator_exclusion",
    "async_sync_room_exclusions_to_siblings",
)

_LOGGER = logging.getLogger(__name__)
_MAX_EXCLUSION_UTC: Final = datetime.max.replace(tzinfo=UTC)


def _restore_mapping[V](target: dict[str, V], snapshot: Mapping[str, V]) -> None:
    """Restore ``target`` in place from ``snapshot`` without breaking dict references."""
    target.clear()
    target.update(snapshot)


def _same_optional_utc(left: datetime | None, right: datetime | None) -> bool:
    """Compare two optional deadlines safely across naive and aware timestamps."""
    if left is None or right is None:
        return left is right
    return ensure_utc(left) == ensure_utc(right)


def _same_stored_utc(existing: datetime | None, target: datetime | None) -> bool:
    """Return True when ``existing`` is already normalized UTC and equals ``target``."""
    if existing is None or target is None:
        return existing is target
    return existing.tzinfo is UTC and existing == target


def _safe_add_delta(base_utc: datetime, delta: timedelta) -> datetime:
    """Add ``delta`` to UTC ``base_utc``, clamping at ``datetime.max`` instead of overflowing."""
    if delta > _MAX_EXCLUSION_UTC - base_utc:
        return _MAX_EXCLUSION_UTC
    return base_utc + delta


def _latest_utc(*candidates: datetime | None) -> datetime | None:
    """Return the latest UTC-normalized timestamp among non-None ``candidates``."""
    latest: datetime | None = None
    for candidate in candidates:
        if candidate is None:
            continue
        cand_utc = ensure_utc(candidate)
        if latest is None or cand_utc > latest:
            latest = cand_utc
    return latest


def _resolve_matching_adapter_ids(
    adapters: Mapping[str, HardwareAdapter],
    target_id: str,
) -> list[str]:
    """Return canonical adapter keys matching ``target_id`` (case- and role-prefix-aware).

    Matching any key expands to all sibling role-prefixed adapters sharing the same
    physical entity (e.g. ``climate.*`` + ``cooler:climate.*``) so dual-role devices
    are excluded or resumed together.
    """
    if not target_id:
        return []
    target_lower = target_id.lower()
    physical_keys: set[str] = set()
    for aid in adapters:
        stripped_lower = strip_actuator_role_prefix(aid).lower()
        if aid.lower() == target_lower or stripped_lower == target_lower:
            physical_keys.add(stripped_lower)
    if not physical_keys:
        return []
    return [aid for aid in adapters if strip_actuator_role_prefix(aid).lower() in physical_keys]


def _resolve_managed_actuator(
    coordinator: KrautControlCoordinator,
    target_id: str,
) -> tuple[bool, list[str], HardwareAdapter]:
    """Resolve ``target_id`` against tent or shared Lung-Room adapters, or raise validation error."""
    matching_tent_ids = _resolve_matching_adapter_ids(coordinator.adapters, target_id)
    if matching_tent_ids:
        return True, matching_tent_ids, coordinator.adapters[matching_tent_ids[0]]

    room_adapters = coordinator.room_adapters
    matching_room_ids = _resolve_matching_adapter_ids(room_adapters, target_id)
    if matching_room_ids:
        return False, matching_room_ids, room_adapters[matching_room_ids[0]]

    raise ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key="actuator_not_managed",
        translation_placeholders={
            "actuator": target_id,
            "growbox": coordinator.growbox_display_name(),
        },
    )


def _resolve_exclusion_until(
    coordinator: KrautControlCoordinator,
    *,
    is_tent_act: bool,
    matching_ids: list[str],
    now_utc: datetime,
    duration_minutes: float | None,
    extend: bool,
) -> datetime | None:
    """Calculate the UTC expiry timestamp for a new or extended actuator exclusion."""
    if duration_minutes is None:
        return None
    current_utc = ensure_utc(now_utc)
    add_delta = timedelta(minutes=sanitize_duration_minutes(duration_minutes))
    if not extend:
        return _safe_add_delta(current_utc, add_delta)

    # Extend from the latest active exclusion or manual hold so "+N min" stacks naturally.
    existing_until: datetime | None = None
    if is_tent_act:
        for act_id in matching_ids:
            _, excl_until = coordinator.override_tracker.exclusion_state(
                act_id, now_utc=current_utc
            )
            hold_until = coordinator.override_tracker.hold_until(act_id, now_utc=current_utc)
            existing_until = _latest_utc(existing_until, excl_until, hold_until)
    else:
        room_exclusions = coordinator.domain_arbiter.active_room_exclusions(
            coordinator.room_key, now_utc=current_utc
        )
        room_holds = coordinator.domain_arbiter.active_room_holds(
            coordinator.room_key, now_utc=current_utc
        )
        for room_act_id in matching_ids:
            existing_until = _latest_utc(
                existing_until,
                room_exclusions.get(room_act_id),
                room_holds.get(room_act_id),
            )

    base_utc = (
        existing_until
        if existing_until is not None and existing_until > current_utc
        else current_utc
    )
    return _safe_add_delta(base_utc, add_delta)


def _prune_expired_exclusions(
    excluded_map: dict[str, datetime | None],
    *,
    now_utc: datetime,
) -> list[str]:
    """Remove timed exclusions expired at or before ``now_utc`` and return pruned IDs."""
    current_utc = ensure_utc(now_utc)
    expired_ids = [
        aid
        for aid, deadline in excluded_map.items()
        if deadline is not None and ensure_utc(deadline) <= current_utc
    ]
    for aid in expired_ids:
        excluded_map.pop(aid, None)
    return expired_ids


def _apply_stored_exclusion_delta(
    coordinator: KrautControlCoordinator,
    *,
    is_tent_act: bool,
    matching_ids: list[str],
    excluded: bool,
    until_utc: datetime | None,
    now_utc: datetime,
) -> list[str]:
    """Mutate ``coordinator.stored_state`` for an exclusion change and prune expired entries."""
    excluded_map = coordinator.stored_state.excluded_actuators
    pruned_ids = _prune_expired_exclusions(excluded_map, now_utc=now_utc)
    if excluded:
        for aid in matching_ids:
            excluded_map[aid] = until_utc
    else:
        for aid in matching_ids:
            excluded_map.pop(aid, None)
    if is_tent_act:
        for aid in matching_ids:
            coordinator.stored_state.manual_holds.pop(aid, None)
    return pruned_ids


def _commit_runtime_exclusion(
    coordinator: KrautControlCoordinator,
    *,
    is_tent_act: bool,
    matching_ids: list[str],
    excluded: bool,
    until_utc: datetime | None,
    pruned_ids: list[str],
) -> None:
    """Commit live tracker, arbiter, and debouncer state after storage persistence succeeds."""
    for pruned_id in pruned_ids:
        coordinator.activity.debouncer.forget(pruned_id)
    if is_tent_act:
        coordinator.apply_tent_actuator_exclusion(
            matching_ids,
            excluded=excluded,
            until_utc=until_utc,
        )
        return
    for room_act_id in matching_ids:
        if excluded:
            coordinator.domain_arbiter.set_room_exclusion(
                coordinator.room_key, room_act_id, until_utc
            )
        else:
            coordinator.domain_arbiter.clear_room_exclusion(coordinator.room_key, room_act_id)


def _format_exclusion_detail(
    *,
    excluded: bool,
    until_utc: datetime | None,
    now_utc: datetime,
) -> str | None:
    """Format compact Logbook detail for an exclusion or resume activity event."""
    if not excluded:
        return None
    if until_utc is None:
        return "indefinite"
    remaining_minutes = (ensure_utc(until_utc) - ensure_utc(now_utc)).total_seconds() / 60.0
    return str(max(1, round(remaining_minutes)))


def _pop_present_keys(
    mapping: dict[str, datetime | None],
    keys: Iterable[str],
) -> bool:
    """Remove any keys from ``keys`` present in ``mapping``; return True if any were removed."""
    changed = False
    for key in keys:
        if key in mapping:
            mapping.pop(key, None)
            changed = True
    return changed


def _normalize_sync_actuator_ids(
    actuator_id: str | None,
    actuator_ids: Iterable[str] | None,
) -> tuple[str, ...]:
    """Collect deduplicated non-blank actuator IDs for sibling store sync."""
    ids: list[str] = []
    if (clean_single := opt_str(actuator_id)) is not None:
        ids.append(clean_single)
    if actuator_ids is not None:
        for raw_id in actuator_ids:
            if (clean_id := opt_str(raw_id)) is not None and clean_id not in ids:
                ids.append(clean_id)
    return tuple(ids)


def _apply_sibling_room_exclusion_delta(
    excluded_map: dict[str, datetime | None],
    *,
    room_adapter_ids: set[str],
    target_ids: tuple[str, ...],
    excluded: bool,
    until_utc: datetime | None,
    cleared_all_room: bool,
) -> bool:
    """Apply a shared Lung-Room exclusion change to a sibling's persisted map."""
    if cleared_all_room:
        return _pop_present_keys(excluded_map, room_adapter_ids)
    if not excluded:
        return _pop_present_keys(excluded_map, target_ids)
    normalized_until = ensure_utc(until_utc) if until_utc is not None else None
    changed = False
    for aid in target_ids:
        if aid in excluded_map and _same_stored_utc(excluded_map[aid], normalized_until):
            continue
        excluded_map[aid] = normalized_until
        changed = True
    return changed


def _sibling_has_stale_room_overrides(
    other_coord: KrautControlCoordinator,
    *,
    target_ids: tuple[str, ...],
    excluded: bool,
    until_utc: datetime | None,
    cleared_all_room: bool,
) -> bool:
    """Return True when ``other_coord.data`` still caches stale shared room holds/exclusions."""
    data = other_coord.data
    if data is None:
        return False
    if cleared_all_room:
        return bool(data.room_manual_holds or data.room_exclusions)
    if excluded:
        return any(
            aid in data.room_manual_holds
            or aid not in data.room_exclusions
            or not _same_optional_utc(data.room_exclusions[aid], until_utc)
            for aid in target_ids
        )
    return any(aid in data.room_manual_holds or aid in data.room_exclusions for aid in target_ids)


def _iter_loaded_room_siblings(
    coordinator: KrautControlCoordinator,
    room_key: str,
) -> list[KrautControlCoordinator]:
    """Return loaded, non-unloading sibling coordinators sharing ``room_key``."""
    siblings: list[KrautControlCoordinator] = []
    for other_entry in coordinator.hass.config_entries.async_entries(DOMAIN):
        if (
            other_entry.entry_id == coordinator.entry.entry_id
            or other_entry.state is not ConfigEntryState.LOADED
        ):
            continue
        other_runtime: object = getattr(other_entry, "runtime_data", None)
        if not isinstance(other_runtime, KrautControlRuntimeData):
            continue
        other_coord = other_runtime.coordinator
        if other_coord.is_unloading or other_coord.room_key != room_key:
            continue
        siblings.append(other_coord)
    return siblings


async def _async_sync_one_sibling(
    other_coord: KrautControlCoordinator,
    *,
    room_adapter_ids: set[str],
    target_ids: tuple[str, ...],
    excluded: bool,
    until_utc: datetime | None,
    cleared_all_room: bool,
) -> bool:
    """Mirror one Lung-Room exclusion delta into ``other_coord``; return True to refresh."""
    async with other_coord.tick_lock:
        if other_coord.is_unloading:
            return False
        prev_excluded = dict(other_coord.stored_state.excluded_actuators)
        changed = _apply_sibling_room_exclusion_delta(
            other_coord.stored_state.excluded_actuators,
            room_adapter_ids=room_adapter_ids,
            target_ids=target_ids,
            excluded=excluded,
            until_utc=until_utc,
            cleared_all_room=cleared_all_room,
        )
        if changed:
            try:
                await other_coord.store.async_save(other_coord.stored_state)
            except (OSError, HomeAssistantError) as err:
                _restore_mapping(other_coord.stored_state.excluded_actuators, prev_excluded)
                _LOGGER.warning(
                    "Failed to mirror Lung-Room exclusion into sibling growbox %s: %s",
                    other_coord.entry.entry_id,
                    err,
                )
                return False
            except BaseException:
                _restore_mapping(other_coord.stored_state.excluded_actuators, prev_excluded)
                raise
        return changed or _sibling_has_stale_room_overrides(
            other_coord,
            target_ids=target_ids,
            excluded=excluded,
            until_utc=until_utc,
            cleared_all_room=cleared_all_room,
        )


async def async_sync_room_exclusions_to_siblings(
    coordinator: KrautControlCoordinator,
    *,
    actuator_id: str | None = None,
    actuator_ids: Iterable[str] | None = None,
    excluded: bool = False,
    until_utc: datetime | None = None,
    cleared_all_room: bool = False,
) -> list[KrautControlCoordinator]:
    """Mirror shared Lung-Room actuator exclusions into sibling growbox stores."""
    room_key = coordinator.room_key
    if room_key is None:
        return []
    target_ids = _normalize_sync_actuator_ids(actuator_id, actuator_ids)
    if not cleared_all_room and not target_ids:
        return []
    normalized_until = ensure_utc(until_utc) if (excluded and until_utc is not None) else None
    room_adapter_ids = set(coordinator.room_adapters)
    siblings: list[KrautControlCoordinator] = []
    for other_coord in _iter_loaded_room_siblings(coordinator, room_key):
        sibling_room_ids = room_adapter_ids | set(other_coord.room_adapters)
        if await _async_sync_one_sibling(
            other_coord,
            room_adapter_ids=sibling_room_ids,
            target_ids=target_ids,
            excluded=excluded,
            until_utc=normalized_until,
            cleared_all_room=cleared_all_room,
        ):
            siblings.append(other_coord)
    return siblings


async def _async_commit_primary_exclusion(
    coordinator: KrautControlCoordinator,
    *,
    target_id: str,
    excluded: bool,
    duration_minutes: float | None,
    extend: bool,
) -> tuple[bool, list[str], HardwareAdapter, datetime, datetime | None]:
    """Validate, persist (with rollback), and commit an exclusion under ``tick_lock``."""
    # Serialize resolution, expiry extension, persistence, and tracker mutation under
    # tick_lock so concurrent "+N min" extensions cannot race into lost updates.
    async with coordinator.tick_lock:
        is_tent_act, matching_ids, adapter = _resolve_managed_actuator(coordinator, target_id)
        now_utc = ensure_utc(dt_util.utcnow())
        until_utc = (
            _resolve_exclusion_until(
                coordinator,
                is_tent_act=is_tent_act,
                matching_ids=matching_ids,
                now_utc=now_utc,
                duration_minutes=duration_minutes,
                extend=extend,
            )
            if excluded
            else None
        )
        # Persist before mutating live trackers/arbiter so disk failure or cancellation
        # leaves runtime holds, debouncer history, and ventilation snapshots untouched.
        prev_excluded = dict(coordinator.stored_state.excluded_actuators)
        prev_holds = dict(coordinator.stored_state.manual_holds)
        pruned_ids = _apply_stored_exclusion_delta(
            coordinator,
            is_tent_act=is_tent_act,
            matching_ids=matching_ids,
            excluded=excluded,
            until_utc=until_utc,
            now_utc=now_utc,
        )
        try:
            await coordinator.store.async_save(coordinator.stored_state)
        except BaseException:
            _restore_mapping(coordinator.stored_state.excluded_actuators, prev_excluded)
            _restore_mapping(coordinator.stored_state.manual_holds, prev_holds)
            raise
        _commit_runtime_exclusion(
            coordinator,
            is_tent_act=is_tent_act,
            matching_ids=matching_ids,
            excluded=excluded,
            until_utc=until_utc,
            pruned_ids=pruned_ids,
        )
        return is_tent_act, matching_ids, adapter, now_utc, until_utc


async def async_set_actuator_exclusion(
    coordinator: KrautControlCoordinator,
    actuator_entity_id: str,
    *,
    excluded: bool = True,
    duration_minutes: float | None = None,
    extend: bool = False,
) -> None:
    """Temporarily or indefinitely exclude one managed actuator (P0 cutoffs remain active)."""
    target_id = actuator_entity_id.strip()
    is_tent_act, matching_ids, adapter, now_utc, until_utc = await _async_commit_primary_exclusion(
        coordinator,
        target_id=target_id,
        excluded=excluded,
        duration_minutes=duration_minutes,
        extend=extend,
    )

    lung_sub = None if is_tent_act else coordinator.lung_room_subentry
    if lung_sub is not None:
        device_id, status_eid = resolve_device_and_status_entity(
            coordinator.hass,
            entry_id=coordinator.entry.entry_id,
            status_key="lung_room_status",
            subentry_id=lung_sub.subentry_id,
        )
        event_name = (
            opt_str(lung_sub.data.get(CONF_ROOM_NAME))
            or opt_str(lung_sub.title)
            or coordinator.growbox_display_name()
        )
    else:
        device_id, status_eid = resolve_device_and_status_entity(
            coordinator.hass,
            entry_id=coordinator.entry.entry_id,
            status_key="status",
        )
        event_name = coordinator.growbox_display_name()
    async_fire_activity_event(
        coordinator.hass,
        name=event_name,
        kind="actuator_exclusion",
        reason_key="actuator_excluded" if excluded else "actuator_resumed",
        entity_id=status_eid,
        device_id=device_id,
        role=adapter.role.value,
        target_entity_id=strip_actuator_role_prefix(matching_ids[0]),
        detail=_format_exclusion_detail(excluded=excluded, until_utc=until_utc, now_utc=now_utc),
        entry_id=coordinator.entry.entry_id,
        subentry_id=lung_sub.subentry_id if lung_sub is not None else None,
    )

    # Sync siblings outside coordinator.tick_lock to avoid AB-BA deadlocks when two
    # growboxes sharing a lung room mutate exclusions concurrently.
    siblings_to_refresh: list[KrautControlCoordinator] = []
    if not is_tent_act:
        siblings_to_refresh = await async_sync_room_exclusions_to_siblings(
            coordinator,
            actuator_id=matching_ids[0],
            actuator_ids=matching_ids,
            excluded=excluded,
            until_utc=until_utc,
        )

    await coordinator.async_refresh()
    for sibling_coord in siblings_to_refresh:
        if not sibling_coord.is_unloading:
            await sibling_coord.async_refresh()
