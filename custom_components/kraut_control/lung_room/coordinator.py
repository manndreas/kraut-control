"""Domain-level Lung-Room arbitration runtime across ``1..N`` KrautControl growboxes."""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from collections.abc import Set as AbstractSet
from dataclasses import replace
from datetime import datetime
from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant

from ..activity_log import (
    ActuatorActivityTracker,
    async_fire_activity_event,
    async_fire_command_event,
    resolve_device_and_status_entity,
)
from ..adapters import (
    ClimateActuatorAdapter,
    HardwareAdapter,
    ManualOverrideTracker,
    StartupGraceTracker,
    build_room_adapters,
)
from ..coercion import ensure_utc, opt_str
from ..engine import (
    ActuatorRole,
    FireShutdownLatch,
    LungRoomArbitrationResult,
    LungRoomDemand,
    LungRoomStatus,
    PriorityTier,
    SharedLungRoomTargets,
    StandbyReleasePolicy,
    arbitrate_lung_room,
)
from ..lung_room_siblings import iter_lung_room_siblings, lung_room_key
from .config import (
    _climate_adapter_role,
    _RoomConfigSignature,
    parse_room_config_signature,
    resolve_climate_capabilities,
    resolve_targets_from_signature,
)
from .state import (
    _SharedRoomRuntime,
    clear_room_exclusion_on_runtime,
    detach_room_member,
    failed_room_entities_for_runtime,
    is_primary_room_entry_on_runtime,
    iter_unavailable_watched,
    merge_fire_shutdown_latches,
    power_fault_room_entities_for_runtime,
    restore_room_exclusions_on_runtime,
    room_display_name,
    set_room_exclusion_on_runtime,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "LungRoomDomainCoordinator",
]

_LOGGER = logging.getLogger(__name__)


class LungRoomDomainCoordinator:
    """Domain-singleton coordinating shared Lung-Room hardware across ``1..N`` growboxes."""

    def __init__(self, hass: HomeAssistant, *, startup_grace: StartupGraceTracker) -> None:
        self._hass = hass
        self._rooms: dict[str, _SharedRoomRuntime] = {}
        self._startup_grace = startup_grace

    @property
    def shared_room_count(self) -> int:
        """Return the number of active Lung-Room arbitration groups."""
        return len(self._rooms)

    def write_shared_room_settings(
        self,
        origin: KrautControlCoordinator,
        lung_sub: ConfigSubentry,
        new_data: Mapping[str, object],
        changed_keys: Mapping[str, float | bool],
    ) -> list[KrautControlCoordinator]:
        """Persist a Lung-Room setting on ``origin`` and mirror it to sharing growboxes.

        Owns reload suppression: it is armed only for loaded entries with registered update
        listeners and rolled back on no-op or exception so tokens never leak. Returns sibling
        coordinators the caller must refresh.
        """
        if not changed_keys:
            return []

        from ..coordinator.config import update_subentry_in_place

        update_subentry_in_place(
            self._hass,
            origin.entry,
            lung_sub,
            data=new_data,
            coordinator=origin,
        )

        room_key = origin.room_key or lung_room_key(lung_sub)
        siblings: list[KrautControlCoordinator] = []
        seen_sibling_ids: set[str] = set()
        for other_entry, other_sub in iter_lung_room_siblings(
            self._hass, exclude_entry_id=origin.entry.entry_id, room_keys={room_key}
        ):
            runtime = (
                getattr(other_entry, "runtime_data", None)
                if other_entry.state is ConfigEntryState.LOADED
                else None
            )
            other_coord: KrautControlCoordinator | None = (
                getattr(runtime, "coordinator", None) if runtime is not None else None
            )
            update_subentry_in_place(
                self._hass,
                other_entry,
                other_sub,
                data={**other_sub.data, **changed_keys},
                coordinator=other_coord,
            )
            if other_coord is not None and other_entry.entry_id not in seen_sibling_ids:
                seen_sibling_ids.add(other_entry.entry_id)
                siblings.append(other_coord)
        return siblings

    @classmethod
    def async_get(cls, hass: HomeAssistant) -> LungRoomDomainCoordinator:
        """Return or initialize the domain-level Lung-Room coordinator."""
        from ..models import async_get_domain_data

        return async_get_domain_data(hass).lung_room

    def _parse_room_config_signature(
        self,
        room_key: str,
        subentry: ConfigSubentry,
    ) -> tuple[_RoomConfigSignature, SharedLungRoomTargets, ActuatorRole, bool]:
        return parse_room_config_signature(self._hass, room_key, subentry)

    def notify_room_members(
        self,
        room_key: str | None,
        *,
        exclude_entry_id: str | None = None,
    ) -> None:
        """Wake all loaded growbox coordinators sharing ``room_key`` immediately."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return
        for member_id, cb in list(room.member_refresh_callbacks.items()):
            if exclude_entry_id is not None and member_id == exclude_entry_id:
                continue
            cb()

    def _notify_room_members_on_hold(self, room_key: str) -> None:
        self.notify_room_members(room_key)

    def _on_room_external_state_change(self, room_key: str, entity_id: str) -> None:
        """Immediately re-assert P0 OFF when a room actuator exits P0 cutoff externally during fire."""
        if (room := self._rooms.get(room_key)) is None:
            return
        if room.room_fire_latch is None or not room.room_fire_latch.active:
            return
        norm_eid = entity_id.strip().lower()
        for adapter in room.adapters.values():
            if not any(w.strip().lower() == norm_eid for w in adapter.watched_entity_ids):
                continue
            if adapter.last_dispatch_failed:
                continue
            if adapter.requires_p0_cutoff():
                self.notify_room_members(room_key)
                return

    def room_fire_latch(self, room_key: str | None) -> FireShutdownLatch | None:
        """Return the active shared Lung-Room fire shutdown latch for ``room_key``, if any."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return None
        latch = room.room_fire_latch
        return latch if (latch is not None and latch.active) else None

    def clear_room_fire_latch(self, room_key: str | None) -> None:
        """Clear the shared Lung-Room fire shutdown latch after manual admin acknowledgement."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            room.room_fire_latch = None

    def restore_room_fire_latch(
        self,
        room_key: str | None,
        latch: FireShutdownLatch | None,
    ) -> FireShutdownLatch | None:
        """Reconcile a persisted entry fire latch into ``room_key`` and return effective latch."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return None
        if latch is not None and latch.active and (latch.room_key in (None, room_key)):
            room.room_fire_latch = merge_fire_shutdown_latches(
                room.room_fire_latch, latch, room_key=room_key
            )
        return self.room_fire_latch(room_key)

    def set_member_refresh_callback(
        self,
        room_key: str | None,
        entry_id: str,
        callback_fn: Callable[[], object] | None,
    ) -> None:
        """Register or clear a refresh callback fired when a shared Lung-Room hold latches."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return
        if callback_fn is None:
            room.member_refresh_callbacks.pop(entry_id, None)
        else:
            room.member_refresh_callbacks[entry_id] = callback_fn

    def _rebuild_room_adapters(
        self,
        room: _SharedRoomRuntime,
        sig: _RoomConfigSignature,
        targets: SharedLungRoomTargets,
        clim_role: ActuatorRole,
        clim_dual_mode: bool,
        *,
        hold_minutes: float | None = None,
    ) -> None:
        """Rebuild watched-entity registrations and adapters in-place without losing holds."""
        prev_adapters = room.adapters
        room.override_tracker.async_stop()
        room.override_tracker.reset_registrations()
        if hold_minutes is not None:
            room.override_tracker.set_hold_minutes(hold_minutes)
        room.override_tracker.set_on_hold_changed(
            lambda: self._notify_room_members_on_hold(room.room_key)
        )
        room.override_tracker.set_on_external_state_change(
            lambda eid: self._on_room_external_state_change(room.room_key, eid)
        )
        adapters, vent_adapter = build_room_adapters(
            self._hass,
            targets=targets,
            extract_id=sig.extract_id,
            clim_id=sig.room_climate_id,
            clim_role=clim_role,
            clim_dual_mode=clim_dual_mode,
            room_tracker=room.override_tracker,
            existing_adapters=prev_adapters,
            prev_vent=room.ventilation_adapter,
        )
        # Prune holds, exclusions, and activity state for actuators removed on reconciliation.
        for removed_id in set(prev_adapters) - set(adapters):
            room.override_tracker.clear_hold(removed_id)
            room.override_tracker.clear_exclusion(removed_id)
            room.activity.forget_actuator(removed_id)
        room.override_tracker.async_start()
        room.targets = targets
        room.active_config = sig
        room.adapters = adapters
        room.ventilation_adapter = vent_adapter

    def register_growbox_room(
        self,
        entry_id: str,
        subentry: ConfigSubentry,
        override_tracker: ManualOverrideTracker,
    ) -> str:
        """Register or refresh a shared Lung Room runtime from ``subentry``."""
        room_key = lung_room_key(subentry)
        existing = self._rooms.get(room_key)
        new_sig, targets, clim_role, clim_dual_mode = self._parse_room_config_signature(
            room_key, subentry
        )
        member_title = opt_str(subentry.title) or "Lung Room"
        # Preserve canonical hardware config if another tent shares room_key with mismatched config
        if existing is not None:
            other_configs = {
                eid: cfg for eid, cfg in existing.member_configs.items() if eid != entry_id
            }
            if other_configs and any(cfg != new_sig for cfg in other_configs.values()):
                _LOGGER.warning(
                    "Shared lung room '%s' has conflicting subentry configurations across "
                    "growboxes (%s vs %s); preserving active room hardware config until reconciled",
                    room_key,
                    ", ".join(sorted(other_configs)),
                    entry_id,
                )
                existing.registered_entries.add(entry_id)
                existing.member_subentries[entry_id] = (subentry.subentry_id, member_title)
                existing.member_configs[entry_id] = new_sig
                return room_key

        # Mutate any existing runtime in-place to preserve object identity, room.lock,
        # active demands, callbacks, hold history, and last_result across concurrent ops.
        if existing is None:
            room_tracker = ManualOverrideTracker(
                self._hass,
                hold_minutes=override_tracker.hold_minutes,
                settle_seconds=override_tracker.settle_seconds,
                startup_grace=self._startup_grace,
                on_hold_changed=lambda: self._notify_room_members_on_hold(room_key),
                on_external_state_change=lambda eid: self._on_room_external_state_change(
                    room_key, eid
                ),
            )
            room = _SharedRoomRuntime(
                room_key=room_key,
                targets=targets,
                active_config=new_sig,
                override_tracker=room_tracker,
                adapters={},
                ventilation_adapter=None,
                demands={},
            )
        else:
            room = existing

        self._rebuild_room_adapters(
            room,
            new_sig,
            targets,
            clim_role,
            clim_dual_mode,
            hold_minutes=override_tracker.hold_minutes,
        )
        if existing is None:
            self._rooms[room_key] = room
        room.registered_entries.add(entry_id)
        room.member_subentries[entry_id] = (subentry.subentry_id, member_title)
        room.member_configs[entry_id] = new_sig
        return room_key

    def clear_room_holds(
        self,
        room_key: str | None,
        *,
        clear_exclusions: bool = True,
    ) -> None:
        """Clear manual override holds and optionally exclusions on shared Lung-Room actuators."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            room.override_tracker.clear_hold()
            if clear_exclusions:
                room.override_tracker.clear_exclusion()
            room.activity.reset()

    def active_room_holds(
        self,
        room_key: str | None,
        *,
        now_utc: datetime,
    ) -> dict[str, datetime]:
        """Return active manual override holds on shared Lung-Room actuators."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.override_tracker.active_holds(now_utc=ensure_utc(now_utc))
        return {}

    def room_adapters(self, room_key: str | None) -> Mapping[str, HardwareAdapter]:
        """Return registered hardware adapters for ``room_key``."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.adapters
        return {}

    def room_activity_tracker(self, room_key: str | None) -> ActuatorActivityTracker | None:
        """Return the shared activity tracker for ``room_key``, if registered."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.activity
        return None

    def room_logged_safety_codes(self, room_key: str | None) -> set[str] | None:
        """Return the union of active logged safety codes across members of ``room_key``."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return None
        union_logged = set(room.activity.logged_safety_codes)
        for codes in room.safety_codes_by_entry.values():
            union_logged.update(codes)
        return union_logged

    def update_room_safety_codes(
        self,
        room_key: str | None,
        entry_id: str,
        active_codes: AbstractSet[str],
    ) -> None:
        """Record ``entry_id``'s active Lung-Room safety codes and recompute the room union."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return
        room.safety_codes_by_entry[entry_id] = set(active_codes)
        room.activity.logged_safety_codes = set().union(*room.safety_codes_by_entry.values())

    def active_room_exclusions(
        self,
        room_key: str | None,
        *,
        now_utc: datetime,
    ) -> dict[str, datetime | None]:
        """Return active explicit exclusions on shared Lung-Room actuators."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.override_tracker.active_exclusions(now_utc=ensure_utc(now_utc))
        return {}

    def set_room_exclusion(
        self,
        room_key: str | None,
        actuator_id: str,
        until_utc: datetime | None,
    ) -> bool:
        """Exclude a shared Lung-Room actuator until ``until_utc`` (or indefinitely)."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        return set_room_exclusion_on_runtime(room, actuator_id, until_utc)

    def clear_room_exclusion(
        self,
        room_key: str | None,
        actuator_id: str | None = None,
    ) -> bool:
        """Clear exclusion and manual hold on a shared Lung-Room actuator (or all)."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        return clear_room_exclusion_on_runtime(room, actuator_id)

    def has_other_registered_entries(self, room_key: str | None, entry_id: str) -> bool:
        """Return True when another loaded growbox entry is already registered on ``room_key``."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        return bool(room.registered_entries - {entry_id})

    def is_primary_room_entry(self, room_key: str | None, entry_id: str) -> bool:
        """Return True when ``entry_id`` owns shared Lung-Room repair issues."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return True
        return is_primary_room_entry_on_runtime(room, entry_id)

    def restore_room_exclusions(
        self,
        room_key: str | None,
        exclusions: Mapping[str, datetime | None],
        *,
        now_utc: datetime,
    ) -> None:
        """Restore persisted exclusions for actuators belonging to ``room_key``."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            restore_room_exclusions_on_runtime(room, exclusions, now_utc=now_utc)

    def room_targets(self, room_key: str | None) -> SharedLungRoomTargets | None:
        """Return resolved hardware targets for ``room_key``."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.targets
        return None

    def unavailable_room_actuator_ids(self, room_key: str | None) -> frozenset[str]:
        """Return logical actuator IDs in ``room_key`` whose watched entities are unavailable."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return frozenset()
        return frozenset(act_id for act_id, _ in iter_unavailable_watched(self._hass, room))

    def _sync_room_climate_capabilities(self, room: _SharedRoomRuntime) -> None:
        """Refresh ``CONF_ROOM_CLIMATE`` heat/cool capability once live state becomes available."""
        clim_id = room.active_config.room_climate_id
        if clim_id is None:
            return
        can_heat, can_cool = resolve_climate_capabilities(self._hass, clim_id)
        desired_heater = clim_id if can_heat else None
        desired_cooler = clim_id if can_cool else None
        if room.targets.heater_id != desired_heater or room.targets.cooler_id != desired_cooler:
            room.targets = replace(
                room.targets,
                heater_id=desired_heater,
                cooler_id=desired_cooler,
            )
            adapter = room.adapters.get(clim_id)
            if isinstance(adapter, ClimateActuatorAdapter):
                new_role, dual_mode = _climate_adapter_role(can_heat, can_cool)
                adapter.update_climate_role(new_role, dual_mode=dual_mode)

    def unavailable_room_entities(self, room_key: str | None) -> tuple[str, ...]:
        """Return watched entity IDs on shared Lung-Room actuators that are unavailable."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return ()
        return tuple(dict.fromkeys(eid for _, eid in iter_unavailable_watched(self._hass, room)))

    def failed_room_entities(self, room_key: str | None) -> tuple[str, ...]:
        """Return watched entity IDs on shared Lung-Room actuators whose last command failed."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return ()
        return failed_room_entities_for_runtime(room)

    def power_fault_room_entities(
        self,
        room_key: str | None,
        *,
        now_utc: datetime,
    ) -> tuple[str, ...]:
        """Return shared Lung-Room actuator entity IDs commanded on but drawing near-zero watts."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return ()
        return power_fault_room_entities_for_runtime(room, now_utc=now_utc)

    def has_config_mismatch(self, room_key: str | None) -> bool:
        """Return True if multiple tents registered conflicting configs for ``room_key``."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        return len(set(room.member_configs.values())) > 1

    @staticmethod
    def _room_display_name(
        room: _SharedRoomRuntime,
        primary_entry_id: str | None = None,
    ) -> str | None:
        return room_display_name(room, primary_entry_id)

    async def _async_apply_room_standby(
        self,
        room: _SharedRoomRuntime,
        *,
        now_utc: datetime,
    ) -> None:
        if room.was_standby:
            return
        room.was_standby = True
        room.activity.debouncer.clear()
        if room.ventilation_adapter is None or (vent_id := room.targets.ventilation_id) is None:
            return
        vent_blocked = room.override_tracker.is_excluded(
            vent_id, now_utc=now_utc
        ) or room.override_tracker.is_on_hold(vent_id, now_utc=now_utc)
        if vent_blocked:
            room.ventilation_adapter.clear_transient_snapshot()
            return
        room_name = room_display_name(room)
        cfg = room.active_config
        reason = (
            "restore_transient_snapshot"
            if cfg.standby_policy is StandbyReleasePolicy.RELEASE_ONLY
            else "standby_baseline"
        )
        applied = await room.ventilation_adapter.async_apply_standby(
            cfg.standby_policy,
            baseline_preset=cfg.standby_preset,
            baseline_fan_pct=cfg.standby_fan_pct,
            before_dispatch=lambda ctx: async_fire_command_event(
                self._hass,
                name=room_name,
                role=ActuatorRole.ROOM_VENTILATION.value,
                reason_key=reason,
                target_entity_id=vent_id,
                context=ctx,
            ),
        )
        # Re-arm standby edge trigger whenever pending release/baseline work did not apply
        # (including boot-time ServiceNotFound, which keeps last_dispatch_failed False).
        if not applied and (
            cfg.standby_policy is StandbyReleasePolicy.APPLY_BASELINE_PRESET
            or room.ventilation_adapter.has_transient_snapshot
        ):
            room.was_standby = False

    async def _async_sync_ventilation_transient_snapshot(
        self,
        room: _SharedRoomRuntime,
        result: LungRoomArbitrationResult,
        *,
        now_utc: datetime,
    ) -> None:
        if room.ventilation_adapter is None or (vent_id := room.targets.ventilation_id) is None:
            return
        vent_cmd = next((c for c in result.commands if c.actuator_id == vent_id), None)
        vent_excluded = room.override_tracker.is_excluded(vent_id, now_utc=now_utc)
        vent_held = vent_excluded or room.override_tracker.is_on_hold(vent_id, now_utc=now_utc)
        # Capture pre-override state once before commanding ventilation; P0/P1 emergencies
        # preempt soft holds (still capturing first), whereas hard exclusions are never touched.
        if vent_cmd is not None:
            is_vent_emergency = vent_cmd.priority.outranks_or_equals(
                PriorityTier.P1_CROP_AND_MOLD_GUARD
            )
            if (
                not room.ventilation_adapter.has_transient_snapshot
                and not vent_excluded
                and (is_vent_emergency or not vent_held)
            ):
                room.ventilation_adapter.capture_transient_snapshot()
        elif room.ventilation_adapter.has_transient_snapshot:
            if vent_held:
                # User took manual control while boosted; discard snapshot instead of overwriting.
                room.ventilation_adapter.clear_transient_snapshot()
            else:
                room_name = room_display_name(room)
                restored = await room.ventilation_adapter.async_restore_transient_snapshot(
                    before_dispatch=lambda ctx: async_fire_command_event(
                        self._hass,
                        name=room_name,
                        role=ActuatorRole.ROOM_VENTILATION.value,
                        reason_key="restore_transient_snapshot",
                        target_entity_id=vent_id,
                        context=ctx,
                    )
                )
                if restored:
                    room.activity.debouncer.forget(vent_id)

    async def _async_dispatch_room_commands(
        self,
        room: _SharedRoomRuntime,
        result: LungRoomArbitrationResult,
        *,
        primary_entry_id: str | None,
        now_utc: datetime,
    ) -> bool:
        """Dispatch arbitrated room commands; return True if a window-pause command logged."""
        member_info = (
            room.member_subentries.get(primary_entry_id) if primary_entry_id is not None else None
        )
        sub_id = member_info[0] if member_info is not None else None
        room_title = room_display_name(room, primary_entry_id)
        logged_window_pause = False
        for cmd in sorted(result.commands, key=lambda c: int(c.priority)):
            adapter = room.adapters.get(cmd.actuator_id)
            if adapter is None:
                continue
            will_log = primary_entry_id is not None and room.activity.debouncer.will_log_command(
                cmd
            )
            write_res = await room.activity.async_apply_tracked_command(
                self._hass,
                adapter,
                cmd,
                adapter.read_snapshot(now_utc=now_utc),
                now_utc=now_utc,
                name=room_title,
                entry_id=primary_entry_id,
                status_key="lung_room_status",
                subentry_id=sub_id,
            )
            if write_res.dispatched and will_log and cmd.reason_key == "paused_window_open":
                logged_window_pause = True
        return logged_window_pause

    def _emit_window_open_pause_event(
        self,
        room: _SharedRoomRuntime,
        *,
        primary_entry_id: str | None,
    ) -> None:
        """Emit a rising-edge window-open pause activity event on ``lung_room_status``."""
        if (
            primary_entry_id is None
            or (member_info := room.member_subentries.get(primary_entry_id)) is None
        ):
            return
        sub_id, room_title = member_info
        dev_id, status_eid = resolve_device_and_status_entity(
            self._hass,
            entry_id=primary_entry_id,
            status_key="lung_room_status",
            subentry_id=sub_id,
        )
        async_fire_activity_event(
            self._hass,
            name=room_title,
            kind="maintenance",
            reason_key="paused_window_open",
            entity_id=status_eid,
            device_id=dev_id,
            entry_id=primary_entry_id,
            subentry_id=sub_id,
        )

    def _log_new_room_manual_holds(
        self,
        room: _SharedRoomRuntime,
        *,
        primary_entry_id: str | None,
        now_utc: datetime,
    ) -> None:
        active_holds = room.override_tracker.active_holds(now_utc=now_utc)
        sub_id = name = status_eid = dev_id = None
        if (
            primary_entry_id is not None
            and (member_info := room.member_subentries.get(primary_entry_id)) is not None
        ):
            sub_id, name = member_info
            dev_id, status_eid = resolve_device_and_status_entity(
                self._hass,
                entry_id=primary_entry_id,
                status_key="lung_room_status",
                subentry_id=sub_id,
            )
            announce = True
        else:
            announce = False
        room.activity.emit_new_manual_holds(
            self._hass,
            active_holds=active_holds,
            adapters=room.adapters,
            now_utc=now_utc,
            name=name or "",
            status_eid=status_eid,
            device_id=dev_id,
            announce=announce,
            entry_id=primary_entry_id,
            subentry_id=sub_id,
        )

    def _reconcile_surviving_room_config(self, room: _SharedRoomRuntime) -> None:
        """Rebuild adapters/targets if unloading a conflicting tent leaves a clean consensus."""
        unique_cfgs = set(room.member_configs.values())
        if len(unique_cfgs) != 1:
            return
        surviving_sig = next(iter(unique_cfgs))
        if surviving_sig == room.active_config:
            return
        targets, clim_role, clim_dual_mode = resolve_targets_from_signature(
            self._hass, surviving_sig
        )
        self._rebuild_room_adapters(room, surviving_sig, targets, clim_role, clim_dual_mode)

    async def _async_update_demand_locked(
        self,
        room: _SharedRoomRuntime,
        entry_id: str,
        demand: LungRoomDemand | None,
        *,
        now_utc: datetime,
        fire_shutdown_latch: FireShutdownLatch | None = None,
    ) -> tuple[LungRoomArbitrationResult, bool]:
        now = ensure_utc(now_utc)
        if demand is None:
            room.demands.pop(entry_id, None)
        else:
            room.demands[entry_id] = demand

        notify_siblings = False
        if fire_shutdown_latch is not None and fire_shutdown_latch.active:
            prev_latch = room.room_fire_latch
            merged_latch = merge_fire_shutdown_latches(
                prev_latch, fire_shutdown_latch, room_key=room.room_key
            )
            room.room_fire_latch = merged_latch
            notify_siblings = merged_latch != prev_latch

        fire_active = bool(room.room_fire_latch and room.room_fire_latch.active) or any(
            d.fire_shutdown_active for d in room.demands.values()
        )

        self._sync_room_climate_capabilities(room)
        actuator_states = {
            act_id: adapter.read_snapshot(now_utc=now) for act_id, adapter in room.adapters.items()
        }
        prev_window_open_paused = bool(
            room.last_result is not None and room.last_result.window_open_paused
        )
        result = arbitrate_lung_room(
            tuple(room.demands.values()),
            room.targets,
            actuator_states=actuator_states,
            now_utc=now,
            fire_shutdown_active=fire_active,
        )
        room.last_result = result

        if result.all_standby:
            # Prune expired holds from logged_manual_holds so fresh post-standby holds still log.
            room.activity.retain_holds(room.override_tracker.active_holds(now_utc=now))
            room.activity.pending_hold_release_log.clear()
            await self._async_apply_room_standby(room, now_utc=now)
            return result, False

        room.was_standby = False
        if result.status is LungRoomStatus.EMERGENCY_FIRE_SHUTDOWN:
            # Never snapshot or restore pre-fire ventilation presets during a P0 fire shutdown.
            if room.ventilation_adapter is not None:
                room.ventilation_adapter.clear_transient_snapshot()
        else:
            # Capture pre-override ventilation state before dispatch mutates the entity.
            await self._async_sync_ventilation_transient_snapshot(room, result, now_utc=now)

        # Detect expired holds before dispatch so resumed commands log from_manual_hold=True.
        active_holds = room.override_tracker.active_holds(now_utc=now)
        room.activity.note_hold_releases(active_holds)

        primary_entry_id = (
            result.winning_growbox_id
            if result.winning_growbox_id in room.member_subentries
            else next(iter(sorted(room.member_subentries)), None)
        )
        logged_window_pause = await self._async_dispatch_room_commands(
            room,
            result,
            primary_entry_id=primary_entry_id,
            now_utc=now,
        )
        if not prev_window_open_paused and result.window_open_paused and not logged_window_pause:
            self._emit_window_open_pause_event(room, primary_entry_id=primary_entry_id)
        self._log_new_room_manual_holds(
            room,
            primary_entry_id=primary_entry_id,
            now_utc=now,
        )
        return result, notify_siblings

    async def async_update_demand(
        self,
        room_key: str,
        entry_id: str,
        demand: LungRoomDemand | None,
        *,
        now_utc: datetime,
        fire_shutdown_latch: FireShutdownLatch | None = None,
    ) -> LungRoomArbitrationResult | None:
        """Record ``entry_id``'s latest Lung-Room demand and apply arbitrated commands."""
        now = ensure_utc(now_utc)
        while True:
            room = self._rooms.get(room_key)
            if room is None:
                return None
            async with room.lock:
                # Re-verify runtime identity in case the room was torn down and recreated.
                if self._rooms.get(room_key) is not room:
                    continue
                result, notify_siblings = await self._async_update_demand_locked(
                    room,
                    entry_id,
                    demand,
                    now_utc=now,
                    fire_shutdown_latch=fire_shutdown_latch,
                )
            if notify_siblings:
                self.notify_room_members(room_key, exclude_entry_id=entry_id)
            return result

    async def async_unregister_growbox(
        self,
        room_key: str | None,
        entry_id: str,
        *,
        now_utc: datetime,
    ) -> None:
        """Remove ``entry_id`` from a shared Lung Room and release hardware if last user."""
        if room_key is None:
            return
        now = ensure_utc(now_utc)
        while True:
            room = self._rooms.get(room_key)
            if room is None:
                return
            async with room.lock:
                # Re-verify runtime identity so a concurrent teardown+recreate never leaves
                # a zombie entry or demand behind.
                if self._rooms.get(room_key) is not room:
                    continue
                if not detach_room_member(room, entry_id):
                    return
                # Reconcile config before re-arbitrating; tear down in finally to avoid leaking
                # tracker listeners if standby dispatch is cancelled during shutdown.
                try:
                    self._reconcile_surviving_room_config(room)
                    await self._async_update_demand_locked(room, entry_id, None, now_utc=now)
                finally:
                    if not room.demands and not room.registered_entries:
                        room.override_tracker.set_on_hold_changed(None)
                        room.override_tracker.set_on_external_state_change(None)
                        room.override_tracker.async_stop()
                        self._rooms.pop(room_key, None)
                return
