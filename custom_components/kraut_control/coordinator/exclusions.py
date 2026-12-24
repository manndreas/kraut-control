"""Actuator exclusion mutations and shared Lung-Room exclusion sibling sync."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..activity_log import async_fire_activity_event, resolve_device_and_status_entity
from ..const import DOMAIN
from ..identifiers import strip_actuator_role_prefix
from .config import sanitize_duration_minutes

if TYPE_CHECKING:
    from . import KrautControlCoordinator


def _resolve_exclusion_until(
    coordinator: KrautControlCoordinator,
    *,
    is_tent_act: bool,
    matching_tent_ids: list[str],
    target_id: str,
    now_utc: datetime,
    duration_minutes: float | None,
    extend: bool,
) -> datetime | None:
    """Calculate the expiry timestamp for a new or extended actuator exclusion."""
    if duration_minutes is None:
        return None
    add_delta = timedelta(minutes=sanitize_duration_minutes(duration_minutes))
    if not extend:
        return now_utc + add_delta

    # Extend from the latest active exclusion or manual hold so "+N min" stacks naturally.
    existing_until: datetime | None = None
    if is_tent_act:
        for act_id in matching_tent_ids:
            _, excl_until = coordinator.override_tracker.exclusion_state(act_id, now_utc=now_utc)
            hold_until = coordinator.override_tracker.hold_until(act_id, now_utc=now_utc)
            cand = excl_until or hold_until
            if cand is not None and (existing_until is None or cand > existing_until):
                existing_until = cand
    else:
        room_excl = coordinator.domain_arbiter.active_room_exclusions(
            coordinator.room_key, now_utc=now_utc
        ).get(target_id)
        room_hold = coordinator.domain_arbiter.active_room_holds(
            coordinator.room_key, now_utc=now_utc
        ).get(target_id)
        existing_until = room_excl or room_hold

    base_utc = (
        existing_until if existing_until is not None and existing_until > now_utc else now_utc
    )
    return base_utc + add_delta


def _apply_sibling_room_exclusion_delta(
    excluded_map: dict[str, datetime | None],
    *,
    room_adapter_ids: set[str],
    actuator_id: str | None,
    excluded: bool,
    until_utc: datetime | None,
    cleared_all_room: bool,
) -> bool:
    if cleared_all_room:
        changed = False
        for rid in room_adapter_ids:
            if rid in excluded_map:
                excluded_map.pop(rid, None)
                changed = True
        return changed
    if actuator_id is None:
        return False
    if excluded:
        excluded_map[actuator_id] = until_utc
        return True
    if actuator_id in excluded_map:
        excluded_map.pop(actuator_id, None)
        return True
    return False


async def async_sync_room_exclusions_to_siblings(
    coordinator: KrautControlCoordinator,
    *,
    actuator_id: str | None = None,
    excluded: bool = False,
    until_utc: datetime | None = None,
    cleared_all_room: bool = False,
) -> list[KrautControlCoordinator]:
    """Mirror shared Lung-Room actuator exclusions into sibling growbox stores."""
    if coordinator.room_key is None:
        return []
    room_adapter_ids = set(coordinator.room_adapters)
    siblings: list[KrautControlCoordinator] = []
    for other_entry in coordinator.hass.config_entries.async_entries(DOMAIN):
        if other_entry.entry_id == coordinator.entry.entry_id:
            continue
        other_runtime = getattr(other_entry, "runtime_data", None)
        other_coord: KrautControlCoordinator | None = (
            other_runtime.coordinator if other_runtime is not None else None
        )
        if other_coord is None or other_coord.room_key != coordinator.room_key:
            continue
        async with other_coord.tick_lock:
            changed = _apply_sibling_room_exclusion_delta(
                other_coord.stored_state.excluded_actuators,
                room_adapter_ids=room_adapter_ids,
                actuator_id=actuator_id,
                excluded=excluded,
                until_utc=until_utc,
                cleared_all_room=cleared_all_room,
            )
            if changed:
                await other_coord.store.async_save(other_coord.stored_state)
        if changed:
            siblings.append(other_coord)
    return siblings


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
    # Match both exact adapter keys and stripped raw entity IDs so multi-role entities
    # (e.g. climate.* registered as both heater and cooler) are excluded together.
    matching_tent_ids = [
        aid
        for aid in coordinator.adapters
        if aid == target_id or strip_actuator_role_prefix(aid) == target_id
    ]
    is_tent_act = bool(matching_tent_ids)
    room_adapters = coordinator.room_adapters
    is_room_act = not is_tent_act and target_id in room_adapters
    if not is_tent_act and not is_room_act:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="actuator_not_managed",
            translation_placeholders={
                "actuator": target_id,
                "growbox": coordinator.growbox_display_name(),
            },
        )

    now_utc = dt_util.utcnow()
    adapter = (
        coordinator.adapters[matching_tent_ids[0]] if is_tent_act else room_adapters[target_id]
    )
    until_utc = (
        _resolve_exclusion_until(
            coordinator,
            is_tent_act=is_tent_act,
            matching_tent_ids=matching_tent_ids,
            target_id=target_id,
            now_utc=now_utc,
            duration_minutes=duration_minutes,
            extend=extend,
        )
        if excluded
        else None
    )

    siblings_to_refresh: list[KrautControlCoordinator] = []
    async with coordinator.tick_lock:
        if is_tent_act:
            coordinator.apply_tent_actuator_exclusion(
                matching_tent_ids,
                excluded=excluded,
                until_utc=until_utc,
            )
        else:
            if excluded:
                coordinator.domain_arbiter.set_room_exclusion(
                    coordinator.room_key, target_id, until_utc
                )
                coordinator.stored_state.excluded_actuators[target_id] = until_utc
            else:
                coordinator.domain_arbiter.clear_room_exclusion(coordinator.room_key, target_id)
                coordinator.stored_state.excluded_actuators.pop(target_id, None)
        await coordinator.store.async_save(coordinator.stored_state)

    # Sync siblings outside coordinator.tick_lock to avoid AB-BA deadlocks when two
    # growboxes sharing a lung room mutate exclusions concurrently.
    if not is_tent_act:
        siblings_to_refresh = await async_sync_room_exclusions_to_siblings(
            coordinator,
            actuator_id=target_id,
            excluded=excluded,
            until_utc=until_utc,
        )

    detail: str | None = None
    if excluded:
        detail = (
            str(max(1, round((until_utc - now_utc).total_seconds() / 60.0)))
            if until_utc is not None
            else "indefinite"
        )
    device_id, status_eid = resolve_device_and_status_entity(
        coordinator.hass,
        entry_id=coordinator.entry.entry_id,
        status_key="status",
    )
    async_fire_activity_event(
        coordinator.hass,
        name=coordinator.growbox_display_name(),
        kind="actuator_exclusion",
        reason_key="actuator_excluded" if excluded else "actuator_resumed",
        entity_id=status_eid,
        device_id=device_id,
        role=adapter.role.value,
        target_entity_id=target_id,
        detail=detail,
    )
    await coordinator.async_refresh()
    for sibling_coord in siblings_to_refresh:
        await sibling_coord.async_refresh()
