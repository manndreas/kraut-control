"""Top-level Settings Hub catalog assembly for ``kraut_control/settings_catalog``."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from datetime import datetime, time
from typing import Any, Final

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ....const import (
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_NAME,
    CONF_SHOW_FIELD_GUIDE,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
)
from ....engine import ActuatorRole
from ....i18n import format_number, t_or, t_section
from ....identifiers import entity_unique_id, entry_display_name
from ....lung_room_siblings import lung_room_key
from ....models import KrautControlConfigEntry
from ....settings_catalog import (
    GLOBAL_GROUP_SPEC,
    INTEGRATION_SETTINGS_URL,
    VALID_GROUP_KEYS,
)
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
    build_option_control,
    finalize_group,
    fmt_bool,
    make_row,
)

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


def _active_limit_hints(
    entry: KrautControlConfigEntry,
    lang: str,
    hub: Mapping[str, Any],
) -> dict[str, tuple[str, SettingsHintTone]]:
    """Map active relevant engine limits to their governing Settings Hub row keys."""
    coord = entry.runtime_data.coordinator
    data = coord.data
    if data is None:
        return {}

    hints_map: Mapping[str, str] = hub["hints"]
    out: dict[str, tuple[str, SettingsHintTone]] = {}

    def _record(row_key: str, applied: float, target: float, safety_capped: bool) -> None:
        tmpl = hints_map["limit_safety_purge"] if safety_capped else hints_map["limit_active"]
        text = tmpl.format(
            applied=format_number(round(applied), lang, decimals=0),
            target=format_number(round(target), lang, decimals=0),
        )
        out[row_key] = (text, "warn")

    for lim in data.result.limited_actuators:
        if not lim.relevant:
            continue
        if (key := resolve_limit_setting_key(lim.role, lim)) is not None:
            _record(key, lim.applied_pct, lim.unconstrained_pct, lim.safety_purge_capped)

    if data.room_arbitration is not None:
        for cmd in data.room_arbitration.commands:
            if cmd.role is not ActuatorRole.ROOM_VENTILATION or cmd.limit is None:
                continue
            lim_info = cmd.limit
            if (row_k := resolve_limit_setting_key(cmd.role, lim_info)) is not None:
                _record(
                    row_k,
                    lim_info.applied_pct,
                    lim_info.unconstrained_pct,
                    lim_info.safety_purge_capped,
                )

    return out


def _build_global_group(
    loaded: list[KrautControlConfigEntry],
    *,
    lang: str,
    hub: Mapping[str, Any],
    en_hub: Mapping[str, Any],
    shared_room_tents: dict[str, list[str]],
) -> SettingsGroupPayload:
    rows: list[SettingsRowItem] = []
    total = len(loaded)
    vals: Mapping[str, str] = hub["values"]

    for opt_key, row_key, default_val in (
        (
            CONF_REGISTER_SIDEBAR_DASHBOARD,
            "register_sidebar_dashboard",
            DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
        ),
        (CONF_SHOW_FIELD_GUIDE, "show_field_guide", DEFAULT_SHOW_FIELD_GUIDE),
    ):
        enabled_count = sum(1 for e in loaded if bool(e.options.get(opt_key, default_val)))
        if total == 1:
            is_on = enabled_count == 1
            val_display = fmt_bool(is_on, hub)
            is_mod = is_on != default_val
            hint = None
        elif enabled_count == total:
            is_on = True
            val_display = fmt_bool(True, hub)
            is_mod = not default_val
            hint = None
        elif enabled_count == 0:
            is_on = False
            val_display = fmt_bool(False, hub)
            is_mod = default_val
            hint = None
        else:
            is_on = enabled_count > 0
            val_display = vals["mixed_ratio"].format(enabled=enabled_count, total=total)
            is_mod = True
            hint = str(hub["hints"]["global_mixed"])
        rows.append(
            make_row(
                None,
                hub=hub,
                en_hub=en_hub,
                key=row_key,
                value_display=val_display,
                default_display=fmt_bool(default_val, hub),
                is_modified=is_mod,
                effective_hint=hint,
                effective_tone="info" if hint else None,
                option_control=build_option_control(row_key, is_on, hub=hub),
            )
        )

    room_summaries: list[str] = []
    any_shared = False
    for room_key, tent_names in shared_room_tents.items():
        room_title = room_key
        for entry in loaded:
            if (lsub := entry.runtime_data.coordinator.lung_room_subentry) is not None:
                if (entry.runtime_data.coordinator.room_key or lung_room_key(lsub)) == room_key:
                    room_title = str(lsub.data.get(CONF_ROOM_NAME, lsub.title))
                    break
        if len(tent_names) >= 2:
            any_shared = True
        room_summaries.append(f"{room_title} ({', '.join(tent_names)})")

    rows.append(
        make_row(
            None,
            hub=hub,
            en_hub=en_hub,
            key="shared_lung_rooms",
            value_display="; ".join(room_summaries) if room_summaries else vals["none_configured"],
            is_modified=bool(room_summaries),
            effective_hint=str(hub["hints"]["shared_lung_rooms_active"]) if any_shared else None,
            effective_tone="info" if any_shared else None,
        )
    )

    lang_name = t_or(lang, "format.language_name_native", lang.upper())
    rows.append(
        make_row(
            None,
            hub=hub,
            en_hub=en_hub,
            key="ui_language",
            value_display=lang_name,
            is_modified=False,
        )
    )
    return finalize_group(GLOBAL_GROUP_SPEC, hub=hub, configured=True, rows=rows)


def _build_growbox_payload(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    lang: str,
    hub: Mapping[str, Any],
    en_hub: Mapping[str, Any],
    shared_room_tents: dict[str, list[str]],
    now_utc: datetime,
    local_now: time,
    group_filter: str | None,
    view_path: str | None,
    devices_path: str | None,
    journal_path: str | None,
) -> SettingsGrowboxPayload:
    coord = entry.runtime_data.coordinator
    reg_by_uid = {
        item.unique_id: item
        for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    }
    ctx = EntryHubCtx(
        hass=hass,
        entity_reg=entity_reg,
        lang=lang,
        hub=hub,
        en_hub=en_hub,
        entry=entry,
        reg_by_uid=reg_by_uid,
        active_limits=_active_limit_hints(entry, lang, hub),
        shared_room_tents=shared_room_tents,
        now_utc=now_utc,
        local_now=local_now,
    )
    groups: list[SettingsGroupPayload] = []
    for g_key, builder in _GROUP_BUILDERS:
        if group_filter is not None and g_key != group_filter:
            continue
        groups.append(builder(ctx))

    phase = coord.stored_state.active_phase.value
    op_mode = coord.stored_state.operating_mode.value
    op_labels: Mapping[str, str] = hub["enums"]["operating_mode"]
    status_reg = reg_by_uid.get(entity_unique_id(entry.entry_id, "status"))
    active_shift = _serialize_lights_on_shift(
        coord.resolve_effective_photoperiod(now_utc, fresh_config=True).active_shift
    )

    return {
        "entry_id": entry.entry_id,
        "name": entry_display_name(entry),
        "phase": phase,
        "phase_label": t_or(lang, f"phases.{phase}", phase),
        "operating_mode": op_mode,
        "operating_mode_label": op_labels.get(op_mode, op_mode),
        "status_entity_id": status_reg.entity_id if status_reg is not None else None,
        "active_lights_on_shift": active_shift,
        "view_path": view_path,
        "devices_path": devices_path,
        "journal_path": journal_path,
        "modified_count": sum(g["modified_count"] for g in groups),
        "groups": groups,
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
    hub = t_section(resolved_lang, "settings_hub")
    en_hub = t_section("en", "settings_hub")
    dash_labels = t_section(resolved_lang, "dashboard")

    raw_scope = (scope or "all").strip().lower().replace("-", "_")
    if raw_scope not in ("all", "global", "growbox") and raw_scope not in VALID_GROUP_KEYS:
        raw_scope = "all"

    loaded = _loaded_entries(hass)
    if not loaded:
        return {
            "found": False,
            "language": resolved_lang,
            "scope": raw_scope,
            "integration_url": INTEGRATION_SETTINGS_URL,
            "growboxes": [],
            "empty_message": dash_labels["empty_plain"],
        }

    selected_entry: KrautControlConfigEntry | None = None
    if growbox and growbox.strip():
        selected_entry = _resolve_entry_in_list(loaded, growbox=growbox)
        if selected_entry is None:
            return {
                "found": False,
                "language": resolved_lang,
                "scope": raw_scope,
                "integration_url": INTEGRATION_SETTINGS_URL,
                "growboxes": [],
                "empty_message": _not_found_empty_message(growbox, dash_labels),
            }

    shared_room_tents: dict[str, list[str]] = {}
    for entry in loaded:
        if (lsub := entry.runtime_data.coordinator.lung_room_subentry) is not None:
            r_key = entry.runtime_data.coordinator.room_key or lung_room_key(lsub)
            shared_room_tents.setdefault(r_key, []).append(entry_display_name(entry))

    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    local_now = dt_util.as_local(now_utc).time()

    global_group: SettingsGroupPayload | None = None
    if raw_scope in ("all", "global"):
        global_group = _build_global_group(
            loaded,
            lang=resolved_lang,
            hub=hub,
            en_hub=en_hub,
            shared_room_tents=shared_room_tents,
        )

    target_entries: list[KrautControlConfigEntry]
    if raw_scope == "global":
        target_entries = []
    elif selected_entry is not None:
        target_entries = [selected_entry]
    elif raw_scope == "growbox":
        target_entries = [loaded[0]]
    else:
        target_entries = list(loaded)

    sidebar_enabled, _show_guide_tab, entry_paths = _resolve_entry_dashboard_paths(loaded)
    has_lung_rooms = bool(shared_room_tents)
    lung_rooms_path = (
        _resolve_dashboard_nav_path(
            LUNG_ROOMS_VIEW_PATH, standalone=True, sidebar_enabled=sidebar_enabled
        )
        if has_lung_rooms
        else None
    )
    settings_path = _resolve_dashboard_nav_path(
        SETTINGS_VIEW_PATH, standalone=True, sidebar_enabled=sidebar_enabled
    )

    group_filter = raw_scope if raw_scope in VALID_GROUP_KEYS else None
    growboxes: list[SettingsGrowboxPayload] = []
    for entry in target_entries:
        raw_view = entry_paths[entry.entry_id]
        raw_journal, raw_devices = _subview_paths_for(raw_view)
        growboxes.append(
            _build_growbox_payload(
                hass,
                entity_reg,
                entry,
                lang=resolved_lang,
                hub=hub,
                en_hub=en_hub,
                shared_room_tents=shared_room_tents,
                now_utc=now_utc,
                local_now=local_now,
                group_filter=group_filter,
                view_path=_resolve_dashboard_nav_path(
                    raw_view, standalone=True, sidebar_enabled=sidebar_enabled
                ),
                devices_path=_resolve_dashboard_nav_path(
                    raw_devices, standalone=True, sidebar_enabled=sidebar_enabled
                ),
                journal_path=_resolve_dashboard_nav_path(
                    raw_journal, standalone=True, sidebar_enabled=sidebar_enabled
                ),
            )
        )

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
