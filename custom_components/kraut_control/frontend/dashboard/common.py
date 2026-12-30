"""Shared tile primitives, entity-registry cache, and path helpers for Lovelace dashboards."""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from types import MappingProxyType
from typing import Any, Final

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from ...cameras import primary_camera_entity_id
from ...coercion import is_strict_int, opt_str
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
from ...models import KrautControlConfigEntry, KrautControlRuntimeData
from ..const import (
    DASHBOARD_URL_PATH,
    FIELD_GUIDE_VIEW_PATH,
    LUNG_ROOMS_VIEW_PATH,
    SETTINGS_VIEW_PATH,
)
from ..schemas import (
    OverviewAlertKind,
    OverviewAlertSeverity,
    StatusAlertConfigPayload,
)

OVERVIEW_VIEW_PATH: Final = "overview"
_FALLBACK_VIEW_SLUG: Final = "growbox"
_ENTRY_ID_SUFFIX_LEN: Final = 6
# 95% wear threshold matches the engine's action-hint-to-alert handoff before the 100% error tier.
_CARBON_FILTER_WARNING_RATIO: Final = 0.95

_NUMERIC_INPUT_FEATURE: Final[tuple[Mapping[str, str], ...]] = (
    MappingProxyType({"type": "numeric-input", "style": "buttons"}),
)
# 7 rows (440 px) cleanly fits 5 full 2-line logbook entries without clipping row 6 mid-sentence.
_LOGBOOK_ROWS: Final = 7
_LUNG_ROOM_LOGBOOK_ROWS: Final = 5

_CORE_STATUS_ALERTS: Final[
    tuple[tuple[OverviewAlertKind, OverviewAlertSeverity, str | None], ...]
] = (
    ("fire_shutdown", "error", None),
    ("dark_period_light_leak", "error", None),
    ("device_fault", "error", "fault_summary"),
    ("sensor_degraded", "warning", None),
    ("condensation_risk", "error", "detail"),
)
_DEVICE_NAV_ALERT_KINDS: Final[frozenset[OverviewAlertKind]] = frozenset(
    {"device_fault", "sensor_degraded"}
)
_STATUS_OPTIONAL_ENTITIES: Final[tuple[tuple[str, str], ...]] = (
    ("resume_autopilot", "resume_entity"),
    ("maintenance_pause_ends_at", "maintenance_pause_ends_entity"),
    ("manual_hold_ends_at", "manual_hold_ends_entity"),
)

_ENTITY_REG_CACHE: Final[ContextVar[dict[tuple[int, str], dict[str, er.RegistryEntry]] | None]] = (
    ContextVar("kraut_control_dashboard_er_cache", default=None)
)


def _language_for_hass(hass: HomeAssistant) -> str:
    """Resolve Home Assistant's configured language tag into a supported KrautControl locale."""
    hass_lang = opt_str(getattr(getattr(hass, "config", None), "language", None))
    return normalize_language(hass_lang)


def _loaded_entries(hass: HomeAssistant) -> list[KrautControlConfigEntry]:
    """Return active, non-disabled, non-unloading loaded KrautControl config entries."""
    loaded: list[KrautControlConfigEntry] = []
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED or entry.disabled_by is not None:
            continue
        # Exclude entries with missing/foreign runtime_data or teardown in progress.
        runtime: object = getattr(entry, "runtime_data", None)
        if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
            continue
        loaded.append(entry)
    return loaded


def _meaningful_slug(text: str) -> str | None:
    """Return HA ``slugify(text)`` or ``None`` when HA fell back to its ``"unknown"`` sentinel."""
    normalized = slugify(text)
    # HA slugify() returns "unknown" for punctuation/emoji-only text; probe with a suffix so a
    # real tent named "Unknown" matches while "!!!" never hijacks "Unknown" or "🌱".
    if not normalized or (normalized == "unknown" and slugify(f"{text}_x") == "x"):
        return None
    return normalized


def _lookup_registry_entry(
    entity_reg: er.EntityRegistry,
    entity_id: str,
) -> er.RegistryEntry | None:
    """Look up an entity registry entry, falling back to lowercase for HA entity IDs."""
    ent = entity_reg.async_get(entity_id)
    if ent is None and (lowered := entity_id.lower()) != entity_id:
        ent = entity_reg.async_get(lowered)
    return ent


def _resolve_entry_by_entity_id(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    entity_id: str | None,
    entity_reg: er.EntityRegistry | None,
) -> KrautControlConfigEntry | None:
    """Resolve a loaded growbox entry from an entity ID via the HA entity registry."""
    clean_eid = opt_str(entity_id)
    if clean_eid is None or entity_reg is None:
        return None
    ent_entry = _lookup_registry_entry(entity_reg, clean_eid)
    if ent_entry is None:
        return None
    return next(
        (item for item in loaded if item.entry_id == ent_entry.config_entry_id),
        None,
    )


def _match_entry_by_growbox(
    loaded: Sequence[KrautControlConfigEntry],
    needle: str,
) -> KrautControlConfigEntry | None:
    """Match a growbox entry by exact ``entry_id``, case-insensitive name, then slug."""
    # Strict precedence prevents similar names (e.g. "Tent-1" vs "Tent 1") from hijacking cards.
    for entry in loaded:
        if entry.entry_id == needle:
            return entry
    needle_fold = needle.casefold()
    for entry in loaded:
        if entry_display_name(entry).casefold() == needle_fold:
            return entry
    needle_slug = _meaningful_slug(needle)
    if needle_slug is not None:
        for entry in loaded:
            if _meaningful_slug(entry_display_name(entry)) == needle_slug:
                return entry
    return None


def _resolve_entry_in_list(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
    entity_reg: er.EntityRegistry | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve one growbox entry from a pre-fetched ``loaded`` sequence."""
    if not loaded:
        return None
    if entry_id is not None:
        # Fail closed on explicit blank entry_id so HTTP views never fall back to loaded[0].
        clean_entry_id = opt_str(entry_id)
        if clean_entry_id is None:
            return None
        return next((item for item in loaded if item.entry_id == clean_entry_id), None)
    if (
        matched := _resolve_entry_by_entity_id(
            loaded,
            entity_id=entity_id,
            entity_reg=entity_reg,
        )
    ) is not None:
        return matched
    if (needle := opt_str(growbox)) is None:
        return loaded[0]
    return _match_entry_by_growbox(loaded, needle)


def _resolve_entry_for_widget(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve one loaded growbox entry by ``entry_id``, ``entity_id``, ``growbox``, or default."""
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    clean_entity_id = opt_str(entity_id)
    entity_reg = er.async_get(hass) if entry_id is None and clean_entity_id is not None else None
    return _resolve_entry_in_list(
        loaded,
        entry_id=entry_id,
        growbox=growbox,
        entity_id=clean_entity_id,
        entity_reg=entity_reg,
    )


def _option_bool(entry: KrautControlConfigEntry, key: str, default: bool) -> bool:
    """Read a strict boolean config-entry option, falling back to ``default`` on invalid types."""
    raw = entry.options.get(key)
    return raw if isinstance(raw, bool) else default


def _build_shared_room_status_eids(
    entity_reg: er.EntityRegistry,
    loaded_entries: Sequence[KrautControlConfigEntry],
) -> dict[str, list[str]]:
    """Group all tents' ``lung_room_status`` entity IDs by normalized room key for logbooks."""
    shared_room_status_eids: dict[str, list[str]] = {}
    for entry in loaded_entries:
        coord = entry.runtime_data.coordinator
        if (lung_sub := coord.lung_room_subentry) is None:
            continue
        room_key = opt_str(coord.room_key) or opt_str(lung_room_key(lung_sub))
        if room_key is None:
            continue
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


def _has_sidebar_dashboard(loaded_entries: Sequence[KrautControlConfigEntry]) -> bool:
    """Return True when at least one loaded growbox enables the built-in sidebar dashboard."""
    return any(
        _option_bool(entry, CONF_REGISTER_SIDEBAR_DASHBOARD, DEFAULT_REGISTER_SIDEBAR_DASHBOARD)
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
    clean_path = view_path.strip().lstrip("/")
    if not clean_path:
        return None
    if not standalone:
        return clean_path
    if not sidebar_enabled:
        return None
    return f"/{DASHBOARD_URL_PATH}/{clean_path}"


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
    loaded_entries: Sequence[KrautControlConfigEntry],
) -> tuple[bool, bool, dict[str, str]]:
    """Return ``(sidebar_enabled, show_guide_tab, entry_paths)`` for loaded growboxes."""
    sidebar_enabled = _has_sidebar_dashboard(loaded_entries)
    has_lung_rooms = any(
        item.runtime_data.coordinator.lung_room_subentry is not None for item in loaded_entries
    )
    show_guide_tab = any(
        _option_bool(item, CONF_SHOW_FIELD_GUIDE, DEFAULT_SHOW_FIELD_GUIDE)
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
    """Return True when ``base`` and its journal/devices subview paths are all unused."""
    journal_p, devices_p = _subview_paths_for(base)
    return base not in used_paths and journal_p not in used_paths and devices_p not in used_paths


def _pick_unique_view_path(base_path: str, entry_id_slug: str, used_paths: set[str]) -> str:
    """Choose a collision-free view slug whose main, journal, and devices paths are unused."""
    candidates = (
        base_path,
        f"{base_path}-{entry_id_slug[-_ENTRY_ID_SUFFIX_LEN:]}",
        f"{base_path}-{entry_id_slug}",
    )
    for candidate in candidates:
        if _paths_available(candidate, used_paths):
            return candidate
    counter = 2
    while True:
        candidate = f"{base_path}-{entry_id_slug}-{counter}"
        if _paths_available(candidate, used_paths):
            return candidate
        counter += 1


def _build_entry_paths(
    loaded_entries: Sequence[KrautControlConfigEntry],
    *,
    has_lung_rooms: bool,
    show_guide_tab: bool,
) -> dict[str, str]:
    """Generate unique Lovelace view path slugs per growbox without colliding with built-in tabs."""
    # Reserve built-in tab slugs and check each tent's main/-journal/-devices triple together
    # so user tent names (e.g. "Overview") never collide with generated Lovelace paths.
    used_paths: set[str] = {SETTINGS_VIEW_PATH}
    if len(loaded_entries) >= 2:
        used_paths.add(OVERVIEW_VIEW_PATH)
    if has_lung_rooms:
        used_paths.add(LUNG_ROOMS_VIEW_PATH)
    if show_guide_tab:
        used_paths.add(FIELD_GUIDE_VIEW_PATH)

    entry_paths: dict[str, str] = {}
    for entry in loaded_entries:
        name = entry_display_name(entry)
        entry_id_slug = (opt_str(entry.entry_id) or _FALLBACK_VIEW_SLUG).lower()
        base_path = _meaningful_slug(name) or entry_id_slug
        view_path = _pick_unique_view_path(base_path, entry_id_slug, used_paths)
        journal_p, devices_p = _subview_paths_for(view_path)
        used_paths.update((view_path, journal_p, devices_p))
        entry_paths[entry.entry_id] = view_path
    return entry_paths


def _fallback_grid_section(markdown: str) -> dict[str, Any]:
    """Build a single-card Lovelace ``grid`` section displaying a Markdown notice."""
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
    """Look up an enabled KrautControl entity registry entry by config entry and key."""
    clean_entry_id = opt_str(entry_id)
    clean_key = opt_str(key)
    if clean_entry_id is None or clean_key is None:
        return None
    clean_sub_id: str | None = None
    if subentry_id is not None:
        clean_sub_id = opt_str(subentry_id)
        if clean_sub_id is None:
            return None
    uid = entity_unique_id(clean_entry_id, clean_key, subentry_id=clean_sub_id)
    # Key by registry instance ID to avoid stale hits; skip disabled entities so users can hide
    # individual dashboard tiles via Home Assistant's entity registry.
    cache = _ENTITY_REG_CACHE.get()
    if cache is not None:
        cache_key = (id(entity_reg), clean_entry_id)
        by_uid = cache.get(cache_key)
        if by_uid is None:
            by_uid = {
                item.unique_id: item
                for item in er.async_entries_for_config_entry(entity_reg, clean_entry_id)
                if item.disabled_by is None
            }
            cache[cache_key] = by_uid
        return by_uid.get(uid)
    for item in er.async_entries_for_config_entry(entity_reg, clean_entry_id):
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
    """Look up an enabled KrautControl entity ID by config entry and key."""
    item = _lookup_entity_entry(entity_reg, entry_id, key, subentry_id=subentry_id)
    return item.entity_id if item is not None else None


def _short_entity_name(
    item: er.RegistryEntry,
    *,
    label_override: str | None = None,
) -> str | None:
    """Return compact tile label: user rename > explicit override > HA ``original_name``."""
    # Honor user renames (item.name) over compact overrides; original_name omits device prefixes.
    return opt_str(item.name) or opt_str(label_override) or opt_str(item.original_name)


def _valid_grid_dimension(value: object) -> int | str | None:
    """Return a valid Lovelace grid dimension (positive int or non-blank str), else ``None``."""
    if is_strict_int(value):
        return value if value > 0 else None
    return opt_str(value)


def _clone_value(value: Any) -> Any:
    """Recursively copy nested mappings and sequences into fresh mutable containers."""
    if isinstance(value, Mapping):
        return {k: _clone_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clone_value(item) for item in value]
    return deepcopy(value)


def _clone_mapping(mapping: Mapping[str, Any]) -> dict[str, Any]:
    """Deep-copy a mapping into a fresh mutable ``dict`` to prevent YAML anchor aliases."""
    return {k: _clone_value(v) for k, v in mapping.items()}


def _set_tile_columns(card: dict[str, Any], columns: int | str) -> None:
    """Assign explicit 12-column grid width while preserving existing valid ``rows``."""
    raw_opts = card.get("grid_options")
    raw_rows = raw_opts.get("rows") if isinstance(raw_opts, Mapping) else None
    rows = _valid_grid_dimension(raw_rows) or "auto"
    valid_cols = _valid_grid_dimension(columns) or "full"
    card["grid_options"] = {"columns": valid_cols, "rows": rows}


def _pack_tile_pair[CardT: dict[str, Any]](cards: list[CardT]) -> list[CardT]:
    """Keep a semantic pair side-by-side (6+6), or full-width when only one side exists."""
    if len(cards) == 2:
        _set_tile_columns(cards[0], 6)
        _set_tile_columns(cards[1], 6)
    elif len(cards) == 1:
        _set_tile_columns(cards[0], "full")
    return cards


def _pack_variable_tiles[CardT: dict[str, Any]](cards: list[CardT]) -> list[CardT]:
    """Pack a variable-length tile list so the trailing row always ends at column offset 0."""
    last_idx = len(cards) - 1
    is_odd = len(cards) % 2 == 1
    for idx, card in enumerate(cards):
        _set_tile_columns(card, "full" if is_odd and idx == last_idx else 6)
    return cards


def _guarded_more_info_action(confirmation_text: str) -> dict[str, Any]:
    """Build a fresh confirmation-guarded ``more-info`` tap action (avoids YAML anchors)."""
    action: dict[str, Any] = {"action": "more-info"}
    if (clean_text := opt_str(confirmation_text)) is not None:
        action["confirmation"] = {"text": clean_text}
    return action


def _apply_tile_interactions(
    card: dict[str, Any],
    *,
    features: Sequence[Mapping[str, Any]] | None,
    visibility: Sequence[Mapping[str, Any]] | None,
    tap_action: Mapping[str, Any] | None,
    icon_tap_action: Mapping[str, Any] | None,
) -> None:
    """Attach deep-copied interactive tile options so YAML export never emits anchors/aliases."""
    if features:
        card["features"] = [_clone_mapping(feature) for feature in features]
    if visibility:
        card["visibility"] = [_clone_mapping(cond) for cond in visibility]
    if tap_action:
        card["tap_action"] = _clone_mapping(tap_action)
    if icon_tap_action:
        card["icon_tap_action"] = _clone_mapping(icon_tap_action)


def _tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    color: str | None = None,
    columns: int | str | None = None,
    features: Sequence[Mapping[str, Any]] | None = None,
    visibility: Sequence[Mapping[str, Any]] | None = None,
    state_content: Sequence[str] | None = None,
    label_override: str | None = None,
    vertical: bool = False,
    tap_action: Mapping[str, Any] | None = None,
    icon_tap_action: Mapping[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Build a single-element tile card list when the target entity exists and is enabled."""
    item = _lookup_entity_entry(entity_reg, entry_id, key, subentry_id=subentry_id)
    if item is None:
        return []
    card: dict[str, Any] = {"type": "tile", "entity": item.entity_id}
    if (short_name := _short_entity_name(item, label_override=label_override)) is not None:
        card["name"] = short_name
    if (clean_color := opt_str(color)) is not None:
        card["color"] = clean_color
    if vertical is True:
        card["vertical"] = True
    if state_content is not None and (
        clean_state := [part for raw in state_content if (part := opt_str(raw)) is not None]
    ):
        card["state_content"] = clean_state
    if (valid_cols := _valid_grid_dimension(columns)) is not None:
        card["grid_options"] = {"columns": valid_cols, "rows": "auto"}
    _apply_tile_interactions(
        card,
        features=features,
        visibility=visibility,
        tap_action=tap_action,
        icon_tap_action=icon_tap_action,
    )
    return [card]


def _button_tile_if_present(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    key: str,
    *,
    subentry_id: str | None = None,
    color: str | None = None,
    columns: int | str | None = None,
    visibility: Sequence[Mapping[str, Any]] | None = None,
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
    clean_confirm = opt_str(confirmation_text)

    def _make_press_action() -> dict[str, Any]:
        action: dict[str, Any] = {
            "action": "perform-action",
            "perform_action": "button.press",
            "target": {"entity_id": card["entity"]},
        }
        if clean_confirm is not None:
            action["confirmation"] = {"text": clean_confirm}
        return action

    # Override default more-info tap behavior; build fresh nested dicts to avoid YAML anchors.
    card["hide_state"] = True
    card["tap_action"] = _make_press_action()
    card["icon_tap_action"] = _make_press_action()
    return [card]


def _heading_badges(
    entity_reg: er.EntityRegistry,
    entry_id: str,
    keys: Sequence[str],
    *,
    subentry_id: str | None = None,
    names: Mapping[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Build Lovelace heading entity badges for each present, enabled KrautControl key."""
    badges: list[dict[str, Any]] = []
    for key in keys:
        eid = _lookup_entity_id(entity_reg, entry_id, key, subentry_id=subentry_id)
        if eid is not None:
            badge: dict[str, Any] = {"type": "entity", "entity": eid}
            if names and (label := opt_str(names.get(key))) is not None:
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
        "growbox": opt_str(name) or entry_display_name(entry),
        "language": normalize_language(language),
        "show_header": show_header is True,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    if (clean_journal_path := opt_str(journal_path)) is not None:
        card["journal_path"] = clean_journal_path
    return card


def _with_alert_context(
    item: StatusAlertConfigPayload,
    label: str | None,
) -> StatusAlertConfigPayload:
    """Attach a non-blank context label (zone/jar name) to a status alert payload."""
    if (clean_label := opt_str(label)) is not None:
        item["context"] = clean_label
    return item


def _append_irrigation_status_alerts(
    alerts: list[StatusAlertConfigPayload],
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> None:
    """Append irrigation lockout, offline leak-sensor, and reservoir drift alert configs."""
    has_leak_sensor = opt_str(entry.options.get(CONF_LEAK_SENSOR)) is not None
    for irr_sub in entry.runtime_data.coordinator.irrigation_zone_subentries:
        sid = irr_sub.subentry_id
        zone_label = opt_str(irr_sub.data.get(CONF_ZONE_NAME)) or opt_str(irr_sub.title)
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


def _append_lung_room_status_alert(
    alerts: list[StatusAlertConfigPayload],
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    standalone: bool,
    sidebar_enabled: bool,
) -> None:
    """Append the shared Lung Room mold-risk alert when a Lung Room subentry is bound."""
    if (lung_sub := entry.runtime_data.coordinator.lung_room_subentry) is None:
        return
    if (
        room_mold_eid := _lookup_entity_id(
            entity_reg,
            entry.entry_id,
            "lung_room_mold_risk",
            subentry_id=lung_sub.subentry_id,
        )
    ) is None:
        return
    room_alert: StatusAlertConfigPayload = {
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


def _append_curing_status_alerts(
    alerts: list[StatusAlertConfigPayload],
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
) -> None:
    """Append per-jar curing burp alerts for configured curing containers."""
    for jar_sub in entry.runtime_data.coordinator.curing_container_subentries:
        if (
            burp_eid := _lookup_entity_id(
                entity_reg,
                entry.entry_id,
                "curing_burp_needed",
                subentry_id=jar_sub.subentry_id,
            )
        ) is None:
            continue
        jar_label = opt_str(jar_sub.data.get(CONF_CONTAINER_NAME)) or opt_str(jar_sub.title)
        alerts.append(
            _with_alert_context(
                {
                    "entity": burp_eid,
                    "kind": "curing_burp_needed",
                    "severity": "warning",
                },
                jar_label,
            )
        )


def _append_carbon_filter_status_alert(
    alerts: list[StatusAlertConfigPayload],
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    journal_path: str | None,
) -> None:
    """Append the carbon-filter wear threshold alert when the wear sensor is enabled."""
    if (
        akf_eid := _lookup_entity_id(entity_reg, entry.entry_id, "carbon_filter_wear_hours")
    ) is None:
        return
    akf_alert: StatusAlertConfigPayload = {
        "entity": akf_eid,
        "kind": "carbon_filter_replace",
        "severity": "warning",
        "above": round(CARBON_FILTER_WEAR_RECOMMENDED_HOURS * _CARBON_FILTER_WARNING_RATIO, 1),
        "error_above": float(CARBON_FILTER_WEAR_RECOMMENDED_HOURS),
    }
    if (clean_journal_path := opt_str(journal_path)) is not None:
        akf_alert["navigation_path"] = clean_journal_path
    alerts.append(akf_alert)


def _build_status_alert_configs(
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    standalone: bool = False,
    sidebar_enabled: bool = True,
    journal_path: str | None = None,
    devices_path: str | None = None,
) -> Sequence[StatusAlertConfigPayload]:
    """Build reactive P0/P1 problem and maintenance alert configs embedded in the status card."""
    # Typed as Sequence until widgets/phase_tip.py drops its cast(list[StatusAlertConfigPayload], ...).
    alerts: list[StatusAlertConfigPayload] = []
    clean_devices_path = opt_str(devices_path)
    for key, severity, detail_attr in _CORE_STATUS_ALERTS:
        if (eid := _lookup_entity_id(entity_reg, entry.entry_id, key)) is None:
            continue
        alert: StatusAlertConfigPayload = {
            "entity": eid,
            "kind": key,
            "severity": severity,
        }
        if detail_attr is not None:
            alert["detail_attribute"] = detail_attr
        if clean_devices_path is not None and key in _DEVICE_NAV_ALERT_KINDS:
            alert["navigation_path"] = clean_devices_path
        alerts.append(alert)
    _append_lung_room_status_alert(
        alerts,
        entity_reg,
        entry,
        standalone=standalone,
        sidebar_enabled=sidebar_enabled,
    )
    _append_irrigation_status_alerts(alerts, entity_reg, entry)
    _append_curing_status_alerts(alerts, entity_reg, entry)
    _append_carbon_filter_status_alert(alerts, entity_reg, entry, journal_path=journal_path)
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
    if show_telemetry is True:
        card["growbox"] = entry_display_name(entry)
        card["show_telemetry"] = True
        for field, raw_path in (
            ("lung_room_path", lung_room_path),
            ("devices_path", devices_path),
            ("journal_path", journal_path),
        ):
            if (clean_path := opt_str(raw_path)) is not None:
                card[field] = clean_path
    if (clean_lang := opt_str(language)) is not None:
        card["language"] = normalize_language(clean_lang)
    card["field_guide_path"] = opt_str(field_guide_path)
    for key, field in _STATUS_OPTIONAL_ENTITIES:
        if (eid := _lookup_entity_id(entity_reg, entry.entry_id, key)) is not None:
            card[field] = eid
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
    card: dict[str, Any] = {"type": "tile", "entity": entity_id.strip()}
    if (clean_color := opt_str(color)) is not None:
        card["color"] = clean_color
    if (valid_cols := _valid_grid_dimension(columns)) is not None:
        card["grid_options"] = {"columns": valid_cols, "rows": "auto"}
    return card
