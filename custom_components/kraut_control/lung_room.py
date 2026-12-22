"""Domain-level Lung-Room arbitration runtime across ``1..N`` KrautControl growboxes."""

from __future__ import annotations

import asyncio
import logging
import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, HomeAssistant
from homeassistant.helpers import entity_registry as er

from .activity_log import (
    ActuatorActivityTracker,
    async_fire_activity_event,
    async_fire_command_event,
    command_state_transition,
    priority_code,
    resolve_device_and_status_entity,
)
from .adapters import (
    ClimateActuatorAdapter,
    HardwareAdapter,
    ManualOverrideTracker,
    RoomVentilationAdapter,
    StartupGraceTracker,
    build_room_adapters,
)
from .coercion import opt_str as _opt_str
from .const import (
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
)
from .engine import (
    ActuatorRole,
    LungRoomArbitrationResult,
    LungRoomDemand,
    OperatingMode,
    PriorityTier,
    SharedLungRoomTargets,
    StandbyReleasePolicy,
    VentilationRecoveryType,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_actuator_power_faults,
)
from .lung_room_siblings import iter_lung_room_siblings, lung_room_key

if TYPE_CHECKING:
    from .coordinator import KrautControlCoordinator

_LOGGER = logging.getLogger(__name__)


def resolve_climate_capabilities(hass: HomeAssistant, entity_id: str) -> tuple[bool, bool]:
    """Return ``(supports_heat, supports_cool)`` for a ``climate.*`` entity (cold-boot-safe)."""
    raw_modes: Any = None
    state = hass.states.get(entity_id)
    if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        raw_modes = state.attributes.get("hvac_modes")
    # Fall back to entity registry capabilities while the entity is unavailable on cold boot.
    if not (isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes):
        reg_entry = er.async_get(hass).async_get(entity_id)
        if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
            raw_modes = reg_entry.capabilities.get("hvac_modes")
    if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
        norm = {str(m).lower() for m in raw_modes}
        can_heat = "heat" in norm
        can_cool = "cool" in norm
        if can_heat or can_cool:
            return can_heat, can_cool
    # Default to dual-mode when modes are unknown or auto-only; refined once live state arrives.
    return True, True


def _climate_adapter_role(can_heat: bool, can_cool: bool) -> tuple[ActuatorRole, bool]:
    """Map ``(can_heat, can_cool)`` to ``(ActuatorRole, dual_mode)``."""
    if can_heat and not can_cool:
        return ActuatorRole.HEATER, False
    if can_cool and not can_heat:
        return ActuatorRole.COOLER, False
    return ActuatorRole.COOLER, True


@dataclass(frozen=True, slots=True)
class _RoomConfigSignature:
    """Normalized hardware & standby configuration for shared Lung-Room conflict checks."""

    ventilation_id: str | None
    extract_id: str | None
    dehumidifier_id: str | None
    humidifier_id: str | None
    room_climate_id: str | None
    shading_cover_ids: tuple[str, ...]
    odor_negative_pressure_enabled: bool
    odor_negative_pressure_offset_pct: float
    ventilation_recovery_type: VentilationRecoveryType
    ventilation_summer_bypass: bool
    standby_policy: StandbyReleasePolicy
    standby_preset: str
    standby_fan_pct: float | None


@dataclass(slots=True)
class _SharedRoomRuntime:
    """Shared adapters and active per-growbox demands for one Lung Room."""

    room_key: str
    targets: SharedLungRoomTargets
    active_config: _RoomConfigSignature
    override_tracker: ManualOverrideTracker
    adapters: dict[str, HardwareAdapter]
    room_climate_id: str | None
    ventilation_adapter: RoomVentilationAdapter | None
    standby_policy: StandbyReleasePolicy
    standby_preset: str
    standby_fan_pct: float | None
    demands: dict[str, LungRoomDemand]
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    registered_entries: set[str] = field(default_factory=set)
    member_subentries: dict[str, tuple[str, str]] = field(default_factory=dict)
    member_configs: dict[str, _RoomConfigSignature] = field(default_factory=dict)
    member_refresh_callbacks: dict[str, Callable[[], Any]] = field(default_factory=dict)
    activity: ActuatorActivityTracker = field(default_factory=ActuatorActivityTracker)
    was_standby: bool = True
    last_result: LungRoomArbitrationResult | None = None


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
        new_data: Mapping[str, Any],
        changed_keys: Mapping[str, float | bool],
    ) -> list[KrautControlCoordinator]:
        """Persist a Lung-Room setting on ``origin`` and mirror it to sharing growboxes.

        Owns reload suppression: it is armed only for loaded entries with registered update
        listeners and rolled back on no-op or exception so tokens never leak. Returns sibling
        coordinators the caller must refresh.
        """
        if not changed_keys:
            return []

        def _should_suppress(entry: ConfigEntry[Any]) -> bool:
            return entry.state is ConfigEntryState.LOADED and bool(entry.update_listeners)

        origin_armed = _should_suppress(origin.entry)
        if origin_armed:
            origin.suppress_next_reload()
        try:
            origin_updated = self._hass.config_entries.async_update_subentry(
                origin.entry, lung_sub, data=dict(new_data)
            )
        except Exception:
            if origin_armed:
                origin.consume_reload_suppression()
            raise
        if origin_armed and not origin_updated:
            origin.consume_reload_suppression()

        room_key = origin.room_key or lung_room_key(lung_sub)
        siblings: list[KrautControlCoordinator] = []
        for other_entry, other_sub in iter_lung_room_siblings(
            self._hass, exclude_entry_id=origin.entry.entry_id, room_keys={room_key}
        ):
            runtime = (
                getattr(other_entry, "runtime_data", None)
                if other_entry.state is ConfigEntryState.LOADED
                else None
            )
            other_coord: KrautControlCoordinator | None = (
                runtime.coordinator if runtime is not None else None
            )
            sibling_armed = other_coord is not None and _should_suppress(other_entry)
            if sibling_armed and other_coord is not None:
                other_coord.suppress_next_reload()
            try:
                updated = self._hass.config_entries.async_update_subentry(
                    other_entry, other_sub, data={**other_sub.data, **changed_keys}
                )
            except Exception:
                if sibling_armed and other_coord is not None:
                    other_coord.consume_reload_suppression()
                raise
            if other_coord is not None:
                if sibling_armed and not updated:
                    other_coord.consume_reload_suppression()
                siblings.append(other_coord)
        return siblings

    @classmethod
    def async_get(cls, hass: HomeAssistant) -> LungRoomDomainCoordinator:
        """Return or initialize the domain-level Lung-Room coordinator."""
        from .models import async_get_domain_data

        return async_get_domain_data(hass).lung_room

    def _resolve_targets_from_signature(
        self,
        sig: _RoomConfigSignature,
    ) -> tuple[SharedLungRoomTargets, ActuatorRole, bool]:
        clim_id = sig.room_climate_id
        clim_can_heat, clim_can_cool = (
            resolve_climate_capabilities(self._hass, clim_id)
            if clim_id is not None
            else (False, False)
        )
        clim_role, clim_dual_mode = _climate_adapter_role(clim_can_heat, clim_can_cool)
        targets = SharedLungRoomTargets(
            ventilation_id=sig.ventilation_id,
            dehumidifier_id=sig.dehumidifier_id,
            humidifier_id=sig.humidifier_id,
            cooler_id=clim_id if (clim_id is not None and clim_can_cool) else None,
            heater_id=clim_id if (clim_id is not None and clim_can_heat) else None,
            shading_cover_ids=sig.shading_cover_ids,
            has_separate_extract_fan=sig.extract_id is not None,
            odor_negative_pressure_enabled=(
                sig.odor_negative_pressure_enabled and sig.extract_id is not None
            ),
            odor_negative_pressure_offset_pct=sig.odor_negative_pressure_offset_pct,
        )
        return targets, clim_role, clim_dual_mode

    def _parse_room_config_signature(
        self,
        room_key: str,
        subentry: ConfigSubentry,
    ) -> tuple[_RoomConfigSignature, SharedLungRoomTargets, str | None, ActuatorRole, bool]:
        data = subentry.data
        vent_id = _opt_str(data.get(CONF_ROOM_VENTILATION_ENTITY))
        extract_id = _opt_str(data.get(CONF_ROOM_EXTRACT_FAN))
        dehum_id = _opt_str(data.get(CONF_ROOM_DEHUMIDIFIER))
        hum_id = _opt_str(data.get(CONF_ROOM_HUMIDIFIER))
        raw_clim_id = _opt_str(data.get(CONF_ROOM_CLIMATE))
        # Require climate.* entities; switches lack hvac_modes and risk firing on opposite demand.
        clim_id = raw_clim_id if (raw_clim_id and raw_clim_id.startswith("climate.")) else None
        if raw_clim_id is not None and clim_id is None:
            _LOGGER.warning(
                "Ignoring non-climate room_climate entity '%s' in lung room '%s' to prevent "
                "turning a single-mode switch on for opposite thermal demands",
                raw_clim_id,
                room_key,
            )
        covers = tuple(c for c in data.get(CONF_SHADING_COVERS, ()) if isinstance(c, str) and c)

        policy_raw = str(
            data.get(CONF_STANDBY_RELEASE_POLICY, StandbyReleasePolicy.RELEASE_ONLY.value)
        )
        try:
            policy = StandbyReleasePolicy(policy_raw)
        except ValueError:
            policy = StandbyReleasePolicy.RELEASE_ONLY

        raw_recovery = str(
            data.get(CONF_VENTILATION_RECOVERY_TYPE, DEFAULT_VENTILATION_RECOVERY_TYPE)
        )
        try:
            recovery_type = VentilationRecoveryType(raw_recovery)
        except ValueError:
            recovery_type = VentilationRecoveryType.NONE

        odor_neg_enabled = bool(
            data.get(
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
                DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
            )
        )
        raw_odor_offset = data.get(
            CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
            DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        )
        odor_offset_pct = (
            min(MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT, max(0.0, float(raw_odor_offset)))
            if isinstance(raw_odor_offset, (int, float))
            and not isinstance(raw_odor_offset, bool)
            and math.isfinite(raw_odor_offset)
            else DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
        )

        # Zero unused baseline fields so _RoomConfigSignature comparisons ignore stale values;
        # omit the default preset when an explicit fan % is set so it is not overridden.
        uses_baseline = policy is StandbyReleasePolicy.APPLY_BASELINE_PRESET and vent_id is not None
        raw_fan_pct = data.get(CONF_STANDBY_BASELINE_FAN_PCT)
        standby_fan_pct = (
            float(raw_fan_pct)
            if uses_baseline
            and isinstance(raw_fan_pct, (int, float))
            and not isinstance(raw_fan_pct, bool)
            and math.isfinite(raw_fan_pct)
            else None
        )
        raw_preset = data.get(CONF_STANDBY_BASELINE_PRESET)
        standby_preset = (
            (
                str(raw_preset).strip()
                if isinstance(raw_preset, str) and raw_preset.strip()
                else ("" if standby_fan_pct is not None else DEFAULT_STANDBY_BASELINE_PRESET)
            )
            if uses_baseline
            else ""
        )
        sig = _RoomConfigSignature(
            ventilation_id=vent_id,
            extract_id=extract_id,
            dehumidifier_id=dehum_id,
            humidifier_id=hum_id,
            room_climate_id=clim_id,
            shading_cover_ids=covers,
            odor_negative_pressure_enabled=odor_neg_enabled and extract_id is not None,
            odor_negative_pressure_offset_pct=odor_offset_pct,
            ventilation_recovery_type=recovery_type,
            ventilation_summer_bypass=bool(
                data.get(CONF_VENTILATION_SUMMER_BYPASS, DEFAULT_VENTILATION_SUMMER_BYPASS)
            ),
            standby_policy=policy,
            standby_preset=standby_preset,
            standby_fan_pct=standby_fan_pct,
        )
        targets, clim_role, clim_dual_mode = self._resolve_targets_from_signature(sig)
        return sig, targets, clim_id, clim_role, clim_dual_mode

    def _notify_room_members_on_hold(self, room_key: str) -> None:
        if (room := self._rooms.get(room_key)) is None:
            return
        for cb in list(room.member_refresh_callbacks.values()):
            cb()

    def set_member_refresh_callback(
        self,
        room_key: str | None,
        entry_id: str,
        callback_fn: Callable[[], Any] | None,
    ) -> None:
        """Register or clear a refresh callback fired when a shared Lung-Room hold latches."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return
        if callback_fn is None:
            room.member_refresh_callbacks.pop(entry_id, None)
        else:
            room.member_refresh_callbacks[entry_id] = callback_fn

    def register_growbox_room(
        self,
        entry_id: str,
        subentry: ConfigSubentry,
        override_tracker: ManualOverrideTracker,
    ) -> str:
        """Register or refresh a shared Lung Room runtime from ``subentry``."""
        room_key = lung_room_key(subentry)
        existing = self._rooms.get(room_key)
        new_sig, targets, clim_id, clim_role, clim_dual_mode = self._parse_room_config_signature(
            room_key, subentry
        )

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
                existing.member_subentries[entry_id] = (
                    subentry.subentry_id,
                    subentry.title or "Lung Room",
                )
                existing.member_configs[entry_id] = new_sig
                return room_key

        if existing is not None:
            room_tracker = existing.override_tracker
        else:
            room_tracker = ManualOverrideTracker(
                self._hass,
                hold_minutes=override_tracker.hold_minutes,
                settle_seconds=override_tracker.settle_seconds,
                startup_grace=self._startup_grace,
                on_hold_changed=lambda: self._notify_room_members_on_hold(room_key),
            )
        # Stop and clear watched-entity registrations before rebuilding adapters, then restart
        # listeners on the new entity set without discarding active holds or exclusions.
        room_tracker.async_stop()
        room_tracker.reset_registrations()
        room_tracker.set_hold_minutes(override_tracker.hold_minutes)
        room_tracker.set_on_hold_changed(lambda: self._notify_room_members_on_hold(room_key))

        adapters, vent_adapter = build_room_adapters(
            self._hass,
            targets=targets,
            extract_id=new_sig.extract_id,
            clim_id=clim_id,
            clim_role=clim_role,
            clim_dual_mode=clim_dual_mode,
            room_tracker=room_tracker,
            existing_adapters=existing.adapters if existing is not None else {},
            prev_vent=existing.ventilation_adapter if existing is not None else None,
        )
        room_tracker.async_start()

        # Mutate the existing runtime in-place to preserve object identity, room.lock,
        # active demands, callbacks, hold history, and last_result across concurrent ops.
        if existing is not None:
            existing.targets = targets
            existing.active_config = new_sig
            existing.adapters = adapters
            existing.room_climate_id = clim_id
            existing.ventilation_adapter = vent_adapter
            existing.standby_policy = new_sig.standby_policy
            existing.standby_preset = new_sig.standby_preset
            existing.standby_fan_pct = new_sig.standby_fan_pct
            existing.registered_entries.add(entry_id)
            existing.member_subentries[entry_id] = (
                subentry.subentry_id,
                subentry.title or "Lung Room",
            )
            existing.member_configs[entry_id] = new_sig
            return room_key

        self._rooms[room_key] = _SharedRoomRuntime(
            room_key=room_key,
            targets=targets,
            active_config=new_sig,
            override_tracker=room_tracker,
            adapters=adapters,
            room_climate_id=clim_id,
            ventilation_adapter=vent_adapter,
            standby_policy=new_sig.standby_policy,
            standby_preset=new_sig.standby_preset,
            standby_fan_pct=new_sig.standby_fan_pct,
            demands={},
            registered_entries={entry_id},
            member_subentries={entry_id: (subentry.subentry_id, subentry.title or "Lung Room")},
            member_configs={entry_id: new_sig},
        )
        return room_key

    def clear_room_holds(self, room_key: str | None) -> None:
        """Clear manual override holds and exclusions on shared Lung-Room actuators."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            room.override_tracker.clear_hold()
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
            return room.override_tracker.active_holds(now_utc=now_utc)
        return {}

    def room_adapters(self, room_key: str | None) -> Mapping[str, HardwareAdapter]:
        """Return registered hardware adapters for ``room_key``."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.adapters
        return {}

    def active_room_exclusions(
        self,
        room_key: str | None,
        *,
        now_utc: datetime,
    ) -> dict[str, datetime | None]:
        """Return active explicit exclusions on shared Lung-Room actuators."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.override_tracker.active_exclusions(now_utc=now_utc)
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
        if actuator_id not in room.adapters:
            return False
        room.override_tracker.set_exclusion(actuator_id, until_utc)
        room.activity.forget_actuator(actuator_id)
        # Drop any saved pre-override snapshot so exiting standby won't overwrite manual control.
        if room.ventilation_adapter is not None and room.targets.ventilation_id == actuator_id:
            room.ventilation_adapter.clear_transient_snapshot()
        return True

    def clear_room_exclusion(
        self,
        room_key: str | None,
        actuator_id: str | None = None,
    ) -> bool:
        """Clear exclusion and manual hold on a shared Lung-Room actuator (or all)."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        if actuator_id is not None and actuator_id not in room.adapters:
            return False
        room.override_tracker.clear_exclusion(actuator_id)
        room.override_tracker.clear_hold(actuator_id)
        if actuator_id is not None:
            room.activity.forget_actuator(actuator_id)
        else:
            room.activity.reset()
        return True

    def has_other_registered_entries(self, room_key: str | None, entry_id: str) -> bool:
        """Return True when another loaded growbox entry is already registered on ``room_key``."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        return bool(room.registered_entries - {entry_id})

    def is_primary_room_entry(self, room_key: str | None, entry_id: str) -> bool:
        """Return True when ``entry_id`` owns shared Lung-Room repair issues."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return True
        # Prefer the first AUTOPILOT member so standby tents don't own active-room repairs.
        for eid in room.member_subentries:
            demand = room.demands.get(eid)
            if demand is not None and demand.operating_mode is OperatingMode.AUTOPILOT:
                return eid == entry_id
        return next(iter(room.member_subentries), entry_id) == entry_id

    def restore_room_exclusions(
        self,
        room_key: str | None,
        exclusions: Mapping[str, datetime | None],
        *,
        now_utc: datetime,
    ) -> None:
        """Restore persisted exclusions for actuators belonging to ``room_key``."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return
        scoped = {aid: until for aid, until in exclusions.items() if aid in room.adapters}
        if scoped:
            room.override_tracker.restore_exclusions(scoped, now_utc=now_utc)

    def room_targets(self, room_key: str | None) -> SharedLungRoomTargets | None:
        """Return resolved hardware targets for ``room_key``."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.targets
        return None

    def unavailable_room_actuator_ids(self, room_key: str | None) -> frozenset[str]:
        """Return logical actuator IDs in ``room_key`` whose watched entities are unavailable."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return frozenset()
        offline: set[str] = set()
        for act_id, adapter in room.adapters.items():
            for eid in adapter.watched_entity_ids:
                st = self._hass.states.get(eid)
                if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                    offline.add(act_id)
                    break
        return frozenset(offline)

    def _sync_room_climate_capabilities(self, room: _SharedRoomRuntime) -> None:
        """Refresh ``CONF_ROOM_CLIMATE`` heat/cool capability once live state becomes available."""
        clim_id = room.room_climate_id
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
        offline: list[str] = []
        for adapter in room.adapters.values():
            for eid in adapter.watched_entity_ids:
                st = self._hass.states.get(eid)
                if st is None or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                    offline.append(eid)
        return tuple(offline)

    def failed_room_entities(self, room_key: str | None) -> tuple[str, ...]:
        """Return watched entity IDs on shared Lung-Room actuators whose last command failed."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return ()
        failed: list[str] = []
        for adapter in room.adapters.values():
            if adapter.last_dispatch_failed:
                for eid in adapter.watched_entity_ids:
                    if eid not in failed:
                        failed.append(eid)
        return tuple(failed)

    def power_fault_room_entities(
        self,
        room_key: str | None,
        *,
        now_utc: datetime,
    ) -> tuple[str, ...]:
        """Return shared Lung-Room actuator entity IDs commanded on but drawing near-zero watts."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return ()
        last_res = room.last_result
        if last_res is None or last_res.all_standby or last_res.window_open_paused:
            return ()
        snapshots = tuple(
            adapter.read_snapshot(now_utc=now_utc) for adapter in room.adapters.values()
        )
        events = evaluate_actuator_power_faults(
            snapshots,
            last_res.commands,
            now_utc,
            zone=ZoneKind.LUNG_ROOM,
        )
        faulted: list[str] = []
        for ev in events:
            if ev.target_id and ev.target_id not in faulted:
                faulted.append(ev.target_id)
        return tuple(faulted)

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
        if primary_entry_id is not None and primary_entry_id in room.member_subentries:
            return room.member_subentries[primary_entry_id][1]
        if room.member_subentries:
            return next(iter(room.member_subentries.values()))[1]
        return None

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
        if room.ventilation_adapter is None:
            return
        vent_id = room.targets.ventilation_id
        vent_blocked = vent_id is not None and (
            room.override_tracker.is_excluded(vent_id, now_utc=now_utc)
            or room.override_tracker.is_on_hold(vent_id, now_utc=now_utc)
        )
        if vent_blocked:
            room.ventilation_adapter.clear_transient_snapshot()
        else:
            room_name = self._room_display_name(room)
            reason = (
                "restore_transient_snapshot"
                if room.standby_policy is StandbyReleasePolicy.RELEASE_ONLY
                else "standby_baseline"
            )
            applied = await room.ventilation_adapter.async_apply_standby(
                room.standby_policy,
                baseline_preset=room.standby_preset,
                baseline_fan_pct=room.standby_fan_pct,
                before_dispatch=lambda ctx: async_fire_command_event(
                    self._hass,
                    name=room_name,
                    role=ActuatorRole.ROOM_VENTILATION.value,
                    reason_key=reason,
                    target_entity_id=vent_id,
                    context=ctx,
                ),
            )
            # Re-arm standby edge trigger so the next tick retries if release dispatch failed.
            if not applied and room.ventilation_adapter.last_dispatch_failed:
                room.was_standby = False

    async def _async_sync_ventilation_transient_snapshot(
        self,
        room: _SharedRoomRuntime,
        result: LungRoomArbitrationResult,
        *,
        now_utc: datetime,
    ) -> None:
        if room.ventilation_adapter is None or room.targets.ventilation_id is None:
            return
        vent_id = room.targets.ventilation_id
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
                room_name = self._room_display_name(room)
                await room.ventilation_adapter.async_restore_transient_snapshot(
                    before_dispatch=lambda ctx: async_fire_command_event(
                        self._hass,
                        name=room_name,
                        role=ActuatorRole.ROOM_VENTILATION.value,
                        reason_key="restore_transient_snapshot",
                        target_entity_id=vent_id,
                        context=ctx,
                    )
                )
                room.activity.debouncer.forget(vent_id)

    def _build_room_before_dispatch(
        self,
        room: _SharedRoomRuntime,
        cmd: Any,
        prev_snap: Any,
        *,
        primary_entry_id: str | None,
    ) -> tuple[bool, Callable[[Context], None]]:
        """Create a pre-dispatch attribution hook for a shared Lung-Room actuator command."""
        log_full = primary_entry_id is not None and room.activity.debouncer.will_log_command(cmd)
        room_title = self._room_display_name(room, primary_entry_id)

        def _before_dispatch(ctx: Context) -> None:
            if log_full and primary_entry_id is not None:
                sub_id, entry_room_title = room.member_subentries[primary_entry_id]
                dev_id, status_eid = resolve_device_and_status_entity(
                    self._hass,
                    entry_id=primary_entry_id,
                    status_key="lung_room_status",
                    subentry_id=sub_id,
                )
                from_st, to_st = command_state_transition(cmd, prev_snap)
                resumed_from_hold = room.activity.resumed_from_hold(cmd.actuator_id)
                async_fire_activity_event(
                    self._hass,
                    name=entry_room_title,
                    kind="actuator",
                    reason_key=cmd.reason_key,
                    entity_id=status_eid,
                    device_id=dev_id,
                    role=cmd.role.value,
                    target_entity_id=cmd.actuator_id,
                    from_state=from_st,
                    to_state=to_st,
                    priority=priority_code(cmd.priority),
                    from_manual_hold=resumed_from_hold,
                    context=ctx,
                )
            else:
                async_fire_command_event(
                    self._hass,
                    name=room_title,
                    role=cmd.role.value,
                    reason_key=cmd.reason_key,
                    target_entity_id=cmd.actuator_id,
                    context=ctx,
                )

        return log_full, _before_dispatch

    async def _async_dispatch_room_commands(
        self,
        room: _SharedRoomRuntime,
        result: LungRoomArbitrationResult,
        *,
        primary_entry_id: str | None,
        now_utc: datetime,
    ) -> None:
        for cmd in sorted(result.commands, key=lambda c: int(c.priority)):
            adapter = room.adapters.get(cmd.actuator_id)
            if adapter is None:
                continue
            prev_snap = adapter.read_snapshot(now_utc=now_utc)
            log_full, before_dispatch = self._build_room_before_dispatch(
                room,
                cmd,
                prev_snap,
                primary_entry_id=primary_entry_id,
            )
            apply_res = await adapter.async_apply(
                cmd,
                now_utc=now_utc,
                before_dispatch=before_dispatch,
            )
            # Clear pending hold-release flag on coalesced commands too so a later command isn't
            # misattributed as resuming from manual hold.
            room.activity.note_dispatch(
                cmd,
                dispatched=apply_res.dispatched,
                coalesced=apply_res.coalesced,
                log_full=log_full,
            )

    def _log_new_room_manual_holds(
        self,
        room: _SharedRoomRuntime,
        *,
        primary_entry_id: str | None,
        now_utc: datetime,
    ) -> None:
        active_holds = room.override_tracker.active_holds(now_utc=now_utc)
        name = status_eid = dev_id = None
        if primary_entry_id is not None:
            sub_id, name = room.member_subentries[primary_entry_id]
            dev_id, status_eid = resolve_device_and_status_entity(
                self._hass,
                entry_id=primary_entry_id,
                status_key="lung_room_status",
                subentry_id=sub_id,
            )
        room.activity.emit_new_manual_holds(
            self._hass,
            active_holds=active_holds,
            adapters=room.adapters,
            now_utc=now_utc,
            name=name or "",
            status_eid=status_eid,
            device_id=dev_id,
            announce=primary_entry_id is not None,
        )

    def _reconcile_surviving_room_config(self, room: _SharedRoomRuntime) -> None:
        """Rebuild adapters/targets if unloading a conflicting tent leaves a clean consensus."""
        unique_cfgs = set(room.member_configs.values())
        if len(unique_cfgs) != 1:
            return
        surviving_sig = next(iter(unique_cfgs))
        if surviving_sig == room.active_config:
            return
        targets, clim_role, clim_dual_mode = self._resolve_targets_from_signature(surviving_sig)
        room.override_tracker.async_stop()
        room.override_tracker.reset_registrations()
        adapters, vent_adapter = build_room_adapters(
            self._hass,
            targets=targets,
            extract_id=surviving_sig.extract_id,
            clim_id=surviving_sig.room_climate_id,
            clim_role=clim_role,
            clim_dual_mode=clim_dual_mode,
            room_tracker=room.override_tracker,
            existing_adapters=room.adapters,
            prev_vent=room.ventilation_adapter,
        )
        room.override_tracker.async_start()
        room.targets = targets
        room.active_config = surviving_sig
        room.adapters = adapters
        room.room_climate_id = surviving_sig.room_climate_id
        room.ventilation_adapter = vent_adapter
        room.standby_policy = surviving_sig.standby_policy
        room.standby_preset = surviving_sig.standby_preset
        room.standby_fan_pct = surviving_sig.standby_fan_pct

    async def _async_update_demand_locked(
        self,
        room: _SharedRoomRuntime,
        entry_id: str,
        demand: LungRoomDemand | None,
        *,
        now_utc: datetime,
    ) -> LungRoomArbitrationResult:
        if demand is None:
            room.demands.pop(entry_id, None)
        else:
            room.demands[entry_id] = demand

        self._sync_room_climate_capabilities(room)
        actuator_states = {
            act_id: adapter.read_snapshot(now_utc=now_utc)
            for act_id, adapter in room.adapters.items()
        }
        result = arbitrate_lung_room(
            tuple(room.demands.values()),
            room.targets,
            actuator_states=actuator_states,
            now_utc=now_utc,
        )
        room.last_result = result

        if result.all_standby:
            await self._async_apply_room_standby(room, now_utc=now_utc)
            return result

        room.was_standby = False
        # Capture pre-override ventilation state before dispatch mutates the entity.
        await self._async_sync_ventilation_transient_snapshot(room, result, now_utc=now_utc)

        # Detect expired holds before dispatch so resumed commands log from_manual_hold=True.
        active_holds = room.override_tracker.active_holds(now_utc=now_utc)
        room.activity.note_hold_releases(active_holds)

        primary_entry_id = (
            result.winning_growbox_id
            if result.winning_growbox_id in room.member_subentries
            else next(iter(sorted(room.member_subentries)), None)
        )
        await self._async_dispatch_room_commands(
            room,
            result,
            primary_entry_id=primary_entry_id,
            now_utc=now_utc,
        )
        self._log_new_room_manual_holds(
            room,
            primary_entry_id=primary_entry_id,
            now_utc=now_utc,
        )
        return result

    async def async_update_demand(
        self,
        room_key: str,
        entry_id: str,
        demand: LungRoomDemand | None,
        *,
        now_utc: datetime,
    ) -> LungRoomArbitrationResult | None:
        """Record ``entry_id``'s latest Lung-Room demand and apply arbitrated commands."""
        while True:
            room = self._rooms.get(room_key)
            if room is None:
                return None
            async with room.lock:
                # Re-verify runtime identity in case the room was torn down and recreated.
                if self._rooms.get(room_key) is not room:
                    continue
                return await self._async_update_demand_locked(
                    room, entry_id, demand, now_utc=now_utc
                )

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
        while True:
            room = self._rooms.get(room_key)
            if room is None:
                return
            async with room.lock:
                # Re-verify runtime identity so a concurrent teardown+recreate never leaves
                # a zombie entry or demand behind.
                if self._rooms.get(room_key) is not room:
                    continue
                room.registered_entries.discard(entry_id)
                room.member_subentries.pop(entry_id, None)
                room.member_configs.pop(entry_id, None)
                room.member_refresh_callbacks.pop(entry_id, None)
                # Reconcile config before re-arbitrating, and run standby release before tearing down.
                self._reconcile_surviving_room_config(room)
                await self._async_update_demand_locked(room, entry_id, None, now_utc=now_utc)
                if not room.demands and not room.registered_entries:
                    room.override_tracker.set_on_hold_changed(None)
                    room.override_tracker.async_stop()
                    self._rooms.pop(room_key, None)
                return
