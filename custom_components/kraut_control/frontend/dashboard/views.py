"""Top-level Lovelace dashboard, view, section, and YAML export builders."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ...coercion import opt_str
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
    _active_coordinator as _active_coordinator,
)
from .common import (
    _activity_subview_path,
    _fallback_grid_section,
    _has_sidebar_dashboard,
    _loaded_entries,
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _resolve_entry_in_list,
    _resolve_field_guide_nav_path,
    _scoped_entity_registry_cache,
    _subview_paths_for,
)
from .common import (
    _show_field_guide as _show_field_guide,
)
from .guide_context import (
    _build_field_guide_kwargs,
    build_field_guide_payload,
)
from .lung_rooms_view import _build_lung_room_section, _build_lung_rooms_view
from .views_growbox import (
    _SECTION_BUILDERS as _SECTION_BUILDERS,
)
from .views_growbox import (
    _arrange_growbox_secondary_columns as _arrange_growbox_secondary_columns,
)
from .views_growbox import (
    _build_global_activity_subview as _build_global_activity_subview,
)
from .views_growbox import (
    _build_growbox_activity_subview as _build_growbox_activity_subview,
)
from .views_growbox import (
    _build_growbox_devices_subview as _build_growbox_devices_subview,
)
from .views_growbox import (
    _build_growbox_journal_subview as _build_growbox_journal_subview,
)
from .views_growbox import (
    _build_growbox_view as _build_growbox_view,
)
from .views_growbox import (
    _build_multi_tent_overview_view as _build_multi_tent_overview_view,
)
from .views_growbox import (
    _build_overview_card as _build_overview_card,
)
from .views_growbox import (
    _build_settings_card as _build_settings_card,
)
from .views_growbox import (
    _build_settings_view as _build_settings_view,
)
from .views_growbox import (
    _build_utility_views as _build_utility_views,
)
from .views_growbox import (
    _clean_view_path as _clean_view_path,
)
from .views_growbox import (
    _fill_lit_column_three as _fill_lit_column_three,
)
from .views_growbox import (
    _fill_unlit_column_three as _fill_unlit_column_three,
)
from .views_growbox import (
    _has_lung_room as _has_lung_room,
)
from .views_growbox import (
    _normalize_strategy_key as _normalize_strategy_key,
)
from .views_growbox import (
    _resolve_language as _resolve_language,
)
from .views_growbox import (
    _resolve_settings_growbox as _resolve_settings_growbox,
)
from .views_growbox import (
    _section_cards as _section_cards,
)
from .views_growbox import (
    _SectionBuildContext as _SectionBuildContext,
)
from .views_growbox import (
    _valid_column_span as _valid_column_span,
)

_DASHBOARD_TITLE: Final = "KrautControl"
_GROWBOX_VIEW_KEYS: Final[frozenset[str]] = frozenset({"growbox", "journal", "devices"})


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
            views.append(
                _build_global_activity_subview(
                    labels=labels,
                    language=resolved_lang,
                    field_guide_path=guide_nav,
                )
            )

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
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
                    field_guide_path=guide_nav,
                )
            )
            views.append(
                _build_growbox_activity_subview(
                    entry,
                    view_path=v_path,
                    labels=labels,
                    language=resolved_lang,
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
    return _build_lung_rooms_view(
        entity_reg,
        loaded_entries,
        labels=labels,
        language=language,
        field_guide_path=field_guide_path,
        entry_paths=entry_paths,
        standalone=True,
        sidebar_enabled=sidebar_enabled,
    )


def _build_standalone_activity_view(
    loaded_entries: Sequence[KrautControlConfigEntry],
    *,
    growbox: str | None,
    entry_paths: Mapping[str, str],
    labels: Mapping[str, str],
    language: str,
    field_guide_path: str | None,
) -> dict[str, Any]:
    """Build standalone ``view: activity`` (global when ``growbox`` omitted, else per-tent)."""
    if growbox is None:
        return _build_global_activity_subview(
            labels=labels,
            language=language,
            standalone=True,
            field_guide_path=field_guide_path,
        )
    entry = _resolve_entry_in_list(loaded_entries, growbox=growbox)
    if entry is None:
        return _fallback_view(labels["strategy_growbox_not_found"].format(growbox=growbox))
    v_path = _clean_view_path(entry_paths.get(entry.entry_id, ""), entry)
    return _build_growbox_activity_subview(
        entry,
        view_path=v_path,
        labels=labels,
        language=language,
        standalone=True,
        field_guide_path=field_guide_path,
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
        return _build_growbox_devices_subview(
            entry,
            view_path=v_path,
            labels=labels,
            language=language,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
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

        if view_key == "activity":
            return _build_standalone_activity_view(
                loaded_entries,
                growbox=clean_growbox,
                entry_paths=entry_paths,
                labels=labels,
                language=resolved_lang,
                field_guide_path=standalone_guide_nav,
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
    activity_nav = _resolve_dashboard_nav_path(
        _activity_subview_path(v_path), standalone=True, sidebar_enabled=sidebar_enabled
    )
    name = entry_display_name(entry)
    built = builder(
        _SectionBuildContext(
            entity_reg=entity_reg,
            entry=entry,
            name=name,
            labels=labels,
            language=language,
            standalone=True,
            sidebar_enabled=sidebar_enabled,
            journal_path=journal_nav,
            devices_path=devices_nav,
            activity_path=activity_nav,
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
            return _build_lung_room_section(
                entity_reg,
                loaded_entries,
                growbox=clean_growbox,
                room=clean_room,
                labels=labels,
                language=resolved_lang,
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
