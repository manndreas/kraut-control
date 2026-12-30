"""Domain-level Lung-Room arbitration runtime across ``1..N`` KrautControl growboxes."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant, valid_entity_id
from homeassistant.helpers import entity_registry as er

from .activity_log import (
    ActuatorActivityTracker,
    async_fire_command_event,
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
from .coercion import ensure_utc
from .coercion import opt_float as _opt_float
from .coercion import opt_str as _opt_str
from .coercion import safe_enum as _safe_enum
from .coercion import safe_float as _safe_float
from .const import (
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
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
    FireShutdownLatch,
    LungRoomArbitrationResult,
    LungRoomDemand,
    LungRoomStatus,
    PriorityTier,
    SharedLungRoomTargets,
    StandbyReleasePolicy,
    VentilationRecoveryType,
    ZoneKind,
    arbitrate_lung_room,
    evaluate_actuator_power_faults,
)
from .entity_state import is_missing_or_unavailable, live_state
from .lung_room_siblings import iter_lung_room_siblings, lung_room_key

if TYPE_CHECKING:
    from .coordinator import KrautControlCoordinator

__all__ = [
    "LungRoomDomainCoordinator",
    "merge_fire_shutdown_latches",
    "resolve_climate_capabilities",
]

_LOGGER = logging.getLogger(__name__)

_ROOM_VENTILATION_DOMAINS: Final[frozenset[str]] = frozenset({"select", "number", "fan"})
_ROOM_EXTRACT_DOMAINS: Final[frozenset[str]] = frozenset({"fan"})
_ROOM_CLIMATE_DOMAINS: Final[frozenset[str]] = frozenset({"climate"})
_ROOM_FIRE_DETECTOR_DOMAINS: Final[frozenset[str]] = frozenset({"binary_sensor"})
_SUPPORTED_ACTUATOR_DOMAINS: Final[frozenset[str]] = frozenset(
    {
        "climate",
        "cover",
        "fan",
        "humidifier",
        "light",
        "number",
        "select",
        "switch",
        "valve",
    }
)


def _merge_fire_entity_ids(*groups: Iterable[str]) -> tuple[str, ...]:
    """Merge non-empty detector entity IDs preserving first-seen order (case-insensitive dedup)."""
    out: list[str] = []
    seen_lower: set[str] = set()
    for group in groups:
        for raw in group:
            cleaned = raw.strip()
            if not cleaned:
                continue
            key = cleaned.lower()
            if key not in seen_lower:
                seen_lower.add(key)
                out.append(cleaned)
    return tuple(out)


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
            triggered_by_entities=_merge_fire_entity_ids(right.triggered_by_entities),
            room_key=room_key if room_key is not None else right.room_key,
        )
    if right is None:
        return replace(
            left,
            triggered_at_utc=(
                ensure_utc(left.triggered_at_utc) if left.triggered_at_utc is not None else None
            ),
            triggered_by_entities=_merge_fire_entity_ids(left.triggered_by_entities),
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
        triggered_by_entities=_merge_fire_entity_ids(
            left.triggered_by_entities, right.triggered_by_entities
        ),
        origin_zone=left.origin_zone or right.origin_zone,
        source_growbox_id=left.source_growbox_id or right.source_growbox_id,
        room_key=room_key or left.room_key or right.room_key,
    )


def _safe_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _extract_hvac_modes(raw_modes: object) -> frozenset[str]:
    """Normalize a collection of ``hvac_modes`` entries to stripped lowercase strings."""
    if not isinstance(raw_modes, (list, tuple, set, frozenset)):
        return frozenset()
    return frozenset(
        norm for mode in raw_modes if mode is not None and (norm := str(mode).strip().lower())
    )


def _normalize_room_entity_id(
    raw: object,
    *,
    allowed_domains: frozenset[str],
    field_name: str,
    room_key: str,
) -> str | None:
    """Validate and lowercase an optional room hardware entity ID against ``allowed_domains``."""
    cleaned = _opt_str(raw)
    if cleaned is None:
        return None
    normalized = cleaned.lower()
    if valid_entity_id(normalized):
        domain, _ = normalized.split(".", maxsplit=1)
        if domain in allowed_domains:
            return normalized
    _LOGGER.warning(
        "Ignoring invalid %s entity '%s' in lung room '%s' (expected %s)",
        field_name,
        cleaned,
        room_key,
        "/".join(sorted(allowed_domains)),
    )
    return None


def _normalize_extract_fan(
    raw: object,
    *,
    vent_id: str | None,
    room_key: str,
) -> str | None:
    """Validate optional extract fan entity ID, dropping orphan, duplicate, or non-fan IDs."""
    if vent_id is None:
        return None
    extract_id = _normalize_room_entity_id(
        raw,
        allowed_domains=_ROOM_EXTRACT_DOMAINS,
        field_name=CONF_ROOM_EXTRACT_FAN,
        room_key=room_key,
    )
    if extract_id is None or extract_id == vent_id:
        return None
    return extract_id


def _normalize_shading_covers(raw_covers: object, *, room_key: str) -> tuple[str, ...]:
    """Validate, lowercase, deduplicate, and sort configured shading cover entity IDs."""
    # Reject bare str/bytes so a corrupt scalar value is never iterated character by character.
    if isinstance(raw_covers, (str, bytes, bytearray)) or not isinstance(raw_covers, Iterable):
        return ()
    valid_covers: set[str] = set()
    for raw_item in raw_covers:
        cover_id = _normalize_room_entity_id(
            raw_item,
            allowed_domains=_SUPPORTED_ACTUATOR_DOMAINS,
            field_name=CONF_SHADING_COVERS,
            room_key=room_key,
        )
        if cover_id is not None:
            valid_covers.add(cover_id)
    return tuple(sorted(valid_covers))


def _normalize_fire_detectors(raw_detectors: object, *, room_key: str) -> tuple[str, ...]:
    """Validate, lowercase, deduplicate, and sort configured room fire detector entity IDs."""
    # Reject bare str/bytes so a corrupt scalar value is never iterated character by character.
    if isinstance(raw_detectors, (str, bytes, bytearray)) or not isinstance(
        raw_detectors, Iterable
    ):
        return ()
    valid_detectors: set[str] = set()
    for raw_item in raw_detectors:
        detector_id = _normalize_room_entity_id(
            raw_item,
            allowed_domains=_ROOM_FIRE_DETECTOR_DOMAINS,
            field_name=CONF_ROOM_FIRE_DETECTORS,
            room_key=room_key,
        )
        if detector_id is not None:
            valid_detectors.add(detector_id)
    return tuple(sorted(valid_detectors))


def _clamped_standby_fan_pct(raw: object) -> float | None:
    """Parse an optional standby baseline fan percentage clamped to ``[0.0, 100.0]``."""
    parsed = _opt_float(raw)
    if parsed is None:
        return None
    return min(100.0, max(0.0, parsed)) + 0.0


def resolve_climate_capabilities(hass: HomeAssistant, entity_id: str) -> tuple[bool, bool]:
    """Return ``(supports_heat, supports_cool)`` for a ``climate.*`` entity (cold-boot-safe)."""
    clean_id = _opt_str(entity_id)
    if clean_id is None:
        return True, True
    normalized_id = clean_id.lower()
    modes: frozenset[str] = frozenset()
    if (state := live_state(hass, normalized_id)) is not None:
        modes = _extract_hvac_modes(state.attributes.get("hvac_modes"))
    # Fall back to entity registry capabilities while the entity is unavailable on cold boot.
    if not modes:
        reg_entry = er.async_get(hass).async_get(normalized_id)
        if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
            modes = _extract_hvac_modes(reg_entry.capabilities.get("hvac_modes"))
    can_heat = "heat" in modes
    can_cool = "cool" in modes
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
    fire_detector_ids: tuple[str, ...]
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
    ventilation_adapter: RoomVentilationAdapter | None
    demands: dict[str, LungRoomDemand]
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    registered_entries: set[str] = field(default_factory=set)
    member_subentries: dict[str, tuple[str, str]] = field(default_factory=dict)
    member_configs: dict[str, _RoomConfigSignature] = field(default_factory=dict)
    member_refresh_callbacks: dict[str, Callable[[], object]] = field(default_factory=dict)
    activity: ActuatorActivityTracker = field(default_factory=ActuatorActivityTracker)
    was_standby: bool = True
    last_result: LungRoomArbitrationResult | None = None
    room_fire_latch: FireShutdownLatch | None = None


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

        from .coordinator.config import update_subentry_in_place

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
    ) -> tuple[_RoomConfigSignature, SharedLungRoomTargets, ActuatorRole, bool]:
        data = subentry.data
        vent_id = _normalize_room_entity_id(
            data.get(CONF_ROOM_VENTILATION_ENTITY),
            allowed_domains=_ROOM_VENTILATION_DOMAINS,
            field_name=CONF_ROOM_VENTILATION_ENTITY,
            room_key=room_key,
        )
        extract_id = _normalize_extract_fan(
            data.get(CONF_ROOM_EXTRACT_FAN),
            vent_id=vent_id,
            room_key=room_key,
        )
        dehum_id = _normalize_room_entity_id(
            data.get(CONF_ROOM_DEHUMIDIFIER),
            allowed_domains=_SUPPORTED_ACTUATOR_DOMAINS,
            field_name=CONF_ROOM_DEHUMIDIFIER,
            room_key=room_key,
        )
        hum_id = _normalize_room_entity_id(
            data.get(CONF_ROOM_HUMIDIFIER),
            allowed_domains=_SUPPORTED_ACTUATOR_DOMAINS,
            field_name=CONF_ROOM_HUMIDIFIER,
            room_key=room_key,
        )
        # Require climate.* entities; switches lack hvac_modes and risk firing on opposite demand.
        clim_id = _normalize_room_entity_id(
            data.get(CONF_ROOM_CLIMATE),
            allowed_domains=_ROOM_CLIMATE_DOMAINS,
            field_name=CONF_ROOM_CLIMATE,
            room_key=room_key,
        )
        covers = _normalize_shading_covers(data.get(CONF_SHADING_COVERS), room_key=room_key)
        fire_detectors = _normalize_fire_detectors(
            data.get(CONF_ROOM_FIRE_DETECTORS), room_key=room_key
        )

        policy = _safe_enum(
            StandbyReleasePolicy,
            data.get(CONF_STANDBY_RELEASE_POLICY),
            StandbyReleasePolicy.RELEASE_ONLY,
        )
        recovery_type = _safe_enum(
            VentilationRecoveryType,
            data.get(CONF_VENTILATION_RECOVERY_TYPE, DEFAULT_VENTILATION_RECOVERY_TYPE),
            VentilationRecoveryType.NONE,
        )

        odor_neg_enabled = _safe_bool(
            data.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED),
            DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
        )
        odor_neg_active = odor_neg_enabled and extract_id is not None
        odor_offset_pct = (
            min(
                MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
                max(
                    0.0,
                    _safe_float(
                        data.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
                        DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
                    ),
                ),
            )
            + 0.0
            if odor_neg_active
            else DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
        )

        # Zero unused baseline fields so _RoomConfigSignature comparisons ignore stale values;
        # omit the default preset when an explicit fan % is set so it is not overridden.
        uses_baseline = policy is StandbyReleasePolicy.APPLY_BASELINE_PRESET and vent_id is not None
        standby_fan_pct = (
            _clamped_standby_fan_pct(data.get(CONF_STANDBY_BASELINE_FAN_PCT))
            if uses_baseline
            else None
        )
        standby_preset = (
            (
                _opt_str(data.get(CONF_STANDBY_BASELINE_PRESET))
                or ("" if standby_fan_pct is not None else DEFAULT_STANDBY_BASELINE_PRESET)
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
            fire_detector_ids=fire_detectors,
            odor_negative_pressure_enabled=odor_neg_active,
            odor_negative_pressure_offset_pct=odor_offset_pct,
            ventilation_recovery_type=recovery_type,
            ventilation_summer_bypass=_safe_bool(
                data.get(CONF_VENTILATION_SUMMER_BYPASS),
                DEFAULT_VENTILATION_SUMMER_BYPASS,
            ),
            standby_policy=policy,
            standby_preset=standby_preset,
            standby_fan_pct=standby_fan_pct,
        )
        targets, clim_role, clim_dual_mode = self._resolve_targets_from_signature(sig)
        return sig, targets, clim_role, clim_dual_mode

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

    def set_room_fire_latch(
        self,
        room_key: str | None,
        latch: FireShutdownLatch | None,
        *,
        notify: bool = False,
        exclude_entry_id: str | None = None,
    ) -> FireShutdownLatch | None:
        """Merge ``latch`` into the shared room fire latch; optionally wake sibling members."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return None
        prev = room.room_fire_latch
        merged = merge_fire_shutdown_latches(prev, latch, room_key=room_key)
        room.room_fire_latch = merged
        if notify and merged is not None and merged != prev:
            self.notify_room_members(room_key, exclude_entry_id=exclude_entry_id)
        return merged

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
        member_title = _opt_str(subentry.title) or "Lung Room"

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

    @staticmethod
    def _resolve_room_actuator_id(
        room: _SharedRoomRuntime,
        actuator_id: str,
    ) -> str | None:
        """Resolve ``actuator_id`` against ``room.adapters`` (case- and whitespace-insensitive)."""
        if actuator_id in room.adapters:
            return actuator_id
        cleaned = _opt_str(actuator_id)
        if cleaned is not None and (normalized := cleaned.lower()) in room.adapters:
            return normalized
        return None

    def set_room_exclusion(
        self,
        room_key: str | None,
        actuator_id: str,
        until_utc: datetime | None,
    ) -> bool:
        """Exclude a shared Lung-Room actuator until ``until_utc`` (or indefinitely)."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        resolved_id = self._resolve_room_actuator_id(room, actuator_id)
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

    def clear_room_exclusion(
        self,
        room_key: str | None,
        actuator_id: str | None = None,
    ) -> bool:
        """Clear exclusion and manual hold on a shared Lung-Room actuator (or all)."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return False
        resolved_id: str | None = None
        if actuator_id is not None:
            resolved_id = self._resolve_room_actuator_id(room, actuator_id)
            if resolved_id is None:
                return False
        room.override_tracker.clear_exclusion(resolved_id)
        room.override_tracker.clear_hold(resolved_id)
        if resolved_id is not None:
            room.activity.forget_actuator(resolved_id)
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
        # Preserve registration order (preferring active-control members over standby tents) so
        # repair ownership stays stable when additional growboxes join the shared room.
        for eid in room.member_subentries:
            demand = room.demands.get(eid)
            if demand is not None and demand.operating_mode.is_active_control:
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
        now = ensure_utc(now_utc)
        scoped: dict[str, datetime | None] = {}
        for aid, until in exclusions.items():
            resolved_id = self._resolve_room_actuator_id(room, aid)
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

    def room_targets(self, room_key: str | None) -> SharedLungRoomTargets | None:
        """Return resolved hardware targets for ``room_key``."""
        if room_key is not None and (room := self._rooms.get(room_key)) is not None:
            return room.targets
        return None

    def _iter_unavailable_watched(self, room: _SharedRoomRuntime) -> Iterator[tuple[str, str]]:
        """Yield ``(actuator_id, watched_entity_id)`` pairs whose HA state is unavailable."""
        for act_id, adapter in room.adapters.items():
            for eid in adapter.watched_entity_ids:
                if is_missing_or_unavailable(self._hass, eid):
                    yield act_id, eid

    def unavailable_room_actuator_ids(self, room_key: str | None) -> frozenset[str]:
        """Return logical actuator IDs in ``room_key`` whose watched entities are unavailable."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return frozenset()
        return frozenset(act_id for act_id, _ in self._iter_unavailable_watched(room))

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
        return tuple(dict.fromkeys(eid for _, eid in self._iter_unavailable_watched(room)))

    def failed_room_entities(self, room_key: str | None) -> tuple[str, ...]:
        """Return watched entity IDs on shared Lung-Room actuators whose last command failed."""
        if room_key is None or (room := self._rooms.get(room_key)) is None:
            return ()
        return tuple(
            dict.fromkeys(
                eid
                for adapter in room.adapters.values()
                if adapter.last_dispatch_failed
                for eid in adapter.watched_entity_ids
            )
        )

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
        now = ensure_utc(now_utc)
        snapshots = tuple(adapter.read_snapshot(now_utc=now) for adapter in room.adapters.values())
        events = evaluate_actuator_power_faults(
            snapshots,
            last_res.commands,
            now,
            zone=ZoneKind.LUNG_ROOM,
        )
        return tuple(dict.fromkeys(ev.target_id for ev in events if ev.target_id))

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
        if room.ventilation_adapter is None or (vent_id := room.targets.ventilation_id) is None:
            return
        vent_blocked = room.override_tracker.is_excluded(
            vent_id, now_utc=now_utc
        ) or room.override_tracker.is_on_hold(vent_id, now_utc=now_utc)
        if vent_blocked:
            room.ventilation_adapter.clear_transient_snapshot()
            return
        room_name = self._room_display_name(room)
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
                room_name = self._room_display_name(room)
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
    ) -> None:
        member_info = (
            room.member_subentries.get(primary_entry_id) if primary_entry_id is not None else None
        )
        sub_id = member_info[0] if member_info is not None else None
        room_title = self._room_display_name(room, primary_entry_id)
        for cmd in sorted(result.commands, key=lambda c: int(c.priority)):
            adapter = room.adapters.get(cmd.actuator_id)
            if adapter is None:
                continue
            await room.activity.async_apply_tracked_command(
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

    def _log_new_room_manual_holds(
        self,
        room: _SharedRoomRuntime,
        *,
        primary_entry_id: str | None,
        now_utc: datetime,
    ) -> None:
        active_holds = room.override_tracker.active_holds(now_utc=now_utc)
        name = status_eid = dev_id = None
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
        self._rebuild_room_adapters(room, surviving_sig, targets, clim_role, clim_dual_mode)

    @staticmethod
    def _detach_room_member(room: _SharedRoomRuntime, entry_id: str) -> bool:
        """Remove ``entry_id`` from all membership maps; return True if it was present."""
        was_member = (
            entry_id in room.registered_entries
            or entry_id in room.member_subentries
            or entry_id in room.member_configs
            or entry_id in room.member_refresh_callbacks
            or entry_id in room.demands
        )
        room.registered_entries.discard(entry_id)
        room.member_subentries.pop(entry_id, None)
        room.member_configs.pop(entry_id, None)
        room.member_refresh_callbacks.pop(entry_id, None)
        room.demands.pop(entry_id, None)
        return was_member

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
        await self._async_dispatch_room_commands(
            room,
            result,
            primary_entry_id=primary_entry_id,
            now_utc=now,
        )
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
                if not self._detach_room_member(room, entry_id):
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
