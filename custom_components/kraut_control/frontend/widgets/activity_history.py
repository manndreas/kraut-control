"""Async WebSocket payload builder for Unified Activity History & Climate-Chart Event Markers."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from typing import Final

from homeassistant.const import ATTR_DEVICE_ID, ATTR_ENTITY_ID, ATTR_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...activity_log import (
    RecordedActivityEvent,
    canonicalize_context_id,
    classify_chart_marker_tone,
    get_recent_activity_events,
    is_chart_marker_event,
    normalize_base_reason_key,
    resolve_activity_icon,
)
from ...coercion import ensure_utc, is_finite_number, iter_entity_ids, opt_str
from ...const import (
    CONF_CO2_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_TEMP_SENSORS,
)
from ...engine import ActuatorRole
from ...i18n import t_section
from ...identifiers import (
    entity_unique_id,
    entry_display_name,
    strip_actuator_role_prefix,
    subentry_device_identifier,
)
from ...logbook import format_activity_message
from ...lung_room_siblings import lung_room_key
from ...models import KrautControlConfigEntry
from ...runs.recorder_queries import async_query_activity_events
from ..schemas import (
    ActivityCategory,
    ActivityCategoryCountsPayload,
    ActivityChartMarkerPayload,
    ActivityEventItemPayload,
    ActivityHistoryPayload,
    ActivityHistoryRange,
    ActivityHistoryScope,
    ActivityZoneKind,
    ActivityZoneOptionPayload,
)
from .climate import resolve_default_lung_room_entry
from .common import (
    _loaded_entries,
    _meaningful_slug,
    _not_found_empty_message,
    _resolve_entry_in_list,
    resolve_widget_language,
)

__all__ = [
    "DEFAULT_ACTIVITY_MAX_EVENTS",
    "DEFAULT_ACTIVITY_RANGE",
    "MAX_ACTIVITY_MAX_EVENTS",
    "MIN_ACTIVITY_MAX_EVENTS",
    "VALID_ACTIVITY_RANGES",
    "VALID_ACTIVITY_SCOPES",
    "ZoneLookupTable",
    "async_build_activity_history_response",
    "build_zone_lookup_table",
    "classify_activity_category",
    "resolve_activity_history_entry_ids",
]

VALID_ACTIVITY_SCOPES: Final[frozenset[ActivityHistoryScope]] = frozenset(
    {"all", "growbox", "lung_room"}
)
DEFAULT_ACTIVITY_RANGE: Final[ActivityHistoryRange] = "24h"
DEFAULT_ACTIVITY_MAX_EVENTS: Final = 300
MIN_ACTIVITY_MAX_EVENTS: Final = 1
MAX_ACTIVITY_MAX_EVENTS: Final = 600

_RANGE_SPECS: Final[Mapping[ActivityHistoryRange, tuple[timedelta, int]]] = MappingProxyType(
    {
        "6h": (timedelta(hours=6), 5_000),
        "24h": (timedelta(hours=24), 5_000),
        "7d": (timedelta(days=7), 15_000),
    }
)
VALID_ACTIVITY_RANGES: Final[frozenset[ActivityHistoryRange]] = frozenset(_RANGE_SPECS)

_MAX_UNTRUSTED_TEXT_LEN: Final = 512
_MAX_DEDUPE_SCALAR_LEN: Final = 256
_ID_DIGEST_BYTES: Final = 8
_CLAMPED_EVENT_FIELDS: Final[tuple[str, ...]] = (
    "detail",
    ATTR_NAME,
    "reason_key",
    "kind",
    "role",
    "priority",
    "target_entity_id",
    ATTR_ENTITY_ID,
    "from_state",
    "to_state",
)
# Pre-upgrade Lung-Room events logged against a growbox status entity still attribute to the room.
_LUNG_ROOM_FALLBACK_REASONS: Final[frozenset[str]] = frozenset(
    {
        "lung_room_mold_ceiling",
        "lung_room_window_open",
        "lung_room_actuator_no_power",
    }
)
_LUNG_ROOM_FALLBACK_ROLES: Final[frozenset[str]] = frozenset({ActuatorRole.ROOM_VENTILATION.value})


@dataclass(frozen=True, slots=True)
class _ZoneInfo:
    """Immutable zone target mapped from an entity, device, or configured sensor."""

    kind: ActivityZoneKind
    zone_id: str
    zone_name: str
    is_irrigation: bool = False


@dataclass(frozen=True, slots=True)
class ZoneLookupTable:
    """Immutable event-loop snapshot mapping HA entities/devices to KrautControl zones.

    Safe to share with the Recorder executor thread (contains only frozen mappings/tuples).
    """

    by_entity_id: Mapping[str, _ZoneInfo]
    by_device_id: Mapping[str, _ZoneInfo]
    by_entry_subentry: Mapping[tuple[str, str | None], _ZoneInfo]
    by_configured_sensor_id: Mapping[str, _ZoneInfo]
    enabled_entity_ids: frozenset[str]
    live_status_by_device_id: Mapping[str, str]
    growbox_linked_room: Mapping[str, _ZoneInfo]
    room_by_key: Mapping[str, _ZoneInfo]
    room_member_entries: Mapping[str, frozenset[str]]
    growbox_zones: tuple[ActivityZoneOptionPayload, ...]
    room_zones: tuple[ActivityZoneOptionPayload, ...]

    def resolve_event_zone(self, data: Mapping[str, object]) -> _ZoneInfo | None:
        """Resolve which loaded growbox or Lung Room owns an activity event payload."""
        zone: _ZoneInfo | None = None
        if (eid := opt_str(data.get(ATTR_ENTITY_ID))) is not None:
            zone = self.by_entity_id.get(eid.lower())
        if zone is None and (did := opt_str(data.get(ATTR_DEVICE_ID))) is not None:
            zone = self.by_device_id.get(did)
        if zone is None and (entry_id := opt_str(data.get("entry_id"))) is not None:
            subentry_id = opt_str(data.get("subentry_id"))
            zone = self.by_entry_subentry.get((entry_id, subentry_id))
            if zone is None and subentry_id is not None:
                zone = self.by_entry_subentry.get((entry_id, None))
        if zone is None:
            return None
        if (
            zone.kind == "growbox"
            and (linked := self.growbox_linked_room.get(zone.zone_id)) is not None
        ):
            base_reason = normalize_base_reason_key(opt_str(data.get("reason_key")))
            role = opt_str(data.get("role"))
            if base_reason in _LUNG_ROOM_FALLBACK_REASONS or role in _LUNG_ROOM_FALLBACK_ROLES:
                return linked
        return zone

    def resolve_live_entity_id(self, data: Mapping[str, object]) -> str | None:
        """Return a live, enabled entity ID for drill-down, or ``None`` if disabled/missing."""
        if (eid := opt_str(data.get(ATTR_ENTITY_ID))) is not None:
            lowered = eid.lower()
            if lowered in self.by_entity_id:
                return eid if lowered in self.enabled_entity_ids else None
        if (did := opt_str(data.get(ATTR_DEVICE_ID))) is not None:
            return self.live_status_by_device_id.get(did)
        return None

    def resolve_room_option(self, needle: str) -> _ZoneInfo | None:
        """Match a Lung Room by exact ``room_key``, case-insensitive name, or slug."""
        if needle in self.room_by_key:
            return self.room_by_key[needle]
        needle_fold = needle.casefold()
        for info in self.room_by_key.values():
            if info.zone_name.casefold() == needle_fold:
                return info
        needle_slug = _meaningful_slug(needle)
        if needle_slug is not None:
            for info in self.room_by_key.values():
                if _meaningful_slug(info.zone_name) == needle_slug:
                    return info
        return None

    def zone_options(self) -> list[ActivityZoneOptionPayload]:
        """Return fresh option dicts (growboxes first, then Lung Rooms) for WS serialization."""
        return [item.copy() for item in (*self.growbox_zones, *self.room_zones)]


@dataclass(frozen=True, slots=True)
class _ResolvedTarget:
    """Resolved target scope, metadata, and zone/entry allowlists for one request."""

    found: bool
    scope: ActivityHistoryScope
    entry_id: str | None
    growbox: str | None
    room_key: str | None
    room_name: str | None
    allowed_zones: frozenset[tuple[ActivityZoneKind, str]] | None
    member_entry_ids: frozenset[str] | None


def _normalize_scope(raw_scope: str | None) -> ActivityHistoryScope | None:
    cleaned = opt_str(raw_scope)
    if cleaned is None:
        return None
    normalized = cleaned.lower().replace("-", "_")
    if normalized == "all":
        return "all"
    if normalized == "growbox":
        return "growbox"
    if normalized == "lung_room":
        return "lung_room"
    return None


def _normalize_range(raw_range: str | None) -> ActivityHistoryRange:
    cleaned = opt_str(raw_range)
    if cleaned is None:
        return DEFAULT_ACTIVITY_RANGE
    normalized = cleaned.lower()
    if normalized == "6h":
        return "6h"
    if normalized == "24h":
        return "24h"
    if normalized == "7d":
        return "7d"
    return DEFAULT_ACTIVITY_RANGE


def _clamp_max_events(raw_max: int | None) -> int:
    if raw_max is None:
        return DEFAULT_ACTIVITY_MAX_EVENTS
    return max(MIN_ACTIVITY_MAX_EVENTS, min(MAX_ACTIVITY_MAX_EVENTS, int(raw_max)))


def _register_configured_sensors(
    target_map: dict[str, _ZoneInfo],
    zone: _ZoneInfo,
    *raw_sources: object,
) -> None:
    for raw in raw_sources:
        for sensor_id in iter_entity_ids(raw):
            target_map.setdefault(sensor_id.lower(), zone)


def _status_unique_ids(
    entry_id: str,
    lung_sub_id: str | None,
    irr_sub_ids: frozenset[str],
) -> frozenset[str]:
    """Return status-sensor unique IDs for a growbox and its subentries."""
    uids = {entity_unique_id(entry_id, "status")}
    if lung_sub_id is not None:
        uids.add(entity_unique_id(entry_id, "lung_room_status", subentry_id=lung_sub_id))
    uids.update(
        entity_unique_id(entry_id, "irrigation_status", subentry_id=irr_sid)
        for irr_sid in irr_sub_ids
    )
    return frozenset(uids)


def _index_entry_devices_and_entities(
    *,
    entry: KrautControlConfigEntry,
    entity_reg: er.EntityRegistry,
    dev_reg: dr.DeviceRegistry,
    gb_zone: _ZoneInfo,
    gb_irr_zone: _ZoneInfo,
    lung_sub_id: str | None,
    room_zone: _ZoneInfo | None,
    irr_sub_ids: frozenset[str],
    by_entity_id: dict[str, _ZoneInfo],
    by_device_id: dict[str, _ZoneInfo],
    enabled_entity_ids: set[str],
    live_status_by_device_id: dict[str, str],
) -> None:
    """Index all devices and entities (including disabled ones) for one loaded config entry."""
    entry_id = entry.entry_id
    lung_ident = (
        subentry_device_identifier(entry_id, lung_sub_id) if lung_sub_id is not None else None
    )
    irr_idents = {subentry_device_identifier(entry_id, sid) for sid in irr_sub_ids}

    for dev in dr.async_entries_for_config_entry(dev_reg, entry_id):
        if lung_ident is not None and room_zone is not None and lung_ident in dev.identifiers:
            by_device_id[dev.id] = room_zone
        elif dev.identifiers & irr_idents:
            by_device_id[dev.id] = gb_irr_zone
        else:
            by_device_id[dev.id] = gb_zone

    lung_uid_prefix = f"{entry_id}_{lung_sub_id}_" if lung_sub_id is not None else None
    irr_uid_prefixes = tuple(f"{entry_id}_{sid}_" for sid in irr_sub_ids)
    status_uids = _status_unique_ids(entry_id, lung_sub_id, irr_sub_ids)

    # Intentionally include disabled entities so historical events stay attributable after toggle.
    for ent in er.async_entries_for_config_entry(entity_reg, entry_id):
        if (
            lung_sub_id is not None
            and room_zone is not None
            and (
                ent.config_subentry_id == lung_sub_id
                or (lung_uid_prefix is not None and ent.unique_id.startswith(lung_uid_prefix))
            )
        ):
            ent_zone = room_zone
        elif ent.config_subentry_id in irr_sub_ids or (
            irr_uid_prefixes and ent.unique_id.startswith(irr_uid_prefixes)
        ):
            ent_zone = gb_irr_zone
        elif ent.device_id is not None and ent.device_id in by_device_id:
            ent_zone = by_device_id[ent.device_id]
        else:
            ent_zone = gb_zone
        lowered_eid = ent.entity_id.lower()
        by_entity_id[lowered_eid] = ent_zone
        if not ent.disabled:
            enabled_entity_ids.add(lowered_eid)
            if ent.device_id is not None and ent.unique_id in status_uids:
                live_status_by_device_id[ent.device_id] = ent.entity_id


def build_zone_lookup_table(
    hass: HomeAssistant,
    loaded: Sequence[KrautControlConfigEntry],
) -> ZoneLookupTable:
    """Snapshot all loaded growboxes, Lung Rooms, entities, and devices on the event loop."""
    entity_reg = er.async_get(hass)
    dev_reg = dr.async_get(hass)

    by_entity_id: dict[str, _ZoneInfo] = {}
    by_device_id: dict[str, _ZoneInfo] = {}
    by_entry_subentry: dict[tuple[str, str | None], _ZoneInfo] = {}
    by_configured_sensor_id: dict[str, _ZoneInfo] = {}
    enabled_entity_ids: set[str] = set()
    live_status_by_device_id: dict[str, str] = {}
    growbox_linked_room: dict[str, _ZoneInfo] = {}
    room_by_key: dict[str, _ZoneInfo] = {}
    room_members: dict[str, set[str]] = {}
    growbox_options: list[ActivityZoneOptionPayload] = []

    for entry in loaded:
        entry_id = entry.entry_id
        gb_name = entry_display_name(entry)
        coord = entry.runtime_data.coordinator
        gb_zone = _ZoneInfo(kind="growbox", zone_id=entry_id, zone_name=gb_name)
        gb_irr_zone = _ZoneInfo(
            kind="growbox",
            zone_id=entry_id,
            zone_name=gb_name,
            is_irrigation=True,
        )
        by_entry_subentry[(entry_id, None)] = gb_zone
        growbox_options.append(
            {
                "kind": "growbox",
                "id": entry_id,
                "name": gb_name,
                "entry_id": entry_id,
            }
        )
        _register_configured_sensors(
            by_configured_sensor_id,
            gb_zone,
            entry.data.get(CONF_TEMP_SENSORS),
            entry.data.get(CONF_HUMIDITY_SENSORS),
            entry.options.get(CONF_CO2_SENSOR),
        )

        lung_sub = coord.lung_room_subentry
        lung_sub_id: str | None = None
        room_zone: _ZoneInfo | None = None
        if lung_sub is not None:
            lung_sub_id = lung_sub.subentry_id
            r_key = opt_str(coord.room_key) or lung_room_key(lung_sub)
            r_name = (
                opt_str(lung_sub.data.get(CONF_ROOM_NAME)) or opt_str(lung_sub.title) or "Lung Room"
            )
            room_zone = room_by_key.setdefault(
                r_key,
                _ZoneInfo(kind="lung_room", zone_id=r_key, zone_name=r_name),
            )
            by_entry_subentry[(entry_id, lung_sub_id)] = room_zone
            room_members.setdefault(r_key, set()).add(entry_id)
            growbox_linked_room[entry_id] = room_zone
            _register_configured_sensors(
                by_configured_sensor_id,
                room_zone,
                lung_sub.data.get(CONF_ROOM_TEMP_SENSORS),
                lung_sub.data.get(CONF_ROOM_HUMIDITY_SENSORS),
                lung_sub.data.get(CONF_CO2_SENSOR),
            )

        irr_sub_ids = frozenset(sub.subentry_id for sub in coord.irrigation_zone_subentries)
        for irr_sid in irr_sub_ids:
            by_entry_subentry[(entry_id, irr_sid)] = gb_irr_zone
        _index_entry_devices_and_entities(
            entry=entry,
            entity_reg=entity_reg,
            dev_reg=dev_reg,
            gb_zone=gb_zone,
            gb_irr_zone=gb_irr_zone,
            lung_sub_id=lung_sub_id,
            room_zone=room_zone,
            irr_sub_ids=irr_sub_ids,
            by_entity_id=by_entity_id,
            by_device_id=by_device_id,
            enabled_entity_ids=enabled_entity_ids,
            live_status_by_device_id=live_status_by_device_id,
        )

    growbox_options.sort(key=lambda item: (item["name"].casefold(), item["id"]))
    room_options: list[ActivityZoneOptionPayload] = sorted(
        (
            {
                "kind": "lung_room",
                "id": info.zone_id,
                "name": info.zone_name,
                "room_key": info.zone_id,
            }
            for info in room_by_key.values()
        ),
        key=lambda item: (item["name"].casefold(), item["id"]),
    )
    sorted_rooms = {opt["id"]: room_by_key[opt["id"]] for opt in room_options}

    return ZoneLookupTable(
        by_entity_id=MappingProxyType(by_entity_id),
        by_device_id=MappingProxyType(by_device_id),
        by_entry_subentry=MappingProxyType(by_entry_subentry),
        by_configured_sensor_id=MappingProxyType(by_configured_sensor_id),
        enabled_entity_ids=frozenset(enabled_entity_ids),
        live_status_by_device_id=MappingProxyType(live_status_by_device_id),
        growbox_linked_room=MappingProxyType(growbox_linked_room),
        room_by_key=MappingProxyType(sorted_rooms),
        room_member_entries=MappingProxyType(
            {r_key: frozenset(members) for r_key, members in room_members.items()}
        ),
        growbox_zones=tuple(growbox_options),
        room_zones=tuple(room_options),
    )


def _infer_scope(
    lookup: ZoneLookupTable,
    *,
    raw_scope: str | None,
    growbox: str | None,
    room: str | None,
    entity_id: str | None,
) -> ActivityHistoryScope:
    if (explicit := _normalize_scope(raw_scope)) is not None:
        return explicit
    if room is not None:
        return "lung_room"
    if growbox is not None:
        return "growbox"
    if entity_id is not None:
        lowered = entity_id.lower()
        matched = lookup.by_entity_id.get(lowered) or lookup.by_configured_sensor_id.get(lowered)
        if matched is not None and matched.kind == "lung_room":
            return "lung_room"
        return "growbox"
    return "all"


def _resolve_lung_room_target(
    lookup: ZoneLookupTable,
    loaded: Sequence[KrautControlConfigEntry],
    *,
    growbox: str | None,
    room: str | None,
    entity_id: str | None,
) -> _ZoneInfo | None:
    if room is not None:
        return lookup.resolve_room_option(room)
    if entity_id is not None:
        lowered = entity_id.lower()
        matched = lookup.by_entity_id.get(lowered) or lookup.by_configured_sensor_id.get(lowered)
        if matched is None:
            return None
        if matched.kind == "lung_room":
            return matched
        return lookup.growbox_linked_room.get(matched.zone_id)
    if growbox is not None:
        entry = _resolve_entry_in_list(loaded, growbox=growbox)
        return lookup.growbox_linked_room.get(entry.entry_id) if entry is not None else None
    default_entry = resolve_default_lung_room_entry(loaded)
    default_room = (
        lookup.growbox_linked_room.get(default_entry.entry_id)
        if default_entry is not None
        else None
    )
    return (
        default_room if default_room is not None else next(iter(lookup.room_by_key.values()), None)
    )


def _resolve_target(
    lookup: ZoneLookupTable,
    loaded: Sequence[KrautControlConfigEntry],
    entity_reg: er.EntityRegistry,
    *,
    scope: str | None,
    growbox: str | None,
    room: str | None,
    entity_id: str | None,
    include_linked_lung_room: bool,
) -> _ResolvedTarget:
    resolved_scope = _infer_scope(
        lookup,
        raw_scope=scope,
        growbox=growbox,
        room=room,
        entity_id=entity_id,
    )
    if resolved_scope == "all":
        return _ResolvedTarget(
            found=True,
            scope="all",
            entry_id=None,
            growbox=None,
            room_key=None,
            room_name=None,
            allowed_zones=None,
            member_entry_ids=None,
        )

    if resolved_scope == "lung_room":
        target_room = _resolve_lung_room_target(
            lookup,
            loaded,
            growbox=growbox,
            room=room,
            entity_id=entity_id,
        )
        if target_room is None:
            return _ResolvedTarget(
                found=False,
                scope="lung_room",
                entry_id=None,
                growbox=None,
                room_key=None,
                room_name=None,
                allowed_zones=frozenset(),
                member_entry_ids=None,
            )
        return _ResolvedTarget(
            found=True,
            scope="lung_room",
            entry_id=None,
            growbox=None,
            room_key=target_room.zone_id,
            room_name=target_room.zone_name,
            allowed_zones=frozenset({("lung_room", target_room.zone_id)}),
            member_entry_ids=lookup.room_member_entries.get(target_room.zone_id),
        )

    entry: KrautControlConfigEntry | None = None
    if growbox is None and entity_id is not None:
        sensor_zone = lookup.by_configured_sensor_id.get(entity_id.lower())
        if sensor_zone is not None and sensor_zone.kind == "growbox":
            entry = next((item for item in loaded if item.entry_id == sensor_zone.zone_id), None)
    if entry is None:
        entry = _resolve_entry_in_list(
            loaded,
            growbox=growbox,
            entity_id=entity_id,
            entity_reg=entity_reg,
        )
    if entry is None:
        return _ResolvedTarget(
            found=False,
            scope="growbox",
            entry_id=None,
            growbox=None,
            room_key=None,
            room_name=None,
            allowed_zones=frozenset(),
            member_entry_ids=None,
        )

    linked = lookup.growbox_linked_room.get(entry.entry_id)
    allowed: set[tuple[ActivityZoneKind, str]] = {("growbox", entry.entry_id)}
    if include_linked_lung_room and linked is not None:
        allowed.add(("lung_room", linked.zone_id))
        member_ids = lookup.room_member_entries.get(linked.zone_id, frozenset({entry.entry_id}))
    else:
        member_ids = frozenset({entry.entry_id})
    return _ResolvedTarget(
        found=True,
        scope="growbox",
        entry_id=entry.entry_id,
        growbox=entry_display_name(entry),
        room_key=linked.zone_id if linked is not None else None,
        room_name=linked.zone_name if linked is not None else None,
        allowed_zones=frozenset(allowed),
        member_entry_ids=member_ids,
    )


def resolve_activity_history_entry_ids(
    hass: HomeAssistant,
    kwargs: Mapping[str, object],
) -> frozenset[str] | None:
    """Resolve the entry-ID scope for an ``activity_history`` WS push subscription."""
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    lookup = build_zone_lookup_table(hass, loaded)
    target = _resolve_target(
        lookup,
        loaded,
        er.async_get(hass),
        scope=opt_str(kwargs.get("scope")),
        growbox=opt_str(kwargs.get("growbox")),
        room=opt_str(kwargs.get("room")),
        entity_id=opt_str(kwargs.get("entity_id")),
        include_linked_lung_room=bool(kwargs.get("include_linked_lung_room", False)),
    )
    return target.member_entry_ids


def classify_activity_category(
    data: Mapping[str, object],
    *,
    is_irrigation_zone: bool = False,
) -> ActivityCategory:
    """Assign each activity event to exactly one mutually exclusive filter category."""
    kind = opt_str(data.get("kind")) or "actuator"
    priority = opt_str(data.get("priority"))
    if kind in ("safety", "fire_shutdown_acknowledged") or priority in ("P0", "P1"):
        return "safety"
    role = opt_str(data.get("role"))
    if is_irrigation_zone or role == ActuatorRole.IRRIGATION_VALVE.value:
        return "irrigation"
    if kind == "actuator" and data.get("manual") is not True:
        return "climate"
    return "manual_lifecycle"


def _sanitize_untrusted_event_data(data: Mapping[str, object]) -> dict[str, object]:
    """Clamp untrusted Recorder string fields so formatting stays bounded."""
    sanitized: dict[str, object] = dict(data)
    for field in _CLAMPED_EVENT_FIELDS:
        raw = sanitized.get(field)
        if isinstance(raw, str) and len(raw) > _MAX_UNTRUSTED_TEXT_LEN:
            sanitized[field] = raw[:_MAX_UNTRUSTED_TEXT_LEN]
    return sanitized


def _bounded_dedupe_scalar(value: object) -> str:
    """Normalize scalar ``to_state`` values for dedupe keys, rejecting containers."""
    if isinstance(value, str):
        return value[:_MAX_DEDUPE_SCALAR_LEN]
    if is_finite_number(value):
        return str(value)
    return ""


def _event_dedupe_key(ev: RecordedActivityEvent) -> tuple[object, ...]:
    """Compute a deterministic deduplication key shared between ringbuffer and Recorder rows."""
    data = ev.data
    canonical_ctx = canonicalize_context_id(ev.context_id)
    identity: object = canonical_ctx if canonical_ctx is not None else round(ev.time_fired_ts, 3)
    raw_target = opt_str(data.get("target_entity_id")) or ""
    normalized_target = strip_actuator_role_prefix(raw_target).lower()
    return (
        identity,
        (opt_str(data.get(ATTR_ENTITY_ID)) or "").lower(),
        opt_str(data.get(ATTR_DEVICE_ID)) or "",
        opt_str(data.get("kind")) or "",
        opt_str(data.get("reason_key")) or "",
        opt_str(data.get("role")) or "",
        normalized_target,
        _bounded_dedupe_scalar(data.get("to_state")),
    )


def _event_item_id(dedupe_key: tuple[object, ...], time_fired_ts: float) -> str:
    """Return a deterministic short hex ID for Lit keyed ``repeat()`` rendering."""
    raw = repr((dedupe_key, round(time_fired_ts, 3))).encode("utf-8")
    return hashlib.blake2b(raw, digest_size=_ID_DIGEST_BYTES).hexdigest()


def _merge_and_dedupe_events(
    recorder_events: Sequence[RecordedActivityEvent],
    buffer_events: Sequence[RecordedActivityEvent],
    *,
    max_events: int,
) -> tuple[list[tuple[RecordedActivityEvent, tuple[object, ...]]], bool]:
    """Merge live ringbuffer and Recorder events newest-first, deduplicating exact matches."""
    combined = [*buffer_events, *recorder_events]
    combined.sort(key=lambda ev: (-ev.time_fired_ts, ev.context_id or ""))
    seen: set[tuple[object, ...]] = set()
    unique: list[tuple[RecordedActivityEvent, tuple[object, ...]]] = []
    overflow = False
    for ev in combined:
        key = _event_dedupe_key(ev)
        if key in seen:
            continue
        seen.add(key)
        if len(unique) >= max_events:
            overflow = True
            break
        unique.append((ev, key))
    return unique, overflow


def _empty_counts() -> ActivityCategoryCountsPayload:
    return {
        "all": 0,
        "safety": 0,
        "climate": 0,
        "irrigation": 0,
        "manual_lifecycle": 0,
    }


def _build_not_found_payload(
    *,
    resolved_lang: str,
    scope: ActivityHistoryScope,
    range_key: ActivityHistoryRange,
    include_linked_lung_room: bool,
    markers_only: bool,
    server_now_utc: str,
    zones: list[ActivityZoneOptionPayload],
    not_found_label: str | None,
) -> ActivityHistoryPayload:
    dash_labels = t_section(resolved_lang, "dashboard")
    return {
        "found": False,
        "language": resolved_lang,
        "scope": scope,
        "range": range_key,
        "include_linked_lung_room": include_linked_lung_room,
        "markers_only": markers_only,
        "recorder_unavailable": False,
        "truncated": False,
        "server_now_utc": server_now_utc,
        "empty_message": _not_found_empty_message(not_found_label, dash_labels),
        "category_counts": _empty_counts(),
        "zones": zones,
        "items": [],
        "markers": [],
    }


def _format_merged_events(
    merged: Sequence[tuple[RecordedActivityEvent, tuple[object, ...]]],
    *,
    lookup: ZoneLookupTable,
    resolved_lang: str,
    markers_only: bool,
) -> tuple[
    ActivityCategoryCountsPayload,
    list[ActivityEventItemPayload],
    list[ActivityChartMarkerPayload],
]:
    """Convert merged activity events into formatted timeline items or compact chart markers."""
    counts = _empty_counts()
    items: list[ActivityEventItemPayload] = []
    markers: list[ActivityChartMarkerPayload] = []

    for ev, dedupe_key in merged:
        zone = lookup.resolve_event_zone(ev.data)
        assert zone is not None
        sanitized = _sanitize_untrusted_event_data(ev.data)
        kind = opt_str(sanitized.get("kind")) or "actuator"
        reason_key = opt_str(sanitized.get("reason_key")) or ""
        role = opt_str(sanitized.get("role"))
        priority = opt_str(sanitized.get("priority"))
        icon = resolve_activity_icon(kind, role, reason_key=reason_key)
        message = format_activity_message(
            sanitized,
            language=resolved_lang,
            include_priority=False,
        )
        category = classify_activity_category(sanitized, is_irrigation_zone=zone.is_irrigation)
        counts["all"] += 1
        counts[category] += 1

        timestamp_utc = datetime.fromtimestamp(ev.time_fired_ts, tz=UTC).isoformat()
        item_id = _event_item_id(dedupe_key, ev.time_fired_ts)
        marker_flag = is_chart_marker_event(kind=kind, reason_key=reason_key, priority=priority)
        tone = (
            classify_chart_marker_tone(kind=kind, reason_key=reason_key, priority=priority)
            if marker_flag
            else None
        )

        if markers_only:
            assert tone is not None
            marker: ActivityChartMarkerPayload = {
                "id": item_id,
                "timestamp_utc": timestamp_utc,
                "tone": tone,
                "kind": kind,
                "reason_key": reason_key,
                "icon": icon,
                "message": message,
                "zone_name": zone.zone_name,
            }
            if priority is not None:
                marker["priority"] = priority
            markers.append(marker)
            continue

        item: ActivityEventItemPayload = {
            "id": item_id,
            "timestamp_utc": timestamp_utc,
            "zone_kind": zone.kind,
            "zone_id": zone.zone_id,
            "zone_name": zone.zone_name,
            "category": category,
            "kind": kind,
            "reason_key": reason_key,
            "icon": icon,
            "message": message,
            "manual": sanitized.get("manual") is True,
            "is_marker": marker_flag,
        }
        if priority is not None:
            item["priority"] = priority
        if role is not None:
            item["role"] = role
        if (raw_target := opt_str(sanitized.get("target_entity_id"))) is not None:
            item["target_entity_id"] = strip_actuator_role_prefix(raw_target)
        if (entity_id := lookup.resolve_live_entity_id(sanitized)) is not None:
            item["entity_id"] = entity_id
        if tone is not None:
            item["marker_tone"] = tone
        items.append(item)

    if markers_only:
        markers.sort(key=lambda entry: (entry["timestamp_utc"], entry["id"]))
    return counts, items, markers


async def async_build_activity_history_response(
    hass: HomeAssistant,
    *,
    scope: str | None = None,
    growbox: str | None = None,
    room: str | None = None,
    entity_id: str | None = None,
    range_key: str | None = None,
    include_linked_lung_room: bool = False,
    markers_only: bool = False,
    max_events: int | None = None,
    language: str | None = None,
) -> ActivityHistoryPayload:
    """Build the unified activity history or compact climate-chart marker WS response."""
    resolved_lang = resolve_widget_language(hass, language)
    normalized_range = _normalize_range(range_key)
    effective_max = _clamp_max_events(max_events)
    now_utc = ensure_utc(dt_util.utcnow())
    server_now_utc = now_utc.isoformat()

    clean_growbox = opt_str(growbox)
    clean_room = opt_str(room)
    clean_entity_id = opt_str(entity_id)

    loaded = _loaded_entries(hass)
    if not loaded:
        return _build_not_found_payload(
            resolved_lang=resolved_lang,
            scope=_normalize_scope(scope) or "all",
            range_key=normalized_range,
            include_linked_lung_room=include_linked_lung_room,
            markers_only=markers_only,
            server_now_utc=server_now_utc,
            zones=[],
            not_found_label=clean_growbox or clean_room,
        )

    lookup = build_zone_lookup_table(hass, loaded)
    target = _resolve_target(
        lookup,
        loaded,
        er.async_get(hass),
        scope=scope,
        growbox=clean_growbox,
        room=clean_room,
        entity_id=clean_entity_id,
        include_linked_lung_room=include_linked_lung_room,
    )
    if not target.found:
        return _build_not_found_payload(
            resolved_lang=resolved_lang,
            scope=target.scope,
            range_key=normalized_range,
            include_linked_lung_room=include_linked_lung_room,
            markers_only=markers_only,
            server_now_utc=server_now_utc,
            zones=lookup.zone_options(),
            not_found_label=clean_room if target.scope == "lung_room" else clean_growbox,
        )

    window_delta, scan_limit = _RANGE_SPECS[normalized_range]
    window_start_utc = now_utc - window_delta
    window_start_ts = window_start_utc.timestamp()
    window_end_ts = now_utc.timestamp()
    allowed_zones = target.allowed_zones

    def _matches_event(data: Mapping[str, object]) -> bool:
        zone = lookup.resolve_event_zone(data)
        if zone is None:
            return False
        if allowed_zones is not None and (zone.kind, zone.zone_id) not in allowed_zones:
            return False
        if markers_only and not is_chart_marker_event(
            kind=opt_str(data.get("kind")),
            reason_key=opt_str(data.get("reason_key")),
            priority=opt_str(data.get("priority")),
        ):
            return False
        return True

    recorder_res = await async_query_activity_events(
        hass,
        start_utc=window_start_utc,
        end_utc=now_utc,
        scan_limit=scan_limit,
        max_events=effective_max,
        match_filter=_matches_event,
        context="activity_history",
    )
    buffer_events = [
        ev
        for ev in get_recent_activity_events(hass)
        if window_start_ts <= ev.time_fired_ts <= window_end_ts and _matches_event(ev.data)
    ]

    merged, overflow = _merge_and_dedupe_events(
        recorder_res.events,
        buffer_events,
        max_events=effective_max,
    )
    counts, items, markers = _format_merged_events(
        merged,
        lookup=lookup,
        resolved_lang=resolved_lang,
        markers_only=markers_only,
    )

    payload: ActivityHistoryPayload = {
        "found": True,
        "language": resolved_lang,
        "scope": target.scope,
        "range": normalized_range,
        "include_linked_lung_room": include_linked_lung_room,
        "markers_only": markers_only,
        "recorder_unavailable": recorder_res.recorder_unavailable,
        "truncated": recorder_res.truncated or overflow,
        "server_now_utc": server_now_utc,
        "category_counts": counts,
        "zones": lookup.zone_options(),
        "items": items,
        "markers": markers,
    }
    if target.entry_id is not None:
        payload["entry_id"] = target.entry_id
    if target.growbox is not None:
        payload["growbox"] = target.growbox
    if target.room_key is not None:
        payload["room_key"] = target.room_key
    if target.room_name is not None:
        payload["room_name"] = target.room_name
    return payload
