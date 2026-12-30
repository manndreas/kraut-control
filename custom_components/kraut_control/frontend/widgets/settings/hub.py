"""Top-level Settings Hub catalog assembly for ``kraut_control/settings_catalog``."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, time
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ....adapters.discovery import resolve_tent_bindings
from ....coercion import ensure_utc, is_finite_number, opt_str
from ....const import (
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_NAME,
    CONF_SHOW_FIELD_GUIDE,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
)
from ....engine import ActuatorRole, LimitInfo
from ....engine.models import LimitedActuatorSummary
from ....i18n import format_number, t_or, t_section
from ....identifiers import entity_unique_id, entry_display_name
from ....lung_room_siblings import lung_room_key
from ....models import KrautControlConfigEntry
from ....settings_catalog import (
    GLOBAL_GROUP_SPEC,
    INTEGRATION_SETTINGS_URL,
    VALID_GROUP_KEYS,
)
from ...calibration_sensors import build_calibration_sensor_infos
from ...const import LUNG_ROOMS_VIEW_PATH, SETTINGS_VIEW_PATH
from ...dashboard.common import (
    _resolve_dashboard_nav_path,
    _resolve_entry_dashboard_paths,
    _subview_paths_for,
)
from ...schemas import (
    SettingsCatalogPayload,
    SettingsGroupPayload,
    SettingsGrowboxPayload,
    SettingsHintTone,
    SettingsRowItem,
)
from ..common import (
    _loaded_entries,
    _not_found_empty_message,
    _resolve_entry_in_list,
    resolve_limit_setting_key,
    resolve_widget_language,
)
from ..light_cycle import _serialize_lights_on_shift
from .groups_hardware import (
    build_appliances_group,
    build_auxiliary_safety_group,
    build_camera_export_group,
    build_circulation_group,
    build_climate_vpd_group,
    build_exhaust_group,
    build_light_group,
    build_quiet_hours_group,
    build_sensors_group,
)
from .groups_subentries import (
    build_curing_group,
    build_device_wiring_group,
    build_irrigation_group,
    build_lung_room_group,
)
from .rows_live import (
    EntryHubCtx,
    SettingsHubLocale,
    build_option_control,
    finalize_group,
    fmt_bool,
    make_row,
)
from .wiring import build_hardware_wiring_summary

__all__ = ["build_settings_catalog_response"]

_VALID_TOP_SCOPES: Final[frozenset[str]] = frozenset({"all", "global", "growbox"})

_GLOBAL_TOGGLE_SPECS: Final[tuple[tuple[str, str, bool], ...]] = (
    (
        CONF_REGISTER_SIDEBAR_DASHBOARD,
        "register_sidebar_dashboard",
        DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    ),
    (CONF_SHOW_FIELD_GUIDE, "show_field_guide", DEFAULT_SHOW_FIELD_GUIDE),
)

# Canonical topic-group order matching ``GROWBOX_GROUP_SPECS``.
_GROUP_BUILDERS: Final[tuple[tuple[str, Callable[[EntryHubCtx], SettingsGroupPayload]], ...]] = (
    ("sensors_placement", build_sensors_group),
    ("light_photoperiod", build_light_group),
    ("exhaust", build_exhaust_group),
    ("circulation", build_circulation_group),
    ("climate_vpd", build_climate_vpd_group),
    ("appliances", build_appliances_group),
    ("quiet_hours", build_quiet_hours_group),
    ("lung_room", build_lung_room_group),
    ("irrigation", build_irrigation_group),
    ("curing", build_curing_group),
    ("device_wiring", build_device_wiring_group),
    ("auxiliary_safety", build_auxiliary_safety_group),
    ("camera_export", build_camera_export_group),
)


@dataclass(frozen=True, slots=True)
class _HubLocale:
    """Resolved immutable i18n sections shared across one Settings Hub response build."""

    lang: str
    hub: SettingsHubLocale
    en_hub: SettingsHubLocale
    values: Mapping[str, str]
    hints: Mapping[str, str]
    operating_modes: Mapping[str, str]


def _load_hub_locale(lang: str) -> _HubLocale:
    """Load read-only Settings Hub locale mappings for ``lang`` once per request."""
    return _HubLocale(
        lang=lang,
        hub=t_section(lang, "settings_hub"),
        en_hub=t_section("en", "settings_hub"),
        values=t_section(lang, "settings_hub.values"),
        hints=t_section(lang, "settings_hub.hints"),
        operating_modes=t_section(lang, "settings_hub.enums.operating_mode"),
    )


def _normalize_scope(scope: str | None) -> str:
    """Normalize the requested catalog scope, defaulting unknown/blank values to ``"all"``."""
    cleaned = opt_str(scope)
    if cleaned is None:
        return "all"
    normalized = cleaned.lower().replace("-", "_")
    if normalized in _VALID_TOP_SCOPES or normalized in VALID_GROUP_KEYS:
        return normalized
    return "all"


def _read_bool_option(options: Mapping[str, object], key: str, default: bool) -> bool:
    """Read a boolean option strictly, falling back to ``default`` on non-bool values."""
    raw = options.get(key)
    return raw if isinstance(raw, bool) else default


def _format_limit_hint(
    applied: float,
    target: float,
    *,
    safety_capped: bool,
    lang: str,
    hints: Mapping[str, str],
) -> tuple[str, SettingsHintTone] | None:
    """Format a localized warn hint for a finite active actuator limit."""
    if not (is_finite_number(applied) and is_finite_number(target)):
        return None
    tmpl = hints["limit_safety_purge"] if safety_capped is True else hints["limit_active"]
    text = tmpl.format(
        applied=format_number(round(applied), lang, decimals=0),
        target=format_number(round(target), lang, decimals=0),
    )
    return (text, "warn")


def _record_limit_hint(
    out: dict[str, tuple[str, SettingsHintTone]],
    role: ActuatorRole,
    limit: LimitInfo | LimitedActuatorSummary,
    locale: _HubLocale,
) -> None:
    """Resolve and record one active engine limit hint when mapped and finite."""
    row_key = resolve_limit_setting_key(role, limit)
    if row_key is None:
        return
    hint = _format_limit_hint(
        limit.applied_pct,
        limit.unconstrained_pct,
        safety_capped=limit.safety_purge_capped,
        lang=locale.lang,
        hints=locale.hints,
    )
    if hint is not None:
        out[row_key] = hint


def _active_limit_hints(
    entry: KrautControlConfigEntry,
    locale: _HubLocale,
) -> dict[str, tuple[str, SettingsHintTone]]:
    """Map active relevant engine limits to their governing Settings Hub row keys."""
    data = entry.runtime_data.coordinator.data
    if data is None:
        return {}

    out: dict[str, tuple[str, SettingsHintTone]] = {}
    for lim in data.result.limited_actuators:
        if lim.relevant is True:
            _record_limit_hint(out, lim.role, lim, locale)

    room_commands = data.room_arbitration.commands if data.room_arbitration is not None else ()
    for cmd in room_commands:
        if cmd.role is ActuatorRole.ROOM_VENTILATION and cmd.limit is not None:
            _record_limit_hint(out, cmd.role, cmd.limit, locale)

    return out


def _collect_shared_rooms(
    loaded: Sequence[KrautControlConfigEntry],
) -> tuple[dict[str, list[str]], dict[str, str]]:
    """Group loaded growbox display names and room titles by normalized Lung-Room key."""
    room_tents: dict[str, list[str]] = {}
    room_titles: dict[str, str] = {}
    for entry in loaded:
        coord = entry.runtime_data.coordinator
        lsub = coord.lung_room_subentry
        if lsub is None:
            continue
        r_key = opt_str(coord.room_key) or lung_room_key(lsub)
        room_tents.setdefault(r_key, []).append(entry_display_name(entry))
        title = opt_str(lsub.data.get(CONF_ROOM_NAME)) or opt_str(lsub.title)
        if r_key not in room_titles and title is not None:
            room_titles[r_key] = title
    return room_tents, room_titles


def _build_global_toggle_row(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    opt_key: str,
    row_key: str,
    default_val: bool,
    locale: _HubLocale,
) -> SettingsRowItem:
    """Build one global boolean toggle row aggregated across all loaded growboxes."""
    total = len(loaded)
    enabled_count = sum(
        1 for entry in loaded if _read_bool_option(entry.options, opt_key, default_val)
    )
    if enabled_count in (0, total):
        is_on = enabled_count > 0 if total > 0 else default_val
        val_display = fmt_bool(is_on, locale.hub)
        is_mod = is_on is not default_val
        hint: str | None = None
    else:
        is_on = True
        val_display = locale.values["mixed_ratio"].format(enabled=enabled_count, total=total)
        is_mod = True
        hint = locale.hints["global_mixed"]
    return make_row(
        None,
        hub=locale.hub,
        en_hub=locale.en_hub,
        key=row_key,
        value_display=val_display,
        default_display=fmt_bool(default_val, locale.hub),
        is_modified=is_mod,
        effective_hint=hint,
        effective_tone="info" if hint is not None else None,
        option_control=build_option_control(row_key, is_on, hub=locale.hub),
    )


def _build_global_group(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    locale: _HubLocale,
    shared_room_tents: Mapping[str, list[str]],
    shared_room_titles: Mapping[str, str],
) -> SettingsGroupPayload:
    """Build the cross-growbox Global topic group."""
    rows: list[SettingsRowItem] = [
        _build_global_toggle_row(
            loaded,
            opt_key=opt_key,
            row_key=row_key,
            default_val=default_val,
            locale=locale,
        )
        for opt_key, row_key, default_val in _GLOBAL_TOGGLE_SPECS
    ]

    room_summaries = [
        f"{shared_room_titles.get(room_key, room_key)} ({', '.join(tent_names)})"
        for room_key, tent_names in shared_room_tents.items()
    ]
    any_shared = any(len(tent_names) >= 2 for tent_names in shared_room_tents.values())

    rows.append(
        make_row(
            None,
            hub=locale.hub,
            en_hub=locale.en_hub,
            key="shared_lung_rooms",
            value_display=(
                "; ".join(room_summaries) if room_summaries else locale.values["none_configured"]
            ),
            is_modified=bool(room_summaries),
            effective_hint=locale.hints["shared_lung_rooms_active"] if any_shared else None,
            effective_tone="info" if any_shared else None,
        )
    )

    lang_name = t_or(locale.lang, "format.language_name_native", locale.lang.upper())
    rows.append(
        make_row(
            None,
            hub=locale.hub,
            en_hub=locale.en_hub,
            key="ui_language",
            value_display=lang_name,
            is_modified=False,
        )
    )
    return finalize_group(GLOBAL_GROUP_SPEC, hub=locale.hub, configured=True, rows=rows)


def _resolve_nav_path(raw_path: str | None, *, sidebar_enabled: bool) -> str | None:
    """Resolve a standalone dashboard view slug to an absolute path or ``None``."""
    cleaned = opt_str(raw_path)
    if cleaned is None:
        return None
    return _resolve_dashboard_nav_path(
        cleaned,
        standalone=True,
        sidebar_enabled=sidebar_enabled,
    )


def _resolve_entry_nav_paths(
    entry_paths: Mapping[str, str],
    entry_id: str,
    *,
    sidebar_enabled: bool,
) -> tuple[str | None, str | None, str | None]:
    """Resolve ``(view_path, devices_path, journal_path)`` for one growbox entry."""
    raw_view = opt_str(entry_paths.get(entry_id))
    if raw_view is None:
        return None, None, None
    raw_journal, raw_devices = _subview_paths_for(raw_view)
    return (
        _resolve_nav_path(raw_view, sidebar_enabled=sidebar_enabled),
        _resolve_nav_path(raw_devices, sidebar_enabled=sidebar_enabled),
        _resolve_nav_path(raw_journal, sidebar_enabled=sidebar_enabled),
    )


def _resolve_target_entries(
    loaded: Sequence[KrautControlConfigEntry],
    *,
    raw_scope: str,
    selected_entry: KrautControlConfigEntry | None,
) -> list[KrautControlConfigEntry]:
    """Select growbox entries to include for the normalized ``raw_scope`` and optional filter."""
    if raw_scope == "global":
        return []
    if selected_entry is not None:
        return [selected_entry]
    if raw_scope == "growbox":
        return [loaded[0]]
    return list(loaded)


def _empty_catalog_response(
    *,
    resolved_lang: str,
    raw_scope: str,
    growbox: str | None,
) -> SettingsCatalogPayload:
    """Build a typed ``found=False`` catalog response with localized empty/not-found banner."""
    dash_labels: Mapping[str, str] = t_section(resolved_lang, "dashboard")
    return {
        "found": False,
        "language": resolved_lang,
        "scope": raw_scope,
        "integration_url": INTEGRATION_SETTINGS_URL,
        "growboxes": [],
        "empty_message": _not_found_empty_message(growbox, dash_labels),
    }


def _build_growbox_payload(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    locale: _HubLocale,
    shared_room_tents: dict[str, list[str]],
    now_utc: datetime,
    local_now: time,
    group_filter: str | None,
    nav_paths: tuple[str | None, str | None, str | None],
) -> SettingsGrowboxPayload:
    """Build all topic groups and metadata for one loaded growbox entry."""
    coord = entry.runtime_data.coordinator
    # Keep disabled config entities in reg_by_uid so live rows report disabled_in_registry.
    reg_by_uid = {
        item.unique_id: item
        for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    }
    bindings_resolution = resolve_tent_bindings(
        hass,
        data=entry.data,
        options=entry.options,
        subentries=entry.subentries.values(),
    )
    ctx = EntryHubCtx(
        hass=hass,
        entity_reg=entity_reg,
        lang=locale.lang,
        hub=locale.hub,
        en_hub=locale.en_hub,
        entry=entry,
        reg_by_uid=reg_by_uid,
        active_limits=_active_limit_hints(entry, locale),
        shared_room_tents=shared_room_tents,
        now_utc=now_utc,
        local_now=local_now,
        bindings_resolution=bindings_resolution,
    )
    groups = [
        builder(ctx)
        for g_key, builder in _GROUP_BUILDERS
        if group_filter is None or g_key == group_filter
    ]

    phase = coord.stored_state.active_phase.value
    op_mode = coord.stored_state.operating_mode.value
    status_reg = reg_by_uid.get(entity_unique_id(entry.entry_id, "status"))
    # Omit disabled status entities so the card never targets a disabled sensor for actions.
    status_eid = (
        opt_str(status_reg.entity_id)
        if status_reg is not None and status_reg.disabled_by is None
        else None
    )
    active_shift = _serialize_lights_on_shift(
        coord.resolve_effective_photoperiod(now_utc, fresh_config=True).active_shift
    )
    view_path, devices_path, journal_path = nav_paths
    sensor_calibrations = build_calibration_sensor_infos(
        hass,
        entry,
        now_utc=now_utc,
        lang=locale.lang,
        shared_room_tents=shared_room_tents,
    )
    active_cal_count = sum(
        1 for item in sensor_calibrations if item["offset"] is not None and item["offset"] != 0.0
    )

    return {
        "entry_id": entry.entry_id,
        "name": entry_display_name(entry),
        "phase": phase,
        "phase_label": t_or(locale.lang, f"phases.{phase}", phase),
        "operating_mode": op_mode,
        "operating_mode_label": locale.operating_modes.get(op_mode, op_mode),
        "status_entity_id": status_eid,
        "active_lights_on_shift": active_shift,
        "view_path": view_path,
        "devices_path": devices_path,
        "journal_path": journal_path,
        "modified_count": sum(g["modified_count"] for g in groups) + active_cal_count,
        "groups": groups,
        "hardware_wiring": build_hardware_wiring_summary(ctx),
        "sensor_calibrations": sensor_calibrations,
    }


def build_settings_catalog_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    scope: str | None = None,
) -> SettingsCatalogPayload:
    """Build the admin-only Settings Hub catalog payload across global & growbox tiers."""
    resolved_lang = resolve_widget_language(hass, language)
    raw_scope = _normalize_scope(scope)
    clean_growbox = opt_str(growbox)

    loaded = _loaded_entries(hass)
    if not loaded:
        return _empty_catalog_response(
            resolved_lang=resolved_lang,
            raw_scope=raw_scope,
            growbox=clean_growbox,
        )

    selected_entry: KrautControlConfigEntry | None = None
    if clean_growbox is not None:
        selected_entry = _resolve_entry_in_list(loaded, growbox=clean_growbox)
        if selected_entry is None:
            return _empty_catalog_response(
                resolved_lang=resolved_lang,
                raw_scope=raw_scope,
                growbox=clean_growbox,
            )

    locale = _load_hub_locale(resolved_lang)
    shared_room_tents, shared_room_titles = _collect_shared_rooms(loaded)
    entity_reg = er.async_get(hass)
    now_utc = ensure_utc(dt_util.utcnow())
    local_now = dt_util.as_local(now_utc).time()

    global_group = (
        _build_global_group(
            loaded,
            locale=locale,
            shared_room_tents=shared_room_tents,
            shared_room_titles=shared_room_titles,
        )
        if raw_scope in ("all", "global")
        else None
    )

    target_entries = _resolve_target_entries(
        loaded,
        raw_scope=raw_scope,
        selected_entry=selected_entry,
    )
    sidebar_enabled, _show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(loaded)
    lung_rooms_path = _resolve_nav_path(
        LUNG_ROOMS_VIEW_PATH if shared_room_tents else None,
        sidebar_enabled=sidebar_enabled,
    )
    settings_path = _resolve_nav_path(
        SETTINGS_VIEW_PATH,
        sidebar_enabled=sidebar_enabled,
    )

    group_filter = raw_scope if raw_scope in VALID_GROUP_KEYS else None
    growboxes = [
        _build_growbox_payload(
            hass,
            entity_reg,
            entry,
            locale=locale,
            shared_room_tents=shared_room_tents,
            now_utc=now_utc,
            local_now=local_now,
            group_filter=group_filter,
            nav_paths=_resolve_entry_nav_paths(
                entry_paths,
                entry.entry_id,
                sidebar_enabled=sidebar_enabled,
            ),
        )
        for entry in target_entries
    ]

    return {
        "found": True,
        "language": resolved_lang,
        "scope": raw_scope,
        "integration_url": INTEGRATION_SETTINGS_URL,
        "lung_rooms_path": lung_rooms_path,
        "settings_path": settings_path,
        "global_group": global_group,
        "growboxes": growboxes,
        "server_now_utc": now_utc.isoformat(),
    }
