"""Admin-only Settings Hub write, export, and import handlers (#26 Stage 2 & Stage 3)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...cameras import resolve_configured_cameras
from ...coercion import safe_float
from ...const import CONF_PPFD_SENSOR
from ...engine import LightIntensityMode
from ...i18n import format_number, normalize_language, t_section
from ...identifiers import entry_display_name
from ...models import KrautControlConfigEntry
from ...settings_catalog import (
    EXPORTABLE_SETTING_KEYS,
    SETTING_DEFINITIONS_BY_KEY,
    SETTINGS_EXPORT_SCHEMA_VERSION,
    SettingDefinition,
    SettingScalarValue,
    SettingValidationError,
    SettingValueSpec,
    is_setting_equal,
    normalize_time_str,
    validate_setting_value,
)
from ..panel import async_sync_sidebar_dashboard
from ..schemas import (
    SettingsExportPayload,
    SettingsImportDiffItem,
    SettingsImportResultPayload,
    SettingsUpdateResultPayload,
)
from ..subscriptions import async_notify_frontend_update
from .common import _loaded_entries, _resolve_entry_for_widget

_ENUM_SECTION_BY_KEY: dict[str, str] = {
    "fusion_strategy": "fusion_strategy",
    "light_intensity_mode": "light_intensity_mode",
    "camera_view": "camera_view",
    "auto_export_format": "export_format",
}

_DECIMALS_BY_KEY: dict[str, int] = {
    "lux_to_ppfd_factor": 4,
    "vpd_offset": 2,
    "electricity_price_per_kwh": 2,
    "day_temp_offset": 1,
    "night_temp_offset": 1,
    "day_leaf_temp_offset": 1,
    "night_leaf_temp_offset": 1,
    "lung_room_min_temp": 1,
    "lung_room_max_temp": 1,
}


_COUPLED_MIN_MAX_PAIRS: tuple[tuple[str, str], ...] = (
    ("min_exhaust_speed", "max_exhaust_speed"),
    ("min_circulation_speed", "max_circulation_speed"),
)


def resolve_target_entry(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve a loaded growbox ConfigEntry by explicit ``entry_id`` or growbox name."""
    loaded = _loaded_entries(hass)
    if entry_id:
        for entry in loaded:
            if entry.entry_id == entry_id:
                return entry
        return None
    if growbox:
        return _resolve_entry_for_widget(hass, growbox=growbox)
    return loaded[0] if loaded else None


def read_current_option_scalar(
    options: Mapping[str, Any],
    spec: SettingValueSpec,
) -> SettingScalarValue:
    """Read and coerce a scalar setting value from ``entry.options`` with catalog defaults."""
    raw = options.get(spec.option_key)
    if spec.value_type == "bool":
        return bool(spec.default if raw is None else raw)
    if spec.value_type == "time":
        raw_str = str(raw) if isinstance(raw, str) and raw.strip() else str(spec.default)
        try:
            return normalize_time_str(raw_str)
        except SettingValidationError:
            return normalize_time_str(str(spec.default))
    if spec.value_type == "select":
        if spec.store_as_int:
            val_int = int(round(safe_float(raw, float(spec.default))))
            return val_int if str(val_int) in spec.options else int(spec.default)
        val_str = str(raw) if isinstance(raw, str) else str(spec.default)
        return val_str if val_str in spec.options else str(spec.default)
    if spec.value_type == "int":
        return int(round(safe_float(raw, float(spec.default))))
    return safe_float(raw, float(spec.default))


def format_scalar_value_display(
    key: str,
    value: SettingScalarValue,
    *,
    lang: str,
    hub: Mapping[str, Any],
    currency: str = "EUR",
) -> str:
    """Format a validated scalar setting value for human display in import diffs & rows."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    spec = defn.value_spec
    assert spec is not None
    vals: Mapping[str, str] = hub["values"]
    if spec.value_type == "bool":
        return vals["on"] if bool(value) else vals["off"]
    if spec.value_type == "time":
        return normalize_time_str(str(value))[:5]
    if spec.value_type == "select":
        if key == "camera_snapshots_per_day":
            count = int(value)
            return vals["snapshots_per_day"].format(count=count) if count > 0 else vals["off"]
        enum_map: Mapping[str, str] = hub["enums"][_ENUM_SECTION_BY_KEY[key]]
        return enum_map.get(str(value), str(value))
    if key == "electricity_price_per_kwh":
        return f"{format_number(float(value), lang, decimals=2)} {currency}/kWh"
    decimals = _DECIMALS_BY_KEY.get(key, 0)
    num_str = format_number(float(value), lang, decimals=decimals)
    if not defn.unit:
        return num_str
    return f"{num_str}{defn.unit}" if defn.unit == "%" else f"{num_str} {defn.unit}"


def _check_entry_preconditions(
    entry: KrautControlConfigEntry,
    key: str,
    value: SettingScalarValue,
) -> None:
    """Enforce cross-field hardware preconditions shared with OptionsFlow."""
    if (
        key == "camera_snapshots_per_day"
        and int(value) > 0
        and not resolve_configured_cameras(entry.options)
    ):
        raise SettingValidationError(
            "camera_required_for_snapshots",
            "Configure a tent camera before enabling daily snapshots.",
        )
    if (
        key == "light_intensity_mode"
        and str(value) == LightIntensityMode.PPFD_TARGET.value
        and not str(entry.options.get(CONF_PPFD_SENSOR) or "").strip()
    ):
        raise SettingValidationError(
            "ppfd_sensor_required",
            "Configure a PPFD/Lux sensor before enabling PPFD target mode.",
        )


def _apply_options_in_place(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    new_opts: dict[str, Any],
) -> bool:
    """Persist ``entry.options`` without triggering a full config-entry reload."""
    coord = entry.runtime_data.coordinator
    armed = bool(entry.update_listeners)
    if armed:
        coord.suppress_next_reload()
    try:
        changed = hass.config_entries.async_update_entry(entry, options=new_opts)
    except Exception:
        if armed:
            coord.consume_reload_suppression()
        raise
    if armed and not changed:
        coord.consume_reload_suppression()
    return changed


def _serialize_export_value(
    spec: SettingValueSpec, value: SettingScalarValue
) -> SettingScalarValue:
    if spec.value_type == "time":
        return normalize_time_str(str(value))[:5]
    return value


async def async_update_setting_action(
    hass: HomeAssistant,
    *,
    key: str,
    value: Any = None,
    reset: bool = False,
    entry_id: str | None = None,
    growbox: str | None = None,
) -> SettingsUpdateResultPayload:
    """Validate and persist a single scalar setting change for ``kraut_control/update_setting``."""
    defn = SETTING_DEFINITIONS_BY_KEY.get(key)
    if defn is None:
        raise SettingValidationError("unknown_setting", f"Unknown setting '{key}'.")
    spec = defn.value_spec
    if spec is None:
        raise SettingValidationError(
            "not_editable", f"Setting '{key}' must be changed in the Home Assistant flow."
        )

    validated = (
        validate_setting_value(key, spec.default) if reset else validate_setting_value(key, value)
    )

    if spec.scope == "global":
        loaded = _loaded_entries(hass)
        if not loaded:
            raise SettingValidationError("growbox_not_found", "No loaded KrautControl growbox.")
        for item in loaded:
            _apply_options_in_place(hass, item, {**item.options, spec.option_key: validated})
        if spec.sync_sidebar:
            await async_sync_sidebar_dashboard(hass)
        async_notify_frontend_update(hass, topic="config")
        return {
            "ok": True,
            "entry_id": "global",
            "key": key,
            "value": validated,
            "reloaded": False,
        }

    entry = resolve_target_entry(hass, entry_id=entry_id, growbox=growbox)
    if entry is None:
        raise SettingValidationError("growbox_not_found", "Growbox not found.")

    coord = entry.runtime_data.coordinator
    if spec.scope == "lung_room":
        if coord.lung_room_subentry is None:
            raise SettingValidationError(
                "lung_room_not_configured", "No Lung Room configured for this growbox."
            )
        lr_val: float | bool = validated if isinstance(validated, bool) else float(validated)
        await coord.async_update_lung_room_setting(spec.option_key, lr_val)
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
        return {
            "ok": True,
            "entry_id": entry.entry_id,
            "key": key,
            "value": validated,
            "reloaded": False,
        }

    _check_entry_preconditions(entry, key, validated)
    unset_key = spec.unset_on_default and (reset or is_setting_equal(spec, validated, spec.default))

    if defn.requires_reload:
        new_opts = dict(entry.options)
        if unset_key:
            new_opts.pop(spec.option_key, None)
        else:
            new_opts[spec.option_key] = validated
        changed = hass.config_entries.async_update_entry(entry, options=new_opts)
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
        return {
            "ok": True,
            "entry_id": entry.entry_id,
            "key": key,
            "value": _serialize_export_value(spec, validated),
            "reloaded": bool(changed and entry.update_listeners),
        }

    if unset_key:
        new_opts = dict(entry.options)
        new_opts.pop(spec.option_key, None)
        _apply_options_in_place(hass, entry, new_opts)
        await coord.async_refresh()
    else:
        await coord.async_update_option_value(spec.option_key, validated)
    if spec.sync_sidebar:
        await async_sync_sidebar_dashboard(hass)
    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
    return {
        "ok": True,
        "entry_id": entry.entry_id,
        "key": key,
        "value": _serialize_export_value(spec, validated),
        "reloaded": False,
    }


def build_export_settings_response(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
) -> SettingsExportPayload:
    """Export pure scalar growbox settings (excluding all entity IDs and PII) (#26 Stage 3)."""
    entry = resolve_target_entry(hass, entry_id=entry_id, growbox=growbox)
    if entry is None:
        raise SettingValidationError("growbox_not_found", "Growbox not found.")

    diff: dict[str, SettingScalarValue] = {}
    all_settings: dict[str, SettingScalarValue] = {}
    for key in EXPORTABLE_SETTING_KEYS:
        defn = SETTING_DEFINITIONS_BY_KEY[key]
        spec = defn.value_spec
        if spec is None or spec.scope != "growbox":
            continue
        cur = read_current_option_scalar(entry.options, spec)
        serialized = _serialize_export_value(spec, cur)
        all_settings[key] = serialized
        if not is_setting_equal(spec, cur, spec.default):
            diff[key] = serialized

    return {
        "schema_version": SETTINGS_EXPORT_SCHEMA_VERSION,
        "exported_at_utc": dt_util.utcnow().isoformat(),
        "growbox": entry_display_name(entry),
        "entry_id": entry.entry_id,
        "diff_count": len(diff),
        "diff": diff,
        "all_settings": all_settings,
    }


def _extract_import_mapping(raw_settings: Mapping[str, Any]) -> Mapping[str, Any]:
    """Accept either a flat ``{key: value}`` map or a full KrautControl export envelope."""
    all_section = raw_settings.get("all_settings")
    if isinstance(all_section, Mapping):
        return {str(k): v for k, v in all_section.items()}
    diff_section = raw_settings.get("diff")
    if isinstance(diff_section, Mapping):
        return {str(k): v for k, v in diff_section.items()}
    return raw_settings


def _plan_import_changes(
    entry: KrautControlConfigEntry,
    raw_settings: Mapping[str, Any],
    *,
    lang: str,
    hub: Mapping[str, Any],
    currency: str,
) -> tuple[
    dict[str, tuple[SettingDefinition, SettingValueSpec, SettingScalarValue]],
    list[SettingsImportDiffItem],
    list[str],
    dict[str, str],
]:
    """Validate an import payload against growbox-scoped scalar specs and compute diffs."""
    items_i18n: Mapping[str, Mapping[str, str]] = hub["items"]
    exportable_set = set(EXPORTABLE_SETTING_KEYS)
    validated_updates: dict[
        str, tuple[SettingDefinition, SettingValueSpec, SettingScalarValue]
    ] = {}
    changes: list[SettingsImportDiffItem] = []
    skipped_keys: list[str] = []
    invalid_keys: dict[str, str] = {}

    for key, raw_val in _extract_import_mapping(raw_settings).items():
        if not isinstance(key, str) or key not in exportable_set:
            skipped_keys.append(str(key))
            continue
        defn = SETTING_DEFINITIONS_BY_KEY[key]
        spec = defn.value_spec
        if spec is None or spec.scope != "growbox":
            skipped_keys.append(key)
            continue
        try:
            validated = validate_setting_value(key, raw_val)
            _check_entry_preconditions(entry, key, validated)
        except SettingValidationError as err:
            invalid_keys[key] = err.code
            continue

        cur = read_current_option_scalar(entry.options, spec)
        if is_setting_equal(spec, cur, validated):
            continue

        validated_updates[key] = (defn, spec, validated)
        changes.append(
            {
                "key": key,
                "label": items_i18n[key]["label"],
                "current_display": format_scalar_value_display(
                    key, cur, lang=lang, hub=hub, currency=currency
                ),
                "next_display": format_scalar_value_display(
                    key, validated, lang=lang, hub=hub, currency=currency
                ),
                "mid_run_risky": spec.mid_run_risky,
                "requires_reload": defn.requires_reload,
            }
        )
    # Validate coupled min <= max bounds (including single-sided imports against stored state)
    # so dry-run previews match applied options 100% without silent partner clamping.
    for min_key, max_key in _COUPLED_MIN_MAX_PAIRS:
        if min_key in invalid_keys or max_key in invalid_keys:
            continue
        min_in_updates = min_key in validated_updates
        max_in_updates = max_key in validated_updates
        if not min_in_updates and not max_in_updates:
            continue
        min_spec = SETTING_DEFINITIONS_BY_KEY[min_key].value_spec
        max_spec = SETTING_DEFINITIONS_BY_KEY[max_key].value_spec
        assert min_spec is not None and max_spec is not None
        eff_min = float(
            validated_updates[min_key][2]
            if min_in_updates
            else read_current_option_scalar(entry.options, min_spec)
        )
        eff_max = float(
            validated_updates[max_key][2]
            if max_in_updates
            else read_current_option_scalar(entry.options, max_spec)
        )
        if eff_min > eff_max:
            if min_in_updates:
                invalid_keys[min_key] = "min_exceeds_max"
                validated_updates.pop(min_key, None)
            if max_in_updates:
                invalid_keys[max_key] = "min_exceeds_max"
                validated_updates.pop(max_key, None)

    if invalid_keys:
        changes = [item for item in changes if item["key"] not in invalid_keys]

    return validated_updates, changes, skipped_keys, invalid_keys


async def async_import_settings_action(
    hass: HomeAssistant,
    *,
    settings: Mapping[str, Any],
    dry_run: bool = True,
    entry_id: str | None = None,
    growbox: str | None = None,
    language: str | None = None,
) -> SettingsImportResultPayload:
    """Validate, preview, or atomically apply imported scalar growbox settings (#26 Stage 3)."""
    entry = resolve_target_entry(hass, entry_id=entry_id, growbox=growbox)
    if entry is None:
        raise SettingValidationError("growbox_not_found", "Growbox not found.")

    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    hub: dict[str, Any] = t_section(resolved_lang, "settings_hub")
    currency = str(getattr(hass.config, "currency", None) or "EUR")

    validated_updates, changes, skipped_keys, invalid_keys = _plan_import_changes(
        entry,
        settings,
        lang=resolved_lang,
        hub=hub,
        currency=currency,
    )
    requires_reload = any(item["requires_reload"] for item in changes)
    has_mid_run_risky = any(item["mid_run_risky"] for item in changes)

    if dry_run or invalid_keys or not validated_updates:
        return {
            "ok": len(invalid_keys) == 0,
            "dry_run": dry_run,
            "entry_id": entry.entry_id,
            "applied_count": 0,
            "skipped_keys": skipped_keys,
            "invalid_keys": invalid_keys,
            "changes": changes,
            "requires_reload": requires_reload,
            "has_mid_run_risky": has_mid_run_risky,
        }

    new_opts: dict[str, Any] = dict(entry.options)
    needs_sidebar_sync = False
    for _key, (_defn, spec, validated) in validated_updates.items():
        if spec.unset_on_default and is_setting_equal(spec, validated, spec.default):
            new_opts.pop(spec.option_key, None)
        else:
            new_opts[spec.option_key] = validated
        if spec.sync_sidebar:
            needs_sidebar_sync = True

    if requires_reload:
        hass.config_entries.async_update_entry(entry, options=new_opts)
    else:
        _apply_options_in_place(hass, entry, new_opts)
        await entry.runtime_data.coordinator.async_refresh()
        if needs_sidebar_sync:
            await async_sync_sidebar_dashboard(hass)

    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
    return {
        "ok": True,
        "dry_run": False,
        "entry_id": entry.entry_id,
        "applied_count": len(validated_updates),
        "skipped_keys": skipped_keys,
        "invalid_keys": {},
        "changes": changes,
        "requires_reload": requires_reload,
        "has_mid_run_risky": has_mid_run_risky,
    }
