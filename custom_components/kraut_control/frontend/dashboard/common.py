"""Shared tile primitives, entity-registry cache, and path helpers for Lovelace dashboards."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from ...const import (
    CAMERA_VIEW_AUTO,
    CONF_CAMERA_VIEW,
    CONF_ROOM_NAME,
    CONF_TENT_CAMERA,
    CONF_ZONE_NAME,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_NAME,
    DOMAIN,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
)
from ...engine.models import ControllerStatus
from ...i18n import normalize_language
from ...identifiers import config_entry_unique_id, entity_unique_id
from ...models import KrautControlConfigEntry

_NUMERIC_INPUT_FEATURE: list[dict[str, Any]] = [{"type": "numeric-input", "style": "buttons"}]
_LOGBOOK_ROWS = 8

_ENTITY_REG_CACHE: ContextVar[dict[tuple[int, str], dict[str, er.RegistryEntry]] | None] = (
    ContextVar("kraut_control_dashboard_er_cache", default=None)
)


def _language_for_hass(hass: HomeAssistant) -> str:
    return normalize_language(getattr(hass.config, "language", "en"))


def status_tile_color(status: ControllerStatus | None) -> str:
    """Return a truthful Lovelace tile accent color for ``status``."""
    if status in (
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        ControllerStatus.FAULT_EMPTY_TANK,
    ):
        return "red"
    if status is ControllerStatus.MANUAL_OVERRIDE:
        return "orange"
    if status in (
        ControllerStatus.OUT_OF_RANGE,
        ControllerStatus.PAUSED_MAINTENANCE,
        ControllerStatus.PAUSED_DOOR_OPEN,
        ControllerStatus.PAUSED_WINDOW_OPEN,
        ControllerStatus.INSPECTION_LIGHT,
    ):
        return "amber"
    if status in (
        ControllerStatus.COOLING_PASSIVE,
        ControllerStatus.COOLING_ACTIVE,
        ControllerStatus.HEATING,
        ControllerStatus.HUMIDIFYING,
        ControllerStatus.DEHUMIDIFYING,
        ControllerStatus.PRE_DARK_PURGE,
    ):
        return "blue"
    if status is ControllerStatus.ADVISOR_OBSERVING:
        return "cyan"
    if status is ControllerStatus.STANDBY:
        return "grey"
    return "green"


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    return [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
        and entry.disabled_by is None
        and getattr(entry, "runtime_data", None) is not None
    ]


def _resolve_entry(
    entries: list[KrautControlConfigEntry],
    growbox: str | None,
) -> KrautControlConfigEntry | None:
    """Resolve a growbox ConfigEntry by entry_id, case-insensitive name, or slug."""
    if not entries:
        return None
    if growbox is None or not growbox.strip():
        return entries[0]
    needle = growbox.strip()
    needle_lower = needle.lower()
    needle_slug = slugify(needle)
    for entry in entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
        if entry.entry_id == needle or name.lower() == needle_lower or slugify(name) == needle_slug:
            return entry
    return None


def _build_shared_room_status_eids(
    entity_reg: er.EntityRegistry,
    loaded_entries: list[KrautControlConfigEntry],
) -> dict[str, list[str]]:
    """Group all tents' ``lung_room_status`` entity IDs by normalized room key for logbooks."""
    shared_room_status_eids: dict[str, list[str]] = {}
    for entry in loaded_entries:
        if (lung_sub := entry.runtime_data.coordinator.lung_room_subentry) is None:
            continue
        room_key = config_entry_unique_id(str(lung_sub.data.get(CONF_ROOM_NAME, lung_sub.title)))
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
    used_paths: set[str] = set()
    if len(loaded_entries) >= 2:
        used_paths.add("overview")
    if has_lung_rooms:
        used_paths.add(LUNG_ROOMS_VIEW_PATH)
    if show_guide_tab:
        used_paths.add(FIELD_GUIDE_VIEW_PATH)

    entry_paths: dict[str, str] = {}
    for entry in loaded_entries:
        name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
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


def _navigate_action(navigation_path: str) -> dict[str, Any]:
    """Build a fresh Lovelace ``navigate`` tap action (avoids YAML anchors)."""
    return {
        "action": "navigate",
        "navigation_path": navigation_path,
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


def _camera_entity_id(entry: KrautControlConfigEntry) -> str | None:
    raw = entry.options.get(CONF_TENT_CAMERA)
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


def _build_camera_card(
    entry: KrautControlConfigEntry,
    *,
    is_overview: bool,
) -> dict[str, Any] | None:
    """Build a native Home Assistant ``picture-entity`` camera card."""
    cam_id = _camera_entity_id(entry)
    if cam_id is None:
        return None
    # Force "auto" snapshots on overview to avoid N simultaneous live camera streams.
    cam_view = (
        CAMERA_VIEW_AUTO
        if is_overview
        else str(entry.options.get(CONF_CAMERA_VIEW, DEFAULT_CAMERA_VIEW))
    )
    return {
        "type": "picture-entity",
        "entity": cam_id,
        "camera_view": cam_view,
        "show_state": False,
        "show_name": False,
        "aspect_ratio": "16:9",
    }


def _build_status_alert_configs(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> list[dict[str, Any]]:
    """Build reactive P0/P1 problem alert configs embedded inside the status card."""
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
            alerts.append(alert)
    if (lung_sub := entry.runtime_data.coordinator.lung_room_subentry) is not None and (
        room_mold_eid := _lookup_entity_id(
            entity_reg,
            entry.entry_id,
            "lung_room_mold_risk",
            subentry_id=lung_sub.subentry_id,
        )
    ) is not None:
        alerts.append(
            {
                "entity": room_mold_eid,
                "kind": "lung_room_mold_risk",
                "severity": "error",
                "detail_attribute": "detail",
                "navigation_path": LUNG_ROOMS_VIEW_PATH,
            }
        )
    for irr_sub in entry.runtime_data.coordinator.irrigation_zone_subentries:
        sid = irr_sub.subentry_id
        if (
            lock_eid := _lookup_entity_id(
                entity_reg, entry.entry_id, "irrigation_lockout", subentry_id=sid
            )
        ) is not None:
            zone_label = str(irr_sub.data.get(CONF_ZONE_NAME, irr_sub.title)).strip()
            lock_alert: dict[str, Any] = {
                "entity": lock_eid,
                "kind": "irrigation_lockout",
                "severity": "error",
            }
            if zone_label:
                lock_alert["context"] = zone_label
            alerts.append(lock_alert)
    return alerts


def _build_status_tiles(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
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
    if alerts := _build_status_alert_configs(entity_reg, entry):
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
