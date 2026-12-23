"""Lung Room(s) Lovelace view and section-filtering builders."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from ...const import (
    CONF_ROOM_NAME,
    CONF_WINDOW_SENSORS,
)
from ...engine.models import OperatingMode
from ...identifiers import config_entry_unique_id, entry_display_name
from ...models import KrautControlConfigEntry
from ..const import LUNG_ROOMS_VIEW_PATH
from .common import (
    _LUNG_ROOM_LOGBOOK_ROWS,
    _NUMERIC_INPUT_FEATURE,
    _external_entity_tile,
    _fallback_grid_section,
    _lookup_entity_entry,
    _lookup_entity_id,
    _pack_tile_pair,
    _pack_variable_tiles,
    _resolve_entry,
    _scoped_entity_registry_cache,
    _short_entity_name,
    _tile_if_present,
)


def _build_lung_room_status_section(
    entity_reg: er.EntityRegistry,
    primary_entry: KrautControlConfigEntry,
    primary_sub: Any,
    *,
    room_key: str,
    room_title: str,
    tent_names: str,
    multi_room: bool,
    labels: Mapping[str, str],
    language: str = "en",
    include_activity: bool,
    shared_room_status_eids: dict[str, list[str]],
    field_guide_path: str | None = None,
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
        room_status_card: dict[str, Any] = {
            "type": "custom:kraut-control-status-card",
            "entity": room_status_eid,
            "language": language,
            "field_guide_path": field_guide_path,
            "context_subtitle": labels["lung_room_tents_plain"].format(tents=tent_names),
            "grid_options": {"columns": "full", "rows": "auto"},
        }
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
    window_cards: list[dict[str, Any]] = []
    window_eids: list[str] = []
    raw_windows = primary_sub.data.get(CONF_WINDOW_SENSORS)
    if isinstance(raw_windows, (list, tuple)):
        for win_eid in raw_windows:
            if isinstance(win_eid, str) and win_eid.strip():
                clean_win = win_eid.strip()
                window_eids.append(clean_win)
                window_cards.append(_external_entity_tile(clean_win))
    status_cards.extend(_pack_variable_tiles(window_cards))
    if include_activity and (room_logbook_eids := shared_room_status_eids.get(room_key)):
        activity_eids: list[str] = list(room_logbook_eids)
        for win_eid in window_eids:
            if win_eid not in activity_eids:
                activity_eids.append(win_eid)
        for room_adapter in primary_entry.runtime_data.coordinator.room_adapters.values():
            adapter_eid = getattr(room_adapter, "entity_id", None)
            if isinstance(adapter_eid, str) and adapter_eid and adapter_eid not in activity_eids:
                activity_eids.append(adapter_eid)
        status_cards.extend(
            [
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
            ]
        )
    return {"type": "grid", "cards": status_cards}


def _build_lung_room_climate_section(
    entity_reg: er.EntityRegistry,
    primary_entry: KrautControlConfigEntry,
    psid: str,
    *,
    labels: Mapping[str, str],
) -> dict[str, Any] | None:
    spark_cards: list[dict[str, Any]] = []
    for spark_key, label_key in (
        ("lung_room_temperature", "tile_temp"),
        ("lung_room_humidity", "tile_humidity"),
    ):
        if (
            spark_item := _lookup_entity_entry(
                entity_reg, primary_entry.entry_id, spark_key, subentry_id=psid
            )
        ) is not None:
            spark_card: dict[str, Any] = {
                "type": "sensor",
                "entity": spark_item.entity_id,
                "graph": "line",
                "hours_to_show": 24,
                "detail": 2,
                "grid_options": {"columns": 6, "rows": 2},
            }
            if (
                short_name := _short_entity_name(spark_item, label_override=labels[label_key])
            ) is not None:
                spark_card["name"] = short_name
            spark_cards.append(spark_card)

    diag_tiles: list[dict[str, Any]] = []
    for lkey, llabel in (
        ("lung_room_vpd", None),
        ("lung_room_dew_point", None),
        ("lung_room_absolute_humidity", "tile_abs_humidity"),
        ("lung_room_moisture_delta", "tile_moisture_delta"),
    ):
        diag_tiles.extend(
            _tile_if_present(
                entity_reg,
                primary_entry.entry_id,
                lkey,
                subentry_id=psid,
                label_override=labels[llabel] if llabel is not None else None,
            )
        )
    if not spark_cards and not diag_tiles:
        return None
    climate_cards: list[dict[str, Any]] = [
        {
            "type": "heading",
            "heading": labels["lung_room_climate"],
            "heading_style": "title",
            "icon": "mdi:thermometer-lines",
        },
        *_pack_tile_pair(spark_cards),
        *_pack_variable_tiles(diag_tiles),
    ]
    return {"type": "grid", "cards": climate_cards}


def _build_lung_room_hardware_section(
    entity_reg: er.EntityRegistry,
    primary_entry: KrautControlConfigEntry,
    psid: str,
    *,
    primary_tent_name: str,
    labels: Mapping[str, str],
    language: str,
    field_guide_path: str | None = None,
) -> dict[str, Any] | None:
    hw_cards: list[dict[str, Any]] = []
    if primary_entry.runtime_data.coordinator.room_adapters:
        hw_cards.extend(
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

    tuning_cards: list[dict[str, Any]] = [
        *_tile_if_present(
            entity_reg,
            primary_entry.entry_id,
            "lung_room_max_rh",
            subentry_id=psid,
            columns="full",
            features=_NUMERIC_INPUT_FEATURE,
            label_override=labels["tile_mold_ceiling"],
        )
    ]
    for pair_specs in (
        (
            ("lung_room_min_temp", "tile_min_temp"),
            ("lung_room_max_temp", "tile_max_temp"),
        ),
        (
            ("lung_room_min_ventilation", "tile_min_vent"),
            ("lung_room_max_ventilation", "tile_max_vent"),
        ),
    ):
        pair_cards: list[dict[str, Any]] = []
        for tune_key, tune_label in pair_specs:
            pair_cards.extend(
                _tile_if_present(
                    entity_reg,
                    primary_entry.entry_id,
                    tune_key,
                    subentry_id=psid,
                    features=_NUMERIC_INPUT_FEATURE,
                    label_override=labels[tune_label],
                )
            )
        tuning_cards.extend(_pack_tile_pair(pair_cards))
    quiet_pair: list[dict[str, Any]] = [
        *_tile_if_present(
            entity_reg,
            primary_entry.entry_id,
            "lung_room_quiet_hours_enabled",
            subentry_id=psid,
            color="indigo",
            label_override=labels["tile_quiet_hours"],
        ),
        *_tile_if_present(
            entity_reg,
            primary_entry.entry_id,
            "lung_room_quiet_max_ventilation",
            subentry_id=psid,
            features=_NUMERIC_INPUT_FEATURE,
            label_override=labels["tile_quiet_max_vent"],
        ),
    ]
    tuning_cards.extend(_pack_tile_pair(quiet_pair))
    if tuning_cards:
        hw_cards.append(
            {
                "type": "heading",
                "heading": labels["lung_room_tuning"],
                "heading_style": "title",
                "icon": "mdi:tune-vertical",
            }
        )
        hw_cards.extend(tuning_cards)
    return {"type": "grid", "cards": hw_cards} if hw_cards else None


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
) -> dict[str, Any]:
    """Build a capability-gated, room-key-deduplicated Lung Room(s) dashboard tab."""
    groups: dict[str, list[tuple[KrautControlConfigEntry, Any]]] = {}
    for entry in entries:
        lung_sub = entry.runtime_data.coordinator.lung_room_subentry
        if lung_sub is None:
            continue
        room_key = config_entry_unique_id(str(lung_sub.data.get(CONF_ROOM_NAME, lung_sub.title)))
        groups.setdefault(room_key, []).append((entry, lung_sub))

    sections: list[dict[str, Any]] = []
    single_room_title: str | None = None
    multi_room = len(groups) > 1 or show_single_room_heading
    for room_key, members in groups.items():
        # Prefer an AUTOPILOT tent as room representative so displayed status/actuators reflect
        # the active room controller rather than a standby or advisor tent.
        primary_entry, primary_sub = next(
            (
                (entry, sub)
                for entry, sub in members
                if entry.runtime_data.coordinator.stored_state.operating_mode
                is OperatingMode.AUTOPILOT
            ),
            members[0],
        )
        psid = primary_sub.subentry_id
        room_title = str(primary_sub.data.get(CONF_ROOM_NAME, primary_sub.title))
        single_room_title = room_title
        primary_tent_name = entry_display_name(primary_entry)
        tent_names = ", ".join(entry_display_name(e) for e, _ in members)

        sections.append(
            _build_lung_room_status_section(
                entity_reg,
                primary_entry,
                primary_sub,
                room_key=room_key,
                room_title=room_title,
                tent_names=tent_names,
                multi_room=multi_room,
                labels=labels,
                language=language,
                include_activity=include_activity,
                shared_room_status_eids=shared_room_status_eids,
                field_guide_path=field_guide_path,
            )
        )
        if (
            climate_section := _build_lung_room_climate_section(
                entity_reg,
                primary_entry,
                psid,
                labels=labels,
            )
        ) is not None:
            sections.append(climate_section)
        if (
            hw_section := _build_lung_room_hardware_section(
                entity_reg,
                primary_entry,
                psid,
                primary_tent_name=primary_tent_name,
                labels=labels,
                language=language,
                field_guide_path=field_guide_path,
            )
        ) is not None:
            sections.append(hw_section)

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
        "show_icon_and_title": True,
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
) -> dict[str, Any]:
    """Build a standalone merged Lung Room ``grid`` section for custom dashboards."""
    lung_entries = [
        e for e in loaded_entries if e.runtime_data.coordinator.lung_room_subentry is not None
    ]
    if not lung_entries:
        return _fallback_grid_section(labels["strategy_no_lung_rooms"])

    if room and room.strip():
        room_needle = room.strip().lower()
        room_slug = slugify(room.strip())
        target_entries = [
            e
            for e in lung_entries
            if (lr := e.runtime_data.coordinator.lung_room_subentry) is not None
            and (
                str(lr.data.get(CONF_ROOM_NAME, lr.title)).lower() == room_needle
                or slugify(str(lr.data.get(CONF_ROOM_NAME, lr.title))) == room_slug
            )
        ]
        if not target_entries:
            return _fallback_grid_section(
                labels["strategy_room_not_found"].format(room=room.strip())
            )
    elif growbox and growbox.strip():
        gb_entry = _resolve_entry(lung_entries, growbox)
        if gb_entry is None:
            return _fallback_grid_section(
                labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
            )
        # Expand to all tents sharing this growbox's room so shared-room aggregation stays intact.
        gb_room_key = gb_entry.runtime_data.coordinator.room_key
        target_entries = [
            e
            for e in lung_entries
            if gb_room_key is None or e.runtime_data.coordinator.room_key == gb_room_key
        ]
    else:
        first_room_key = lung_entries[0].runtime_data.coordinator.room_key
        target_entries = [
            e
            for e in lung_entries
            if first_room_key is None or e.runtime_data.coordinator.room_key == first_room_key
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
        )
    merged_cards: list[dict[str, Any]] = []
    for sec in lung_view["sections"]:
        merged_cards.extend(list(sec.get("cards") or ()))
    return {"type": "grid", "cards": merged_cards}
