"""Shared Settings Hub row builders, catalog scalar rows, and live HA control resolvers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, time
from functools import lru_cache
from typing import TYPE_CHECKING, Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ....coercion import safe_float
from ....coordinator.config import parse_time_value
from ....engine import is_time_in_window
from ....i18n import format_unit
from ....identifiers import entity_unique_id, friendly_entity_name
from ....models import KrautControlConfigEntry
from ....settings_catalog import (
    INTEGRATION_SETTINGS_URL,
    SETTING_DEFINITIONS_BY_KEY,
    SettingGroupSpec,
    SettingScalarValue,
    is_setting_equal,
    normalize_time_str,
)
from ...schemas import (
    SettingsEntityControl,
    SettingsGroupPayload,
    SettingsHintTone,
    SettingsInactiveGroup,
    SettingsOptionControl,
    SettingsRowItem,
    SettingsSelectOption,
)
from .actions import format_scalar_value_display, read_current_option_scalar

if TYPE_CHECKING:
    from ....number import KrautControlNumberDescription
    from ....switch import KrautControlSwitchDescription


@lru_cache(maxsize=1)
def num_by_key() -> dict[str, KrautControlNumberDescription]:
    """Return number entity descriptions indexed by key."""
    # Lazy import breaks coordinator -> frontend -> number -> coordinator cycle.
    from ....number import LUNG_ROOM_NUMBER_DESCRIPTIONS, NUMBER_DESCRIPTIONS

    return {d.key: d for d in (*NUMBER_DESCRIPTIONS, *LUNG_ROOM_NUMBER_DESCRIPTIONS)}


@lru_cache(maxsize=1)
def switch_by_key() -> dict[str, KrautControlSwitchDescription]:
    """Return switch entity descriptions indexed by key."""
    # Lazy import breaks coordinator -> frontend -> switch -> coordinator cycle.
    from ....switch import LUNG_ROOM_SWITCH_DESCRIPTIONS, SWITCH_DESCRIPTIONS

    return {d.key: d for d in (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS)}


def read_entity_id_list(raw: Any) -> list[str]:
    """Normalize a single entity ID string or sequence into a clean list."""
    if isinstance(raw, str):
        cleaned = raw.strip()
        return [cleaned] if cleaned else []
    if isinstance(raw, (list, tuple)):
        return [item.strip() for item in raw if isinstance(item, str) and item.strip()]
    return []


@dataclass(slots=True)
class EntryHubCtx:
    """Per-growbox shared context passed across Settings Hub group builders."""

    hass: HomeAssistant
    entity_reg: er.EntityRegistry
    lang: str
    hub: Mapping[str, Any]
    en_hub: Mapping[str, Any]
    entry: KrautControlConfigEntry
    reg_by_uid: dict[str, er.RegistryEntry]
    active_limits: dict[str, tuple[str, SettingsHintTone]]
    shared_room_tents: dict[str, list[str]]
    now_utc: datetime
    local_now: time


def fmt_hhmm_str(raw: Any, default_str: str) -> str:
    """Format a time value as ``HH:MM``."""
    parsed = parse_time_value(raw, default_str=default_str)
    return parsed.strftime("%H:%M")


def fmt_bool(value: bool, hub: Mapping[str, Any]) -> str:
    """Format a boolean setting using localized on/off labels."""
    vals: Mapping[str, str] = hub["values"]
    return vals["on"] if value else vals["off"]


def format_entity_list(
    hass: HomeAssistant, entity_ids: Sequence[str], hub: Mapping[str, Any]
) -> str:
    """Format entity IDs as comma-separated friendly names or a localized unset marker."""
    if not entity_ids:
        return str(hub["values"]["not_set"])
    return ", ".join(friendly_entity_name(hass, eid) for eid in entity_ids)


def quiet_window_hint(
    enabled: bool,
    start_t: time,
    end_t: time,
    local_now: time,
    hub: Mapping[str, Any],
) -> tuple[str | None, SettingsHintTone | None]:
    """Return active or armed quiet-hours status hint and tone."""
    if not enabled:
        return None, None
    hints: Mapping[str, str] = hub["hints"]
    if is_time_in_window(local_now, start_t, end_t):
        return hints["quiet_active_until"].format(time=end_t.strftime("%H:%M")), "warn"
    return hints["quiet_armed_next"].format(time=start_t.strftime("%H:%M")), "ok"


def build_option_control(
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
            enum_key = defn.enum_section or key
            enum_labels: Mapping[str, str] = hub["enums"].get(enum_key, {})
            for opt in spec.options:
                opts.append({"value": opt, "label": enum_labels.get(opt, opt)})
        ctrl["options"] = opts
    return ctrl


def make_row(
    ctx: EntryHubCtx | None,
    *,
    hub: Mapping[str, Any],
    en_hub: Mapping[str, Any],
    key: str,
    value_display: str,
    is_modified: bool,
    default_display: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    inactive_group: SettingsInactiveGroup | None = None,
    entity_control: SettingsEntityControl | None = None,
    option_control: SettingsOptionControl | None = None,
    extra_keywords: str = "",
    row_id: str | None = None,
    label_override: str | None = None,
    description_override: str | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    """Construct a single localized ``SettingsRowItem`` from catalog metadata."""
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
    is_active_limit = False
    if hint is None and ctx is not None and key in ctx.active_limits:
        hint, tone = ctx.active_limits[key]
        is_active_limit = True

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
    if is_active_limit:
        row["is_active_limit"] = True
    if inactive_group is not None:
        row["inactive_group"] = inactive_group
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


def finalize_group(
    spec: SettingGroupSpec,
    *,
    hub: Mapping[str, Any],
    configured: bool,
    rows: list[SettingsRowItem],
    add_hint_key: str | None = None,
    room_key: str | None = None,
    shared_tents: list[str] | None = None,
) -> SettingsGroupPayload:
    """Wrap rows into a ``SettingsGroupPayload`` with computed modified count."""
    group_titles: Mapping[str, str] = hub["groups"]
    group: SettingsGroupPayload = {
        "key": spec.key,
        "title": group_titles[spec.key],
        "icon": spec.icon,
        "configured": configured,
        "modified_count": sum(1 for r in rows if r["is_modified"]),
        "deep_link": INTEGRATION_SETTINGS_URL,
        "rows": rows,
    }
    if room_key is not None:
        group["room_key"] = room_key
    if shared_tents:
        group["shared_tents"] = list(shared_tents)
    if not configured and add_hint_key is not None:
        group["add_hint"] = str(hub["add_hints"][add_hint_key])
    return group


def build_catalog_scalar_row(
    ctx: EntryHubCtx,
    key: str,
    *,
    source_mapping: Mapping[str, Any] | None = None,
    unit_override: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
) -> SettingsRowItem:
    """Build an inline-editable scalar option row directly from ``settings_catalog``."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    spec = defn.value_spec
    assert spec is not None
    options = source_mapping if source_mapping is not None else ctx.entry.options
    currency = str(getattr(ctx.hass.config, "currency", None) or "EUR")
    raw_val = read_current_option_scalar(options, spec)
    val_display = format_scalar_value_display(
        key, raw_val, lang=ctx.lang, hub=ctx.hub, currency=currency
    )
    def_display = format_scalar_value_display(
        key, spec.default, lang=ctx.lang, hub=ctx.hub, currency=currency
    )
    is_mod = not is_setting_equal(spec, raw_val, spec.default)
    resolved_unit_override = (
        unit_override
        if unit_override is not None
        else (f"{currency}/kWh" if key == "electricity_price_per_kwh" else None)
    )
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=val_display,
        default_display=def_display,
        is_modified=is_mod,
        effective_hint=effective_hint,
        effective_tone=effective_tone,
        option_control=build_option_control(
            key,
            raw_val,
            hub=ctx.hub,
            unit_override=resolved_unit_override,
        ),
    )


def resolve_number_control(
    ctx: EntryHubCtx,
    key: str,
    *,
    subentry_id: str | None = None,
) -> tuple[SettingsEntityControl | None, str | None]:
    """Look up a live ``number.*`` config entity from ``ctx.reg_by_uid``."""
    desc = num_by_key()[key]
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


def resolve_switch_control(
    ctx: EntryHubCtx,
    key: str,
    *,
    subentry_id: str | None = None,
) -> tuple[SettingsEntityControl | None, str | None]:
    """Look up a live ``switch.*`` config entity from ``ctx.reg_by_uid``."""
    desc = switch_by_key()[key]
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


def build_live_number_row(
    ctx: EntryHubCtx,
    key: str,
    *,
    source_mapping: Mapping[str, Any] | None = None,
    subentry_id: str | None = None,
    decimals: int = 1,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    inactive_group: SettingsInactiveGroup | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    """Build a Settings Hub row backed by a live HA ``number`` entity."""
    desc = num_by_key()[key]
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    opts = source_mapping if source_mapping is not None else ctx.entry.options
    val = safe_float(opts.get(desc.option_key), desc.default_value)
    is_mod = abs(val - desc.default_value) > 1e-6
    ctrl, disabled_hint = resolve_number_control(ctx, key, subentry_id=subentry_id)
    hint = effective_hint if effective_hint is not None else disabled_hint
    tone: SettingsHintTone | None = (
        effective_tone if effective_hint is not None else ("info" if disabled_hint else None)
    )
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=format_unit(val, defn.unit, ctx.lang, decimals=decimals),
        default_display=format_unit(desc.default_value, defn.unit, ctx.lang, decimals=decimals),
        is_modified=is_mod,
        effective_hint=hint,
        effective_tone=tone,
        inactive_group=inactive_group,
        entity_control=ctrl,
        sub_block_id=sub_block_id,
        sub_block_label=sub_block_label,
    )


def build_live_switch_row(
    ctx: EntryHubCtx,
    key: str,
    *,
    source_mapping: Mapping[str, Any] | None = None,
    subentry_id: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    """Build a Settings Hub row backed by a live HA ``switch`` entity."""
    desc = switch_by_key()[key]
    opts = source_mapping if source_mapping is not None else ctx.entry.options
    val = bool(opts.get(desc.option_key, desc.default_value))
    is_mod = val != desc.default_value
    ctrl, disabled_hint = resolve_switch_control(ctx, key, subentry_id=subentry_id)
    hint = effective_hint if effective_hint is not None else disabled_hint
    tone: SettingsHintTone | None = (
        effective_tone if effective_hint is not None else ("info" if disabled_hint else None)
    )
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=fmt_bool(val, ctx.hub),
        default_display=fmt_bool(desc.default_value, ctx.hub),
        is_modified=is_mod,
        effective_hint=hint,
        effective_tone=tone,
        entity_control=ctrl,
        sub_block_id=sub_block_id,
        sub_block_label=sub_block_label,
    )


def build_live_select_row(
    ctx: EntryHubCtx,
    key: str,
    *,
    option_key: str,
    default_value: str,
    available_options: Sequence[str],
    enum_section: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    inactive_group: SettingsInactiveGroup | None = None,
) -> tuple[SettingsRowItem, str]:
    """Build a Settings Hub row backed by a live HA ``select`` entity and return ``(row, value)``."""
    labels: Mapping[str, str] = ctx.hub["enums"][enum_section or key]
    raw_val = str(ctx.entry.options.get(option_key, default_value))
    val = raw_val if raw_val in available_options else default_value

    reg_item = ctx.reg_by_uid.get(entity_unique_id(ctx.entry.entry_id, key))
    ctrl: SettingsEntityControl | None = None
    disabled_hint: str | None = None
    if reg_item is not None:
        disabled = reg_item.disabled_by is not None
        ctrl = {
            "entity_id": reg_item.entity_id,
            "domain": "select",
            "options": [{"value": opt, "label": labels.get(opt, opt)} for opt in available_options],
            "disabled_in_registry": disabled,
            "default_value": default_value,
        }
        if disabled:
            disabled_hint = str(ctx.hub["hints"]["entity_disabled_default"])

    hint = disabled_hint or effective_hint
    row = make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=labels.get(val, val),
        default_display=labels.get(default_value, default_value),
        is_modified=val != default_value,
        effective_hint=hint,
        effective_tone=effective_tone if disabled_hint is None else "info",
        inactive_group=inactive_group,
        entity_control=ctrl,
    )
    return row, val


def build_entity_ref_row(
    ctx: EntryHubCtx,
    key: str,
    entity_ids: str | Sequence[str],
    *,
    is_modified: bool = True,
    row_id: str | None = None,
    label_override: str | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    """Build a read-only Settings Hub row summarizing one or more bound HA entity IDs."""
    if isinstance(entity_ids, str):
        value_display = friendly_entity_name(ctx.hass, entity_ids)
        extra_kw = entity_ids
    else:
        eids = list(entity_ids)
        value_display = format_entity_list(ctx.hass, eids, ctx.hub)
        extra_kw = " ".join(eids)
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        row_id=row_id,
        label_override=label_override,
        value_display=value_display,
        is_modified=is_modified,
        extra_keywords=extra_kw,
        sub_block_id=sub_block_id,
        sub_block_label=sub_block_label,
    )
