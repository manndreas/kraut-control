"""Admin-only Settings Hub payload builder for ``kraut_control/settings_catalog`` (#26 Stage 1)."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import time
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...advisors.capabilities import (
    has_dimmable_grow_light,
    has_variable_circulation_fan,
    has_variable_exhaust_fan,
)
from ...cameras import camera_display_label, resolve_configured_cameras
from ...const import (
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_COOLER,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEHUMIDIFIER,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MIN_DIM_PERCENT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_RECIPE_NAME,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_NAME,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_AUTO_EXPORT_ON_FINISH,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_NOMINAL_PPFD_UMOL,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_SHOW_FIELD_GUIDE,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_STANDBY_BASELINE_PRESET,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_VENTILATION_SUMMER_BYPASS,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    IRRIGATION_MODE_INTERVAL,
    OPT_LIGHT_INTENSITY_MODE,
)
from ...coordinator.config import parse_time_value
from ...engine import (
    ActuatorRole,
    FusionStrategy,
    GeneticsType,
    LightIntensityMode,
    SensorPlacement,
    SubstrateType,
    get_substrate_profile,
    is_time_in_window,
)
from ...i18n import format_number, normalize_language, t_or, t_section
from ...identifiers import config_entry_unique_id, entity_unique_id, entry_display_name
from ...models import KrautControlConfigEntry
from ...settings_catalog import (
    GLOBAL_GROUP_SPEC,
    GROWBOX_GROUP_SPECS,
    INTEGRATION_SETTINGS_URL,
    SETTING_DEFINITIONS_BY_KEY,
    VALID_GROUP_KEYS,
    SettingGroupSpec,
    SettingScalarValue,
    normalize_time_str,
)
from ...telemetry import safe_enum, safe_float
from ..schemas import (
    SettingsCatalogPayload,
    SettingsEntityControl,
    SettingsGroupPayload,
    SettingsGrowboxPayload,
    SettingsHintTone,
    SettingsOptionControl,
    SettingsRowItem,
    SettingsSelectOption,
)
from .common import _friendly_name, _loaded_entries, _lookup_entity_id, _resolve_entry_for_widget

if TYPE_CHECKING:
    from ...number import KrautControlNumberDescription
    from ...switch import KrautControlSwitchDescription


@lru_cache(maxsize=1)
def _num_by_key() -> dict[str, KrautControlNumberDescription]:
    # Lazy import breaks coordinator -> frontend -> number -> coordinator cycle.
    from ...number import LUNG_ROOM_NUMBER_DESCRIPTIONS, NUMBER_DESCRIPTIONS

    return {d.key: d for d in (*NUMBER_DESCRIPTIONS, *LUNG_ROOM_NUMBER_DESCRIPTIONS)}


@lru_cache(maxsize=1)
def _switch_by_key() -> dict[str, KrautControlSwitchDescription]:
    # Lazy import breaks coordinator -> frontend -> switch -> coordinator cycle.
    from ...switch import LUNG_ROOM_SWITCH_DESCRIPTIONS, SWITCH_DESCRIPTIONS

    return {d.key: d for d in (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS)}


def _read_entity_id_list(raw: Any) -> list[str]:
    if isinstance(raw, str):
        cleaned = raw.strip()
        return [cleaned] if cleaned else []
    if isinstance(raw, (list, tuple)):
        return [item.strip() for item in raw if isinstance(item, str) and item.strip()]
    return []


_GROUP_SPEC_BY_KEY: Final[dict[str, SettingGroupSpec]] = {
    spec.key: spec for spec in GROWBOX_GROUP_SPECS
}


@dataclass(slots=True)
class _EntryHubCtx:
    hass: HomeAssistant
    entity_reg: er.EntityRegistry
    lang: str
    hub: dict[str, Any]
    en_hub: dict[str, Any]
    entry: KrautControlConfigEntry
    reg_by_uid: dict[str, er.RegistryEntry]
    active_limits: dict[str, tuple[str, SettingsHintTone]]
    shared_room_tents: dict[str, list[str]]
    local_now: time


def _fmt_hhmm_str(raw: Any, default_str: str) -> str:
    parsed = parse_time_value(raw, default_str=default_str)
    return parsed.strftime("%H:%M")


def _fmt_bool(value: bool, hub: Mapping[str, Any]) -> str:
    vals: Mapping[str, str] = hub["values"]
    return vals["on"] if value else vals["off"]


def _fmt_num_unit(value: float, unit: str | None, lang: str, decimals: int = 1) -> str:
    num_str = format_number(value, lang, decimals=decimals)
    if not unit:
        return num_str
    return f"{num_str}{unit}" if unit == "%" else f"{num_str} {unit}"


def _format_entity_list(hass: HomeAssistant, entity_ids: list[str], hub: Mapping[str, Any]) -> str:
    if not entity_ids:
        return str(hub["values"]["not_set"])
    names = [_friendly_name(hass, eid) for eid in entity_ids]
    return ", ".join(names)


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
        key: str | None = None
        if lim.role is ActuatorRole.EXHAUST_FAN:
            key = {
                "user_max": "max_exhaust_speed",
                "user_min": "min_exhaust_speed",
                "quiet_hours": "quiet_max_fan_pct",
            }.get(lim.kind)
        elif lim.role is ActuatorRole.CIRCULATION_FAN:
            key = {
                "user_max": "max_circulation_speed",
                "user_min": "min_circulation_speed",
                "quiet_hours": "quiet_max_circulation_pct",
            }.get(lim.kind)
        elif lim.role is ActuatorRole.GROW_LIGHT:
            key = {
                "light_max": "max_light_intensity",
                "light_min_dim": "min_dim_percent",
            }.get(lim.kind)
        if key is not None:
            _record(key, lim.applied_pct, lim.unconstrained_pct, lim.safety_purge_capped)

    if data.room_arbitration is not None:
        for cmd in data.room_arbitration.commands:
            if cmd.role is not ActuatorRole.ROOM_VENTILATION or cmd.limit is None:
                continue
            lim_info = cmd.limit
            if lim_info.kind == "quiet_hours":
                _record(
                    "lung_room_quiet_max_ventilation",
                    lim_info.applied_pct,
                    lim_info.unconstrained_pct,
                    lim_info.safety_purge_capped,
                )
            elif lim_info.kind == "lung_room_cap":
                row_k = (
                    "lung_room_min_ventilation"
                    if lim_info.unconstrained_pct < lim_info.applied_pct
                    else "lung_room_max_ventilation"
                )
                _record(
                    row_k,
                    lim_info.applied_pct,
                    lim_info.unconstrained_pct,
                    lim_info.safety_purge_capped,
                )

    return out


def _build_option_control(
    key: str,
    raw_value: SettingScalarValue,
    *,
    hub: Mapping[str, Any],
    unit_override: str | None = None,
) -> SettingsOptionControl | None:
    """Build inline ``SettingsOptionControl`` metadata from the catalog ``value_spec``."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    spec = defn.value_spec
    if spec is None or spec.scope == "lung_room":
        return None
    ctrl_raw: SettingScalarValue = raw_value
    ctrl_default: SettingScalarValue = spec.default
    if spec.value_type == "time":
        ctrl_raw = normalize_time_str(str(raw_value))[:5]
        ctrl_default = normalize_time_str(str(spec.default))[:5]
    elif spec.value_type == "select" and spec.store_as_int:
        ctrl_raw = str(int(raw_value))
        ctrl_default = str(int(spec.default))

    ctrl: SettingsOptionControl = {
        "value_type": spec.value_type,
        "raw_value": ctrl_raw,
        "default_value": ctrl_default,
        "mid_run_risky": spec.mid_run_risky,
        "scope": "global" if spec.scope == "global" else "growbox",
    }
    if spec.min_value is not None:
        ctrl["min"] = spec.min_value
    if spec.max_value is not None:
        ctrl["max"] = spec.max_value
    if spec.step is not None:
        ctrl["step"] = spec.step
    resolved_unit = unit_override if unit_override is not None else defn.unit
    if resolved_unit is not None:
        ctrl["unit"] = resolved_unit
    if spec.value_type == "select":
        opts: list[SettingsSelectOption] = []
        if key == "camera_snapshots_per_day":
            vals: Mapping[str, str] = hub["values"]
            for opt in spec.options:
                cnt = int(opt)
                lbl = vals["snapshots_per_day"].format(count=cnt) if cnt > 0 else vals["off"]
                opts.append({"value": opt, "label": lbl})
        else:
            enum_key = "export_format" if key == "auto_export_format" else key
            enum_labels: Mapping[str, str] = hub["enums"].get(enum_key, {})
            for opt in spec.options:
                opts.append({"value": opt, "label": enum_labels.get(opt, opt)})
        ctrl["options"] = opts
    return ctrl


def _make_row(
    ctx: _EntryHubCtx | None,
    *,
    lang: str,
    hub: Mapping[str, Any],
    en_hub: Mapping[str, Any],
    key: str,
    value_display: str,
    is_modified: bool,
    default_display: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    entity_control: SettingsEntityControl | None = None,
    option_control: SettingsOptionControl | None = None,
    extra_keywords: str = "",
    row_id: str | None = None,
    label_override: str | None = None,
    description_override: str | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    items_i18n: Mapping[str, Mapping[str, str]] = hub["items"]
    en_items: Mapping[str, Mapping[str, str]] = en_hub["items"]
    item_loc = items_i18n[key]
    item_en = en_items[key]
    label = label_override or item_loc["label"]
    description = description_override or item_loc["desc"]
    source_label = str(hub["sources"][defn.source])
    menu_path = str(hub["menus"][defn.menu_key])

    hint = effective_hint
    tone = effective_tone
    if hint is None and ctx is not None and key in ctx.active_limits:
        hint, tone = ctx.active_limits[key]

    kw_parts = [
        defn.keywords,
        item_en["label"],
        label,
        value_display,
        extra_keywords,
    ]
    if entity_control is not None:
        kw_parts.append(entity_control["entity_id"])
    if sub_block_label:
        kw_parts.append(sub_block_label)

    can_reset = bool(
        is_modified
        and (
            option_control is not None
            or (
                entity_control is not None and not entity_control.get("disabled_in_registry", False)
            )
        )
    )
    row: SettingsRowItem = {
        "id": row_id or (f"{ctx.entry.entry_id}:{key}" if ctx is not None else f"global:{key}"),
        "key": key,
        "group": defn.group,
        "label": label,
        "description": description,
        "source": defn.source,
        "source_label": source_label,
        "menu_path": menu_path,
        "deep_link": INTEGRATION_SETTINGS_URL,
        "value_display": value_display,
        "is_modified": is_modified,
        "is_expert": defn.is_expert,
        "requires_reload": defn.requires_reload,
        "keywords": " ".join(p for p in kw_parts if p),
        "entry_id": ctx.entry.entry_id if ctx is not None else "global",
        "can_reset": can_reset,
    }
    if default_display is not None:
        row["default_display"] = default_display
    if defn.unit is not None:
        row["unit"] = defn.unit
    if hint is not None:
        row["effective_hint"] = hint
        row["effective_tone"] = tone or "info"
    if entity_control is not None:
        row["entity_control"] = entity_control
    if option_control is not None:
        row["option_control"] = option_control
    if sub_block_id is not None:
        row["sub_block_id"] = sub_block_id
    if sub_block_label is not None:
        row["sub_block_label"] = sub_block_label
    return row


def _finalize_group(
    spec: SettingGroupSpec,
    *,
    hub: Mapping[str, Any],
    configured: bool,
    rows: list[SettingsRowItem],
    add_hint_key: str | None = None,
) -> SettingsGroupPayload:
    group_titles: Mapping[str, str] = hub["groups"]
    group: SettingsGroupPayload = {
        "key": spec.key,
        "title": group_titles[spec.key],
        "icon": spec.icon,
        "configured": configured,
        "modified_count": sum(1 for r in rows if r["is_modified"]),
        "live_count": sum(1 for r in rows if r["source"] == "live_control"),
        "expert_count": sum(1 for r in rows if r["is_expert"]),
        "deep_link": INTEGRATION_SETTINGS_URL,
        "rows": rows,
    }
    if not configured and add_hint_key is not None:
        group["add_hint"] = str(hub["add_hints"][add_hint_key])
    return group


def _resolve_number_control(
    ctx: _EntryHubCtx,
    key: str,
    *,
    subentry_id: str | None = None,
) -> tuple[SettingsEntityControl | None, str | None]:
    desc = _num_by_key()[key]
    uid = entity_unique_id(ctx.entry.entry_id, desc.key, subentry_id=subentry_id)
    reg_item = ctx.reg_by_uid.get(uid)
    if reg_item is None:
        return None, None
    disabled = reg_item.disabled_by is not None
    ctrl: SettingsEntityControl = {
        "entity_id": reg_item.entity_id,
        "domain": "number",
        "min": float(desc.native_min_value) if desc.native_min_value is not None else None,
        "max": float(desc.native_max_value) if desc.native_max_value is not None else None,
        "step": float(desc.native_step) if desc.native_step is not None else None,
        "unit": SETTING_DEFINITIONS_BY_KEY[key].unit,
        "disabled_in_registry": disabled,
        "default_value": float(desc.default_value),
    }
    disabled_hint = str(ctx.hub["hints"]["entity_disabled_default"]) if disabled else None
    return ctrl, disabled_hint


def _resolve_switch_control(
    ctx: _EntryHubCtx,
    key: str,
    *,
    subentry_id: str | None = None,
) -> tuple[SettingsEntityControl | None, str | None]:
    desc = _switch_by_key()[key]
    uid = entity_unique_id(ctx.entry.entry_id, desc.key, subentry_id=subentry_id)
    reg_item = ctx.reg_by_uid.get(uid)
    if reg_item is None:
        return None, None
    disabled = reg_item.disabled_by is not None
    ctrl: SettingsEntityControl = {
        "entity_id": reg_item.entity_id,
        "domain": "switch",
        "disabled_in_registry": disabled,
        "default_value": bool(desc.default_value),
    }
    disabled_hint = str(ctx.hub["hints"]["entity_disabled_default"]) if disabled else None
    return ctrl, disabled_hint


def _build_live_number_row(
    ctx: _EntryHubCtx,
    key: str,
    *,
    source_mapping: Mapping[str, Any],
    subentry_id: str | None = None,
    decimals: int = 1,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    desc = _num_by_key()[key]
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    val = safe_float(source_mapping.get(desc.option_key), desc.default_value)
    is_mod = abs(val - desc.default_value) > 1e-6
    ctrl, disabled_hint = _resolve_number_control(ctx, key, subentry_id=subentry_id)
    hint = effective_hint if effective_hint is not None else disabled_hint
    tone: SettingsHintTone | None = (
        effective_tone if effective_hint is not None else ("info" if disabled_hint else None)
    )
    return _make_row(
        ctx,
        lang=ctx.lang,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=_fmt_num_unit(val, defn.unit, ctx.lang, decimals=decimals),
        default_display=_fmt_num_unit(desc.default_value, defn.unit, ctx.lang, decimals=decimals),
        is_modified=is_mod,
        effective_hint=hint,
        effective_tone=tone,
        entity_control=ctrl,
        sub_block_id=sub_block_id,
        sub_block_label=sub_block_label,
    )


def _build_live_switch_row(
    ctx: _EntryHubCtx,
    key: str,
    *,
    source_mapping: Mapping[str, Any],
    subentry_id: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    desc = _switch_by_key()[key]
    val = bool(source_mapping.get(desc.option_key, desc.default_value))
    is_mod = val != desc.default_value
    ctrl, disabled_hint = _resolve_switch_control(ctx, key, subentry_id=subentry_id)
    hint = effective_hint if effective_hint is not None else disabled_hint
    tone: SettingsHintTone | None = (
        effective_tone if effective_hint is not None else ("info" if disabled_hint else None)
    )
    return _make_row(
        ctx,
        lang=ctx.lang,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=_fmt_bool(val, ctx.hub),
        default_display=_fmt_bool(desc.default_value, ctx.hub),
        is_modified=is_mod,
        effective_hint=hint,
        effective_tone=tone,
        entity_control=ctrl,
        sub_block_id=sub_block_id,
        sub_block_label=sub_block_label,
    )


def _build_global_group(
    loaded: list[KrautControlConfigEntry],
    *,
    lang: str,
    hub: dict[str, Any],
    en_hub: dict[str, Any],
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
            val_display = _fmt_bool(is_on, hub)
            is_mod = is_on != default_val
            hint = None
        elif enabled_count == total:
            is_on = True
            val_display = _fmt_bool(True, hub)
            is_mod = not default_val
            hint = None
        elif enabled_count == 0:
            is_on = False
            val_display = _fmt_bool(False, hub)
            is_mod = default_val
            hint = None
        else:
            is_on = enabled_count > 0
            val_display = vals["mixed_ratio"].format(enabled=enabled_count, total=total)
            is_mod = True
            hint = str(hub["hints"]["global_mixed"])
        rows.append(
            _make_row(
                None,
                lang=lang,
                hub=hub,
                en_hub=en_hub,
                key=row_key,
                value_display=val_display,
                default_display=_fmt_bool(default_val, hub),
                is_modified=is_mod,
                effective_hint=hint,
                effective_tone="info" if hint else None,
                option_control=_build_option_control(row_key, is_on, hub=hub),
            )
        )

    room_summaries: list[str] = []
    any_shared = False
    for room_key, tent_names in shared_room_tents.items():
        # Find human-friendly room title from the first matching entry
        room_title = room_key
        for entry in loaded:
            if (lsub := entry.runtime_data.coordinator.lung_room_subentry) is not None:
                if (
                    config_entry_unique_id(str(lsub.data.get(CONF_ROOM_NAME, lsub.title)))
                    == room_key
                ):
                    room_title = str(lsub.data.get(CONF_ROOM_NAME, lsub.title))
                    break
        if len(tent_names) >= 2:
            any_shared = True
        room_summaries.append(f"{room_title} ({', '.join(tent_names)})")

    rows.append(
        _make_row(
            None,
            lang=lang,
            hub=hub,
            en_hub=en_hub,
            key="shared_lung_rooms",
            value_display="; ".join(room_summaries) if room_summaries else vals["none_configured"],
            is_modified=bool(room_summaries),
            effective_hint=str(hub["hints"]["shared_lung_rooms_active"]) if any_shared else None,
            effective_tone="info" if any_shared else None,
        )
    )

    lang_name = t_or(lang, "format.language_name_en", lang.upper())
    if lang == "de":
        lang_name = "Deutsch"
    rows.append(
        _make_row(
            None,
            lang=lang,
            hub=hub,
            en_hub=en_hub,
            key="ui_language",
            value_display=lang_name,
            is_modified=False,
        )
    )
    return _finalize_group(GLOBAL_GROUP_SPEC, hub=hub, configured=True, rows=rows)


def _build_sensors_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    entry = ctx.entry
    temp_ids = _read_entity_id_list(entry.data.get(CONF_TEMP_SENSORS))
    rh_ids = _read_entity_id_list(entry.data.get(CONF_HUMIDITY_SENSORS))
    placements_raw = entry.options.get(CONF_SENSOR_PLACEMENTS)
    placements = placements_raw if isinstance(placements_raw, Mapping) else {}
    placement_labels: Mapping[str, str] = t_section(ctx.lang, "sensor_placements")

    non_canopy: list[str] = []
    for eid, raw_p in placements.items():
        if isinstance(raw_p, str) and raw_p != SensorPlacement.CANOPY.value:
            p_label = placement_labels.get(raw_p, raw_p)
            non_canopy.append(f"{_friendly_name(ctx.hass, str(eid))}: {p_label}")

    fusion_raw = str(entry.options.get(CONF_FUSION_STRATEGY, FusionStrategy.AVERAGE.value))
    fusion_labels: Mapping[str, str] = ctx.hub["enums"]["fusion_strategy"]

    rows = [
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="temp_sensors",
            value_display=_format_entity_list(ctx.hass, temp_ids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(temp_ids),
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="humidity_sensors",
            value_display=_format_entity_list(ctx.hass, rh_ids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(rh_ids),
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="sensor_placements",
            value_display=(
                "; ".join(non_canopy) if non_canopy else str(ctx.hub["values"]["all_canopy"])
            ),
            default_display=str(ctx.hub["values"]["all_canopy"]),
            is_modified=bool(non_canopy),
            extra_keywords=" ".join(str(k) for k in placements),
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="fusion_strategy",
            value_display=fusion_labels.get(fusion_raw, fusion_raw),
            default_display=fusion_labels.get(FusionStrategy.AVERAGE.value, "Average"),
            is_modified=fusion_raw != FusionStrategy.AVERAGE.value,
            option_control=_build_option_control("fusion_strategy", fusion_raw, hub=ctx.hub),
        ),
    ]
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["sensors_placement"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_light_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    light_eid = str(entry.data.get(CONF_GROW_LIGHT) or "").strip()
    if not light_eid:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["light_photoperiod"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="light_photoperiod",
        )

    extras = [
        str(entry.data.get(k) or "").strip()
        for k in (CONF_GROW_LIGHT_MODE_SELECT, CONF_GROW_LIGHT_POWER_SWITCH)
    ]
    linked_eids = [e for e in (light_eid, *extras) if e]
    genetics_raw = str(entry.data.get(CONF_GENETICS_TYPE, GeneticsType.PHOTOPERIOD.value))
    gen_labels: Mapping[str, str] = ctx.hub["enums"]["genetics_type"]

    lights_on = _fmt_hhmm_str(entry.data.get(CONF_LIGHTS_ON_TIME), DEFAULT_LIGHTS_ON_TIME)
    default_lights_on = _fmt_hhmm_str(DEFAULT_LIGHTS_ON_TIME, DEFAULT_LIGHTS_ON_TIME)
    shift = (
        coord.data.result.counters.lights_on_shift
        if coord.data is not None
        else coord.stored_state.counters.lights_on_shift
    )
    shift_hint: str | None = None
    if shift is not None:
        shift_hint = str(ctx.hub["hints"]["lights_on_shift_active"]).format(
            current=shift.current_time.strftime("%H:%M"),
            target=shift.target_time.strftime("%H:%M"),
        )

    rows: list[SettingsRowItem] = [
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="grow_light",
            value_display=_format_entity_list(ctx.hass, linked_eids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(linked_eids),
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="genetics_type",
            value_display=gen_labels.get(genetics_raw, genetics_raw),
            default_display=gen_labels.get(GeneticsType.PHOTOPERIOD.value, "Photoperiod"),
            is_modified=genetics_raw != GeneticsType.PHOTOPERIOD.value,
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="lights_on_time",
            value_display=lights_on,
            default_display=default_lights_on,
            is_modified=lights_on != default_lights_on,
            effective_hint=shift_hint,
            effective_tone="info" if shift_hint else None,
        ),
    ]

    if has_dimmable_grow_light(coord):
        rows.append(
            _build_live_number_row(
                ctx, "max_light_intensity", source_mapping=entry.options, decimals=0
            )
        )
        mode_labels: Mapping[str, str] = ctx.hub["enums"]["light_intensity_mode"]
        mode_val = str(
            entry.options.get(OPT_LIGHT_INTENSITY_MODE, LightIntensityMode.MANUAL_PERCENT.value)
        )
        avail_modes = [
            LightIntensityMode.MANUAL_PERCENT.value,
            LightIntensityMode.PHASE_PRESET.value,
        ]
        if entry.options.get(CONF_PPFD_SENSOR):
            avail_modes.append(LightIntensityMode.PPFD_TARGET.value)
        if mode_val not in avail_modes:
            mode_val = LightIntensityMode.MANUAL_PERCENT.value

        mode_uid = entity_unique_id(entry.entry_id, "light_intensity_mode")
        mode_reg = ctx.reg_by_uid.get(mode_uid)
        mode_ctrl: SettingsEntityControl | None = None
        if mode_reg is not None:
            opts: list[SettingsSelectOption] = [
                {"value": m, "label": mode_labels.get(m, m)} for m in avail_modes
            ]
            mode_ctrl = {
                "entity_id": mode_reg.entity_id,
                "domain": "select",
                "options": opts,
                "disabled_in_registry": mode_reg.disabled_by is not None,
                "default_value": LightIntensityMode.MANUAL_PERCENT.value,
            }
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="light_intensity_mode",
                value_display=mode_labels.get(mode_val, mode_val),
                default_display=mode_labels.get(
                    LightIntensityMode.MANUAL_PERCENT.value, "Manual %"
                ),
                is_modified=mode_val != LightIntensityMode.MANUAL_PERCENT.value,
                entity_control=mode_ctrl,
            )
        )
        rows.append(
            _build_live_number_row(
                ctx, "sunrise_ramp_duration", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            _build_live_switch_row(ctx, "inspection_dim_enabled", source_mapping=entry.options)
        )

    auto_h = safe_float(entry.options.get(CONF_AUTOFLOWER_HOURS_ON), DEFAULT_AUTOFLOWER_HOURS_ON)
    if (
        genetics_raw == GeneticsType.AUTOFLOWER.value
        or abs(auto_h - DEFAULT_AUTOFLOWER_HOURS_ON) > 1e-6
    ):
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="autoflower_hours_on",
                value_display=_fmt_num_unit(auto_h, "h", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(
                    DEFAULT_AUTOFLOWER_HOURS_ON, "h", ctx.lang, decimals=0
                ),
                is_modified=abs(auto_h - DEFAULT_AUTOFLOWER_HOURS_ON) > 1e-6,
                option_control=_build_option_control("autoflower_hours_on", auto_h, hub=ctx.hub),
            )
        )

    if has_dimmable_grow_light(coord):
        min_dim = safe_float(entry.options.get(CONF_MIN_DIM_PERCENT), DEFAULT_MIN_DIM_PERCENT)
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="min_dim_percent",
                value_display=_fmt_num_unit(min_dim, "%", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(DEFAULT_MIN_DIM_PERCENT, "%", ctx.lang, decimals=0),
                is_modified=abs(min_dim - DEFAULT_MIN_DIM_PERCENT) > 1e-6,
                option_control=_build_option_control("min_dim_percent", min_dim, hub=ctx.hub),
            )
        )
        heat_cut = safe_float(
            entry.options.get(CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT),
            DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
        )
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="heat_limited_light_max_cut_pct",
                value_display=_fmt_num_unit(heat_cut, "%", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(
                    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT, "%", ctx.lang, decimals=0
                ),
                is_modified=abs(heat_cut - DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT) > 1e-6,
                option_control=_build_option_control(
                    "heat_limited_light_max_cut_pct", heat_cut, hub=ctx.hub
                ),
            )
        )

    return _finalize_group(
        _GROUP_SPEC_BY_KEY["light_photoperiod"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_exhaust_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    exh_eid = str(entry.data.get(CONF_EXHAUST_FAN) or "").strip()
    if not exh_eid:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["exhaust"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="exhaust",
        )

    extras = [
        str(entry.data.get(k) or "").strip()
        for k in (CONF_EXHAUST_MODE_SELECT, CONF_EXHAUST_POWER_SWITCH, CONF_EXHAUST_POWER_SENSOR)
    ]
    linked = [e for e in (exh_eid, *extras) if e]
    akf = bool(entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED))
    eff_targets = coord.effective_targets()
    akf_hint = str(ctx.hub["hints"]["akf_cap_active"]) if eff_targets.akf_rh_cap_active else None

    rows: list[SettingsRowItem] = [
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="exhaust_fan",
            value_display=_format_entity_list(ctx.hass, linked, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(linked),
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="carbon_filter_installed",
            value_display=_fmt_bool(akf, ctx.hub),
            default_display=_fmt_bool(DEFAULT_CARBON_FILTER_INSTALLED, ctx.hub),
            is_modified=akf != DEFAULT_CARBON_FILTER_INSTALLED,
            effective_hint=akf_hint,
            effective_tone="info" if akf_hint else None,
        ),
    ]
    if has_variable_exhaust_fan(coord):
        rows.append(
            _build_live_number_row(
                ctx, "min_exhaust_speed", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            _build_live_number_row(
                ctx, "max_exhaust_speed", source_mapping=entry.options, decimals=0
            )
        )
    return _finalize_group(_GROUP_SPEC_BY_KEY["exhaust"], hub=ctx.hub, configured=True, rows=rows)


def _build_circulation_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    circ_ids = _read_entity_id_list(entry.data.get(CONF_CIRCULATION_FANS))
    if not circ_ids:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["circulation"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="circulation",
        )
    rows: list[SettingsRowItem] = [
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="circulation_fans",
            value_display=_format_entity_list(ctx.hass, circ_ids, ctx.hub),
            is_modified=False,
            extra_keywords=" ".join(circ_ids),
        )
    ]
    if has_variable_circulation_fan(coord):
        rows.append(
            _build_live_number_row(
                ctx, "min_circulation_speed", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            _build_live_number_row(
                ctx, "max_circulation_speed", source_mapping=entry.options, decimals=0
            )
        )
        rows.append(
            _build_live_switch_row(
                ctx, "circulation_breeze_variation", source_mapping=entry.options
            )
        )
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["circulation"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_climate_vpd_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    entry = ctx.entry
    coord = entry.runtime_data.coordinator
    has_ir = bool(str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR) or "").strip())
    ir_hint = str(ctx.hub["hints"]["ir_leaf_overrides_offset"]) if has_ir else None

    rows: list[SettingsRowItem] = [
        _build_live_number_row(ctx, "day_temp_offset", source_mapping=entry.options, decimals=1),
        _build_live_number_row(ctx, "night_temp_offset", source_mapping=entry.options, decimals=1),
        _build_live_number_row(ctx, "vpd_offset", source_mapping=entry.options, decimals=2),
        _build_live_number_row(
            ctx,
            "day_leaf_temp_offset",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=ir_hint,
            effective_tone="info" if ir_hint else None,
        ),
        _build_live_number_row(
            ctx,
            "night_leaf_temp_offset",
            source_mapping=entry.options,
            decimals=1,
            effective_hint=ir_hint,
            effective_tone="info" if ir_hint else None,
        ),
    ]
    dome = bool(entry.options.get(CONF_PROPAGATION_DOME_USED, False))
    rows.append(
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="propagation_dome_used",
            value_display=_fmt_bool(dome, ctx.hub),
            default_display=_fmt_bool(False, ctx.hub),
            is_modified=dome,
            option_control=_build_option_control("propagation_dome_used", dome, hub=ctx.hub),
        )
    )

    active_recipe_id = coord.stored_state.custom_recipe_subentry_id
    for rec_id, sub in coord.custom_recipe_subentries.items():
        d = sub.data
        rec_name = str(d.get(CONF_RECIPE_NAME, sub.title))
        base_phase = str(d.get(CONF_BASE_PHASE, "early_flower"))
        base_label = t_or(ctx.lang, f"phases.{base_phase}", base_phase)
        day_lo = safe_float(d.get(CONF_DAY_TEMP_LOW_C), 22.0)
        day_hi = safe_float(d.get(CONF_DAY_TEMP_HIGH_C), 26.0)
        night_lo = safe_float(d.get(CONF_NIGHT_TEMP_LOW_C), 18.0)
        night_hi = safe_float(d.get(CONF_NIGHT_TEMP_HIGH_C), 21.0)
        rh_lo = safe_float(d.get(CONF_TARGET_RH_LOW_PCT), 45.0)
        rh_hi = safe_float(d.get(CONF_TARGET_RH_HIGH_PCT), 55.0)
        summary = (
            f"{base_label} · {format_number(day_lo, ctx.lang, decimals=1)}–"
            f"{format_number(day_hi, ctx.lang, decimals=1)} °C / "
            f"{format_number(night_lo, ctx.lang, decimals=1)}–"
            f"{format_number(night_hi, ctx.lang, decimals=1)} °C · "
            f"{format_number(rh_lo, ctx.lang, decimals=0)}–"
            f"{format_number(rh_hi, ctx.lang, decimals=0)}%"
        )
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="phase_recipe",
                row_id=f"{entry.entry_id}:phase_recipe:{rec_id}",
                label_override=rec_name,
                value_display=summary,
                is_modified=True,
                effective_hint=(
                    str(ctx.hub["hints"]["recipe_active"]) if rec_id == active_recipe_id else None
                ),
                effective_tone="ok" if rec_id == active_recipe_id else None,
                sub_block_id=rec_id,
                sub_block_label=rec_name,
            )
        )

    return _finalize_group(
        _GROUP_SPEC_BY_KEY["climate_vpd"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_appliances_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    entry = ctx.entry
    rows: list[SettingsRowItem] = []
    for conf_key, row_key, power_opt_key in (
        (CONF_HUMIDIFIER, "humidifier", CONF_HUMIDIFIER_POWER_SENSOR),
        (CONF_DEHUMIDIFIER, "dehumidifier", CONF_DEHUMIDIFIER_POWER_SENSOR),
        (CONF_HEATER, "heater", None),
        (CONF_COOLER, "cooler", None),
    ):
        eid = str(entry.data.get(conf_key) or "").strip()
        if not eid:
            continue
        linked = [eid]
        if power_opt_key is not None and (
            pw := str(entry.options.get(power_opt_key) or "").strip()
        ):
            linked.append(pw)
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key=row_key,
                value_display=_format_entity_list(ctx.hass, linked, ctx.hub),
                is_modified=False,
                extra_keywords=" ".join(linked),
            )
        )
    if not rows:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["appliances"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="appliances",
        )
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["appliances"], hub=ctx.hub, configured=True, rows=rows
    )


def _quiet_window_hint(
    enabled: bool,
    start_t: time,
    end_t: time,
    local_now: time,
    hub: Mapping[str, Any],
) -> tuple[str | None, SettingsHintTone | None]:
    if not enabled:
        return None, None
    hints: Mapping[str, str] = hub["hints"]
    if is_time_in_window(local_now, start_t, end_t):
        return hints["quiet_active_until"].format(time=end_t.strftime("%H:%M")), "warn"
    return hints["quiet_armed_next"].format(time=start_t.strftime("%H:%M")), "ok"


def _build_quiet_hours_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    entry = ctx.entry
    has_fans = bool(entry.data.get(CONF_EXHAUST_FAN) or entry.data.get(CONF_CIRCULATION_FANS))
    if not has_fans:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["quiet_hours"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="quiet_hours",
        )

    cfg = entry.runtime_data.coordinator.build_controller_config()
    q_hint, q_tone = _quiet_window_hint(
        cfg.quiet_hours_enabled,
        cfg.quiet_hours_start,
        cfg.quiet_hours_end,
        ctx.local_now,
        ctx.hub,
    )
    start_str = _fmt_hhmm_str(entry.options.get(CONF_QUIET_HOURS_START), DEFAULT_QUIET_HOURS_START)
    end_str = _fmt_hhmm_str(entry.options.get(CONF_QUIET_HOURS_END), DEFAULT_QUIET_HOURS_END)
    def_start = _fmt_hhmm_str(DEFAULT_QUIET_HOURS_START, DEFAULT_QUIET_HOURS_START)
    def_end = _fmt_hhmm_str(DEFAULT_QUIET_HOURS_END, DEFAULT_QUIET_HOURS_END)
    max_fan = safe_float(entry.options.get(CONF_QUIET_MAX_FAN_PCT), DEFAULT_QUIET_MAX_FAN_PCT)
    max_circ = safe_float(
        entry.options.get(CONF_QUIET_MAX_CIRCULATION_PCT), DEFAULT_QUIET_MAX_CIRCULATION_PCT
    )

    rows: list[SettingsRowItem] = [
        _build_live_switch_row(
            ctx,
            "quiet_hours_enabled",
            source_mapping=entry.options,
            effective_hint=q_hint,
            effective_tone=q_tone,
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="quiet_hours_start",
            value_display=start_str,
            default_display=def_start,
            is_modified=start_str != def_start,
            option_control=_build_option_control("quiet_hours_start", start_str, hub=ctx.hub),
        ),
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="quiet_hours_end",
            value_display=end_str,
            default_display=def_end,
            is_modified=end_str != def_end,
            option_control=_build_option_control("quiet_hours_end", end_str, hub=ctx.hub),
        ),
    ]
    if entry.data.get(CONF_EXHAUST_FAN):
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="quiet_max_fan_pct",
                value_display=_fmt_num_unit(max_fan, "%", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(DEFAULT_QUIET_MAX_FAN_PCT, "%", ctx.lang, decimals=0),
                is_modified=abs(max_fan - DEFAULT_QUIET_MAX_FAN_PCT) > 1e-6,
                option_control=_build_option_control("quiet_max_fan_pct", max_fan, hub=ctx.hub),
            )
        )
    if entry.data.get(CONF_CIRCULATION_FANS):
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="quiet_max_circulation_pct",
                value_display=_fmt_num_unit(max_circ, "%", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(
                    DEFAULT_QUIET_MAX_CIRCULATION_PCT, "%", ctx.lang, decimals=0
                ),
                is_modified=abs(max_circ - DEFAULT_QUIET_MAX_CIRCULATION_PCT) > 1e-6,
                option_control=_build_option_control(
                    "quiet_max_circulation_pct", max_circ, hub=ctx.hub
                ),
            )
        )
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["quiet_hours"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_lung_room_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    coord = ctx.entry.runtime_data.coordinator
    sub = coord.lung_room_subentry
    if sub is None:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["lung_room"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="lung_room",
        )

    d = sub.data
    sid = sub.subentry_id
    room_name = str(d.get(CONF_ROOM_NAME, sub.title))
    room_key = config_entry_unique_id(room_name)
    peers = ctx.shared_room_tents.get(room_key, [entry_display_name(ctx.entry)])
    shared_hint: str | None = None
    if len(peers) >= 2:
        shared_hint = str(ctx.hub["hints"]["lung_room_shared"]).format(
            count=len(peers),
            tents=", ".join(peers),
        )

    rows: list[SettingsRowItem] = [
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="lung_room_identity",
            value_display=room_name,
            is_modified=False,
            effective_hint=shared_hint,
            effective_tone="info" if shared_hint else None,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
        _build_live_number_row(
            ctx,
            "lung_room_max_rh",
            source_mapping=d,
            subentry_id=sid,
            decimals=0,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
        _build_live_number_row(
            ctx,
            "lung_room_min_temp",
            source_mapping=d,
            subentry_id=sid,
            decimals=1,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
        _build_live_number_row(
            ctx,
            "lung_room_max_temp",
            source_mapping=d,
            subentry_id=sid,
            decimals=1,
            sub_block_id=sid,
            sub_block_label=room_name,
        ),
    ]

    has_vent = bool(d.get(CONF_ROOM_VENTILATION_ENTITY))
    if has_vent:
        rows.append(
            _build_live_number_row(
                ctx,
                "lung_room_min_ventilation",
                source_mapping=d,
                subentry_id=sid,
                decimals=0,
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )
        rows.append(
            _build_live_number_row(
                ctx,
                "lung_room_max_ventilation",
                source_mapping=d,
                subentry_id=sid,
                decimals=0,
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    lr_quiet_ctrl, _ = _resolve_switch_control(
        ctx, "lung_room_quiet_hours_enabled", subentry_id=sid
    )
    if lr_quiet_ctrl is not None:
        cfg = coord.build_controller_config()
        lq_hint, lq_tone = _quiet_window_hint(
            cfg.lung_room_quiet_hours_enabled,
            cfg.lung_room_quiet_hours_start,
            cfg.lung_room_quiet_hours_end,
            ctx.local_now,
            ctx.hub,
        )
        rows.append(
            _build_live_switch_row(
                ctx,
                "lung_room_quiet_hours_enabled",
                source_mapping=d,
                subentry_id=sid,
                effective_hint=lq_hint,
                effective_tone=lq_tone,
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )
        if has_vent:
            rows.append(
                _build_live_number_row(
                    ctx,
                    "lung_room_quiet_max_ventilation",
                    source_mapping=d,
                    subentry_id=sid,
                    decimals=0,
                    sub_block_id=sid,
                    sub_block_label=room_name,
                )
            )
        l_start = _fmt_hhmm_str(d.get(CONF_LUNG_ROOM_QUIET_HOURS_START), DEFAULT_QUIET_HOURS_START)
        l_end = _fmt_hhmm_str(d.get(CONF_LUNG_ROOM_QUIET_HOURS_END), DEFAULT_QUIET_HOURS_END)
        pause_app = bool(d.get(CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES, False))
        def_win = f"{DEFAULT_QUIET_HOURS_START[:5]}–{DEFAULT_QUIET_HOURS_END[:5]}"
        win_val = f"{l_start}–{l_end}"
        if pause_app:
            win_val = f"{win_val} · {ctx.hub['values']['pause_appliances']}"
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="lung_room_quiet_window",
                value_display=win_val,
                default_display=def_win,
                is_modified=(f"{l_start}–{l_end}" != def_win or pause_app),
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    if has_vent:
        rec_raw = str(d.get(CONF_VENTILATION_RECOVERY_TYPE, DEFAULT_VENTILATION_RECOVERY_TYPE))
        rec_labels: Mapping[str, str] = ctx.hub["enums"]["ventilation_recovery_type"]
        bypass = bool(d.get(CONF_VENTILATION_SUMMER_BYPASS, DEFAULT_VENTILATION_SUMMER_BYPASS))
        odor_np = bool(
            d.get(CONF_ODOR_NEGATIVE_PRESSURE_ENABLED, DEFAULT_ODOR_NEGATIVE_PRESSURE_ENABLED)
        )
        odor_off = safe_float(
            d.get(CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT),
            DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
        )
        parts = [rec_labels.get(rec_raw, rec_raw)]
        if bypass:
            parts.append(str(ctx.hub["values"]["summer_bypass"]))
        if odor_np:
            parts.append(
                str(ctx.hub["values"]["odor_neg_pressure"]).format(
                    pct=format_number(odor_off, ctx.lang, decimals=0)
                )
            )
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="lung_room_ventilation_physics",
                value_display=" · ".join(parts),
                default_display=rec_labels.get(DEFAULT_VENTILATION_RECOVERY_TYPE, "None"),
                is_modified=(rec_raw != DEFAULT_VENTILATION_RECOVERY_TYPE or bypass or odor_np),
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    policy_raw = str(d.get(CONF_STANDBY_RELEASE_POLICY, "release_only"))
    pol_labels: Mapping[str, str] = ctx.hub["enums"]["standby_release_policy"]
    pol_val = pol_labels.get(policy_raw, policy_raw)
    if policy_raw == "apply_baseline_preset":
        preset = str(d.get(CONF_STANDBY_BASELINE_PRESET, DEFAULT_STANDBY_BASELINE_PRESET))
        fan_pct = safe_float(d.get(CONF_STANDBY_BASELINE_FAN_PCT), DEFAULT_STANDBY_BASELINE_FAN_PCT)
        pol_val = f"{pol_val} ({preset} / {format_number(fan_pct, ctx.lang, decimals=0)}%)"
    rows.append(
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="lung_room_standby_policy",
            value_display=pol_val,
            default_display=pol_labels.get("release_only", "Release only"),
            is_modified=policy_raw != "release_only",
            sub_block_id=sid,
            sub_block_label=room_name,
        )
    )

    win_ids = _read_entity_id_list(d.get(CONF_WINDOW_SENSORS))
    if win_ids:
        win_delay = safe_float(
            d.get(CONF_WINDOW_OPEN_DELAY_SECONDS), DEFAULT_WINDOW_OPEN_DELAY_SECONDS
        )
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="lung_room_windows",
                value_display=(
                    f"{_format_entity_list(ctx.hass, win_ids, ctx.hub)} "
                    f"({format_number(win_delay, ctx.lang, decimals=0)} s)"
                ),
                is_modified=abs(win_delay - DEFAULT_WINDOW_OPEN_DELAY_SECONDS) > 1e-6,
                extra_keywords=" ".join(win_ids),
                sub_block_id=sid,
                sub_block_label=room_name,
            )
        )

    return _finalize_group(_GROUP_SPEC_BY_KEY["lung_room"], hub=ctx.hub, configured=True, rows=rows)


def _build_irrigation_zone_rows(
    ctx: _EntryHubCtx,
    sub: ConfigSubentry,
) -> list[SettingsRowItem]:
    d = sub.data
    sid = sub.subentry_id
    zone_name = str(d.get(CONF_ZONE_NAME, sub.title))
    act_eid = str(d.get(CONF_IRRIGATION_ACTUATOR) or "").strip()
    sub_enum = safe_enum(SubstrateType, d.get(CONF_SUBSTRATE_TYPE), SubstrateType.STANDARD_SOIL)
    sub_prof = get_substrate_profile(sub_enum)
    sub_label = t_or(ctx.lang, f"guide.substrates.{sub_enum.value}.name", sub_enum.value)
    mode_raw = str(d.get(CONF_IRRIGATION_MODE, IRRIGATION_MODE_INTERVAL))
    mode_labels: Mapping[str, str] = ctx.hub["enums"]["irrigation_mode"]
    mode_label = mode_labels.get(mode_raw, mode_raw)

    rows: list[SettingsRowItem] = [
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="irrigation_zone_mode",
            row_id=f"{ctx.entry.entry_id}:irr:{sid}:mode",
            value_display=(
                f"{_friendly_name(ctx.hass, act_eid) if act_eid else ctx.hub['values']['not_set']}"
                f" · {sub_label} · {mode_label}"
            ),
            is_modified=False,
            extra_keywords=f"{act_eid} {sub_enum.value} {mode_raw}",
            sub_block_id=sid,
            sub_block_label=zone_name,
        )
    ]

    vwc_eid = str(d.get(CONF_SOIL_MOISTURE_SENSOR) or "").strip()
    custom_lo = d.get(CONF_CUSTOM_VWC_LOW_PCT)
    custom_hi = d.get(CONF_CUSTOM_VWC_HIGH_PCT)
    custom_band: tuple[float, float] | None = None
    if (
        isinstance(custom_lo, (int, float))
        and not isinstance(custom_lo, bool)
        and isinstance(custom_hi, (int, float))
        and not isinstance(custom_hi, bool)
        and math.isfinite(float(custom_lo))
        and math.isfinite(float(custom_hi))
    ):
        custom_band = (float(custom_lo), float(custom_hi))
    if vwc_eid or custom_band is not None:
        band_lo = custom_band[0] if custom_band is not None else sub_prof.veg_vwc_pct.low
        band_hi = custom_band[1] if custom_band is not None else sub_prof.veg_vwc_pct.high
        band_str = (
            f"{format_number(band_lo, ctx.lang, decimals=0)}–"
            f"{format_number(band_hi, ctx.lang, decimals=0)}%"
        )
        vwc_val = f"{_friendly_name(ctx.hass, vwc_eid)} · {band_str}" if vwc_eid else band_str
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="irrigation_zone_vwc",
                row_id=f"{ctx.entry.entry_id}:irr:{sid}:vwc",
                value_display=vwc_val,
                default_display=(
                    f"{format_number(sub_prof.veg_vwc_pct.low, ctx.lang, decimals=0)}–"
                    f"{format_number(sub_prof.veg_vwc_pct.high, ctx.lang, decimals=0)}%"
                ),
                is_modified=custom_band is not None,
                effective_hint=(
                    str(ctx.hub["hints"]["custom_vwc_active"]) if custom_band is not None else None
                ),
                effective_tone="info" if custom_band is not None else None,
                extra_keywords=vwc_eid,
                sub_block_id=sid,
                sub_block_label=zone_name,
            )
        )

    pulse_s = safe_float(d.get(CONF_PULSE_SECONDS), float(DEFAULT_PULSE_SECONDS))
    wd_s = safe_float(
        d.get(CONF_MAX_PULSE_WATCHDOG_SECONDS), float(DEFAULT_MAX_PULSE_WATCHDOG_SECONDS)
    )
    daily_s = safe_float(d.get(CONF_DAILY_MAX_SECONDS), float(DEFAULT_DAILY_MAX_SECONDS))
    interval_h = safe_float(d.get(CONF_INTERVAL_HOURS), float(DEFAULT_INTERVAL_HOURS))
    is_wd_mod = (
        abs(pulse_s - DEFAULT_PULSE_SECONDS) > 1e-6
        or abs(wd_s - DEFAULT_MAX_PULSE_WATCHDOG_SECONDS) > 1e-6
        or abs(daily_s - DEFAULT_DAILY_MAX_SECONDS) > 1e-6
        or abs(interval_h - DEFAULT_INTERVAL_HOURS) > 1e-6
    )
    rows.append(
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="irrigation_zone_watchdogs",
            row_id=f"{ctx.entry.entry_id}:irr:{sid}:watchdogs",
            value_display=(
                f"{format_number(pulse_s, ctx.lang, decimals=0)} s · "
                f"max {format_number(wd_s, ctx.lang, decimals=0)} s / "
                f"{format_number(daily_s, ctx.lang, decimals=0)} s/d · "
                f"{format_number(interval_h, ctx.lang, decimals=0)} h"
            ),
            default_display=(
                f"{DEFAULT_PULSE_SECONDS} s · max {DEFAULT_MAX_PULSE_WATCHDOG_SECONDS} s / "
                f"{DEFAULT_DAILY_MAX_SECONDS} s/d · {DEFAULT_INTERVAL_HOURS} h"
            ),
            is_modified=is_wd_mod,
            sub_block_id=sid,
            sub_block_label=zone_name,
        )
    )

    res_eids = [
        str(d.get(k) or "").strip()
        for k in (
            CONF_RESERVOIR_EMPTY_SENSOR,
            CONF_PUMP_POWER_SENSOR,
            CONF_EC_SENSOR,
            CONF_PH_SENSOR,
            CONF_WATER_TEMP_SENSOR,
        )
        if str(d.get(k) or "").strip()
    ]
    if res_eids:
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="irrigation_zone_reservoir",
                row_id=f"{ctx.entry.entry_id}:irr:{sid}:reservoir",
                value_display=_format_entity_list(ctx.hass, res_eids, ctx.hub),
                is_modified=False,
                extra_keywords=" ".join(res_eids),
                sub_block_id=sid,
                sub_block_label=zone_name,
            )
        )
    return rows


def _build_irrigation_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    zones = ctx.entry.runtime_data.coordinator.irrigation_zone_subentries
    if not zones:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["irrigation"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="irrigation",
        )
    rows: list[SettingsRowItem] = []
    for sub in zones:
        rows.extend(_build_irrigation_zone_rows(ctx, sub))
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["irrigation"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_curing_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    containers = ctx.entry.runtime_data.coordinator.curing_container_subentries
    if not containers:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["curing"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="curing",
        )
    rows: list[SettingsRowItem] = []
    for sub in containers:
        d = sub.data
        sid = sub.subentry_id
        name = str(d.get(CONF_CONTAINER_NAME, sub.title))
        eids = [
            str(d.get(k) or "").strip()
            for k in (CONF_CONTAINER_HUMIDITY_SENSOR, CONF_CONTAINER_TEMP_SENSOR)
            if str(d.get(k) or "").strip()
        ]
        burp_rh = safe_float(d.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT)
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="curing_container_sensor",
                row_id=f"{ctx.entry.entry_id}:jar:{sid}:sensor",
                value_display=_format_entity_list(ctx.hass, eids, ctx.hub),
                is_modified=False,
                extra_keywords=" ".join(eids),
                sub_block_id=sid,
                sub_block_label=name,
            )
        )
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="curing_container_burp",
                row_id=f"{ctx.entry.entry_id}:jar:{sid}:burp",
                value_display=_fmt_num_unit(burp_rh, "%", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(
                    DEFAULT_CURING_JAR_BURP_RH_PCT, "%", ctx.lang, decimals=0
                ),
                is_modified=abs(burp_rh - DEFAULT_CURING_JAR_BURP_RH_PCT) > 1e-6,
                sub_block_id=sid,
                sub_block_label=name,
            )
        )
    return _finalize_group(_GROUP_SPEC_BY_KEY["curing"], hub=ctx.hub, configured=True, rows=rows)


def _build_device_wiring_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    bindings = ctx.entry.runtime_data.coordinator.device_binding_subentries
    if not bindings:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["device_wiring"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="device_wiring",
        )
    rows: list[SettingsRowItem] = []
    for sub in bindings:
        d = sub.data
        sid = sub.subentry_id
        name = str(d.get(CONF_BINDING_NAME, sub.title))
        linked = [
            str(d.get(k) or "").strip()
            for k in (
                CONF_BINDING_CONTROL_ENTITY,
                CONF_BINDING_MODE_SELECT,
                CONF_BINDING_POWER_SWITCH,
                CONF_BINDING_POWER_SENSOR,
            )
            if str(d.get(k) or "").strip()
        ]
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="device_binding_row",
                row_id=f"{ctx.entry.entry_id}:binding:{sid}",
                label_override=name,
                value_display=_format_entity_list(ctx.hass, linked, ctx.hub),
                is_modified=True,
                extra_keywords=" ".join(linked),
                sub_block_id=sid,
                sub_block_label=name,
            )
        )
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["device_wiring"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_auxiliary_safety_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    opts = ctx.entry.options
    rows: list[SettingsRowItem] = []

    if ir_eid := str(opts.get(CONF_IR_LEAF_TEMP_SENSOR) or "").strip():
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="ir_leaf_temp_sensor",
                value_display=_friendly_name(ctx.hass, ir_eid),
                is_modified=True,
                extra_keywords=ir_eid,
            )
        )

    if door_eid := str(opts.get(CONF_TENT_DOOR_SENSOR) or "").strip():
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="tent_door_sensor",
                value_display=_friendly_name(ctx.hass, door_eid),
                is_modified=True,
                extra_keywords=door_eid,
            )
        )
        rows.append(_build_live_switch_row(ctx, "auto_tending_enabled", source_mapping=opts))
        door_delay = safe_float(
            opts.get(CONF_TENT_DOOR_OPEN_DELAY_SECONDS), DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS
        )
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="tent_door_open_delay_seconds",
                value_display=_fmt_num_unit(door_delay, "s", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(
                    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS, "s", ctx.lang, decimals=0
                ),
                is_modified=abs(door_delay - DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS) > 1e-6,
                option_control=_build_option_control(
                    "tent_door_open_delay_seconds", int(round(door_delay)), hub=ctx.hub
                ),
            )
        )

    if leak_eid := str(opts.get(CONF_LEAK_SENSOR) or "").strip():
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="leak_sensor",
                value_display=_friendly_name(ctx.hass, leak_eid),
                is_modified=True,
                extra_keywords=leak_eid,
            )
        )

    if ppfd_eid := str(opts.get(CONF_PPFD_SENSOR) or "").strip():
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="ppfd_sensor",
                value_display=_friendly_name(ctx.hass, ppfd_eid),
                is_modified=True,
                extra_keywords=ppfd_eid,
            )
        )
        lux_fac = safe_float(opts.get(CONF_LUX_TO_PPFD_FACTOR), DEFAULT_LUX_TO_PPFD_FACTOR)
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="lux_to_ppfd_factor",
                value_display=format_number(lux_fac, ctx.lang, decimals=4),
                default_display=format_number(DEFAULT_LUX_TO_PPFD_FACTOR, ctx.lang, decimals=4),
                is_modified=abs(lux_fac - DEFAULT_LUX_TO_PPFD_FACTOR) > 1e-6,
                option_control=_build_option_control("lux_to_ppfd_factor", lux_fac, hub=ctx.hub),
            )
        )
        nom_ppfd = safe_float(opts.get(CONF_NOMINAL_PPFD_UMOL), DEFAULT_NOMINAL_PPFD_UMOL)
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="nominal_ppfd_umol",
                value_display=_fmt_num_unit(nom_ppfd, "µmol/m²/s", ctx.lang, decimals=0),
                default_display=_fmt_num_unit(
                    DEFAULT_NOMINAL_PPFD_UMOL, "µmol/m²/s", ctx.lang, decimals=0
                ),
                is_modified=abs(nom_ppfd - DEFAULT_NOMINAL_PPFD_UMOL) > 1e-6,
                option_control=_build_option_control("nominal_ppfd_umol", nom_ppfd, hub=ctx.hub),
            )
        )

    if co2_eid := str(opts.get(CONF_CO2_SENSOR) or "").strip():
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="co2_sensor",
                value_display=_friendly_name(ctx.hass, co2_eid),
                is_modified=True,
                extra_keywords=co2_eid,
            )
        )

    outdoor_eids = [
        str(opts.get(k) or "").strip()
        for k in (CONF_OUTDOOR_WEATHER_ENTITY, CONF_OUTDOOR_HUMIDITY_SENSOR)
        if str(opts.get(k) or "").strip()
    ]
    if outdoor_eids:
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="outdoor_sensors",
                value_display=_format_entity_list(ctx.hass, outdoor_eids, ctx.hub),
                is_modified=True,
                extra_keywords=" ".join(outdoor_eids),
            )
        )

    if ai_eid := str(opts.get(CONF_AI_TASK_ENTITY) or "").strip():
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="ai_task_entity",
                value_display=_friendly_name(ctx.hass, ai_eid),
                is_modified=True,
                extra_keywords=ai_eid,
            )
        )

    power_eids = [
        str(opts.get(k) or "").strip()
        for k in (CONF_POWER_SENSOR, CONF_HUMIDIFIER_POWER_SENSOR, CONF_DEHUMIDIFIER_POWER_SENSOR)
        if str(opts.get(k) or "").strip()
    ]
    if power_eids:
        rows.append(
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="power_sensors",
                value_display=_format_entity_list(ctx.hass, power_eids, ctx.hub),
                is_modified=True,
                extra_keywords=" ".join(power_eids),
            )
        )

    price = safe_float(opts.get(CONF_ELECTRICITY_PRICE_PER_KWH), DEFAULT_ELECTRICITY_PRICE_PER_KWH)
    currency = str(getattr(ctx.hass.config, "currency", None) or "EUR")
    rows.append(
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="electricity_price_per_kwh",
            value_display=f"{format_number(price, ctx.lang, decimals=2)} {currency}/kWh",
            default_display=(
                f"{format_number(DEFAULT_ELECTRICITY_PRICE_PER_KWH, ctx.lang, decimals=2)} "
                f"{currency}/kWh"
            ),
            is_modified=abs(price - DEFAULT_ELECTRICITY_PRICE_PER_KWH) > 1e-6,
            option_control=_build_option_control(
                "electricity_price_per_kwh",
                price,
                hub=ctx.hub,
                unit_override=f"{currency}/kWh",
            ),
        )
    )

    hold_min = safe_float(opts.get(CONF_MANUAL_HOLD_MINUTES), float(DEFAULT_MANUAL_HOLD_MINUTES))
    rows.append(
        _make_row(
            ctx,
            lang=ctx.lang,
            hub=ctx.hub,
            en_hub=ctx.en_hub,
            key="manual_hold_minutes",
            value_display=_fmt_num_unit(hold_min, "min", ctx.lang, decimals=0),
            default_display=_fmt_num_unit(
                float(DEFAULT_MANUAL_HOLD_MINUTES), "min", ctx.lang, decimals=0
            ),
            is_modified=abs(hold_min - DEFAULT_MANUAL_HOLD_MINUTES) > 1e-6,
            option_control=_build_option_control(
                "manual_hold_minutes", int(round(hold_min)), hub=ctx.hub
            ),
        )
    )
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["auxiliary_safety"], hub=ctx.hub, configured=True, rows=rows
    )


def _build_camera_export_group(ctx: _EntryHubCtx) -> SettingsGroupPayload:
    opts = ctx.entry.options
    cameras = resolve_configured_cameras(opts)
    auto_exp = bool(opts.get(CONF_AUTO_EXPORT_ON_FINISH, DEFAULT_AUTO_EXPORT_ON_FINISH))
    exp_fmt = str(opts.get(CONF_AUTO_EXPORT_FORMAT, DEFAULT_AUTO_EXPORT_FORMAT))
    if not cameras and not auto_exp:
        return _finalize_group(
            _GROUP_SPEC_BY_KEY["camera_export"],
            hub=ctx.hub,
            configured=False,
            rows=[],
            add_hint_key="camera_export",
        )

    rows: list[SettingsRowItem] = []
    if cameras:
        cam_view = str(opts.get(CONF_CAMERA_VIEW, DEFAULT_CAMERA_VIEW))
        snaps_raw = int(
            safe_float(
                opts.get(CONF_CAMERA_SNAPSHOTS_PER_DAY), float(DEFAULT_CAMERA_SNAPSHOTS_PER_DAY)
            )
        )
        tl_gif = bool(opts.get(CONF_CAMERA_TIMELAPSE_GIF, DEFAULT_CAMERA_TIMELAPSE_GIF))
        view_labels: Mapping[str, str] = ctx.hub["enums"]["camera_view"]
        cam_labels = [camera_display_label(ctx.hass, cam) for cam in cameras]
        cam_display = (
            cam_labels[0]
            if len(cameras) == 1
            else str(ctx.hub["values"]["cameras_count"]).format(
                count=len(cameras),
                names=", ".join(cam_labels),
            )
        )
        cam_keywords = " ".join(
            part
            for cam, lbl in zip(cameras, cam_labels, strict=True)
            for part in (cam.entity_id, lbl)
        )
        rows.extend(
            (
                _make_row(
                    ctx,
                    lang=ctx.lang,
                    hub=ctx.hub,
                    en_hub=ctx.en_hub,
                    key="tent_camera",
                    value_display=cam_display,
                    is_modified=True,
                    extra_keywords=cam_keywords,
                ),
                _make_row(
                    ctx,
                    lang=ctx.lang,
                    hub=ctx.hub,
                    en_hub=ctx.en_hub,
                    key="camera_view",
                    value_display=view_labels.get(cam_view, cam_view),
                    default_display=view_labels.get(DEFAULT_CAMERA_VIEW, DEFAULT_CAMERA_VIEW),
                    is_modified=cam_view != DEFAULT_CAMERA_VIEW,
                    option_control=_build_option_control("camera_view", cam_view, hub=ctx.hub),
                ),
                _make_row(
                    ctx,
                    lang=ctx.lang,
                    hub=ctx.hub,
                    en_hub=ctx.en_hub,
                    key="camera_snapshots_per_day",
                    value_display=(
                        str(ctx.hub["values"]["snapshots_per_day"]).format(count=snaps_raw)
                        if snaps_raw > 0
                        else str(ctx.hub["values"]["off"])
                    ),
                    default_display=str(ctx.hub["values"]["off"]),
                    is_modified=snaps_raw != DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
                    option_control=_build_option_control(
                        "camera_snapshots_per_day", snaps_raw, hub=ctx.hub
                    ),
                ),
                _make_row(
                    ctx,
                    lang=ctx.lang,
                    hub=ctx.hub,
                    en_hub=ctx.en_hub,
                    key="camera_timelapse_gif",
                    value_display=_fmt_bool(tl_gif, ctx.hub),
                    default_display=_fmt_bool(DEFAULT_CAMERA_TIMELAPSE_GIF, ctx.hub),
                    is_modified=tl_gif != DEFAULT_CAMERA_TIMELAPSE_GIF,
                    option_control=_build_option_control(
                        "camera_timelapse_gif", tl_gif, hub=ctx.hub
                    ),
                ),
            )
        )

    fmt_labels: Mapping[str, str] = ctx.hub["enums"]["export_format"]
    rows.extend(
        (
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="auto_export_on_finish",
                value_display=_fmt_bool(auto_exp, ctx.hub),
                default_display=_fmt_bool(DEFAULT_AUTO_EXPORT_ON_FINISH, ctx.hub),
                is_modified=auto_exp != DEFAULT_AUTO_EXPORT_ON_FINISH,
                option_control=_build_option_control(
                    "auto_export_on_finish", auto_exp, hub=ctx.hub
                ),
            ),
            _make_row(
                ctx,
                lang=ctx.lang,
                hub=ctx.hub,
                en_hub=ctx.en_hub,
                key="auto_export_format",
                value_display=fmt_labels.get(exp_fmt, exp_fmt),
                default_display=fmt_labels.get(
                    DEFAULT_AUTO_EXPORT_FORMAT, DEFAULT_AUTO_EXPORT_FORMAT
                ),
                is_modified=exp_fmt != DEFAULT_AUTO_EXPORT_FORMAT,
                option_control=_build_option_control("auto_export_format", exp_fmt, hub=ctx.hub),
            ),
        )
    )
    return _finalize_group(
        _GROUP_SPEC_BY_KEY["camera_export"], hub=ctx.hub, configured=True, rows=rows
    )


_GROUP_BUILDERS: Final[tuple[tuple[str, Any], ...]] = (
    ("sensors_placement", _build_sensors_group),
    ("light_photoperiod", _build_light_group),
    ("exhaust", _build_exhaust_group),
    ("circulation", _build_circulation_group),
    ("climate_vpd", _build_climate_vpd_group),
    ("appliances", _build_appliances_group),
    ("quiet_hours", _build_quiet_hours_group),
    ("lung_room", _build_lung_room_group),
    ("irrigation", _build_irrigation_group),
    ("curing", _build_curing_group),
    ("device_wiring", _build_device_wiring_group),
    ("auxiliary_safety", _build_auxiliary_safety_group),
    ("camera_export", _build_camera_export_group),
)


def _build_growbox_payload(
    hass: HomeAssistant,
    entity_reg: er.EntityRegistry,
    entry: KrautControlConfigEntry,
    *,
    lang: str,
    hub: dict[str, Any],
    en_hub: dict[str, Any],
    shared_room_tents: dict[str, list[str]],
    local_now: time,
    group_filter: str | None,
) -> SettingsGrowboxPayload:
    coord = entry.runtime_data.coordinator
    reg_by_uid = {
        item.unique_id: item
        for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id)
    }
    ctx = _EntryHubCtx(
        hass=hass,
        entity_reg=entity_reg,
        lang=lang,
        hub=hub,
        en_hub=en_hub,
        entry=entry,
        reg_by_uid=reg_by_uid,
        active_limits=_active_limit_hints(entry, lang, hub),
        shared_room_tents=shared_room_tents,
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

    return {
        "entry_id": entry.entry_id,
        "name": entry_display_name(entry),
        "phase": phase,
        "phase_label": t_or(lang, f"phases.{phase}", phase),
        "operating_mode": op_mode,
        "operating_mode_label": op_labels.get(op_mode, op_mode),
        "status_entity_id": _lookup_entity_id(entity_reg, entry.entry_id, "status"),
        "modified_count": sum(g["modified_count"] for g in groups),
        "live_count": sum(g["live_count"] for g in groups),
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
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    hub: dict[str, Any] = t_section(resolved_lang, "settings_hub")
    en_hub: dict[str, Any] = t_section("en", "settings_hub")
    card_labels: dict[str, str] = t_section(resolved_lang, "settings_card")
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")

    raw_scope = (scope or "all").strip().lower().replace("-", "_")
    if raw_scope not in ("all", "global", "growbox") and raw_scope not in VALID_GROUP_KEYS:
        raw_scope = "all"

    loaded = _loaded_entries(hass)
    if not loaded:
        return {
            "found": False,
            "language": resolved_lang,
            "scope": raw_scope,
            "growbox_names": [],
            "integration_url": INTEGRATION_SETTINGS_URL,
            "growboxes": [],
            "labels": card_labels,
            "empty_message": dash_labels["empty_md"],
        }

    selected_entry: KrautControlConfigEntry | None = None
    if growbox and growbox.strip():
        selected_entry = _resolve_entry_for_widget(hass, growbox=growbox)
        if selected_entry is None:
            return {
                "found": False,
                "language": resolved_lang,
                "scope": raw_scope,
                "growbox_names": [entry_display_name(e) for e in loaded],
                "integration_url": INTEGRATION_SETTINGS_URL,
                "growboxes": [],
                "labels": card_labels,
                "empty_message": dash_labels["strategy_growbox_not_found"].format(
                    growbox=growbox.strip()
                ),
            }

    shared_room_tents: dict[str, list[str]] = {}
    for entry in loaded:
        if (lsub := entry.runtime_data.coordinator.lung_room_subentry) is not None:
            r_key = config_entry_unique_id(str(lsub.data.get(CONF_ROOM_NAME, lsub.title)))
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

    group_filter = raw_scope if raw_scope in VALID_GROUP_KEYS else None
    growboxes = [
        _build_growbox_payload(
            hass,
            entity_reg,
            entry,
            lang=resolved_lang,
            hub=hub,
            en_hub=en_hub,
            shared_room_tents=shared_room_tents,
            local_now=local_now,
            group_filter=group_filter,
        )
        for entry in target_entries
    ]

    selected_name = (
        entry_display_name(selected_entry)
        if selected_entry is not None
        else (growboxes[0]["name"] if growboxes else None)
    )

    return {
        "found": True,
        "language": resolved_lang,
        "scope": raw_scope,
        "selected_growbox": selected_name,
        "growbox_names": [entry_display_name(e) for e in loaded],
        "integration_url": INTEGRATION_SETTINGS_URL,
        "global_group": global_group,
        "growboxes": growboxes,
        "server_now_utc": now_utc.isoformat(),
        "labels": card_labels,
    }
