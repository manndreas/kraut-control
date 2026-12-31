"""Growbox view, subview, multi-tent overview, and section-builder dispatch helpers."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...coercion import is_strict_int, opt_str
from ...const import DEFAULT_NAME
from ...engine.models import GrowthPhase
from ...i18n import normalize_language
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ..const import ACTIVITY_VIEW_PATH, LUNG_ROOMS_VIEW_PATH, SETTINGS_VIEW_PATH
from ..field_guide import build_field_guide_view
from .common import (
    OVERVIEW_VIEW_PATH,
    _active_coordinator,
    _activity_button_badge,
    _activity_subview_path,
    _clone_mapping,
    _fallback_grid_section,
    _grid_section,
    _heading_card,
    _language_for_hass,
    _resolve_dashboard_nav_path,
    _resolve_entry_in_list,
    _show_field_guide,
    _subview_paths_for,
)
from .guide_context import _build_field_guide_kwargs
from .lung_rooms_view import _build_lung_room_activity_subviews, _build_lung_rooms_view
from .sections_climate import (
    _build_actuators_section,
    _build_airflow_section,
    _build_camera_section,
    _build_canopy_physics_section,
    _build_cockpit_section,
    _build_fine_offsets_section,
    _build_light_cycle_section,
    _build_lighting_section,
)
from .sections_run import (
    _build_activity_section,
    _build_drying_and_curing_section,
    _build_energy_section,
    _build_field_guide_tip_section,
    _build_irrigation_section,
    _build_journal_section,
    _build_run_lifecycle_section,
)

__all__ = [
    "_SECTION_BUILDERS",
    "_SectionBuildContext",
    "_SectionBuilder",
    "_arrange_growbox_secondary_columns",
    "_build_global_activity_subview",
    "_build_growbox_activity_subview",
    "_build_growbox_devices_subview",
    "_build_growbox_journal_subview",
    "_build_growbox_view",
    "_build_multi_tent_overview_view",
    "_build_overview_card",
    "_build_settings_card",
    "_build_settings_view",
    "_build_utility_views",
    "_clean_view_path",
    "_fill_lit_column_three",
    "_fill_unlit_column_three",
    "_has_lung_room",
    "_normalize_strategy_key",
    "_resolve_language",
    "_resolve_settings_growbox",
    "_section_cards",
    "_valid_column_span",
]

_FALLBACK_VIEW_PATH: Final = "growbox"
_COMPACT_UTILITY_TABS_THRESHOLD: Final = 4
_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)


def _resolve_language(hass: HomeAssistant, language: str | None) -> str:
    """Resolve an optional language override or fall back to Home Assistant's locale."""
    clean_lang = opt_str(language)
    return normalize_language(clean_lang) if clean_lang is not None else _language_for_hass(hass)


def _normalize_strategy_key(raw: object, *, default: str) -> str:
    """Normalize a Lovelace strategy selector key (trim, lowercase, hyphen-to-underscore)."""
    cleaned = opt_str(raw)
    return cleaned.lower().replace("-", "_") if cleaned is not None else default


def _valid_column_span(column_span: int | None) -> int | None:
    """Return ``column_span`` only when it is a strict positive integer."""
    return column_span if is_strict_int(column_span) and column_span > 0 else None


def _has_lung_room(entry: KrautControlConfigEntry) -> bool:
    """Return True when ``entry`` has an active coordinator with a bound Lung Room."""
    coord = _active_coordinator(entry)
    return coord is not None and coord.lung_room_subentry is not None


def _clean_view_path(view_path: str, entry: KrautControlConfigEntry) -> str:
    """Return a trimmed, leading-slash-free view slug with a safe config-entry fallback."""
    if (cleaned := opt_str(view_path)) is not None and (
        stripped := opt_str(cleaned.lstrip("/"))
    ) is not None:
        return stripped
    return (opt_str(entry.entry_id) or _FALLBACK_VIEW_PATH).lower()


def _section_cards(section: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    """Return fresh deep-copied card dicts from an optional Lovelace section mapping."""
    if section is None:
        return []
    raw_cards = section.get("cards")
    if not isinstance(raw_cards, list):
        return []
    return [_clone_mapping(card) for card in raw_cards if isinstance(card, Mapping)]


def _build_overview_card(
    *,
    growbox: str,
    language: str,
    field_guide_path: str | None = None,
    navigation_path: str | None = None,
) -> dict[str, Any]:
    """Build a fresh full-width KrautControl Overview card config."""
    # Always keep field_guide_path present (None when disabled) to match frontend card contract.
    card: dict[str, Any] = {
        "type": "custom:kraut-control-overview-card",
        "growbox": opt_str(growbox) or DEFAULT_NAME,
        "language": normalize_language(opt_str(language)),
        "show_camera": True,
        "field_guide_path": opt_str(field_guide_path),
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if (clean_nav := opt_str(navigation_path)) is not None:
        card["navigation_path"] = clean_nav
    return card


def _build_settings_card(*, language: str, growbox: str | None = None) -> dict[str, Any]:
    """Build a fresh full-width KrautControl Settings Hub card config."""
    clean_growbox = opt_str(growbox)
    card: dict[str, Any] = {
        "type": "custom:kraut-control-settings-card",
        "scope": "growbox" if clean_growbox is not None else "all",
        "language": normalize_language(opt_str(language)),
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if clean_growbox is not None:
        card["growbox"] = clean_growbox
    return card


def _resolve_settings_growbox(
    loaded_entries: Sequence[KrautControlConfigEntry],
    growbox: str | None,
) -> tuple[str | None, str | None]:
    """Resolve optional Settings Hub growbox filter as ``(resolved_name, missing_name)``."""
    clean_growbox = opt_str(growbox)
    if clean_growbox is None:
        return None, None
    matched = _resolve_entry_in_list(loaded_entries, growbox=clean_growbox)
    if matched is None:
        return None, clean_growbox
    return entry_display_name(matched), None


@dataclass(frozen=True, slots=True)
class _SectionBuildContext:
    entity_reg: er.EntityRegistry
    entry: KrautControlConfigEntry
    name: str
    labels: Mapping[str, str]
    language: str
    standalone: bool = True
    sidebar_enabled: bool = True
    journal_path: str | None = None
    devices_path: str | None = None
    activity_path: str | None = None
    field_guide_path: str | None = None
    show_guide_tab: bool = True
    column_span: int | None = None


_SectionBuilder = Callable[[_SectionBuildContext], dict[str, Any] | None]

# Keys are part of the public `ll-strategy-section-kraut-control` YAML/UI contract.
_SECTION_BUILDERS: Final[Mapping[str, _SectionBuilder]] = MappingProxyType(
    {
        "overview": lambda ctx: {
            "type": "grid",
            "cards": [
                _build_overview_card(
                    growbox=ctx.name,
                    language=ctx.language,
                    field_guide_path=ctx.field_guide_path,
                )
            ],
        },
        "cockpit": lambda ctx: _build_cockpit_section(
            ctx.entity_reg,
            ctx.entry,
            name=ctx.name,
            labels=ctx.labels,
            language=ctx.language,
            show_name=True,
            journal_path=ctx.journal_path,
            devices_path=ctx.devices_path,
            activity_path=ctx.activity_path,
            field_guide_path=ctx.field_guide_path,
            standalone=ctx.standalone,
            sidebar_enabled=ctx.sidebar_enabled,
        ),
        "camera": lambda ctx: _build_camera_section(
            ctx.entry,
            name=ctx.name,
            labels=ctx.labels,
            language=ctx.language,
            journal_path=ctx.journal_path,
        ),
        "canopy": lambda ctx: _build_canopy_physics_section(
            ctx.entity_reg,
            ctx.entry,
            name=ctx.name,
            labels=ctx.labels,
            language=ctx.language,
            activity_path=ctx.activity_path,
        ),
        "lighting": lambda ctx: _build_lighting_section(
            ctx.entity_reg, ctx.entry, name=ctx.name, labels=ctx.labels, language=ctx.language
        ),
        "light_cycle": lambda ctx: _build_light_cycle_section(
            ctx.entry, name=ctx.name, labels=ctx.labels, language=ctx.language
        ),
        "airflow": lambda ctx: _build_airflow_section(ctx.entity_reg, ctx.entry, labels=ctx.labels),
        "actuators": lambda ctx: _build_actuators_section(
            ctx.entry,
            name=ctx.name,
            labels=ctx.labels,
            language=ctx.language,
            column_span=ctx.column_span,
            field_guide_path=ctx.field_guide_path,
            activity_path=ctx.activity_path,
        ),
        "offsets": lambda ctx: _build_fine_offsets_section(
            ctx.entity_reg, ctx.entry, labels=ctx.labels, column_span=ctx.column_span or 1
        ),
        "irrigation": lambda ctx: _build_irrigation_section(
            ctx.entry, name=ctx.name, labels=ctx.labels, language=ctx.language
        ),
        "drying_curing": lambda ctx: _build_drying_and_curing_section(
            ctx.entry,
            name=ctx.name,
            labels=ctx.labels,
            language=ctx.language,
            journal_path=ctx.journal_path,
        ),
        "telemetry": lambda ctx: _build_run_lifecycle_section(
            name=ctx.name, labels=ctx.labels, language=ctx.language
        ),
        "energy": lambda ctx: _build_energy_section(ctx.entity_reg, ctx.entry, labels=ctx.labels),
        "journal": lambda ctx: _build_journal_section(
            name=ctx.name, labels=ctx.labels, language=ctx.language, column_span=ctx.column_span
        ),
        "phase_tip": lambda ctx: _build_field_guide_tip_section(
            ctx.entry,
            language=ctx.language,
            force=True,
            standalone=ctx.standalone,
            sidebar_enabled=ctx.sidebar_enabled,
            show_guide_tab=ctx.show_guide_tab,
        ),
        "activity": lambda ctx: _build_activity_section(
            labels=ctx.labels,
            language=ctx.language,
            scope="growbox",
            growbox=ctx.name,
            include_linked_lung_room=_has_lung_room(ctx.entry),
            field_guide_path=ctx.field_guide_path,
            column_span=ctx.column_span,
        ),
    }
)


def _build_settings_view(
    *,
    labels: Mapping[str, str],
    language: str,
    growbox: str | None = None,
    show_icon_and_title: bool = True,
) -> dict[str, Any]:
    """Build the admin-only Settings Hub top-level view."""
    return {
        "type": "sections",
        "title": labels["settings_tab"],
        "path": SETTINGS_VIEW_PATH,
        "icon": "mdi:cog-outline",
        "show_icon_and_title": show_icon_and_title is True,
        "max_columns": 2,
        "sections": [
            {
                "type": "grid",
                "column_span": 2,
                "cards": [_build_settings_card(language=language, growbox=growbox)],
            }
        ],
    }


def _build_multi_tent_overview_view(
    entries: Sequence[KrautControlConfigEntry],
    *,
    entry_paths: Mapping[str, str],
    labels: Mapping[str, str],
    language: str,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build the Mission-Control All Growboxes view with one unified card per growbox."""
    is_standalone = standalone is True
    has_sidebar = sidebar_enabled is True
    max_columns = 2 if len(entries) == 2 else 3
    sections: list[dict[str, Any]] = []
    activity_path = (
        _resolve_dashboard_nav_path(
            ACTIVITY_VIEW_PATH,
            standalone=is_standalone,
            sidebar_enabled=has_sidebar,
        )
        if len(entries) >= 2
        else None
    )
    if (
        activity_badge := _activity_button_badge(
            activity_path,
            label=labels["open_activity"],
            text=labels["subview_activity"],
        )
    ) is not None:
        sections.append(
            _grid_section(
                [
                    _heading_card(
                        labels["all_growboxes"],
                        "mdi:sprout",
                        badges=[activity_badge],
                    )
                ],
                column_span=max_columns,
            )
        )
    for entry in entries:
        raw_path = opt_str(entry_paths.get(entry.entry_id))
        nav_path = (
            _resolve_dashboard_nav_path(
                raw_path,
                standalone=is_standalone,
                sidebar_enabled=has_sidebar,
            )
            if raw_path is not None
            else None
        )
        card = _build_overview_card(
            growbox=entry_display_name(entry),
            language=language,
            field_guide_path=field_guide_path,
            navigation_path=nav_path,
        )
        sections.append({"type": "grid", "cards": [card]})

    return {
        "type": "sections",
        "title": labels["all_growboxes"],
        "path": OVERVIEW_VIEW_PATH,
        "icon": "mdi:sprout",
        "show_icon_and_title": True,
        "max_columns": max_columns,
        "sections": sections,
    }


def _build_global_activity_subview(
    *,
    labels: Mapping[str, str],
    language: str,
    standalone: bool = False,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build the global Control Activity subview spanning all growboxes and Lung Rooms."""
    resolved_lang = normalize_language(opt_str(language))
    is_standalone = standalone is True
    view_cfg: dict[str, Any] = {
        "type": "sections",
        "subview": not is_standalone,
        "title": f"{labels['all_growboxes']} · {labels['subview_activity']}",
        "path": ACTIVITY_VIEW_PATH,
        "icon": "mdi:history",
        "max_columns": 2,
        "sections": [
            _build_activity_section(
                labels=labels,
                language=resolved_lang,
                scope="all",
                field_guide_path=opt_str(field_guide_path),
                column_span=2,
            )
        ],
    }
    if not is_standalone:
        view_cfg["back_path"] = OVERVIEW_VIEW_PATH
    return view_cfg


def _fill_lit_column_three(
    lighting_sec: Mapping[str, Any],
    *,
    camera_sec: Mapping[str, Any] | None,
    irrigation_sec: Mapping[str, Any] | None,
    drying_curing_sec: Mapping[str, Any] | None,
    is_post_harvest: bool,
) -> tuple[list[dict[str, Any]], Mapping[str, Any] | None, Mapping[str, Any] | None]:
    """Build Column 3 for lit tents: Lighting plus at most one companion section."""
    col3_cards = _section_cards(lighting_sec)
    if camera_sec is not None:
        col3_cards.extend(_section_cards(camera_sec))
        return col3_cards, irrigation_sec, drying_curing_sec
    if not is_post_harvest and drying_curing_sec is not None:
        col3_cards.extend(_section_cards(drying_curing_sec))
        return col3_cards, irrigation_sec, None
    if irrigation_sec is not None:
        col3_cards.extend(_section_cards(irrigation_sec))
        return col3_cards, None, drying_curing_sec
    return col3_cards, irrigation_sec, drying_curing_sec


def _fill_unlit_column_three(
    *,
    camera_sec: Mapping[str, Any] | None,
    irrigation_sec: Mapping[str, Any] | None,
    drying_curing_sec: Mapping[str, Any] | None,
) -> tuple[list[dict[str, Any]], Mapping[str, Any] | None, Mapping[str, Any] | None]:
    """Build Column 3 for lightless tents (Drying/Camera first, else Irrigation)."""
    col3_cards: list[dict[str, Any]] = []
    remaining_irrigation = irrigation_sec
    remaining_drying = drying_curing_sec
    if remaining_drying is not None:
        col3_cards.extend(_section_cards(remaining_drying))
        remaining_drying = None
    if camera_sec is not None:
        col3_cards.extend(_section_cards(camera_sec))
    elif not col3_cards and remaining_irrigation is not None:
        col3_cards.extend(_section_cards(remaining_irrigation))
        remaining_irrigation = None
    return col3_cards, remaining_irrigation, remaining_drying


def _arrange_growbox_secondary_columns(
    *,
    canopy_sec: dict[str, Any] | None,
    lighting_sec: dict[str, Any] | None,
    camera_sec: dict[str, Any] | None,
    irrigation_sec: dict[str, Any] | None,
    drying_curing_sec: dict[str, Any] | None,
    is_post_harvest: bool,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any] | None]:
    """Place secondary growbox sections into Column 2, Column 3, and optional overflow.

    During active growth, Irrigation sits under Canopy & Leaf VPD in Column 2 while Lighting +
    Camera (or Drying & Curing / Irrigation) fill Column 3. During post-harvest (drying/curing),
    Drying & Curing is promoted directly under Canopy & Leaf VPD (or top of Column 3 on lightless
    tents), demoting idle Irrigation behind it.
    """
    post_harvest = is_post_harvest is True
    if lighting_sec is not None:
        col3_cards, remaining_irrigation, remaining_drying = _fill_lit_column_three(
            lighting_sec,
            camera_sec=camera_sec,
            irrigation_sec=irrigation_sec,
            drying_curing_sec=drying_curing_sec,
            is_post_harvest=post_harvest,
        )
    else:
        col3_cards, remaining_irrigation, remaining_drying = _fill_unlit_column_three(
            camera_sec=camera_sec,
            irrigation_sec=irrigation_sec,
            drying_curing_sec=drying_curing_sec,
        )

    col2_cards = _section_cards(canopy_sec)
    primary, fallback = (
        (remaining_drying, remaining_irrigation)
        if post_harvest
        else (remaining_irrigation, remaining_drying)
    )
    overflow_sec: dict[str, Any] | None = None
    if primary is not None:
        col2_cards.extend(_section_cards(primary))
        overflow_sec = _clone_mapping(fallback) if fallback is not None else None
    elif fallback is not None:
        col2_cards.extend(_section_cards(fallback))
    return col2_cards, col3_cards, overflow_sec


def _build_growbox_view(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: Mapping[str, str],
    language: str,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build the clean 1-screen Growbox main tab with live subview jump tiles."""
    name = entry_display_name(entry)
    resolved_lang = normalize_language(opt_str(language))
    clean_view_path = _clean_view_path(view_path, entry)
    is_standalone = standalone is True
    has_sidebar = sidebar_enabled is True
    clean_guide_path = opt_str(field_guide_path)

    coord = _active_coordinator(entry)
    if coord is None:
        return {
            "type": "sections",
            "title": name,
            "path": clean_view_path,
            "icon": "mdi:greenhouse",
            "show_icon_and_title": True,
            "max_columns": 2,
            "sections": [_fallback_grid_section(labels["empty_md"])],
        }

    raw_journal_path, raw_devices_path = _subview_paths_for(clean_view_path)
    journal_path = _resolve_dashboard_nav_path(
        raw_journal_path, standalone=is_standalone, sidebar_enabled=has_sidebar
    )
    devices_path = _resolve_dashboard_nav_path(
        raw_devices_path, standalone=is_standalone, sidebar_enabled=has_sidebar
    )
    activity_path = _resolve_dashboard_nav_path(
        _activity_subview_path(clean_view_path),
        standalone=is_standalone,
        sidebar_enabled=has_sidebar,
    )
    lung_room_path = (
        _resolve_dashboard_nav_path(
            LUNG_ROOMS_VIEW_PATH, standalone=is_standalone, sidebar_enabled=has_sidebar
        )
        if coord.lung_room_subentry is not None
        else None
    )

    is_post_harvest = coord.stored_state.active_phase in _POST_HARVEST_PHASES
    col2_cards, col3_cards, overflow_sec = _arrange_growbox_secondary_columns(
        canopy_sec=_build_canopy_physics_section(
            entity_reg,
            entry,
            name=name,
            labels=labels,
            language=resolved_lang,
            activity_path=activity_path,
        ),
        lighting_sec=_build_lighting_section(
            entity_reg, entry, name=name, labels=labels, language=resolved_lang
        ),
        camera_sec=_build_camera_section(
            entry,
            name=name,
            labels=labels,
            language=resolved_lang,
            journal_path=journal_path,
        ),
        irrigation_sec=_build_irrigation_section(
            entry,
            name=name,
            labels=labels,
            language=resolved_lang,
            suppress_redundant_alerts=True,
        ),
        drying_curing_sec=_build_drying_and_curing_section(
            entry,
            name=name,
            labels=labels,
            language=resolved_lang,
            journal_path=journal_path,
            suppress_redundant_alerts=True,
        ),
        is_post_harvest=is_post_harvest,
    )

    active_sections: list[dict[str, Any]] = [
        _build_cockpit_section(
            entity_reg,
            entry,
            name=name,
            labels=labels,
            language=resolved_lang,
            show_name=False,
            journal_path=journal_path,
            devices_path=devices_path,
            activity_path=activity_path,
            lung_room_path=lung_room_path,
            field_guide_path=clean_guide_path,
            standalone=is_standalone,
            sidebar_enabled=has_sidebar,
            include_camera=False,
            include_run_summary=True,
        )
    ]
    if col2_cards:
        active_sections.append({"type": "grid", "cards": col2_cards})
    if col3_cards:
        active_sections.append({"type": "grid", "cards": col3_cards})
    if overflow_sec is not None:
        active_sections.append(overflow_sec)

    return {
        "type": "sections",
        "title": name,
        "path": clean_view_path,
        "icon": "mdi:greenhouse",
        "show_icon_and_title": True,
        "max_columns": 2 if len(active_sections) == 2 else 3,
        "sections": active_sections,
    }


def _build_growbox_journal_subview(
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: Mapping[str, str],
    language: str,
    standalone: bool = False,
    sidebar_enabled: bool = True,
) -> dict[str, Any]:
    """Build Subview 1: Journal & History (wide 2-col Journal + right sidebar)."""
    name = entry_display_name(entry)
    resolved_lang = normalize_language(opt_str(language))
    clean_view_path = _clean_view_path(view_path, entry)
    is_standalone = standalone is True
    has_sidebar = sidebar_enabled is True
    journal_path, _ = _subview_paths_for(clean_view_path)

    journal_sec = _build_journal_section(
        name=name,
        labels=labels,
        language=resolved_lang,
        column_span=2,
    )
    sidebar_cards = _section_cards(
        _build_run_lifecycle_section(name=name, labels=labels, language=resolved_lang)
    )
    if (
        tip_sec := _build_field_guide_tip_section(
            entry,
            language=resolved_lang,
            standalone=is_standalone,
            sidebar_enabled=has_sidebar,
        )
    ) is not None:
        sidebar_cards.extend(_section_cards(tip_sec))

    view_cfg: dict[str, Any] = {
        "type": "sections",
        "subview": not is_standalone,
        "title": f"{name} · {labels['subview_journal']}",
        "path": journal_path,
        "icon": "mdi:notebook-edit-outline",
        "max_columns": 3,
        "sections": [journal_sec, {"type": "grid", "cards": sidebar_cards}],
    }
    if not is_standalone:
        view_cfg["back_path"] = clean_view_path
    return view_cfg


def _build_growbox_devices_subview(
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: Mapping[str, str],
    language: str,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build Subview 2: Devices & Control (wide tent-scoped actuators and probes)."""
    name = entry_display_name(entry)
    resolved_lang = normalize_language(opt_str(language))
    clean_view_path = _clean_view_path(view_path, entry)
    is_standalone = standalone is True
    has_sidebar = sidebar_enabled is True
    clean_guide_path = opt_str(field_guide_path)
    _, devices_path = _subview_paths_for(clean_view_path)
    activity_path = _resolve_dashboard_nav_path(
        _activity_subview_path(clean_view_path),
        standalone=is_standalone,
        sidebar_enabled=has_sidebar,
    )

    # Fine Offsets live in the dedicated Settings Hub tab (opt-in `section: offsets` preserved).
    coord = _active_coordinator(entry)
    actuators_sec = (
        _build_actuators_section(
            entry,
            name=name,
            labels=labels,
            language=resolved_lang,
            scope="tent",
            column_span=2,
            field_guide_path=clean_guide_path,
            activity_path=activity_path,
        )
        if coord is not None
        else None
    )
    sections = (
        [actuators_sec]
        if actuators_sec is not None
        else [
            _fallback_grid_section(
                labels["strategy_section_empty"].format(section="devices", growbox=name)
            )
        ]
    )
    view_cfg: dict[str, Any] = {
        "type": "sections",
        "subview": not is_standalone,
        "title": f"{name} · {labels['subview_devices']}",
        "path": devices_path,
        "icon": "mdi:devices",
        "max_columns": 2,
        "sections": sections,
    }
    if not is_standalone:
        view_cfg["back_path"] = clean_view_path
    return view_cfg


def _build_growbox_activity_subview(
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: Mapping[str, str],
    language: str,
    standalone: bool = False,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build Subview 3: Control Activity (unified tent activity timeline)."""
    name = entry_display_name(entry)
    resolved_lang = normalize_language(opt_str(language))
    clean_view_path = _clean_view_path(view_path, entry)
    is_standalone = standalone is True
    activity_path = _activity_subview_path(clean_view_path)

    view_cfg: dict[str, Any] = {
        "type": "sections",
        "subview": not is_standalone,
        "title": f"{name} · {labels['subview_activity']}",
        "path": activity_path,
        "icon": "mdi:history",
        "max_columns": 2,
        "sections": [
            _build_activity_section(
                labels=labels,
                language=resolved_lang,
                scope="growbox",
                growbox=name,
                include_linked_lung_room=_has_lung_room(entry),
                field_guide_path=opt_str(field_guide_path),
                column_span=2,
            )
        ],
    }
    if not is_standalone:
        view_cfg["back_path"] = clean_view_path
    return view_cfg


def _build_utility_views(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
    *,
    entry_paths: Mapping[str, str],
    labels: Mapping[str, str],
    language: str,
    has_lung_rooms: bool,
    guide_nav: str | None,
    include_settings: bool,
) -> list[dict[str, Any]]:
    """Build trailing utility views (Lung Rooms, Field Guide, Settings) for the full dashboard."""
    # Keep Overview + growbox tabs titled while compacting utility tabs once >= 4 growboxes exist.
    utility_show_icon_and_title = len(loaded_entries) < _COMPACT_UTILITY_TABS_THRESHOLD
    views: list[dict[str, Any]] = []

    if has_lung_rooms:
        views.append(
            _build_lung_rooms_view(
                entity_reg,
                loaded_entries,
                labels=labels,
                language=language,
                field_guide_path=guide_nav,
                entry_paths=entry_paths,
                standalone=False,
                sidebar_enabled=True,
                show_icon_and_title=utility_show_icon_and_title,
            )
        )
        views.extend(
            _build_lung_room_activity_subviews(
                loaded_entries,
                entry_paths=entry_paths,
                labels=labels,
                language=language,
                field_guide_path=guide_nav,
            )
        )

    if guide_entries := [entry for entry in loaded_entries if _show_field_guide(entry)]:
        views.append(
            build_field_guide_view(
                **_build_field_guide_kwargs(
                    hass,
                    entity_reg,
                    guide_entries,
                    language=language,
                    include_settings=include_settings,
                ),
                show_icon_and_title=utility_show_icon_and_title,
            )
        )

    if include_settings:
        views.append(
            _build_settings_view(
                labels=labels,
                language=language,
                # Keep Settings icon-only in the top tab bar to avoid mobile tab-bar crowding.
                show_icon_and_title=False,
            )
        )

    return views
