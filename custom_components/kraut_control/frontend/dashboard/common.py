"""Shared tile primitives, entity-registry cache, and path helpers for Lovelace dashboards."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from ...cameras import primary_camera_entity_id
from ...const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_CONTAINER_NAME,
    CONF_LEAK_SENSOR,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SHOW_FIELD_GUIDE,
    CONF_ZONE_NAME,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
    DOMAIN,
)
from ...engine.irrigation import IrrigationZoneStatus
from ...i18n import normalize_language
from ...identifiers import entity_unique_id, entry_display_name
from ...lung_room_siblings import lung_room_key
from ...models import KrautControlConfigEntry
from ..const import (
    DASHBOARD_URL_PATH,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
    SETTINGS_VIEW_PATH,
)

_NUMERIC_INPUT_FEATURE: list[dict[str, Any]] = [{"type": "numeric-input", "style": "buttons"}]
# 7 rows (440 px) cleanly fits 5 full 2-line logbook entries without clipping row 6 mid-sentence.
_LOGBOOK_ROWS = 7
_LUNG_ROOM_LOGBOOK_ROWS = 5

_ENTITY_REG_CACHE: ContextVar[dict[tuple[int, str], dict[str, er.RegistryEntry]] | None] = (
    ContextVar("kraut_control_dashboard_er_cache", default=None)
)


def _language_for_hass(hass: HomeAssistant) -> str:
    return normalize_language(getattr(hass.config, "language", "en"))


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    return [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
        and entry.disabled_by is None
        and getattr(entry, "runtime_data", None) is not None
    ]


def _resolve_entry_in_list(
    loaded: list[KrautControlConfigEntry],
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    entity_reg: er.EntityRegistry | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve one growbox entry from a pre-fetched ``loaded`` list."""
    if not loaded:
        return None
    if entry_id is not None:
        return next((item for item in loaded if item.entry_id == entry_id), None)
    if (
        entity_id
        and entity_reg is not None
        and (ent_entry := entity_reg.async_get(entity_id.strip())) is not None
    ):
        matched = next(
            (item for item in loaded if item.entry_id == ent_entry.config_entry_id),
            None,
        )
        if matched is not None:
            return matched

    if not growbox or not growbox.strip():
        return loaded[0]

    needle = growbox.strip()
    needle_lower = needle.lower()
    needle_slug = slugify(needle)
    # Match in strict precedence: exact entry_id, exact case-insensitive name, then slug fallback
    # so similar names (e.g. "Tent-1" vs "Tent 1") never hijack each other's cards.
    for entry in loaded:
        if entry.entry_id == needle:
            return entry
    for entry in loaded:
        if entry_display_name(entry).lower() == needle_lower:
            return entry
    for entry in loaded:
        if slugify(entry_display_name(entry)) == needle_slug:
            return entry
    return None


def _resolve_entry_for_widget(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> KrautControlConfigEntry | None:
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    entity_reg = er.async_get(hass) if entity_id else None
    return _resolve_entry_in_list(
        loaded,
        entry_id=entry_id,
        growbox=growbox,
        entity_id=entity_id,
        entity_reg=entity_reg,
    )


def _build_shared_room_status_eids(
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
) -> dict[str, list[str]]:
    """Group all tents' ``lung_room_status`` entity IDs by normalized room key for logbooks."""
    shared_room_status_eids: dict[str, list[str]] = {}
    for entry in loaded_entries:
        if (lung_sub := entry.runtime_data.coordinator.lung_room_subentry) is None:
            continue
        room_key = entry.runtime_data.coordinator.room_key or lung_room_key(lung_sub)
        if (
            lr_eid := _lookup_entity_id(
                entity_reg,
                entry.entry_id,
                "lung_room_status",
                subentry_id=lung_sub.subentry_id,
            )
        ) is not None:
            shared_room_status_eids.setdefault(room_key, []).append(lr_eid)
    return shared_room_status_eids


def _has_sidebar_dashboard(loaded_entries: list[KrautControlConfigEntry]) -> bool:
    """Return True when at least one loaded growbox enables the built-in sidebar dashboard."""
    return any(
        bool(
            entry.options.get(
                CONF_REGISTER_SIDEBAR_DASHBOARD,
                DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
            )
        )
        for entry in loaded_entries
    )


def _resolve_dashboard_nav_path(
    view_path: str,
    *,
    standalone: bool,
    sidebar_enabled: bool,
) -> str | None:
    """Resolve a dashboard view slug to a relative path (built-in) or absolute URL (standalone).

    Returns ``None`` in standalone mode when the built-in sidebar dashboard is disabled so
    custom user dashboards never emit dangling navigation links.
    """
    if not standalone:
        return view_path
    if not sidebar_enabled:
        return None
    return f"/{DASHBOARD_URL_PATH}/{view_path.lstrip('/')}"


def _resolve_field_guide_nav_path(
    *,
    show_guide_tab: bool,
    standalone: bool,
    sidebar_enabled: bool,
) -> str | None:
    """Resolve the Field Guide tab URL path, or ``None`` when disabled."""
    if not show_guide_tab:
        return None
    return _resolve_dashboard_nav_path(
        FIELD_GUIDE_VIEW_PATH,
        standalone=standalone,
        sidebar_enabled=sidebar_enabled,
    )


def _resolve_entry_dashboard_paths(
    loaded_entries: list[KrautControlConfigEntry],
) -> tuple[bool, bool, dict[str, str]]:
    """Return ``(sidebar_enabled, show_guide_tab, entry_paths)`` for loaded growboxes."""
    sidebar_enabled = _has_sidebar_dashboard(loaded_entries)
    has_lung_rooms = any(
        item.runtime_data.coordinator.lung_room_subentry is not None for item in loaded_entries
    )
    show_guide_tab = any(
        bool(item.options.get(CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE))
        for item in loaded_entries
    )
    entry_paths = _build_entry_paths(
        loaded_entries,
        has_lung_rooms=has_lung_rooms,
        show_guide_tab=show_guide_tab,
    )
    return sidebar_enabled, show_guide_tab, entry_paths


def _subview_paths_for(view_path: str) -> tuple[str, str]:
    """Return the Journal and Devices subview URL paths for a growbox view path."""
    return (f"{view_path}-journal", f"{view_path}-devices")


def _paths_available(base: str, used_paths: set[str]) -> bool:
    journal_p, devices_p = _subview_paths_for(base)
    return base not in used_paths and journal_p not in used_paths and devices_p not in used_paths


def _build_entry_paths(
    loaded_entries: list[KrautControlConfigEntry],
    *,
    has_lung_rooms: bool,
    show_guide_tab: bool,
) -> dict[str, str]:
    # Reserve built-in tab slugs and check each tent's main/-journal/-devices triple together
    # so user tent names (e.g. "Overview") never collide with generated Lovelace paths.
    used_paths: set[str] = {SETTINGS_VIEW_PATH}
    if len(loaded_entries) >= 2:
        used_paths.add("overview")
    if has_lung_rooms:
        used_paths.add(LUNG_ROOMS_VIEW_PATH)
    if show_guide_tab:
        used_paths.add(FIELD_GUIDE_VIEW_PATH)

    entry_paths: dict[str, str] = {}
    for entry in loaded_entries:
        name = entry_display_name(entry)
        base_path = slugify(name) or entry.entry_id.lower()
        if _paths_available(base_path, used_paths):
            view_path = base_path
        else:
            suffix_candidate = f"{base_path}-{entry.entry_id[-6:].lower()}"
            view_path = (
                suffix_candidate
                if _paths_available(suffix_candidate, used_paths)
                else f"{base_path}-{entry.entry_id.lower()}"
            )
        journal_p, devices_p = _subview_paths_for(view_path)
        used_paths.update((view_path, journal_p, devices_p))
        entry_paths[entry.entry_id] = view_path
    return entry_paths


def _fallback_grid_section(markdown: str) -> dict[str, Any]:
    return {
        "type": "grid",
        "cards": [
            {
                "type": "markdown",
                "content": markdown,
            }
        ],
    }


@contextmanager
def _scoped_entity_registry_cache() -> Iterator[None]:
    """Cache entity-registry lookups per build; ContextVar isolates concurrent/nested builds."""
    token = _ENTITY_REG_CACHE.set({})
    try:
        yield
    finally:
        _ENTITY_REG_CACHE.reset(token)


def _lookup_entity_entry(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> er.RegistryEntry | None:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    # Key by registry instance ID to avoid stale hits; skip disabled entities so users can hide
    # individual dashboard tiles via Home Assistant's entity registry.
    cache = _ENTITY_REG_CACHE.get()
    if cache is not None:
        cache_key = (id(entity_reg), entry_id)
        by_uid = cache.get(cache_key)
        if by_uid is None:
            by_uid = {
                item.unique_id: item
                for item in er.async_entries_for_config_entry(entity_reg, entry_id)
                if item.disabled_by is None
            }
            cache[cache_key] = by_uid
        return by_uid.get(uid)
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == uid and item.disabled_by is None:
            return item
    return None


def _lookup_entity_id(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> str | None:
    item = _lookup_entity_entry(entity_reg, entry_id, key, subentry_id=subentry_id)
    return item.entity_id if item is not None else None


def _short_entity_name(
    item: er.RegistryEntry,
    *,
    label_override: str | None = None,
) -> str | None:
    # Honor user renames (item.name) over compact overrides; original_name omits device prefixes.
    if isinstance(item.name, str) and item.name.strip():
        return item.name.strip()
    if label_override is not None:
        return label_override
    return (
        item.original_name.strip()
        if isinstance(item.original_name, str) and item.original_name.strip()
        else None
    )


def _set_tile_columns(card: dict[str, Any], columns: int | str) -> None:
    """Assign explicit 12-column grid width while preserving existing ``rows``."""
    raw_opts = card.get("grid_options")
    rows = raw_opts.get("rows", "auto") if isinstance(raw_opts, dict) else "auto"
    card["grid_options"] = {"columns": columns, "rows": rows}


def _pack_tile_pair(cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep a semantic pair side-by-side (6+6), or full-width when only one side exists."""
    if len(cards) == 2:
        _set_tile_columns(cards[0], 6)
        _set_tile_columns(cards[1], 6)
    elif len(cards) == 1:
        _set_tile_columns(cards[0], "full")
    return cards


def _pack_variable_tiles(cards: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Pack a variable-length tile list so the trailing row always ends at column offset 0."""
    for card in cards:
        _set_tile_columns(card, 6)
    if len(cards) % 2 == 1:
        _set_tile_columns(cards[-1], "full")
    return cards


def _guarded_more_info_action(confirmation_text: str) -> dict[str, Any]:
    """Build a fresh confirmation-guarded ``more-info`` tap action (avoids YAML anchors)."""
    return {
        "action": "more-info",
        "confirmation": {"text": confirmation_text},
    }


def _tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    color: str | None = None,
    columns: int | str | None = None,
    features: list[dict[str, Any]] | None = None,
    visibility: list[dict[str, Any]] | None = None,
    state_content: list[str] | None = None,
    label_override: str | None = None,
    vertical: bool = False,
    tap_action: dict[str, Any] | None = None,
    icon_tap_action: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    item = _lookup_entity_entry(entity_reg, entry_id, key, subentry_id=subentry_id)
    if item is None:
        return []
    card: dict[str, Any] = {"type": "tile", "entity": item.entity_id}
    if (short_name := _short_entity_name(item, label_override=label_override)) is not None:
        card["name"] = short_name
    if color is not None:
        card["color"] = color
    if vertical:
        card["vertical"] = True
    if state_content is not None:
        card["state_content"] = state_content
    if features is not None:
        card["features"] = [dict(feature) for feature in features]
    if columns is not None:
        card["grid_options"] = {"columns": columns, "rows": "auto"}
    if visibility is not None:
        card["visibility"] = deepcopy(visibility)
    if tap_action is not None:
        card["tap_action"] = tap_action
    if icon_tap_action is not None:
        card["icon_tap_action"] = icon_tap_action
    return [card]


def _button_tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    color: str | None = None,
    columns: int | str | None = None,
    visibility: list[dict[str, Any]] | None = None,
    confirmation_text: str | None = None,
    label_override: str | None = None,
) -> list[dict[str, Any]]:
    """Build an action-ready ``button.*`` tile without ``Unknown`` / last-pressed clutter."""
    cards = _tile_if_present(
        entity_reg,
        entry_id,
        key,
        subentry_id=subentry_id,
        color=color,
        columns=columns,
        visibility=visibility,
        label_override=label_override,
    )
    if not cards:
        return []
    card = cards[0]

    def _make_press_action() -> dict[str, Any]:
        action: dict[str, Any] = {
            "action": "perform-action",
            "perform_action": "button.press",
            "target": {"entity_id": card["entity"]},
        }
        if confirmation_text is not None:
            action["confirmation"] = {"text": confirmation_text}
        return action

    # Override default more-info tap behavior; build fresh nested dicts to avoid YAML anchors.
    card["hide_state"] = True
    card["tap_action"] = _make_press_action()
    card["icon_tap_action"] = _make_press_action()
    return [card]


def _heading_badges(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    keys: tuple[str, ...],
    *,
    subentry_id: str | None = None,
    names: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    badges: list[dict[str, Any]] = []
    for key in keys:
        eid = _lookup_entity_id(entity_reg, entry_id, key, subentry_id=subentry_id)
        if eid is not None:
            badge: dict[str, Any] = {"type": "entity", "entity": eid}
            if names and (label := names.get(key)):
                badge["name"] = label
                badge["state_content"] = ["name", "state"]
            badges.append(badge)
    return badges


def _build_camera_card(
    entry: KrautControlConfigEntry,
    *,
    name: str,
    language: str,
    journal_path: str | None = None,
    show_header: bool = True,
) -> dict[str, Any] | None:
    """Build the dedicated KrautControl Tent Camera card when a camera is configured."""
    if primary_camera_entity_id(entry.options) is None:
        return None
    card: dict[str, Any] = {
        "type": "custom:kraut-control-camera-card",
        "growbox": name,
        "language": language,
        "show_header": show_header,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if journal_path:
        card["journal_path"] = journal_path
    return card


def _with_alert_context(item: dict[str, Any], label: str) -> dict[str, Any]:
    if label:
        item["context"] = label
    return item


def _append_irrigation_status_alerts(
    alerts: list[dict[str, Any]],
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> None:
    """Append irrigation lockout, offline leak-sensor, and reservoir drift alert configs."""
    has_leak_sensor = bool(entry.options.get(CONF_LEAK_SENSOR))
    for irr_sub in entry.runtime_data.coordinator.irrigation_zone_subentries:
        sid = irr_sub.subentry_id
        zone_label = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title)).strip()
        if (
            lock_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "irrigation_lockout", subentry_id=sid
            )
        ) is not None:
            alerts.append(
                _with_alert_context(
                    {
                        "entity": lock_eid,
                        "kind": "irrigation_lockout",
                        "severity": "error",
                    },
                    zone_label,
                )
            )
        if (
            has_leak_sensor
            and (
                irr_status_eid := _lookup_entity_id(
                    entity_reg, entry.entry_id, "irrigation_status", subentry_id=sid
                )
            )
            is not None
        ):
            alerts.append(
                _with_alert_context(
                    {
                        "entity": irr_status_eid,
                        "kind": "leak_sensor_unavailable",
                        "severity": "warning",
                        "active_state": IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE.value,
                    },
                    zone_label,
                )
            )
        if (
            drift_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "reservoir_nutrient_drift", subentry_id=sid
            )
        ) is not None:
            alerts.append(
                _with_alert_context(
                    {
                        "entity": drift_eid,
                        "kind": "reservoir_nutrient_drift",
                        "severity": "warning",
                    },
                    zone_label,
                )
            )


def _build_status_alert_configs(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    journal_path: str | None = None,
    devices_path: str | None = None,
) -> list[dict[str, Any]]:
    """Build reactive P0/P1 problem and maintenance alert configs embedded in the status card."""
    alerts: list[dict[str, Any]] = []
    for key, severity, detail_attr in (
        ("dark_period_light_leak", "error", None),
        ("device_fault", "error", "fault_summary"),
        ("sensor_degraded", "warning", None),
        ("condensation_risk", "error", "detail"),
    ):
        if (eid := _lookup_entity_id(entity_reg, entry.entry_id, key)) is not None:
            alert: dict[str, Any] = {
                "entity": eid,
                "kind": key,
                "severity": severity,
            }
            if detail_attr is not None:
                alert["detail_attribute"] = detail_attr
            if devices_path is not None and key in ("device_fault", "sensor_degraded"):
                alert["navigation_path"] = devices_path
            alerts.append(alert)
    if (lung_sub := entry.runtime_data.coordinator.lung_room_subentry) is not None and (
        room_mold_eid := _lookup_entity_id(
            entity_reg,
            entry.entry_id,
            "lung_room_mold_risk",
            subentry_id=lung_sub.subentry_id,
        )
    ) is not None:
        room_alert: dict[str, Any] = {
            "entity": room_mold_eid,
            "kind": "lung_room_mold_risk",
            "severity": "error",
            "detail_attribute": "detail",
        }
        if (
            room_nav := _resolve_dashboard_nav_path(
                LUNG_ROOMS_VIEW_PATH,
                standalone=standalone,
                sidebar_enabled=sidebar_enabled,
            )
        ) is not None:
            room_alert["navigation_path"] = room_nav
        alerts.append(room_alert)
    _append_irrigation_status_alerts(alerts, entity_reg, entry)
    for jar_sub in entry.runtime_data.coordinator.curing_container_subentries:
        jar_sid = jar_sub.subentry_id
        if (
            burp_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "curing_burp_needed", subentry_id=jar_sid
            )
        ) is not None:
            jar_label = str(jar_sub.data.get(CONF_CONTAINER_NAME, jar_sub.title)).strip()
            burp_alert: dict[str, Any] = {
                "entity": burp_eid,
                "kind": "curing_burp_needed",
                "severity": "warning",
            }
            if jar_label:
                burp_alert["context"] = jar_label
            alerts.append(burp_alert)
    if (
        akf_eid := _lookup_entity_id(entity_reg, entry.entry_id, "carbon_filter_wear_hours")
    ) is not None:
        akf_alert: dict[str, Any] = {
            "entity": akf_eid,
            "kind": "carbon_filter_replace",
            "severity": "warning",
            "above": round(CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.95, 1),
            "error_above": float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS),
        }
        if journal_path is not None:
            akf_alert["navigation_path"] = journal_path
        alerts.append(akf_alert)
    return alerts


def _build_status_tiles(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    language: str | None = None,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    journal_path: str | None = None,
    devices_path: str | None = None,
    lung_room_path: str | None = None,
    field_guide_path: str | None = None,
    show_telemetry: bool = False,
) -> list[dict[str, Any]]:
    """Build the reactive controller status card with integrated alerts and timers."""
    status_eid = _lookup_entity_id(entity_reg, entry.entry_id, "status")
    if status_eid is None:
        return []
    card: dict[str, Any] = {
        "type": "custom:kraut-control-status-card",
        "entity": status_eid,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if show_telemetry:
        card["growbox"] = entry_display_name(entry)
        card["show_telemetry"] = True
        if lung_room_path is not None:
            card["lung_room_path"] = lung_room_path
        if devices_path is not None:
            card["devices_path"] = devices_path
        if journal_path is not None:
            card["journal_path"] = journal_path
    if language is not None:
        card["language"] = language
    card["field_guide_path"] = field_guide_path
    if (
        resume_eid := _lookup_entity_id(entity_reg, entry.entry_id, "resume_autopilot")
    ) is not None:
        card["resume_entity"] = resume_eid
    if (
        maint_end_eid := _lookup_entity_id(entity_reg, entry.entry_id, "maintenance_pause_ends_at")
    ) is not None:
        card["maintenance_pause_ends_entity"] = maint_end_eid
    if (
        hold_end_eid := _lookup_entity_id(entity_reg, entry.entry_id, "manual_hold_ends_at")
    ) is not None:
        card["manual_hold_ends_entity"] = hold_end_eid
    if alerts := _build_status_alert_configs(
        entity_reg,
        entry,
        standalone=standalone,
        sidebar_enabled=sidebar_enabled,
        journal_path=journal_path,
        devices_path=devices_path,
    ):
        card["alerts"] = alerts
    return [card]


def _external_entity_tile(
    entity_id: str,
    *,
    color: str | None = None,
    columns: int | str | None = None,
) -> dict[str, Any]:
    """Build a native tile for an external hardware/contact entity using HA's full friendly_name."""
    card: dict[str, Any] = {"type": "tile", "entity": entity_id}
    if color is not None:
        card["color"] = color
    if columns is not None:
        card["grid_options"] = {"columns": columns, "rows": "auto"}
    return card
