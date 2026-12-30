"""Lung Room(s) Lovelace view and section-filtering builders."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final, Protocol

from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.helpers import entity_registry as er

from ...coercion import opt_str
from ...const import (
    CONF_ROOM_NAME,
    CONF_WINDOW_SENSORS,
    DEFAULT_LUNG_ROOM_NAME,
)
from ...i18n import normalize_language
from ...identifiers import entry_display_name
from ...lung_room_siblings import lung_room_key, normalize_lung_room_name
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from ..const import LUNG_ROOMS_VIEW_PATH
from .common import (
    _LUNG_ROOM_LOGBOOK_ROWS,
    _external_entity_tile,
    _fallback_grid_section,
    _lookup_entity_entry,
    _lookup_entity_id,
    _lookup_registry_entry,
    _pack_variable_tiles,
    _resolve_dashboard_nav_path,
    _resolve_entry_in_list,
    _scoped_entity_registry_cache,
)

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

_LUNG_ROOM_CLIMATE_SENSOR_KEYS: Final[tuple[str, ...]] = (
    "lung_room_temperature",
    "lung_room_humidity",
    "lung_room_vpd",
)
_LOGBOOK_HOURS_TO_SHOW: Final = 24
_VIEW_MAX_COLUMNS: Final = 3


class _WindowSensorSubentry(Protocol):
    """Structural contract for Lung Room subentries exposing ``data``."""

    @property
    def data(self) -> Mapping[str, object]: ...


@dataclass(frozen=True, slots=True)
class _LungRoomMember:
    """Validated active growbox entry bound to a Lung Room subentry."""

    entry: KrautControlConfigEntry
    coordinator: KrautControlCoordinator
    subentry: ConfigSubentry
    subentry_id: str
    room_key: str


def _active_coordinator(entry: KrautControlConfigEntry) -> KrautControlCoordinator | None:
    """Return the active coordinator for ``entry``, or ``None`` if inactive or unloading."""
    if entry.state is not ConfigEntryState.LOADED or entry.disabled_by is not None:
        return None
    runtime_data: object = getattr(entry, "runtime_data", None)
    # HA leaves entry.state as LOADED during async_unload_entry teardown.
    if (
        not isinstance(runtime_data, KrautControlRuntimeData)
        or runtime_data.coordinator.is_unloading is True
    ):
        return None
    return runtime_data.coordinator


def _lung_room_title(subentry: ConfigSubentry) -> str:
    """Return stripped room title (``CONF_ROOM_NAME`` > ``title`` > ``subentry_id`` > default)."""
    return (
        opt_str(subentry.data.get(CONF_ROOM_NAME))
        or opt_str(subentry.title)
        or opt_str(subentry.subentry_id)
        or DEFAULT_LUNG_ROOM_NAME
    )


def _is_enabled_in_registry(entity_reg: er.EntityRegistry, entity_id: str) -> bool:
    """Return False only when ``entity_id`` exists in ``entity_reg`` and is disabled."""
    reg_entry = _lookup_registry_entry(entity_reg, entity_id)
    return reg_entry is None or reg_entry.disabled_by is None


def _append_unique_entity_id(
    entities: list[str],
    seen: set[str],
    raw_entity_id: object,
    *,
    entity_reg: er.EntityRegistry | None = None,
) -> None:
    """Append a non-empty, enabled, case-insensitively deduplicated entity ID."""
    entity_id = opt_str(raw_entity_id)
    if entity_id is None:
        return
    key = entity_id.lower()
    if key in seen:
        return
    if entity_reg is not None and not _is_enabled_in_registry(entity_reg, entity_id):
        return
    seen.add(key)
    entities.append(entity_id)


def _heading_card(heading: str, icon: str) -> dict[str, object]:
    """Build a fresh Lovelace title heading card without shared nested dicts."""
    return {
        "type": "heading",
        "heading": heading,
        "heading_style": "title",
        "icon": icon,
    }


def _grid_section(cards: Sequence[dict[str, object]]) -> dict[str, Any]:
    """Build a fresh Lovelace ``grid`` section from ``cards``."""
    return {"type": "grid", "cards": list(cards)}


def _sanitize_context_links(
    context_links: Sequence[Mapping[str, str]] | None,
) -> list[dict[str, str]]:
    """Clone valid context links into fresh dicts to prevent shared mutable aliases."""
    if not context_links:
        return []
    cleaned: list[dict[str, str]] = []
    for link in context_links:
        label = opt_str(link.get("label"))
        path = opt_str(link.get("path"))
        if label is not None and path is not None:
            cleaned.append({"label": label, "path": path})
    return cleaned


def _extract_window_entity_ids(
    primary_sub: _WindowSensorSubentry,
    *,
    entity_reg: er.EntityRegistry | None = None,
) -> list[str]:
    """Extract deduplicated, enabled window-sensor entity IDs from a Lung Room subentry."""
    raw_windows = primary_sub.data.get(CONF_WINDOW_SENSORS)
    if isinstance(raw_windows, str):
        candidates: Sequence[object] = (raw_windows,)
    elif isinstance(raw_windows, Sequence) and not isinstance(
        raw_windows, (bytes, bytearray, memoryview)
    ):
        candidates = raw_windows
    else:
        return []
    entities: list[str] = []
    seen: set[str] = set()
    for candidate in candidates:
        _append_unique_entity_id(entities, seen, candidate, entity_reg=entity_reg)
    return entities


def _collect_lung_room_members(
    entries: Sequence[KrautControlConfigEntry],
) -> list[_LungRoomMember]:
    """Return deduplicated active growbox entries that bind a valid Lung Room subentry."""
    members: list[_LungRoomMember] = []
    seen_entry_ids: set[str] = set()
    for entry in entries:
        entry_id = opt_str(entry.entry_id)
        if entry_id is None or entry_id in seen_entry_ids:
            continue
        coord = _active_coordinator(entry)
        if coord is None or (lung_sub := coord.lung_room_subentry) is None:
            continue
        subentry_id = opt_str(lung_sub.subentry_id)
        if subentry_id is None:
            continue
        seen_entry_ids.add(entry_id)
        room_key = opt_str(coord.room_key) or lung_room_key(lung_sub).strip()
        members.append(
            _LungRoomMember(
                entry=entry,
                coordinator=coord,
                subentry=lung_sub,
                subentry_id=subentry_id,
                room_key=room_key,
            )
        )
    return members


def _select_primary_member(members: Sequence[_LungRoomMember]) -> _LungRoomMember:
    """Prefer an actively controlling tent (Autopilot/Manual) as room representative."""
    # Reflect the active room controller's status/actuators over standby or advisor tents.
    return next(
        (
            member
            for member in members
            if member.coordinator.stored_state.operating_mode.is_active_control is True
        ),
        members[0],
    )


def _build_room_context_links(
    members: Sequence[_LungRoomMember],
    *,
    entry_paths: Mapping[str, str] | None,
    standalone: bool,
    sidebar_enabled: bool,
) -> list[dict[str, str]]:
    """Build navigation chips linking a Lung Room status card to participating growboxes."""
    if entry_paths is None:
        return []
    links: list[dict[str, str]] = []
    for member in members:
        raw_path = opt_str(entry_paths.get(member.entry.entry_id))
        if raw_path is None:
            continue
        nav_path = _resolve_dashboard_nav_path(
            raw_path,
            standalone=standalone,
            sidebar_enabled=sidebar_enabled,
        )
        if nav_path is not None:
            links.append({"label": entry_display_name(member.entry), "path": nav_path})
    return links


def _build_lung_room_status_section(
    entity_reg: er.EntityRegistry,
    primary_entry: KrautControlConfigEntry,
    primary_sub: ConfigSubentry,
    *,
    room_title: str,
    primary_tent_name: str,
    tent_names: str,
    multi_room: bool,
    labels: Mapping[str, str],
    language: str = "en",
    field_guide_path: str | None = None,
    context_links: Sequence[Mapping[str, str]] | None = None,
) -> dict[str, Any]:
    """Build Column 1: Lung Room status card (or Markdown fallback), windows, and devices."""
    resolved_lang = normalize_language(language)
    clean_guide_path = opt_str(field_guide_path)
    resolved_room_title = opt_str(room_title) or _lung_room_title(primary_sub)
    resolved_primary_tent = opt_str(primary_tent_name) or entry_display_name(primary_entry)
    resolved_tent_names = opt_str(tent_names) or resolved_primary_tent
    psid = opt_str(primary_sub.subentry_id)

    status_cards: list[dict[str, object]] = [
        _heading_card(
            resolved_room_title if multi_room is True else labels["lung_room_overview"],
            "mdi:home-thermometer-outline",
        )
    ]
    room_status_eid = (
        _lookup_entity_id(entity_reg, primary_entry.entry_id, "lung_room_status", subentry_id=psid)
        if psid is not None
        else None
    )
    if room_status_eid is not None:
        # Zero-WS invariant: never enable show_telemetry on the Lung Room status card.
        room_status_card: dict[str, object] = {
            "type": "custom:kraut-control-status-card",
            "entity": room_status_eid,
            "language": resolved_lang,
            "field_guide_path": clean_guide_path,
            "context_subtitle": labels["lung_room_tents_plain"].format(tents=resolved_tent_names),
            "grid_options": {"columns": "full", "rows": "auto"},
        }
        if clean_links := _sanitize_context_links(context_links):
            room_status_card["context_links"] = clean_links
        room_alerts: list[dict[str, str]] = []
        if (
            fire_eid := _lookup_entity_id(
                entity_reg, primary_entry.entry_id, "lung_room_fire_shutdown", subentry_id=psid
            )
        ) is not None:
            room_alerts.append(
                {
                    "entity": fire_eid,
                    "kind": "fire_shutdown",
                    "severity": "error",
                }
            )
        if (
            mold_eid := _lookup_entity_id(
                entity_reg, primary_entry.entry_id, "lung_room_mold_risk", subentry_id=psid
            )
        ) is not None:
            room_alerts.append(
                {
                    "entity": mold_eid,
                    "kind": "lung_room_mold_risk",
                    "severity": "error",
                    "detail_attribute": "detail",
                }
            )
        if room_alerts:
            room_status_card["alerts"] = room_alerts
        status_cards.append(room_status_card)
    else:
        status_cards.append(
            {
                "type": "markdown",
                "content": labels["lung_room_tents"].format(tents=resolved_tent_names),
            }
        )
    window_cards = [
        _external_entity_tile(eid)
        for eid in _extract_window_entity_ids(primary_sub, entity_reg=entity_reg)
    ]
    status_cards.extend(_pack_variable_tiles(window_cards))
    coord = _active_coordinator(primary_entry)
    if coord is not None and coord.room_adapters:
        status_cards.extend(
            [
                _heading_card(labels["lung_room_devices"], "mdi:devices"),
                {
                    "type": "custom:kraut-control-actuators-card",
                    "growbox": resolved_primary_tent,
                    "scope": "lung_room",
                    "language": resolved_lang,
                    "show_header": False,
                    "field_guide_path": clean_guide_path,
                    "grid_options": {"columns": "full", "rows": "auto"},
                },
            ]
        )
    return _grid_section(status_cards)


def _build_lung_room_climate_section(
    entity_reg: er.EntityRegistry,
    primary_entry: KrautControlConfigEntry,
    psid: str,
    *,
    primary_tent_name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    """Build Column 2: Lung Room climate history chart when at least one sensor is enabled."""
    clean_psid = opt_str(psid)
    if clean_psid is None or _active_coordinator(primary_entry) is None:
        return None
    has_chart_sensor = any(
        _lookup_entity_entry(entity_reg, primary_entry.entry_id, key, subentry_id=clean_psid)
        is not None
        for key in _LUNG_ROOM_CLIMATE_SENSOR_KEYS
    )
    if not has_chart_sensor:
        return None
    return _grid_section(
        [
            _heading_card(labels["lung_room_climate"], "mdi:thermometer-lines"),
            {
                "type": "custom:kraut-control-climate-chart-card",
                "growbox": opt_str(primary_tent_name) or entry_display_name(primary_entry),
                "scope": "lung_room",
                "default_metric": "temp",
                "language": normalize_language(language),
                "show_header": False,
                "suppress_mold_alert_banner": True,
                "grid_options": {"columns": "full", "rows": "auto"},
            },
        ]
    )


def _build_lung_room_activity_section(
    primary_entry: KrautControlConfigEntry,
    primary_sub: _WindowSensorSubentry,
    *,
    room_key: str,
    labels: Mapping[str, str],
    shared_room_status_eids: Mapping[str, Sequence[str]],
    entity_reg: er.EntityRegistry | None = None,
) -> dict[str, Any] | None:
    """Build Column 3: 24-hour Lung Room Activity logbook (Room Tuning lives in Settings)."""
    coord = _active_coordinator(primary_entry)
    if coord is None:
        return None
    activity_eids: list[str] = []
    seen: set[str] = set()
    if (clean_room_key := opt_str(room_key)) is not None:
        for status_eid in shared_room_status_eids.get(clean_room_key, ()):
            _append_unique_entity_id(activity_eids, seen, status_eid, entity_reg=entity_reg)
    for win_eid in _extract_window_entity_ids(primary_sub):
        _append_unique_entity_id(activity_eids, seen, win_eid, entity_reg=entity_reg)
    for room_adapter in coord.room_adapters.values():
        for adapter_eid in room_adapter.watched_entity_ids:
            _append_unique_entity_id(activity_eids, seen, adapter_eid, entity_reg=entity_reg)
    if not activity_eids:
        return None
    return _grid_section(
        [
            _heading_card(labels["activity"], "mdi:history"),
            {
                "type": "logbook",
                "entities": activity_eids,
                "hours_to_show": _LOGBOOK_HOURS_TO_SHOW,
                "grid_options": {"columns": "full", "rows": _LUNG_ROOM_LOGBOOK_ROWS},
            },
        ]
    )


def _build_lung_rooms_view(
    entity_reg: er.EntityRegistry,
    entries: Sequence[KrautControlConfigEntry],
    *,
    labels: Mapping[str, str],
    language: str,
    shared_room_status_eids: Mapping[str, Sequence[str]],
    include_activity: bool = True,
    show_single_room_heading: bool = False,
    field_guide_path: str | None = None,
    entry_paths: Mapping[str, str] | None = None,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    show_icon_and_title: bool = True,
) -> dict[str, Any]:
    """Build a capability-gated, room-key-deduplicated Lung Room(s) dashboard tab."""
    resolved_lang = normalize_language(language)
    clean_guide_path = opt_str(field_guide_path)
    standalone_flag = standalone is True
    sidebar_flag = sidebar_enabled is True
    activity_flag = include_activity is True

    groups: dict[str, list[_LungRoomMember]] = {}
    for member in _collect_lung_room_members(entries):
        groups.setdefault(member.room_key, []).append(member)

    sections: list[dict[str, Any]] = []
    room_titles: list[str] = []
    multi_room = len(groups) > 1 or show_single_room_heading is True
    for room_key, members in groups.items():
        primary = _select_primary_member(members)
        room_title = _lung_room_title(primary.subentry)
        room_titles.append(room_title)
        primary_tent_name = entry_display_name(primary.entry)
        tent_names = ", ".join(entry_display_name(member.entry) for member in members)
        context_links = _build_room_context_links(
            members,
            entry_paths=entry_paths,
            standalone=standalone_flag,
            sidebar_enabled=sidebar_flag,
        )
        sections.append(
            _build_lung_room_status_section(
                entity_reg,
                primary.entry,
                primary.subentry,
                room_title=room_title,
                primary_tent_name=primary_tent_name,
                tent_names=tent_names,
                multi_room=multi_room,
                labels=labels,
                language=resolved_lang,
                field_guide_path=clean_guide_path,
                context_links=context_links,
            )
        )
        if (
            climate_section := _build_lung_room_climate_section(
                entity_reg,
                primary.entry,
                primary.subentry_id,
                primary_tent_name=primary_tent_name,
                labels=labels,
                language=resolved_lang,
            )
        ) is not None:
            sections.append(climate_section)
        if (
            activity_flag
            and (
                activity_section := _build_lung_room_activity_section(
                    primary.entry,
                    primary.subentry,
                    room_key=room_key,
                    labels=labels,
                    shared_room_status_eids=shared_room_status_eids,
                    entity_reg=entity_reg,
                )
            )
            is not None
        ):
            sections.append(activity_section)

    title = room_titles[0] if len(room_titles) == 1 else labels["lung_rooms_tab"]
    return {
        "type": "sections",
        "title": title,
        "path": LUNG_ROOMS_VIEW_PATH,
        "icon": "mdi:home-thermometer-outline",
        "show_icon_and_title": show_icon_and_title is True,
        "max_columns": _VIEW_MAX_COLUMNS,
        "sections": sections,
    }


def _matches_room_filter(
    member: _LungRoomMember,
    *,
    room_needle: str,
    room_norm: str | None,
) -> bool:
    """Return True when ``member`` matches an explicit room name or room-key filter."""
    return (
        _lung_room_title(member.subentry).casefold() == room_needle
        or (room_norm is not None and member.room_key == room_norm)
        or member.room_key.casefold() == room_needle
    )


def _select_section_entries(
    members: Sequence[_LungRoomMember],
    *,
    growbox: str | None,
    room: str | None,
    labels: Mapping[str, str],
) -> list[KrautControlConfigEntry] | str:
    """Resolve matching growbox entries for ``section: lung_room`` or an error markdown."""
    if (room_clean := opt_str(room)) is not None:
        room_needle = room_clean.casefold()
        room_norm = normalize_lung_room_name(room_clean)
        matched_keys = {
            member.room_key
            for member in members
            if _matches_room_filter(member, room_needle=room_needle, room_norm=room_norm)
        }
        if not matched_keys:
            return labels["strategy_room_not_found"].format(room=room_clean)
        return [member.entry for member in members if member.room_key in matched_keys]

    if (growbox_clean := opt_str(growbox)) is not None:
        lung_entries = [member.entry for member in members]
        gb_entry = _resolve_entry_in_list(lung_entries, growbox=growbox_clean)
        if gb_entry is None:
            return labels["strategy_growbox_not_found"].format(growbox=growbox_clean)
        # Expand to all tents sharing this growbox's room so shared-room aggregation stays intact.
        member_by_id = {member.entry.entry_id: member for member in members}
        target_key = member_by_id[gb_entry.entry_id].room_key
        return [member.entry for member in members if member.room_key == target_key]

    first_room_key = members[0].room_key
    return [member.entry for member in members if member.room_key == first_room_key]


def _build_lung_room_section(
    entity_reg: er.EntityRegistry,
    loaded_entries: Sequence[KrautControlConfigEntry],
    *,
    growbox: str | None,
    room: str | None,
    labels: Mapping[str, str],
    language: str,
    shared_room_status_eids: Mapping[str, Sequence[str]],
    field_guide_path: str | None = None,
    entry_paths: Mapping[str, str] | None = None,
    standalone: bool = True,
    sidebar_enabled: bool = True,
) -> dict[str, Any]:
    """Build a standalone merged Lung Room ``grid`` section for custom dashboards."""
    members = _collect_lung_room_members(loaded_entries)
    if not members:
        return _fallback_grid_section(labels["strategy_no_lung_rooms"])

    selection = _select_section_entries(
        members,
        growbox=growbox,
        room=room,
        labels=labels,
    )
    if isinstance(selection, str):
        return _fallback_grid_section(selection)

    # Reuse the view builder and flatten into one grid section: show the room name (no tab title)
    # and omit the tall logbook to keep standalone custom-dashboard sections compact.
    with _scoped_entity_registry_cache():
        lung_view = _build_lung_rooms_view(
            entity_reg,
            selection,
            labels=labels,
            language=language,
            shared_room_status_eids=shared_room_status_eids,
            include_activity=False,
            show_single_room_heading=True,
            field_guide_path=field_guide_path,
            entry_paths=entry_paths,
            standalone=standalone is True,
            sidebar_enabled=sidebar_enabled is True,
        )
    merged_cards: list[dict[str, object]] = [
        card for sec in lung_view["sections"] for card in sec["cards"]
    ]
    return _grid_section(merged_cards)
