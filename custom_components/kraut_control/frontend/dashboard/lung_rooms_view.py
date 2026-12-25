"""Lung Room(s) Lovelace view and section-filtering builders."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.helpers import entity_registry as er

from ...const import (
    CONF_ROOM_NAME,
    CONF_WINDOW_SENSORS,
)
from ...identifiers import entry_display_name
from ...lung_room_siblings import lung_room_key, normalize_lung_room_name
from ...models import KrautControlConfigEntry
from ..const import LUNG_ROOMS_VIEW_PATH
from .common import (
    _LUNG_ROOM_LOGBOOK_ROWS,
    _external_entity_tile,
    _fallback_grid_section,
    _lookup_entity_entry,
    _lookup_entity_id,
    _pack_variable_tiles,
    _resolve_dashboard_nav_path,
    _resolve_entry_in_list,
    _scoped_entity_registry_cache,
)


def _extract_window_entity_ids(primary_sub: Any) -> list[str]:
    raw_windows = primary_sub.data.get(CONF_WINDOW_SENSORS)
    if not isinstance(raw_windows, (list, tuple)):
        return []
    return [
        win_eid.strip() for win_eid in raw_windows if isinstance(win_eid, str) and win_eid.strip()
    ]


def _build_lung_room_status_section(
    entity_reg: er.EntityRegistry,
    primary_entry: KrautControlConfigEntry,
    primary_sub: Any,
    *,
    room_title: str,
    primary_tent_name: str,
    tent_names: str,
    multi_room: bool,
    labels: Mapping[str, str],
    language: str = "en",
    field_guide_path: str | None = None,
    context_links: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    psid = primary_sub.subentry_id
    status_cards: list[dict[str, Any]] = [
        {
            "type": "heading",
            "heading": room_title if multi_room else labels["lung_room_overview"],
            "heading_style": "title",
            "icon": "mdi:home-thermometer-outline",
        },
    ]
    room_status_eid = _lookup_entity_id(
        entity_reg, primary_entry.entry_id, "lung_room_status", subentry_id=psid
    )
    if room_status_eid is not None:
        # Zero-WS invariant: never enable show_telemetry on the Lung Room status card.
        room_status_card: dict[str, Any] = {
            "type": "custom:kraut-control-status-card",
            "entity": room_status_eid,
            "language": language,
            "field_guide_path": field_guide_path,
            "context_subtitle": labels["lung_room_tents_plain"].format(tents=tent_names),
            "grid_options": {"columns": "full", "rows": "auto"},
        }
        if context_links:
            room_status_card["context_links"] = context_links
        if (
            mold_eid := _lookup_entity_id(
                entity_reg, primary_entry.entry_id, "lung_room_mold_risk", subentry_id=psid
            )
        ) is not None:
            room_status_card["alerts"] = [
                {
                    "entity": mold_eid,
                    "kind": "lung_room_mold_risk",
                    "severity": "error",
                    "detail_attribute": "detail",
                }
            ]
        status_cards.append(room_status_card)
    else:
        status_cards.append(
            {
                "type": "markdown",
                "content": labels["lung_room_tents"].format(tents=tent_names),
            }
        )
    window_cards = [_external_entity_tile(eid) for eid in _extract_window_entity_ids(primary_sub)]
    status_cards.extend(_pack_variable_tiles(window_cards))
    if primary_entry.runtime_data.coordinator.room_adapters:
        status_cards.extend(
            [
                {
                    "type": "heading",
                    "heading": labels["lung_room_devices"],
                    "heading_style": "title",
                    "icon": "mdi:devices",
                },
                {
                    "type": "custom:kraut-control-actuators-card",
                    "growbox": primary_tent_name,
                    "scope": "lung_room",
                    "language": language,
                    "show_header": False,
                    "field_guide_path": field_guide_path,
                    "grid_options": {"columns": "full", "rows": "auto"},
                },
            ]
        )
    return {"type": "grid", "cards": status_cards}


def _build_lung_room_climate_section(
    entity_reg: er.EntityRegistry,
    primary_entry: KrautControlConfigEntry,
    psid: str,
    *,
    primary_tent_name: str,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any] | None:
    has_chart_sensor = any(
        _lookup_entity_entry(entity_reg, primary_entry.entry_id, key, subentry_id=psid) is not None
        for key in ("lung_room_temperature", "lung_room_humidity", "lung_room_vpd")
    )
    if not has_chart_sensor:
        return None
    climate_cards: list[dict[str, Any]] = [
        {
            "type": "heading",
            "heading": labels["lung_room_climate"],
            "heading_style": "title",
            "icon": "mdi:thermometer-lines",
        },
        {
            "type": "custom:kraut-control-climate-chart-card",
            "growbox": primary_tent_name,
            "scope": "lung_room",
            "default_metric": "temp",
            "language": language,
            "show_header": False,
            "suppress_mold_alert_banner": True,
            "grid_options": {"columns": "full", "rows": "auto"},
        },
    ]
    return {"type": "grid", "cards": climate_cards}


def _build_lung_room_activity_section(
    primary_entry: KrautControlConfigEntry,
    primary_sub: Any,
    *,
    room_key: str,
    labels: Mapping[str, str],
    shared_room_status_eids: dict[str, list[str]],
) -> dict[str, Any] | None:
    """Build Column 3: 24-hour Lung Room Activity logbook (Room Tuning lives in Settings)."""
    activity_eids: list[str] = list(shared_room_status_eids.get(room_key, ()))
    for win_eid in _extract_window_entity_ids(primary_sub):
        if win_eid not in activity_eids:
            activity_eids.append(win_eid)
    for room_adapter in primary_entry.runtime_data.coordinator.room_adapters.values():
        for adapter_eid in room_adapter.watched_entity_ids:
            if adapter_eid and adapter_eid not in activity_eids:
                activity_eids.append(adapter_eid)
    if not activity_eids:
        return None
    return {
        "type": "grid",
        "cards": [
            {
                "type": "heading",
                "heading": labels["activity"],
                "heading_style": "title",
                "icon": "mdi:history",
            },
            {
                "type": "logbook",
                "entities": activity_eids,
                "hours_to_show": 24,
                "grid_options": {"columns": "full", "rows": _LUNG_ROOM_LOGBOOK_ROWS},
            },
        ],
    }


def _build_lung_rooms_view(
    entity_reg: er.EntityRegistry,
    entries: list[KrautControlConfigEntry],
    *,
    labels: Mapping[str, str],
    language: str,
    shared_room_status_eids: dict[str, list[str]],
    include_activity: bool = True,
    show_single_room_heading: bool = False,
    field_guide_path: str | None = None,
    entry_paths: Mapping[str, str] | None = None,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    show_icon_and_title: bool = True,
) -> dict[str, Any]:
    """Build a capability-gated, room-key-deduplicated Lung Room(s) dashboard tab."""
    groups: dict[str, list[tuple[KrautControlConfigEntry, Any]]] = {}
    for entry in entries:
        lung_sub = entry.runtime_data.coordinator.lung_room_subentry
        if lung_sub is None:
            continue
        room_key = entry.runtime_data.coordinator.room_key or lung_room_key(lung_sub)
        groups.setdefault(room_key, []).append((entry, lung_sub))

    sections: list[dict[str, Any]] = []
    single_room_title: str | None = None
    multi_room = len(groups) > 1 or show_single_room_heading
    for room_key, members in groups.items():
        # Prefer an actively controlling tent (Autopilot/Manual) as room representative so displayed
        # status/actuators reflect the active room controller rather than a standby or advisor tent.
        primary_entry, primary_sub = next(
            (
                (entry, sub)
                for entry, sub in members
                if entry.runtime_data.coordinator.stored_state.operating_mode.is_active_control
            ),
            members[0],
        )
        psid = primary_sub.subentry_id
        room_title = str(primary_sub.data.get(CONF_ROOM_NAME, primary_sub.title))
        single_room_title = room_title
        primary_tent_name = entry_display_name(primary_entry)
        tent_names = ", ".join(entry_display_name(e) for e, _ in members)
        context_links: list[dict[str, str]] = []
        if entry_paths is not None:
            for member_entry, _ in members:
                if (raw_path := entry_paths.get(member_entry.entry_id)) is None:
                    continue
                if (
                    nav_path := _resolve_dashboard_nav_path(
                        raw_path, standalone=standalone, sidebar_enabled=sidebar_enabled
                    )
                ) is not None:
                    context_links.append(
                        {
                            "label": entry_display_name(member_entry),
                            "path": nav_path,
                        }
                    )

        sections.append(
            _build_lung_room_status_section(
                entity_reg,
                primary_entry,
                primary_sub,
                room_title=room_title,
                primary_tent_name=primary_tent_name,
                tent_names=tent_names,
                multi_room=multi_room,
                labels=labels,
                language=language,
                field_guide_path=field_guide_path,
                context_links=context_links or None,
            )
        )
        if (
            climate_section := _build_lung_room_climate_section(
                entity_reg,
                primary_entry,
                psid,
                primary_tent_name=primary_tent_name,
                labels=labels,
                language=language,
            )
        ) is not None:
            sections.append(climate_section)
        if (
            include_activity
            and (
                activity_section := _build_lung_room_activity_section(
                    primary_entry,
                    primary_sub,
                    room_key=room_key,
                    labels=labels,
                    shared_room_status_eids=shared_room_status_eids,
                )
            )
            is not None
        ):
            sections.append(activity_section)

    title = (
        single_room_title
        if len(groups) == 1 and single_room_title is not None
        else labels["lung_rooms_tab"]
    )
    return {
        "type": "sections",
        "title": title,
        "path": LUNG_ROOMS_VIEW_PATH,
        "icon": "mdi:home-thermometer-outline",
        "show_icon_and_title": show_icon_and_title,
        "max_columns": 3,
        "sections": sections,
    }


def _build_lung_room_section(
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
    *,
    growbox: str | None,
    room: str | None,
    labels: Mapping[str, str],
    language: str,
    shared_room_status_eids: dict[str, list[str]],
    field_guide_path: str | None = None,
    entry_paths: Mapping[str, str] | None = None,
    standalone: bool = True,
    sidebar_enabled: bool = True,
) -> dict[str, Any]:
    """Build a standalone merged Lung Room ``grid`` section for custom dashboards."""
    lung_entries = [
        e for e in loaded_entries if e.runtime_data.coordinator.lung_room_subentry is not None
    ]
    if not lung_entries:
        return _fallback_grid_section(labels["strategy_no_lung_rooms"])

    if room and room.strip():
        room_clean = room.strip()
        room_needle = room_clean.lower()
        room_norm = normalize_lung_room_name(room_clean)
        target_entries = [
            e
            for e in lung_entries
            if (lr := e.runtime_data.coordinator.lung_room_subentry) is not None
            and (
                str(lr.data.get(CONF_ROOM_NAME, lr.title)).strip().lower() == room_needle
                or (
                    room_norm is not None
                    and (e.runtime_data.coordinator.room_key or lung_room_key(lr)) == room_norm
                )
                or (e.runtime_data.coordinator.room_key or lung_room_key(lr)) == room_clean
            )
        ]
        if not target_entries:
            return _fallback_grid_section(labels["strategy_room_not_found"].format(room=room_clean))
    elif growbox and growbox.strip():
        gb_entry = _resolve_entry_in_list(lung_entries, growbox=growbox)
        if gb_entry is None:
            return _fallback_grid_section(
                labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
            )
        # Expand to all tents sharing this growbox's room so shared-room aggregation stays intact.
        gb_sub = gb_entry.runtime_data.coordinator.lung_room_subentry
        gb_room_key = gb_entry.runtime_data.coordinator.room_key or (
            lung_room_key(gb_sub) if gb_sub is not None else None
        )
        target_entries = [
            e
            for e in lung_entries
            if gb_room_key is None
            or (
                (lr := e.runtime_data.coordinator.lung_room_subentry) is not None
                and (e.runtime_data.coordinator.room_key or lung_room_key(lr)) == gb_room_key
            )
        ]
    else:
        first_sub = lung_entries[0].runtime_data.coordinator.lung_room_subentry
        first_room_key = lung_entries[0].runtime_data.coordinator.room_key or (
            lung_room_key(first_sub) if first_sub is not None else None
        )
        target_entries = [
            e
            for e in lung_entries
            if first_room_key is None
            or (
                (lr := e.runtime_data.coordinator.lung_room_subentry) is not None
                and (e.runtime_data.coordinator.room_key or lung_room_key(lr)) == first_room_key
            )
        ]

    # Reuse the view builder and flatten into one grid section: show the room name (no tab title)
    # and omit the tall logbook to keep standalone custom-dashboard sections compact.
    with _scoped_entity_registry_cache():
        lung_view = _build_lung_rooms_view(
            entity_reg,
            target_entries,
            labels=labels,
            language=language,
            shared_room_status_eids=shared_room_status_eids,
            include_activity=False,
            show_single_room_heading=True,
            field_guide_path=field_guide_path,
            entry_paths=entry_paths,
            standalone=standalone,
            sidebar_enabled=sidebar_enabled,
        )
    merged_cards: list[dict[str, Any]] = []
    for sec in lung_view["sections"]:
        merged_cards.extend(list(sec.get("cards") or ()))
    return {"type": "grid", "cards": merged_cards}
