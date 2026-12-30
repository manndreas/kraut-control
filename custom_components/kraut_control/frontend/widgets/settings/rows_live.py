"""Shared Settings Hub row builders, catalog scalar rows, and live HA control resolvers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, time
from functools import lru_cache
from types import MappingProxyType
from typing import TYPE_CHECKING, Final, Literal, Protocol, cast, overload

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ....adapters.discovery import resolve_tent_bindings
from ....bindings import TentBindingsResolution
from ....coercion import is_strict_int, opt_str, safe_float, strict_finite_float
from ....coordinator.config import parse_time_value
from ....engine import is_time_in_window
from ....i18n import format_unit
from ....identifiers import entity_unique_id, friendly_entity_name
from ....models import KrautControlConfigEntry
from ....settings_catalog import (
    INTEGRATION_SETTINGS_URL,
    SETTING_DEFINITIONS_BY_KEY,
    SettingDefinition,
    SettingGroupSpec,
    SettingScalarValue,
    SettingValueSpec,
    get_setting_spec,
    is_setting_equal,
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
from .actions import format_scalar_value_display

if TYPE_CHECKING:
    from ....number import KrautControlNumberDescription
    from ....switch import KrautControlSwitchDescription

__all__ = [
    "EntryHubCtx",
    "SettingsHubLocale",
    "build_catalog_scalar_row",
    "build_entity_ref_row",
    "build_live_number_row",
    "build_live_select_row",
    "build_live_switch_row",
    "build_option_control",
    "finalize_group",
    "fmt_bool",
    "fmt_hhmm_str",
    "format_entity_list",
    "make_row",
    "num_by_key",
    "quiet_window_hint",
    "read_entity_id_list",
    "resolve_number_control",
    "resolve_switch_control",
    "switch_by_key",
]

_FLOAT_MODIFIED_EPSILON: Final = 1e-6

type _HubFlatSection = Literal["groups", "sources", "menus", "values", "hints", "add_hints"]
type _HubNestedSection = Literal["enums", "items"]


class SettingsHubLocale(Protocol):
    """Read-only structural contract for a localized ``settings_hub`` i18n mapping."""

    @overload
    def __getitem__(self, key: _HubFlatSection) -> Mapping[str, str]: ...

    @overload
    def __getitem__(self, key: _HubNestedSection) -> Mapping[str, Mapping[str, str]]: ...

    @overload
    def __getitem__(self, key: str) -> object: ...


type _HubMapping = SettingsHubLocale | Mapping[str, object]


def _hub_flat(hub: _HubMapping, section: _HubFlatSection) -> Mapping[str, str]:
    """Return a flat ``str -> str`` section from a Settings Hub locale mapping."""
    return cast(Mapping[str, str], hub[section])


def _hub_nested(hub: _HubMapping, section: _HubNestedSection) -> Mapping[str, Mapping[str, str]]:
    """Return a nested ``str -> Mapping[str, str]`` section from a Settings Hub locale mapping."""
    return cast(Mapping[str, Mapping[str, str]], hub[section])


def _canonical_str(value: object) -> str | None:
    """Return a plain ``str`` for ``str``/``StrEnum`` values, or ``None`` for non-strings."""
    # Use str.__str__ so legacy (str, Enum) subclasses yield their value instead of "Cls.MEMBER".
    return str.__str__(value) if isinstance(value, str) else None


def _strict_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``."""
    return raw if isinstance(raw, bool) else default


def _opt_finite_float(raw: object) -> float | None:
    """Return finite ``float(raw)`` with ``-0.0`` normalized to ``0.0``, or ``None``."""
    val = strict_finite_float(raw)
    return None if val is None else val + 0.0


def _clamp_to_bounds(
    value: float,
    *,
    min_value: float | None,
    max_value: float | None,
) -> float:
    """Clamp finite ``value`` to optional finite bounds and canonicalize ``-0.0``."""
    clamped = value
    if (lower := strict_finite_float(min_value)) is not None:
        clamped = max(lower, clamped)
    if (upper := strict_finite_float(max_value)) is not None:
        clamped = min(upper, clamped)
    return clamped + 0.0


def _coerce_int_select_option(raw: object, spec: SettingValueSpec) -> int:
    """Coerce ``raw`` into an allowed integer select option or ``spec.default``."""
    default_int = int(spec.default)
    if isinstance(raw, str):
        stripped = raw.strip(" \t")
        if stripped.isascii() and stripped.isdigit():
            canonical = stripped.lstrip("0") or "0"
            if canonical in spec.options:
                return int(canonical)
        return default_int
    if is_strict_int(raw):
        candidate = raw
    elif (val_f := strict_finite_float(raw)) is not None and val_f.is_integer():
        candidate = int(val_f)
    else:
        return default_int
    # Compare as Python ints so huge integers never hit int_max_str_digits via str().
    return candidate if candidate in {int(opt) for opt in spec.options} else default_int


def _coerce_option_scalar(spec: SettingValueSpec, raw: object) -> SettingScalarValue:
    """Coerce an untrusted option value to a validated, bounded catalog scalar."""
    if spec.value_type == "bool":
        return _strict_bool(raw, bool(spec.default))
    if spec.value_type == "time":
        return parse_time_value(raw, default_str=str(spec.default)).strftime("%H:%M:%S")
    if spec.value_type == "select":
        if spec.store_as_int:
            return _coerce_int_select_option(raw, spec)
        raw_str = _canonical_str(raw)
        return raw_str if raw_str is not None and raw_str in spec.options else str(spec.default)
    default_num = float(spec.default) + 0.0
    clamped = _clamp_to_bounds(
        safe_float(raw, default_num),
        min_value=spec.min_value,
        max_value=spec.max_value,
    )
    if spec.value_type == "int":
        return int(round(clamped))
    return clamped


@lru_cache(maxsize=1)
def num_by_key() -> Mapping[str, KrautControlNumberDescription]:
    """Return number entity descriptions indexed by key."""
    # Lazy import breaks coordinator -> frontend -> number -> coordinator cycle.
    from ....number import LUNG_ROOM_NUMBER_DESCRIPTIONS, NUMBER_DESCRIPTIONS

    return MappingProxyType(
        {d.key: d for d in (*NUMBER_DESCRIPTIONS, *LUNG_ROOM_NUMBER_DESCRIPTIONS)}
    )


@lru_cache(maxsize=1)
def switch_by_key() -> Mapping[str, KrautControlSwitchDescription]:
    """Return switch entity descriptions indexed by key."""
    # Lazy import breaks coordinator -> frontend -> switch -> coordinator cycle.
    from ....switch import LUNG_ROOM_SWITCH_DESCRIPTIONS, SWITCH_DESCRIPTIONS

    return MappingProxyType(
        {d.key: d for d in (*SWITCH_DESCRIPTIONS, *LUNG_ROOM_SWITCH_DESCRIPTIONS)}
    )


def read_entity_id_list(raw: object) -> list[str]:
    """Normalize a single entity ID string or sequence into a deduplicated clean list."""
    if isinstance(raw, str):
        cleaned = opt_str(raw)
        return [cleaned] if cleaned is not None else []
    if not isinstance(raw, Sequence) or isinstance(raw, (bytes, bytearray, memoryview)):
        return []
    out: list[str] = []
    seen_lower: set[str] = set()
    for item in raw:
        cleaned = opt_str(item)
        if cleaned is None:
            continue
        key = cleaned.lower()
        if key not in seen_lower:
            seen_lower.add(key)
            out.append(cleaned)
    return out


@dataclass(slots=True)
class EntryHubCtx:
    """Per-growbox shared context passed across Settings Hub group builders."""

    hass: HomeAssistant
    entity_reg: er.EntityRegistry
    lang: str
    hub: SettingsHubLocale
    en_hub: SettingsHubLocale
    entry: KrautControlConfigEntry
    reg_by_uid: dict[str, er.RegistryEntry]
    active_limits: dict[str, tuple[str, SettingsHintTone]]
    shared_room_tents: dict[str, list[str]]
    now_utc: datetime
    local_now: time
    bindings_resolution: TentBindingsResolution | None = None

    def resolved_bindings(self) -> TentBindingsResolution:
        """Return cached resolved bindings for ``self.entry``, resolving lazily if unset."""
        if self.bindings_resolution is None:
            self.bindings_resolution = resolve_tent_bindings(
                self.hass,
                data=self.entry.data,
                options=self.entry.options,
                subentries=self.entry.subentries.values(),
            )
        return self.bindings_resolution


def fmt_hhmm_str(raw: object, default_str: str) -> str:
    """Format a time value as ``HH:MM``."""
    parsed = parse_time_value(raw, default_str=default_str)
    return parsed.strftime("%H:%M")


def fmt_bool(value: bool, hub: _HubMapping) -> str:
    """Format a boolean setting using localized on/off labels."""
    vals = _hub_flat(hub, "values")
    return vals["on"] if value else vals["off"]


def format_entity_list(hass: HomeAssistant, entity_ids: Sequence[str], hub: _HubMapping) -> str:
    """Format entity IDs as comma-separated friendly names or a localized unset marker."""
    cleaned = read_entity_id_list(entity_ids)
    if not cleaned:
        return str(_hub_flat(hub, "values")["not_set"])
    return ", ".join(friendly_entity_name(hass, eid) for eid in cleaned)


def quiet_window_hint(
    enabled: bool,
    start_t: time,
    end_t: time,
    local_now: time,
    hub: _HubMapping,
) -> tuple[str | None, SettingsHintTone | None]:
    """Return active or armed quiet-hours status hint and tone."""
    if not enabled:
        return None, None
    hints = _hub_flat(hub, "hints")
    if is_time_in_window(local_now, start_t, end_t):
        return hints["quiet_active_until"].format(time=end_t.strftime("%H:%M")), "warn"
    return hints["quiet_armed_next"].format(time=start_t.strftime("%H:%M")), "ok"


def _format_option_control_value(
    spec: SettingValueSpec,
    coerced: SettingScalarValue,
) -> float | bool | str:
    """Convert a coerced catalog scalar into its inline ``SettingsOptionControl`` wire value."""
    if spec.value_type == "time":
        return str(coerced)[:5]
    if spec.value_type == "select" and spec.store_as_int:
        return str(int(coerced))
    return coerced


def _attach_option_bounds(ctrl: SettingsOptionControl, spec: SettingValueSpec) -> None:
    """Populate optional finite numeric bounds on ``ctrl``."""
    if (min_val := _opt_finite_float(spec.min_value)) is not None:
        ctrl["min"] = min_val
    if (max_val := _opt_finite_float(spec.max_value)) is not None:
        ctrl["max"] = max_val
    if (step_val := _opt_finite_float(spec.step)) is not None:
        ctrl["step"] = step_val


def _build_option_select_choices(
    key: str,
    defn: SettingDefinition,
    spec: SettingValueSpec,
    hub: _HubMapping,
) -> list[SettingsSelectOption]:
    """Build localized option choices for an inline ``select`` option control."""
    if key == "camera_snapshots_per_day":
        vals = _hub_flat(hub, "values")
        return [
            {
                "value": opt,
                "label": vals["snapshots_per_day"].format(count=cnt)
                if (cnt := int(opt)) > 0
                else vals["off"],
            }
            for opt in spec.options
        ]
    enum_key = defn.enum_section or key
    enum_labels = _hub_nested(hub, "enums").get(enum_key, {})
    return [{"value": opt, "label": enum_labels.get(opt, opt)} for opt in spec.options]


def build_option_control(
    key: str,
    raw_value: object,
    *,
    hub: _HubMapping,
    unit_override: str | None = None,
) -> SettingsOptionControl | None:
    """Build inline ``SettingsOptionControl`` metadata from the catalog ``value_spec``."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    spec = defn.value_spec
    if spec is None or spec.scope == "lung_room":
        return None
    coerced_raw = _coerce_option_scalar(spec, raw_value)
    coerced_default = _coerce_option_scalar(spec, spec.default)
    ctrl: SettingsOptionControl = {
        "value_type": spec.value_type,
        "raw_value": _format_option_control_value(spec, coerced_raw),
        "default_value": _format_option_control_value(spec, coerced_default),
        "mid_run_risky": spec.mid_run_risky,
        "scope": "global" if spec.scope == "global" else "growbox",
    }
    _attach_option_bounds(ctrl, spec)
    if (resolved_unit := opt_str(unit_override) or opt_str(defn.unit)) is not None:
        ctrl["unit"] = resolved_unit
    if spec.value_type == "select":
        ctrl["options"] = _build_option_select_choices(key, defn, spec, hub)
    return ctrl


def _resolve_row_hint(
    ctx: EntryHubCtx | None,
    key: str,
    effective_hint: str | None,
    effective_tone: SettingsHintTone | None,
) -> tuple[str | None, SettingsHintTone | None, bool]:
    """Resolve effective row hint, tone, and whether it came from an active engine limit."""
    if (clean_hint := opt_str(effective_hint)) is not None:
        return clean_hint, effective_tone, False
    if ctx is not None and (active := ctx.active_limits.get(key)) is not None:
        limit_hint, limit_tone = active
        if (clean_limit := opt_str(limit_hint)) is not None:
            return clean_limit, limit_tone, True
    return None, None, False


def _row_can_reset(
    is_modified: bool,
    entity_control: SettingsEntityControl | None,
    option_control: SettingsOptionControl | None,
) -> bool:
    """Return True when a modified row exposes an enabled inline control for one-click reset."""
    if not is_modified:
        return False
    if option_control is not None:
        return True
    return entity_control is not None and not entity_control.get("disabled_in_registry", False)


def _build_row_keywords(
    *,
    base_keywords: str,
    en_label: str,
    label: str,
    value_display: str,
    extra_keywords: str,
    entity_control: SettingsEntityControl | None,
    sub_block_label: str | None,
) -> str:
    """Assemble cleaned space-separated search keywords for one Settings Hub row."""
    parts: list[str] = [base_keywords, en_label, label, value_display, extra_keywords]
    if entity_control is not None:
        parts.append(entity_control["entity_id"])
    if sub_block_label is not None:
        parts.append(sub_block_label)
    return " ".join(cleaned for part in parts if (cleaned := opt_str(part)) is not None)


def _attach_row_state_fields(
    row: SettingsRowItem,
    *,
    is_active_limit: bool,
    inactive_group: SettingsInactiveGroup | None,
    hint: str | None,
    tone: SettingsHintTone | None,
    entity_control: SettingsEntityControl | None,
    option_control: SettingsOptionControl | None,
) -> None:
    """Attach optional status, hint, and inline-control metadata to ``row``."""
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


def make_row(
    ctx: EntryHubCtx | None,
    *,
    hub: _HubMapping,
    en_hub: _HubMapping,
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
    item_loc = _hub_nested(hub, "items")[key]
    item_en = _hub_nested(en_hub, "items")[key]
    label = opt_str(label_override) or item_loc["label"]
    description = opt_str(description_override) or item_loc["desc"]
    hint, tone, is_active_limit = _resolve_row_hint(ctx, key, effective_hint, effective_tone)
    clean_sub_id = opt_str(sub_block_id)
    clean_sub_label = opt_str(sub_block_label)
    entry_id = ctx.entry.entry_id if ctx is not None else "global"

    row: SettingsRowItem = {
        "id": opt_str(row_id) or f"{entry_id}:{key}",
        "key": key,
        "group": defn.group,
        "label": label,
        "description": description,
        "source": defn.source,
        "source_label": str(_hub_flat(hub, "sources")[defn.source]),
        "menu_path": str(_hub_flat(hub, "menus")[defn.menu_key]),
        "deep_link": INTEGRATION_SETTINGS_URL,
        "value_display": value_display,
        "is_modified": is_modified,
        "is_expert": defn.is_expert,
        "requires_reload": defn.requires_reload,
        "keywords": _build_row_keywords(
            base_keywords=defn.keywords,
            en_label=item_en["label"],
            label=label,
            value_display=value_display,
            extra_keywords=extra_keywords,
            entity_control=entity_control,
            sub_block_label=clean_sub_label,
        ),
        "entry_id": entry_id,
        "can_reset": _row_can_reset(is_modified, entity_control, option_control),
    }
    if (clean_default := opt_str(default_display)) is not None:
        row["default_display"] = clean_default
    if (clean_unit := opt_str(defn.unit)) is not None:
        row["unit"] = clean_unit
    if clean_sub_id is not None:
        row["sub_block_id"] = clean_sub_id
    if clean_sub_label is not None:
        row["sub_block_label"] = clean_sub_label
    _attach_row_state_fields(
        row,
        is_active_limit=is_active_limit,
        inactive_group=inactive_group,
        hint=hint,
        tone=tone,
        entity_control=entity_control,
        option_control=option_control,
    )
    return row


def finalize_group(
    spec: SettingGroupSpec,
    *,
    hub: _HubMapping,
    configured: bool,
    rows: list[SettingsRowItem],
    add_hint_key: str | None = None,
    room_key: str | None = None,
    shared_tents: list[str] | None = None,
) -> SettingsGroupPayload:
    """Wrap rows into a ``SettingsGroupPayload`` with computed modified count."""
    group_titles = _hub_flat(hub, "groups")
    group: SettingsGroupPayload = {
        "key": spec.key,
        "title": group_titles[spec.key],
        "icon": spec.icon,
        "configured": configured,
        "modified_count": sum(1 for r in rows if r["is_modified"]),
        "deep_link": INTEGRATION_SETTINGS_URL,
        "rows": list(rows),
    }
    if (clean_room_key := opt_str(room_key)) is not None:
        group["room_key"] = clean_room_key
    if shared_tents:
        cleaned_tents = [name for tent in shared_tents if (name := opt_str(tent)) is not None]
        if cleaned_tents:
            group["shared_tents"] = cleaned_tents
    if not configured and (clean_hint_key := opt_str(add_hint_key)) is not None:
        group["add_hint"] = str(_hub_flat(hub, "add_hints")[clean_hint_key])
    return group


def build_catalog_scalar_row(
    ctx: EntryHubCtx,
    key: str,
    *,
    source_mapping: Mapping[str, object] | None = None,
    unit_override: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
) -> SettingsRowItem:
    """Build an inline-editable scalar option row directly from ``settings_catalog``."""
    spec = get_setting_spec(key)
    options = source_mapping if source_mapping is not None else ctx.entry.options
    currency = opt_str(getattr(getattr(ctx.hass, "config", None), "currency", None)) or "EUR"
    raw_val = _coerce_option_scalar(spec, options.get(spec.option_key))
    hub_mapping = cast(Mapping[str, object], ctx.hub)
    val_display = format_scalar_value_display(
        key, raw_val, lang=ctx.lang, hub=hub_mapping, currency=currency
    )
    def_display = format_scalar_value_display(
        key, spec.default, lang=ctx.lang, hub=hub_mapping, currency=currency
    )
    is_mod = not is_setting_equal(spec, raw_val, spec.default)
    resolved_unit_override = opt_str(unit_override) or (
        f"{currency}/kWh" if key == "electricity_price_per_kwh" else None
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


def _lookup_live_registry_entry(
    ctx: EntryHubCtx,
    entity_key: str,
    *,
    subentry_id: str | None = None,
) -> tuple[str, bool, str | None] | None:
    """Return ``(entity_id, disabled, disabled_hint)`` for a live config entity, or ``None``."""
    clean_sub: str | None = None
    if subentry_id is not None:
        clean_sub = opt_str(subentry_id)
        if clean_sub is None:
            return None
    uid = entity_unique_id(ctx.entry.entry_id, entity_key, subentry_id=clean_sub)
    reg_item = ctx.reg_by_uid.get(uid)
    if reg_item is None:
        return None
    entity_id = opt_str(reg_item.entity_id)
    if entity_id is None:
        return None
    disabled = reg_item.disabled_by is not None
    disabled_hint = (
        str(_hub_flat(ctx.hub, "hints")["entity_disabled_default"]) if disabled else None
    )
    return entity_id, disabled, disabled_hint


def _merge_live_hint(
    effective_hint: str | None,
    effective_tone: SettingsHintTone | None,
    disabled_hint: str | None,
) -> tuple[str | None, SettingsHintTone | None]:
    """Prefer explicit effective hint over registry-disabled hint for live number/switch rows."""
    if (clean_hint := opt_str(effective_hint)) is not None:
        return clean_hint, effective_tone
    if disabled_hint is not None:
        return disabled_hint, "info"
    return None, None


def resolve_number_control(
    ctx: EntryHubCtx,
    key: str,
    *,
    subentry_id: str | None = None,
) -> tuple[SettingsEntityControl | None, str | None]:
    """Look up a live ``number.*`` config entity from ``ctx.reg_by_uid``."""
    desc = num_by_key()[key]
    reg_info = _lookup_live_registry_entry(ctx, desc.key, subentry_id=subentry_id)
    if reg_info is None:
        return None, None
    entity_id, disabled, disabled_hint = reg_info
    ctrl: SettingsEntityControl = {
        "entity_id": entity_id,
        "domain": "number",
        "min": _opt_finite_float(desc.native_min_value),
        "max": _opt_finite_float(desc.native_max_value),
        "step": _opt_finite_float(desc.native_step),
        "unit": opt_str(SETTING_DEFINITIONS_BY_KEY[key].unit),
        "disabled_in_registry": disabled,
        "default_value": _opt_finite_float(desc.default_value),
    }
    return ctrl, disabled_hint


def resolve_switch_control(
    ctx: EntryHubCtx,
    key: str,
    *,
    subentry_id: str | None = None,
) -> tuple[SettingsEntityControl | None, str | None]:
    """Look up a live ``switch.*`` config entity from ``ctx.reg_by_uid``."""
    desc = switch_by_key()[key]
    reg_info = _lookup_live_registry_entry(ctx, desc.key, subentry_id=subentry_id)
    if reg_info is None:
        return None, None
    entity_id, disabled, disabled_hint = reg_info
    ctrl: SettingsEntityControl = {
        "entity_id": entity_id,
        "domain": "switch",
        "disabled_in_registry": disabled,
        "default_value": bool(desc.default_value),
    }
    return ctrl, disabled_hint


def build_live_number_row(
    ctx: EntryHubCtx,
    key: str,
    *,
    source_mapping: Mapping[str, object] | None = None,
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
    # Clamp & normalize -0.0 to match KrautControlConfigNumber.native_value and engine config.
    default_val = _clamp_to_bounds(
        desc.default_value,
        min_value=desc.native_min_value,
        max_value=desc.native_max_value,
    )
    val = _clamp_to_bounds(
        safe_float(opts.get(desc.option_key), default_val),
        min_value=desc.native_min_value,
        max_value=desc.native_max_value,
    )
    is_mod = abs(val - default_val) > _FLOAT_MODIFIED_EPSILON
    ctrl, disabled_hint = resolve_number_control(ctx, key, subentry_id=subentry_id)
    hint, tone = _merge_live_hint(effective_hint, effective_tone, disabled_hint)
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=format_unit(val, defn.unit, ctx.lang, decimals=decimals),
        default_display=format_unit(default_val, defn.unit, ctx.lang, decimals=decimals),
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
    source_mapping: Mapping[str, object] | None = None,
    subentry_id: str | None = None,
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    """Build a Settings Hub row backed by a live HA ``switch`` entity."""
    desc = switch_by_key()[key]
    opts = source_mapping if source_mapping is not None else ctx.entry.options
    # Strict bool coercion mirrors KrautControlConfigSwitch.is_on and coordinator._safe_bool.
    val = _strict_bool(opts.get(desc.option_key), desc.default_value)
    is_mod = val != desc.default_value
    ctrl, disabled_hint = resolve_switch_control(ctx, key, subentry_id=subentry_id)
    hint, tone = _merge_live_hint(effective_hint, effective_tone, disabled_hint)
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


def _clean_unique_options(options: Sequence[str]) -> list[str]:
    """Return deduplicated non-blank option values in original order."""
    out: list[str] = []
    seen: set[str] = set()
    for raw in options:
        cleaned = opt_str(raw)
        if cleaned is not None and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
    return out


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
    section_key = opt_str(enum_section) or key
    labels = _hub_nested(ctx.hub, "enums").get(section_key, {})
    clean_default = default_value.strip()
    clean_options = _clean_unique_options(available_options)
    raw_val = _canonical_str(ctx.entry.options.get(option_key))
    val = raw_val if raw_val is not None and raw_val in clean_options else clean_default

    ctrl: SettingsEntityControl | None = None
    disabled_hint: str | None = None
    if (reg_info := _lookup_live_registry_entry(ctx, key)) is not None:
        entity_id, disabled, disabled_hint = reg_info
        ctrl = {
            "entity_id": entity_id,
            "domain": "select",
            "options": [{"value": opt, "label": labels.get(opt, opt)} for opt in clean_options],
            "disabled_in_registry": disabled,
            "default_value": clean_default,
        }

    hint = disabled_hint if disabled_hint is not None else opt_str(effective_hint)
    tone: SettingsHintTone | None = "info" if disabled_hint is not None else effective_tone
    row = make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        value_display=labels.get(val, val),
        default_display=labels.get(clean_default, clean_default),
        is_modified=val != clean_default,
        effective_hint=hint,
        effective_tone=tone,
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
    effective_hint: str | None = None,
    effective_tone: SettingsHintTone | None = None,
    sub_block_id: str | None = None,
    sub_block_label: str | None = None,
) -> SettingsRowItem:
    """Build a read-only Settings Hub row summarizing one or more bound HA entity IDs."""
    eids = read_entity_id_list(entity_ids)
    return make_row(
        ctx,
        hub=ctx.hub,
        en_hub=ctx.en_hub,
        key=key,
        row_id=row_id,
        label_override=label_override,
        value_display=format_entity_list(ctx.hass, eids, ctx.hub),
        is_modified=is_modified,
        effective_hint=effective_hint,
        effective_tone=effective_tone,
        extra_keywords=" ".join(eids),
        sub_block_id=sub_block_id,
        sub_block_label=sub_block_label,
    )
