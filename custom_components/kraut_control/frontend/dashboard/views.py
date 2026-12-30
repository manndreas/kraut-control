"""Top-level Lovelace dashboard, view, section, and YAML export builders."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...coercion import is_strict_int, opt_str
from ...const import (
    CONF_SHOW_FIELD_GUIDE,
    DEFAULT_NAME,
    DEFAULT_SHOW_FIELD_GUIDE,
)
from ...engine.models import GrowthPhase
from ...i18n import normalize_language, t, t_section
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from ..const import (
    DASHBOARD_URL_PATH,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
    SETTINGS_VIEW_PATH,
)
from ..field_guide import build_field_guide_view
from .common import (
    OVERVIEW_VIEW_PATH,
    _build_shared_room_status_eids,
    _clone_mapping,
    _fallback_grid_section,
    _has_sidebar_dashboard,
    _language_for_hass,
    _loaded_entries,
    _option_bool,
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _resolve_entry_in_list,
    _resolve_field_guide_nav_path,
    _scoped_entity_registry_cache,
    _subview_paths_for,
)
from .guide_context import (
    _build_field_guide_kwargs,
    build_field_guide_payload,
)
from .lung_rooms_view import _build_lung_room_section, _build_lung_rooms_view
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
    _build_activity_log_section,
    _build_drying_and_curing_section,
    _build_energy_section,
    _build_field_guide_tip_section,
    _build_irrigation_section,
    _build_journal_section,
    _build_run_lifecycle_section,
)

if TYPE_CHECKING:
    from ...coordinator import KrautControlCoordinator

_DASHBOARD_TITLE: Final = "KrautControl"
_FALLBACK_VIEW_PATH: Final = "growbox"
_COMPACT_UTILITY_TABS_THRESHOLD: Final = 4
_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)
_GROWBOX_VIEW_KEYS: Final[frozenset[str]] = frozenset({"growbox", "journal", "devices"})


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


def _active_coordinator(entry: KrautControlConfigEntry) -> KrautControlCoordinator | None:
    """Return the active coordinator for ``entry``, or ``None`` if unloaded, disabled, or unloading."""
    if entry.state is not ConfigEntryState.LOADED or entry.disabled_by is not None:
        return None
    runtime_data: object = getattr(entry, "runtime_data", None)
    # HA keeps entry.state as LOADED while async_unload_entry teardown is in progress.
    if (
        not isinstance(runtime_data, KrautControlRuntimeData)
        or runtime_data.coordinator.is_unloading is True
    ):
        return None
    return runtime_data.coordinator


def _has_lung_room(entry: KrautControlConfigEntry) -> bool:
    """Return True when ``entry`` has an active coordinator with a bound Lung Room."""
    coord = _active_coordinator(entry)
    return coord is not None and coord.lung_room_subentry is not None


def _show_field_guide(entry: KrautControlConfigEntry) -> bool:
    """Return True when the Field Guide option is enabled for ``entry`` (strict bool check)."""
    # Match common._resolve_entry_dashboard_paths so show_guide_tab and guide_entries never disagree.
    return _option_bool(entry, CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE)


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


def _build_nav_card(
    *,
    growbox: str,
    language: str,
    devices_path: str | None,
) -> dict[str, Any] | None:
    """Build the compact Devices & Control jump card for a growbox cockpit."""
    if (clean_devices_path := opt_str(devices_path)) is None:
        return None
    # Compact Run & journal right below links directly to Run & Journal, so keep the
    # Cockpit nav card focused on Devices & Control without duplicating the Journal jump row.
    return {
        "type": "custom:kraut-control-nav-card",
        "growbox": growbox,
        "language": language,
        "devices_path": clean_devices_path,
        "show_journal": False,
        "grid_options": {"columns": "full", "rows": "auto"},
    }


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
    shared_room_status_eids: Mapping[str, Sequence[str]]
    standalone: bool = True
    sidebar_enabled: bool = True
    journal_path: str | None = None
    devices_path: str | None = None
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
            ctx.entity_reg, ctx.entry, name=ctx.name, labels=ctx.labels, language=ctx.language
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
        "activity": lambda ctx: _build_activity_log_section(
            ctx.entity_reg,
            ctx.entry,
            labels=ctx.labels,
            shared_room_status_eids=ctx.shared_room_status_eids,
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
    sections: list[dict[str, Any]] = []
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
        "max_columns": 2 if len(entries) == 2 else 3,
        "sections": sections,
    }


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
            entity_reg, entry, name=name, labels=labels, language=resolved_lang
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
            nav_card=_build_nav_card(
                growbox=name,
                language=resolved_lang,
                devices_path=devices_path,
            ),
            journal_path=journal_path,
            devices_path=devices_path,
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
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: Mapping[str, str],
    language: str,
    shared_room_status_eids: Mapping[str, Sequence[str]],
    standalone: bool = False,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build Subview 2: Devices & Control (wide tent-scoped actuators, probes & 24h Activity)."""
    name = entry_display_name(entry)
    resolved_lang = normalize_language(opt_str(language))
    clean_view_path = _clean_view_path(view_path, entry)
    is_standalone = standalone is True
    clean_guide_path = opt_str(field_guide_path)
    _, devices_path = _subview_paths_for(clean_view_path)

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
        )
        if coord is not None
        else None
    )
    # Omit the 24h Activity Log box on monitor-only tents with 0 bound actuators so
    # minimal setups do not reserve an empty logbook card on the Devices & control view.
    activity_sec = (
        _build_activity_log_section(
            entity_reg,
            entry,
            labels=labels,
            shared_room_status_eids=shared_room_status_eids,
            column_span=2,
        )
        if coord is not None and bool(coord.adapters)
        else None
    )
    sections = [sec for sec in (actuators_sec, activity_sec) if sec is not None] or [
        _fallback_grid_section(
            labels["strategy_section_empty"].format(section="devices", growbox=name)
        )
    ]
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


def _build_utility_views(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
    *,
    entry_paths: Mapping[str, str],
    labels: Mapping[str, str],
    language: str,
    shared_room_status_eids: dict[str, list[str]],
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
                shared_room_status_eids=shared_room_status_eids,
                field_guide_path=guide_nav,
                entry_paths=entry_paths,
                standalone=False,
                sidebar_enabled=True,
                show_icon_and_title=utility_show_icon_and_title,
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


def build_dashboard_config(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    include_settings: bool = False,
) -> dict[str, Any]:
    """Generate a complete Home Assistant ``sections`` Lovelace configuration.

    Produces an Overview tab (when ``>= 2`` growboxes are loaded), per-growbox main
    tabs with Journal and Devices subviews, plus optional Lung Rooms and Field Guide tabs.
    """
    resolved_lang = _resolve_language(hass, language)
    show_settings = include_settings is True
    labels: Mapping[str, str] = t_section(resolved_lang, "dashboard")
    entity_reg = er.async_get(hass)
    loaded_entries = _loaded_entries(hass)

    if not loaded_entries:
        return {
            "title": _DASHBOARD_TITLE,
            "views": [
                {
                    "type": "sections",
                    "title": _DASHBOARD_TITLE,
                    "path": DASHBOARD_URL_PATH,
                    "icon": "mdi:sprout",
                    "max_columns": 2,
                    "sections": [_fallback_grid_section(labels["empty_md"])],
                }
            ],
        }

    has_lung_rooms = any(_has_lung_room(entry) for entry in loaded_entries)
    _sidebar_enabled, show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(loaded_entries)
    guide_nav = _resolve_field_guide_nav_path(
        show_guide_tab=show_guide_tab,
        standalone=False,
        sidebar_enabled=True,
    )

    views: list[dict[str, Any]] = []
    with _scoped_entity_registry_cache():
        if len(loaded_entries) >= 2:
            views.append(
                _build_multi_tent_overview_view(
                    loaded_entries,
                    entry_paths=entry_paths,
                    labels=labels,
                    language=resolved_lang,
                    field_guide_path=guide_nav,
                )
            )

        shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)

        for entry in loaded_entries:
            v_path = _clean_view_path(entry_paths.get(entry.entry_id, ""), entry)
            views.append(
                _build_growbox_view(
                    entity_reg,
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                    field_guide_path=guide_nav,
                )
            )
            views.append(
                _build_growbox_journal_subview(
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                )
            )
            views.append(
                _build_growbox_devices_subview(
                    entity_reg,
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                    shared_room_status_eids=shared_room_status_eids,
                    field_guide_path=guide_nav,
                )
            )

        views.extend(
            _build_utility_views(
                hass,
                entity_reg,
                loaded_entries,
                entry_paths=entry_paths,
                labels=labels,
                language=resolved_lang,
                shared_room_status_eids=shared_room_status_eids,
                has_lung_rooms=has_lung_rooms,
                guide_nav=guide_nav,
                include_settings=show_settings,
            )
        )

    return {
        "title": _DASHBOARD_TITLE,
        "views": views,
    }


def _fallback_view(
    markdown: str,
    *,
    title: str = _DASHBOARD_TITLE,
    path: str = DASHBOARD_URL_PATH,
) -> dict[str, Any]:
    """Build a minimal fallback ``sections`` view displaying a single Markdown notice."""
    return {
        "type": "sections",
        "title": opt_str(title) or _DASHBOARD_TITLE,
        "path": opt_str(path) or DASHBOARD_URL_PATH,
        "max_columns": 2,
        "sections": [_fallback_grid_section(markdown)],
    }


def _build_standalone_field_guide_view(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    loaded_entries: Sequence[KrautControlConfigEntry],
    *,
    growbox: str | None,
    labels: Mapping[str, str],
    language: str,
    sidebar_enabled: bool,
    include_settings: bool = False,
) -> dict[str, Any]:
    """Build standalone ``view: field_guide`` with explicit growbox validation."""
    resolved_lang = normalize_language(opt_str(language))
    active_entries = [entry for entry in loaded_entries if _active_coordinator(entry) is not None]
    if not active_entries:
        return build_field_guide_view(language=resolved_lang)
    if (clean_growbox := opt_str(growbox)) is not None:
        matched = _resolve_entry_in_list(active_entries, growbox=clean_growbox)
        if matched is None:
            return _fallback_view(
                labels["strategy_growbox_not_found"].format(growbox=clean_growbox),
                title=t(resolved_lang, "guide.ui.view_title"),
                path=FIELD_GUIDE_VIEW_PATH,
            )
        active_entries.remove(matched)
        active_entries.insert(0, matched)
    return build_field_guide_view(
        **_build_field_guide_kwargs(
            hass,
            entity_reg,
            active_entries,
            language=resolved_lang,
            standalone=True,
            sidebar_enabled=sidebar_enabled is True,
            include_settings=include_settings is True,
        )
    )


def _build_standalone_settings_view(
    loaded_entries: Sequence[KrautControlConfigEntry],
    *,
    growbox: str | None,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any]:
    """Build standalone ``view: settings`` with optional growbox scoping."""
    resolved_box, missing_box = _resolve_settings_growbox(loaded_entries, growbox)
    if missing_box is not None:
        return _fallback_view(
            labels["strategy_growbox_not_found"].format(growbox=missing_box),
            title=labels["settings_tab"],
            path=SETTINGS_VIEW_PATH,
        )
    return _build_settings_view(
        labels=labels,
        language=language,
        growbox=resolved_box,
    )


def _build_standalone_lung_rooms_view(
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
    *,
    entry_paths: Mapping[str, str],
    labels: Mapping[str, str],
    language: str,
    field_guide_path: str | None,
    sidebar_enabled: bool,
) -> dict[str, Any]:
    """Build standalone ``view: lung_rooms`` or a clean empty-state fallback."""
    if not any(_has_lung_room(entry) for entry in loaded_entries):
        return _fallback_view(
            labels["strategy_no_lung_rooms"],
            title=labels["lung_rooms_tab"],
            path=LUNG_ROOMS_VIEW_PATH,
        )
    shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)
    return _build_lung_rooms_view(
        entity_reg,
        loaded_entries,
        labels=labels,
        language=language,
        shared_room_status_eids=shared_room_status_eids,
        field_guide_path=field_guide_path,
        entry_paths=entry_paths,
        standalone=True,
        sidebar_enabled=sidebar_enabled,
    )


def _build_standalone_growbox_view(
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
    *,
    view_key: str,
    growbox: str | None,
    entry_paths: Mapping[str, str],
    labels: Mapping[str, str],
    language: str,
    sidebar_enabled: bool,
    field_guide_path: str | None,
) -> dict[str, Any]:
    """Build standalone ``growbox``, ``journal``, or ``devices`` view for one growbox."""
    entry = _resolve_entry_in_list(loaded_entries, growbox=growbox)
    if entry is None:
        return _fallback_view(labels["strategy_growbox_not_found"].format(growbox=growbox or ""))
    v_path = _clean_view_path(entry_paths.get(entry.entry_id, ""), entry)
    if view_key == "journal":
        return _build_growbox_journal_subview(
            entry,
            view_path=v_path,
            labels=labels,
            language=language,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
        )
    if view_key == "devices":
        shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)
        return _build_growbox_devices_subview(
            entity_reg,
            entry,
            view_path=v_path,
            labels=labels,
            language=language,
            shared_room_status_eids=shared_room_status_eids,
            standalone=True,
            field_guide_path=field_guide_path,
        )
    return _build_growbox_view(
        entity_reg,
        entry,
        view_path=v_path,
        labels=labels,
        language=language,
        standalone=True,
        sidebar_enabled=sidebar_enabled,
        field_guide_path=field_guide_path,
    )


def build_view_config(
    hass: HomeAssistant,
    *,
    view: str = "growbox",
    growbox: str | None = None,
    language: str | None = None,
    include_settings: bool = False,
) -> dict[str, Any]:
    """Generate a single Lovelace ``sections`` view for ``ll-strategy-view-kraut-control``."""
    resolved_lang = _resolve_language(hass, language)
    labels: Mapping[str, str] = t_section(resolved_lang, "dashboard")
    view_key = _normalize_strategy_key(view, default="growbox")
    clean_growbox = opt_str(growbox)
    loaded_entries = _loaded_entries(hass)
    entity_reg = er.async_get(hass)

    with _scoped_entity_registry_cache():
        # Handle field_guide before the empty-entries check: it works standalone with 0 growboxes.
        if view_key == "field_guide":
            return _build_standalone_field_guide_view(
                hass,
                entity_reg,
                loaded_entries,
                growbox=clean_growbox,
                labels=labels,
                language=resolved_lang,
                sidebar_enabled=_has_sidebar_dashboard(loaded_entries),
                include_settings=include_settings,
            )

        if not loaded_entries:
            return _fallback_view(labels["empty_md"])

        sidebar_enabled, show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(
            loaded_entries
        )
        standalone_guide_nav = _resolve_field_guide_nav_path(
            show_guide_tab=show_guide_tab,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
        )

        if view_key == "overview":
            return _build_multi_tent_overview_view(
                loaded_entries,
                entry_paths=entry_paths,
                labels=labels,
                language=resolved_lang,
                standalone=True,
                sidebar_enabled=sidebar_enabled,
                field_guide_path=standalone_guide_nav,
            )

        if view_key == "settings":
            return _build_standalone_settings_view(
                loaded_entries,
                growbox=clean_growbox,
                labels=labels,
                language=resolved_lang,
            )

        if view_key == "lung_rooms":
            return _build_standalone_lung_rooms_view(
                entity_reg,
                loaded_entries,
                entry_paths=entry_paths,
                labels=labels,
                language=resolved_lang,
                field_guide_path=standalone_guide_nav,
                sidebar_enabled=sidebar_enabled,
            )

        if view_key in _GROWBOX_VIEW_KEYS:
            return _build_standalone_growbox_view(
                entity_reg,
                loaded_entries,
                view_key=view_key,
                growbox=clean_growbox,
                entry_paths=entry_paths,
                labels=labels,
                language=resolved_lang,
                sidebar_enabled=sidebar_enabled,
                field_guide_path=standalone_guide_nav,
            )

        return _fallback_view(labels["strategy_unknown_view"].format(view=view_key))


def _build_standalone_field_guide_section(
    hass: HomeAssistant,
    loaded_entries: Sequence[KrautControlConfigEntry],
    *,
    growbox: str | None,
    labels: Mapping[str, str],
    language: str,
    include_settings: bool = False,
) -> dict[str, Any]:
    """Build standalone ``section: field_guide`` with optional growbox validation."""
    clean_growbox = opt_str(growbox)
    if (
        loaded_entries
        and clean_growbox is not None
        and _resolve_entry_in_list(loaded_entries, growbox=clean_growbox) is None
    ):
        return _fallback_grid_section(
            labels["strategy_growbox_not_found"].format(growbox=clean_growbox)
        )
    return {
        "type": "grid",
        "column_span": 2,
        "cards": [
            build_field_guide_payload(
                hass,
                language=language,
                growbox=clean_growbox,
                is_admin=include_settings is True,
            )
        ],
    }


def _build_standalone_settings_section(
    loaded_entries: Sequence[KrautControlConfigEntry],
    *,
    growbox: str | None,
    labels: Mapping[str, str],
    language: str,
) -> dict[str, Any]:
    """Build standalone ``section: settings`` with optional growbox validation."""
    resolved_box, missing_box = _resolve_settings_growbox(loaded_entries, growbox)
    if missing_box is not None:
        return _fallback_grid_section(
            labels["strategy_growbox_not_found"].format(growbox=missing_box)
        )
    return {
        "type": "grid",
        "column_span": 2,
        "cards": [_build_settings_card(language=language, growbox=resolved_box)],
    }


def _build_entry_section(
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
    *,
    section_key: str,
    growbox: str | None,
    entry_paths: Mapping[str, str],
    labels: Mapping[str, str],
    language: str,
    sidebar_enabled: bool,
    show_guide_tab: bool,
    field_guide_path: str | None,
    column_span: int | None,
) -> dict[str, Any]:
    """Build one growbox-scoped Lovelace ``grid`` section from ``_SECTION_BUILDERS``."""
    entry = _resolve_entry_in_list(loaded_entries, growbox=growbox)
    if entry is None:
        return _fallback_grid_section(
            labels["strategy_growbox_not_found"].format(growbox=growbox or "")
        )

    builder = _SECTION_BUILDERS.get(section_key)
    if builder is None:
        return _fallback_grid_section(
            labels["strategy_unknown_section"].format(section=section_key)
        )

    v_path = _clean_view_path(entry_paths.get(entry.entry_id, ""), entry)
    raw_journal_path, raw_devices_path = _subview_paths_for(v_path)
    journal_nav = _resolve_dashboard_nav_path(
        raw_journal_path, standalone=True, sidebar_enabled=sidebar_enabled
    )
    devices_nav = _resolve_dashboard_nav_path(
        raw_devices_path, standalone=True, sidebar_enabled=sidebar_enabled
    )
    shared_room_status_eids = (
        _build_shared_room_status_eids(entity_reg, loaded_entries)
        if section_key == "activity"
        else {}
    )
    name = entry_display_name(entry)
    built = builder(
        _SectionBuildContext(
            entity_reg=entity_reg,
            entry=entry,
            name=name,
            labels=labels,
            language=language,
            shared_room_status_eids=shared_room_status_eids,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
            journal_path=journal_nav,
            devices_path=devices_nav,
            field_guide_path=field_guide_path,
            show_guide_tab=show_guide_tab,
            column_span=column_span,
        )
    )
    if built is None:
        return _fallback_grid_section(
            labels["strategy_section_empty"].format(section=section_key, growbox=name)
        )
    return built


def build_section_config(
    hass: HomeAssistant,
    *,
    section: str = "cockpit",
    growbox: str | None = None,
    room: str | None = None,
    language: str | None = None,
    column_span: int | None = None,
    include_settings: bool = False,
) -> dict[str, Any]:
    """Generate a single Lovelace ``grid`` section for ``ll-strategy-section-kraut-control``."""
    resolved_lang = _resolve_language(hass, language)
    labels: Mapping[str, str] = t_section(resolved_lang, "dashboard")
    section_key = _normalize_strategy_key(section, default="cockpit")
    clean_growbox = opt_str(growbox)
    clean_room = opt_str(room)
    valid_column_span = _valid_column_span(column_span)
    loaded_entries = _loaded_entries(hass)
    entity_reg = er.async_get(hass)

    with _scoped_entity_registry_cache():
        # Handle field_guide before the empty-entries check: it works standalone with 0 growboxes.
        if section_key == "field_guide":
            return _build_standalone_field_guide_section(
                hass,
                loaded_entries,
                growbox=clean_growbox,
                labels=labels,
                language=resolved_lang,
                include_settings=include_settings,
            )

        if not loaded_entries:
            return _fallback_grid_section(labels["empty_md"])

        sidebar_enabled, show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(
            loaded_entries
        )
        standalone_guide_nav = _resolve_field_guide_nav_path(
            show_guide_tab=show_guide_tab,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
        )

        if section_key == "lung_room":
            shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)
            return _build_lung_room_section(
                entity_reg,
                loaded_entries,
                growbox=clean_growbox,
                room=clean_room,
                labels=labels,
                language=resolved_lang,
                shared_room_status_eids=shared_room_status_eids,
                field_guide_path=standalone_guide_nav,
                entry_paths=entry_paths,
                standalone=True,
                sidebar_enabled=sidebar_enabled,
            )

        if section_key == "settings":
            return _build_standalone_settings_section(
                loaded_entries,
                growbox=clean_growbox,
                labels=labels,
                language=resolved_lang,
            )

        return _build_entry_section(
            entity_reg,
            loaded_entries,
            section_key=section_key,
            growbox=clean_growbox,
            entry_paths=entry_paths,
            labels=labels,
            language=resolved_lang,
            sidebar_enabled=sidebar_enabled,
            show_guide_tab=show_guide_tab,
            field_guide_path=standalone_guide_nav,
            column_span=valid_column_span,
        )
