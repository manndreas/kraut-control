"""Top-level Lovelace dashboard, view, section, and YAML export builders."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...i18n import normalize_language, t, t_section
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ..const import (
    DASHBOARD_URL_PATH,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
    SETTINGS_VIEW_PATH,
)
from ..field_guide import build_field_guide_view
from .common import (
    _build_shared_room_status_eids,
    _fallback_grid_section,
    _language_for_hass,
    _loaded_entries,
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _resolve_entry_in_list,
    _resolve_field_guide_nav_path,
    _scoped_entity_registry_cache,
    _subview_paths_for,
)
from .guide_context import (
    _build_field_guide_kwargs,
    _show_field_guide_for_entry,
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


@dataclass(frozen=True, slots=True)
class _SectionBuildContext:
    entity_reg: er.EntityRegistry
    entry: KrautControlConfigEntry
    name: str
    labels: Mapping[str, str]
    language: str
    shared_room_status_eids: dict[str, list[str]]
    standalone: bool = True
    sidebar_enabled: bool = True
    journal_path: str | None = None
    devices_path: str | None = None
    field_guide_path: str | None = None
    show_guide_tab: bool = True
    column_span: int | None = None


_SectionBuilder = Callable[[_SectionBuildContext], dict[str, Any] | None]

# Keys are part of the public `ll-strategy-section-kraut-control` YAML/UI contract.
_SECTION_BUILDERS: Final[dict[str, _SectionBuilder]] = {
    "overview": lambda ctx: {
        "type": "grid",
        "cards": [
            {
                "type": "custom:kraut-control-overview-card",
                "growbox": ctx.name,
                "language": ctx.language,
                "show_camera": True,
                "field_guide_path": ctx.field_guide_path,
                "grid_options": {"columns": "full", "rows": "auto"},
            }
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


def _build_settings_view(
    *,
    labels: Mapping[str, str],
    language: str,
    growbox: str | None = None,
    show_icon_and_title: bool = True,
) -> dict[str, Any]:
    """Build the admin-only Settings Hub top-level view."""
    card: dict[str, Any] = {
        "type": "custom:kraut-control-settings-card",
        "scope": "growbox" if growbox else "all",
        "language": language,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if growbox:
        card["growbox"] = growbox
    return {
        "type": "sections",
        "title": labels["settings_tab"],
        "path": SETTINGS_VIEW_PATH,
        "icon": "mdi:cog-outline",
        "show_icon_and_title": show_icon_and_title,
        "max_columns": 2,
        "sections": [
            {
                "type": "grid",
                "column_span": 2,
                "cards": [card],
            }
        ],
    }


def _build_multi_tent_overview_view(
    entries: list[KrautControlConfigEntry],
    *,
    entry_paths: dict[str, str],
    labels: Mapping[str, str],
    language: str,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build the Mission-Control All Growboxes view with one unified card per growbox."""
    sections: list[dict[str, Any]] = []
    for entry in entries:
        name = entry_display_name(entry)
        card: dict[str, Any] = {
            "type": "custom:kraut-control-overview-card",
            "growbox": name,
            "language": language,
            "show_camera": True,
            "field_guide_path": field_guide_path,
            "grid_options": {"columns": "full", "rows": "auto"},
        }
        if (
            nav_path := _resolve_dashboard_nav_path(
                entry_paths[entry.entry_id],
                standalone=standalone,
                sidebar_enabled=sidebar_enabled,
            )
        ) is not None:
            card["navigation_path"] = nav_path
        sections.append({"type": "grid", "cards": [card]})

    return {
        "type": "sections",
        "title": labels["all_growboxes"],
        "path": "overview",
        "icon": "mdi:sprout",
        "show_icon_and_title": True,
        "max_columns": 2 if len(entries) == 2 else 3,
        "sections": sections,
    }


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
    col3_cards: list[dict[str, Any]] = []
    remaining_irrigation = irrigation_sec
    remaining_drying = drying_curing_sec

    if lighting_sec is not None:
        col3_cards.extend(lighting_sec["cards"])
        if camera_sec is not None:
            col3_cards.extend(camera_sec["cards"])
        elif is_post_harvest and remaining_irrigation is not None:
            col3_cards.extend(remaining_irrigation["cards"])
            remaining_irrigation = None
        elif not is_post_harvest and remaining_drying is not None:
            col3_cards.extend(remaining_drying["cards"])
            remaining_drying = None
        elif remaining_irrigation is not None:
            col3_cards.extend(remaining_irrigation["cards"])
            remaining_irrigation = None
    else:
        if remaining_drying is not None:
            col3_cards.extend(remaining_drying["cards"])
            remaining_drying = None
        if camera_sec is not None:
            col3_cards.extend(camera_sec["cards"])
        elif not col3_cards and remaining_irrigation is not None:
            col3_cards.extend(remaining_irrigation["cards"])
            remaining_irrigation = None

    col2_cards: list[dict[str, Any]] = list(canopy_sec["cards"]) if canopy_sec is not None else []
    primary, fallback = (
        (remaining_drying, remaining_irrigation)
        if is_post_harvest
        else (remaining_irrigation, remaining_drying)
    )
    if primary is not None:
        col2_cards.extend(primary["cards"])
        overflow_sec = fallback
    elif fallback is not None:
        col2_cards.extend(fallback["cards"])
        overflow_sec = None
    else:
        overflow_sec = None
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
    raw_journal_path, raw_devices_path = _subview_paths_for(view_path)
    journal_path = _resolve_dashboard_nav_path(
        raw_journal_path, standalone=standalone, sidebar_enabled=sidebar_enabled
    )
    devices_path = _resolve_dashboard_nav_path(
        raw_devices_path, standalone=standalone, sidebar_enabled=sidebar_enabled
    )
    lung_room_path = (
        _resolve_dashboard_nav_path(
            LUNG_ROOMS_VIEW_PATH, standalone=standalone, sidebar_enabled=sidebar_enabled
        )
        if entry.runtime_data.coordinator.lung_room_subentry is not None
        else None
    )

    is_post_harvest = entry.runtime_data.coordinator.stored_state.active_phase.value in (
        "drying",
        "curing",
    )
    col2_cards, col3_cards, overflow_sec = _arrange_growbox_secondary_columns(
        canopy_sec=_build_canopy_physics_section(
            entity_reg, entry, name=name, labels=labels, language=language
        ),
        lighting_sec=_build_lighting_section(
            entity_reg, entry, name=name, labels=labels, language=language
        ),
        camera_sec=_build_camera_section(
            entry,
            name=name,
            labels=labels,
            language=language,
            journal_path=journal_path,
        ),
        irrigation_sec=_build_irrigation_section(
            entry,
            name=name,
            labels=labels,
            language=language,
            suppress_redundant_alerts=True,
        ),
        drying_curing_sec=_build_drying_and_curing_section(
            entry,
            name=name,
            labels=labels,
            language=language,
            journal_path=journal_path,
            suppress_redundant_alerts=True,
        ),
        is_post_harvest=is_post_harvest,
    )

    # Compact Run & journal right below links directly to Run & Journal, so keep the
    # Cockpit nav card focused on Devices & Control without duplicating the Journal jump row.
    nav_card: dict[str, Any] | None = None
    if devices_path is not None:
        nav_card = {
            "type": "custom:kraut-control-nav-card",
            "growbox": name,
            "language": language,
            "devices_path": devices_path,
            "show_journal": False,
            "grid_options": {"columns": "full", "rows": "auto"},
        }

    candidate_sections: list[dict[str, Any] | None] = [
        _build_cockpit_section(
            entity_reg,
            entry,
            name=name,
            labels=labels,
            language=language,
            show_name=False,
            nav_card=nav_card,
            journal_path=journal_path,
            devices_path=devices_path,
            lung_room_path=lung_room_path,
            field_guide_path=field_guide_path,
            standalone=standalone,
            sidebar_enabled=sidebar_enabled,
            include_camera=False,
            include_run_summary=True,
        ),
        {"type": "grid", "cards": col2_cards} if col2_cards else None,
        {"type": "grid", "cards": col3_cards} if col3_cards else None,
        overflow_sec,
    ]
    active_sections = [sec for sec in candidate_sections if sec is not None]
    return {
        "type": "sections",
        "title": name,
        "path": view_path,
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
    journal_path, _ = _subview_paths_for(view_path)

    journal_sec = _build_journal_section(name=name, labels=labels, language=language, column_span=2)

    sidebar_cards: list[dict[str, Any]] = []
    for sub_sec in (
        _build_run_lifecycle_section(name=name, labels=labels, language=language),
        _build_field_guide_tip_section(
            entry,
            language=language,
            standalone=standalone,
            sidebar_enabled=sidebar_enabled,
        ),
    ):
        if sub_sec is not None:
            sidebar_cards.extend(sub_sec["cards"])

    sections: list[dict[str, Any]] = [journal_sec]
    if sidebar_cards:
        sections.append({"type": "grid", "cards": sidebar_cards})

    view_cfg: dict[str, Any] = {
        "type": "sections",
        "subview": not standalone,
        "title": f"{name} · {labels['subview_journal']}",
        "path": journal_path,
        "icon": "mdi:notebook-edit-outline",
        "max_columns": 3,
        "sections": sections,
    }
    if not standalone:
        view_cfg["back_path"] = view_path
    return view_cfg


def _build_growbox_devices_subview(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    view_path: str,
    labels: Mapping[str, str],
    language: str,
    shared_room_status_eids: dict[str, list[str]],
    standalone: bool = False,
    field_guide_path: str | None = None,
) -> dict[str, Any]:
    """Build Subview 2: Devices & Control (wide tent-scoped actuators, probes & 24h Activity)."""
    name = entry_display_name(entry)
    _, devices_path = _subview_paths_for(view_path)

    # Fine Offsets live in the dedicated Settings Hub tab (opt-in `section: offsets` preserved).
    actuators_sec = _build_actuators_section(
        entry,
        name=name,
        labels=labels,
        language=language,
        scope="tent",
        column_span=2,
        field_guide_path=field_guide_path,
    )
    activity_sec = _build_activity_log_section(
        entity_reg,
        entry,
        labels=labels,
        shared_room_status_eids=shared_room_status_eids,
        column_span=2,
    )
    sections = [sec for sec in (actuators_sec, activity_sec) if sec is not None] or [
        _fallback_grid_section(
            labels["strategy_section_empty"].format(section="devices", growbox=name)
        )
    ]
    view_cfg: dict[str, Any] = {
        "type": "sections",
        "subview": not standalone,
        "title": f"{name} · {labels['subview_devices']}",
        "path": devices_path,
        "icon": "mdi:devices",
        "max_columns": 2,
        "sections": sections,
    }
    if not standalone:
        view_cfg["back_path"] = view_path
    return view_cfg


def build_dashboard_config(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    include_settings: bool = True,
) -> dict[str, Any]:
    """Generate a complete Home Assistant ``sections`` Lovelace configuration.

    Produces an Overview tab (when ``>= 2`` growboxes are loaded), per-growbox main
    tabs with Journal and Devices subviews, plus optional Lung Rooms and Field Guide tabs.
    """
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    labels: Mapping[str, str] = t_section(resolved_lang, "dashboard")
    entity_reg = er.async_get(hass)
    loaded_entries = _loaded_entries(hass)

    if not loaded_entries:
        return {
            "title": "KrautControl",
            "views": [
                {
                    "type": "sections",
                    "title": "KrautControl",
                    "path": DASHBOARD_URL_PATH,
                    "icon": "mdi:sprout",
                    "max_columns": 2,
                    "sections": [_fallback_grid_section(labels["empty_md"])],
                }
            ],
        }

    has_lung_rooms = any(
        entry.runtime_data.coordinator.lung_room_subentry is not None for entry in loaded_entries
    )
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
            v_path = entry_paths[entry.entry_id]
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

        # Keep Overview + growbox tabs titled while compacting utility tabs once >= 4 growboxes exist.
        utility_show_icon_and_title = len(loaded_entries) < 4

        if has_lung_rooms:
            views.append(
                _build_lung_rooms_view(
                    entity_reg,
                    loaded_entries,
                    labels=labels,
                    language=resolved_lang,
                    shared_room_status_eids=shared_room_status_eids,
                    field_guide_path=guide_nav,
                    entry_paths=entry_paths,
                    standalone=False,
                    sidebar_enabled=True,
                    show_icon_and_title=utility_show_icon_and_title,
                )
            )

        if show_guide_tab:
            guide_entries = [e for e in loaded_entries if _show_field_guide_for_entry(e)]
            views.append(
                build_field_guide_view(
                    **_build_field_guide_kwargs(
                        hass,
                        entity_reg,
                        guide_entries,
                        language=resolved_lang,
                        include_settings=include_settings,
                    ),
                    show_icon_and_title=utility_show_icon_and_title,
                )
            )

        if include_settings:
            views.append(
                _build_settings_view(
                    labels=labels,
                    language=resolved_lang,
                    show_icon_and_title=utility_show_icon_and_title,
                )
            )

    return {
        "title": "KrautControl",
        "views": views,
    }


def _fallback_view(
    markdown: str,
    *,
    title: str = "KrautControl",
    path: str = DASHBOARD_URL_PATH,
) -> dict[str, Any]:
    return {
        "type": "sections",
        "title": title,
        "path": path,
        "max_columns": 2,
        "sections": [_fallback_grid_section(markdown)],
    }


def _build_standalone_field_guide_view(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
    *,
    growbox: str | None,
    labels: Mapping[str, str],
    language: str,
    sidebar_enabled: bool,
) -> dict[str, Any]:
    """Build standalone ``view: field_guide`` with explicit growbox validation."""
    if not loaded_entries:
        return build_field_guide_view(language=language)
    ordered = list(loaded_entries)
    if growbox and growbox.strip():
        matched = _resolve_entry_in_list(ordered, growbox=growbox)
        if matched is None:
            return _fallback_view(
                labels["strategy_growbox_not_found"].format(growbox=growbox.strip()),
                title=t(language, "guide.ui.view_title"),
                path=FIELD_GUIDE_VIEW_PATH,
            )
        ordered.remove(matched)
        ordered.insert(0, matched)
    return build_field_guide_view(
        **_build_field_guide_kwargs(
            hass,
            entity_reg,
            ordered,
            language=language,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
        )
    )


def build_view_config(
    hass: HomeAssistant,
    *,
    view: str = "growbox",
    growbox: str | None = None,
    language: str | None = None,
) -> dict[str, Any]:
    """Generate a single Lovelace ``sections`` view for ``ll-strategy-view-kraut-control``."""
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    labels: Mapping[str, str] = t_section(resolved_lang, "dashboard")
    view_key = view.strip().lower().replace("-", "_") if view else "growbox"
    loaded_entries = _loaded_entries(hass)
    entity_reg = er.async_get(hass)

    with _scoped_entity_registry_cache():
        # Handle field_guide before the empty-entries check: it works standalone with 0 growboxes.
        sidebar_enabled, show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(
            loaded_entries
        )
        if view_key == "field_guide":
            return _build_standalone_field_guide_view(
                hass,
                entity_reg,
                loaded_entries,
                growbox=growbox,
                labels=labels,
                language=resolved_lang,
                sidebar_enabled=sidebar_enabled,
            )

        if not loaded_entries:
            return _fallback_view(labels["empty_md"])

        has_lung_rooms = any(
            entry.runtime_data.coordinator.lung_room_subentry is not None
            for entry in loaded_entries
        )
        standalone_guide_nav = _resolve_field_guide_nav_path(
            show_guide_tab=show_guide_tab,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
        )
        shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)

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
            resolved_box: str | None = None
            if growbox and growbox.strip():
                matched = _resolve_entry_in_list(loaded_entries, growbox=growbox)
                if matched is None:
                    return _fallback_view(
                        labels["strategy_growbox_not_found"].format(growbox=growbox.strip()),
                        title=labels["settings_tab"],
                        path=SETTINGS_VIEW_PATH,
                    )
                resolved_box = entry_display_name(matched)
            return _build_settings_view(
                labels=labels,
                language=resolved_lang,
                growbox=resolved_box,
            )

        if view_key == "lung_rooms":
            if not has_lung_rooms:
                return _fallback_view(
                    labels["strategy_no_lung_rooms"],
                    title=labels["lung_rooms_tab"],
                    path=LUNG_ROOMS_VIEW_PATH,
                )
            return _build_lung_rooms_view(
                entity_reg,
                loaded_entries,
                labels=labels,
                language=resolved_lang,
                shared_room_status_eids=shared_room_status_eids,
                field_guide_path=standalone_guide_nav,
                entry_paths=entry_paths,
                standalone=True,
                sidebar_enabled=sidebar_enabled,
            )

        if view_key in ("growbox", "journal", "devices"):
            entry = _resolve_entry_in_list(loaded_entries, growbox=growbox)
            if entry is None:
                return _fallback_view(
                    labels["strategy_growbox_not_found"].format(growbox=(growbox or "").strip())
                )
            v_path = entry_paths[entry.entry_id]
            if view_key == "journal":
                return _build_growbox_journal_subview(
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                    standalone=True,
                    sidebar_enabled=sidebar_enabled,
                )
            if view_key == "devices":
                return _build_growbox_devices_subview(
                    entity_reg,
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                    shared_room_status_eids=shared_room_status_eids,
                    standalone=True,
                    field_guide_path=standalone_guide_nav,
                )
            return _build_growbox_view(
                entity_reg,
                entry,
                view_path=v_path,
                labels=labels,
                language=resolved_lang,
                standalone=True,
                sidebar_enabled=sidebar_enabled,
                field_guide_path=standalone_guide_nav,
            )

        return _fallback_view(labels["strategy_unknown_view"].format(view=view_key))


def build_section_config(
    hass: HomeAssistant,
    *,
    section: str = "cockpit",
    growbox: str | None = None,
    room: str | None = None,
    language: str | None = None,
    column_span: int | None = None,
) -> dict[str, Any]:
    """Generate a single Lovelace ``grid`` section for ``ll-strategy-section-kraut-control``."""
    resolved_lang = normalize_language(language) if language else _language_for_hass(hass)
    labels: Mapping[str, str] = t_section(resolved_lang, "dashboard")
    section_key = section.strip().lower().replace("-", "_") if section else "cockpit"
    loaded_entries = _loaded_entries(hass)
    entity_reg = er.async_get(hass)

    with _scoped_entity_registry_cache():
        # Handle field_guide before the empty-entries check: it works standalone with 0 growboxes.
        if section_key == "field_guide":
            if loaded_entries and growbox and growbox.strip():
                if _resolve_entry_in_list(loaded_entries, growbox=growbox) is None:
                    return _fallback_grid_section(
                        labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
                    )
            return {
                "type": "grid",
                "column_span": 2,
                "cards": [
                    build_field_guide_payload(
                        hass,
                        language=resolved_lang,
                        growbox=growbox,
                    )
                ],
            }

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
        shared_room_status_eids = _build_shared_room_status_eids(entity_reg, loaded_entries)

        if section_key == "lung_room":
            return _build_lung_room_section(
                entity_reg,
                loaded_entries,
                growbox=growbox,
                room=room,
                labels=labels,
                language=resolved_lang,
                shared_room_status_eids=shared_room_status_eids,
                field_guide_path=standalone_guide_nav,
                entry_paths=entry_paths,
                standalone=True,
                sidebar_enabled=sidebar_enabled,
            )

        if section_key == "settings":
            card: dict[str, Any] = {
                "type": "custom:kraut-control-settings-card",
                "scope": "growbox" if growbox and growbox.strip() else "all",
                "language": resolved_lang,
                "grid_options": {"columns": "full", "rows": "auto"},
            }
            if growbox and growbox.strip():
                matched = _resolve_entry_in_list(loaded_entries, growbox=growbox)
                if matched is None:
                    return _fallback_grid_section(
                        labels["strategy_growbox_not_found"].format(growbox=growbox.strip())
                    )
                card["growbox"] = entry_display_name(matched)
            return {
                "type": "grid",
                "column_span": 2,
                "cards": [card],
            }

        entry = _resolve_entry_in_list(loaded_entries, growbox=growbox)
        if entry is None:
            return _fallback_grid_section(
                labels["strategy_growbox_not_found"].format(growbox=(growbox or "").strip())
            )

        builder = _SECTION_BUILDERS.get(section_key)
        if builder is None:
            return _fallback_grid_section(
                labels["strategy_unknown_section"].format(section=section_key)
            )

        raw_journal_path, raw_devices_path = _subview_paths_for(entry_paths[entry.entry_id])
        journal_nav = _resolve_dashboard_nav_path(
            raw_journal_path, standalone=True, sidebar_enabled=sidebar_enabled
        )
        devices_nav = _resolve_dashboard_nav_path(
            raw_devices_path, standalone=True, sidebar_enabled=sidebar_enabled
        )
        name = entry_display_name(entry)
        built = builder(
            _SectionBuildContext(
                entity_reg=entity_reg,
                entry=entry,
                name=name,
                labels=labels,
                language=resolved_lang,
                shared_room_status_eids=shared_room_status_eids,
                standalone=True,
                sidebar_enabled=sidebar_enabled,
                journal_path=journal_nav,
                devices_path=devices_nav,
                field_guide_path=standalone_guide_nav,
                show_guide_tab=show_guide_tab,
                column_span=column_span,
            )
        )
        if built is None:
            return _fallback_grid_section(
                labels["strategy_section_empty"].format(section=section_key, growbox=name)
            )
        return built
