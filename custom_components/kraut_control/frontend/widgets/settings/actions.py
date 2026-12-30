"""Admin-only Settings Hub write, export, and import handlers."""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ....cameras import resolve_configured_cameras
from ....coercion import ensure_utc, opt_str, safe_float, safe_int, strict_finite_float
from ....const import CONF_GENETICS_TYPE, CONF_PPFD_SENSOR, OPT_MANUAL_TARGET_MODE
from ....coordinator.config import update_entry_in_place
from ....engine import LightIntensityMode, OperatingMode
from ....i18n import format_unit, t, t_section
from ....identifiers import entry_display_name
from ....models import KrautControlConfigEntry
from ....settings_catalog import (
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
from ...panel import async_sync_sidebar_dashboard
from ...schemas import (
    SettingsExportPayload,
    SettingsImportDiffItem,
    SettingsImportResultPayload,
    SettingsUpdateResultPayload,
)
from ...subscriptions import async_notify_frontend_update
from ..common import _loaded_entries, _resolve_entry_for_widget, resolve_widget_language

type _ValidatedUpdate = tuple[SettingDefinition, SettingValueSpec, SettingScalarValue]

_COUPLED_MIN_MAX_PAIRS: Final[tuple[tuple[str, str], ...]] = (
    ("min_exhaust_speed", "max_exhaust_speed"),
    ("min_circulation_speed", "max_circulation_speed"),
)
_EXPORTABLE_SETTING_KEY_SET: Final[frozenset[str]] = frozenset(EXPORTABLE_SETTING_KEYS)
_DEFAULT_CURRENCY: Final = "EUR"


def _require_value_spec(key: str) -> tuple[SettingDefinition, SettingValueSpec]:
    """Return ``(defn, spec)`` for a scalar setting key or raise ``KeyError``."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    if defn.value_spec is None:
        raise KeyError(f"Setting '{key}' has no scalar value_spec")
    return defn, defn.value_spec


def _hub_submap(mapping: Mapping[str, object], key: str) -> Mapping[str, object]:
    """Return a nested mapping from an i18n hub section, or an empty mapping if absent."""
    raw = mapping.get(key)
    return raw if isinstance(raw, Mapping) else {}


def _hub_text(mapping: Mapping[str, object], key: str, fallback: str = "") -> str:
    """Return a localized string entry from an i18n mapping, falling back safely."""
    raw = mapping.get(key)
    return raw if isinstance(raw, str) else fallback


def resolve_target_entry(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
) -> KrautControlConfigEntry | None:
    """Resolve a loaded growbox ConfigEntry by explicit ``entry_id`` or growbox name."""
    return _resolve_entry_for_widget(hass, entry_id=opt_str(entry_id), growbox=opt_str(growbox))


def _read_int_select_option(raw: object, spec: SettingValueSpec) -> int:
    """Coerce a stored integer-select option strictly, falling back to ``spec.default``."""
    default_int = int(spec.default)
    if isinstance(raw, bool):
        return default_int
    # Compare as Python ints so huge integers never hit int_max_str_digits via str().
    allowed = {int(opt) for opt in spec.options}
    if isinstance(raw, str):
        stripped = raw.strip(" \t")
        if not (stripped.isascii() and stripped.isdigit()):
            return default_int
        candidate = int(stripped.lstrip("0") or "0")
    elif isinstance(raw, int):
        candidate = int(raw)
    elif (val_f := strict_finite_float(raw)) is not None and val_f.is_integer():
        candidate = int(val_f)
    else:
        return default_int
    return candidate if candidate in allowed else default_int


def read_current_option_scalar(
    options: Mapping[str, object],
    spec: SettingValueSpec,
) -> SettingScalarValue:
    """Read and coerce a scalar setting value from ``entry.options`` with catalog defaults."""
    raw = options.get(spec.option_key)
    if spec.value_type == "bool":
        return raw if isinstance(raw, bool) else bool(spec.default)
    if spec.value_type == "time":
        if isinstance(raw, str):
            try:
                return normalize_time_str(raw)
            except SettingValidationError:
                pass
        return normalize_time_str(str(spec.default))
    if spec.value_type == "select":
        if spec.store_as_int:
            return _read_int_select_option(raw, spec)
        val_str = str(raw) if isinstance(raw, str) else str(spec.default)
        return val_str if val_str in spec.options else str(spec.default)
    # Canonicalize IEEE-754 negative zero (-0.0 -> 0.0) for clean exports and UI controls.
    parsed = safe_float(raw, float(spec.default)) + 0.0
    if spec.value_type == "int":
        return int(round(parsed))
    return parsed


def _read_entry_setting_scalar(
    entry: KrautControlConfigEntry,
    key: str,
    spec: SettingValueSpec,
) -> SettingScalarValue:
    """Read the effective scalar setting from entry data (for genetics) or options."""
    if key == "genetics_type":
        raw_genetics = opt_str(entry.data.get(CONF_GENETICS_TYPE))
        if raw_genetics is None:
            raw_genetics = opt_str(
                entry.runtime_data.coordinator.stored_state.current_run_metadata.genetics_type
            )
        return read_current_option_scalar({CONF_GENETICS_TYPE: raw_genetics}, spec)
    return read_current_option_scalar(entry.options, spec)


def format_scalar_value_display(
    key: str,
    value: SettingScalarValue,
    *,
    lang: str,
    hub: Mapping[str, object],
    currency: str = _DEFAULT_CURRENCY,
) -> str:
    """Format a validated scalar setting value for human display in import diffs & rows."""
    defn, spec = _require_value_spec(key)
    vals = _hub_submap(hub, "values")
    if spec.value_type == "bool":
        return _hub_text(vals, "on") if value is True else _hub_text(vals, "off")
    if spec.value_type == "time":
        return normalize_time_str(str(value))[:5]
    if spec.value_type == "select":
        if key == "camera_snapshots_per_day":
            count = safe_int(value, 0)
            return (
                _hub_text(vals, "snapshots_per_day").format(count=count)
                if count > 0
                else _hub_text(vals, "off")
            )
        enum_section = defn.enum_section or key
        enum_map = _hub_submap(_hub_submap(hub, "enums"), enum_section)
        text_val = str(value)
        return _hub_text(enum_map, text_val, text_val)
    decimals = defn.decimals or 0
    resolved_currency = opt_str(currency) or _DEFAULT_CURRENCY
    unit = f"{resolved_currency}/kWh" if key == "electricity_price_per_kwh" else defn.unit
    return format_unit(safe_float(value, math.nan), unit, lang, decimals=decimals)


def _check_entry_preconditions(
    entry: KrautControlConfigEntry,
    key: str,
    value: SettingScalarValue,
    *,
    lang: str = "en",
) -> None:
    """Enforce cross-field hardware preconditions shared with OptionsFlow."""
    if (
        key == "camera_snapshots_per_day"
        and safe_int(value, 0) > 0
        and not resolve_configured_cameras(entry.options)
    ):
        raise SettingValidationError(
            "camera_required_for_snapshots",
            t(lang, "backend_widgets.errors.camera_required_for_snapshots"),
        )
    if (
        key == "light_intensity_mode"
        and str(value) == LightIntensityMode.PPFD_TARGET.value
        and opt_str(entry.options.get(CONF_PPFD_SENSOR)) is None
    ):
        raise SettingValidationError(
            "ppfd_sensor_required",
            t(lang, "backend_widgets.errors.ppfd_sensor_required"),
        )


def _serialize_export_value(
    spec: SettingValueSpec, value: SettingScalarValue
) -> SettingScalarValue:
    """Serialize a validated scalar value for export and WS action responses."""
    if spec.value_type == "time":
        return normalize_time_str(str(value))[:5]
    if type(value) is float and value == 0.0:
        return 0.0
    return value


async def _async_update_global_setting(
    hass: HomeAssistant,
    *,
    key: str,
    spec: SettingValueSpec,
    validated: SettingScalarValue,
    lang: str,
) -> SettingsUpdateResultPayload:
    """Persist a global-scoped scalar setting across all active loaded growboxes."""
    loaded = _loaded_entries(hass)
    if not loaded:
        raise SettingValidationError(
            "growbox_not_found",
            t(lang, "backend_widgets.errors.no_loaded_growbox"),
        )
    for item in loaded:
        update_entry_in_place(
            hass,
            item,
            options={**item.options, spec.option_key: validated},
            coordinator=item.runtime_data.coordinator,
        )
    if spec.sync_sidebar:
        await async_sync_sidebar_dashboard(hass)
    async_notify_frontend_update(hass, topic="config")
    return {
        "ok": True,
        "entry_id": "global",
        "key": key,
        "value": _serialize_export_value(spec, validated),
        "reloaded": False,
    }


async def _async_update_lung_room_setting_action(
    entry: KrautControlConfigEntry,
    *,
    key: str,
    spec: SettingValueSpec,
    validated: SettingScalarValue,
    lang: str,
) -> SettingsUpdateResultPayload:
    """Persist a Lung-Room scoped scalar setting via the coordinator's shared-room writer."""
    coord = entry.runtime_data.coordinator
    if coord.lung_room_subentry is None:
        raise SettingValidationError(
            "lung_room_not_configured",
            t(lang, "backend_widgets.errors.lung_room_not_configured"),
        )
    lr_val: float | bool = validated if isinstance(validated, bool) else float(validated)
    # async_update_lung_room_setting already refreshes and emits topic="config" for target + siblings.
    await coord.async_update_lung_room_setting(spec.option_key, lr_val)
    return {
        "ok": True,
        "entry_id": entry.entry_id,
        "key": key,
        "value": _serialize_export_value(spec, validated),
        "reloaded": False,
    }


async def _async_update_growbox_setting(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    *,
    key: str,
    defn: SettingDefinition,
    spec: SettingValueSpec,
    validated: SettingScalarValue,
    reset: bool,
    lang: str,
) -> SettingsUpdateResultPayload:
    """Persist a growbox-scoped scalar option with precondition checks and reload handling."""
    _check_entry_preconditions(entry, key, validated, lang=lang)
    if key == "genetics_type":
        # Single source of truth: update both entry.data and active run metadata without reload.
        await entry.runtime_data.coordinator.async_update_run_metadata(genetics_type=str(validated))
        return {
            "ok": True,
            "entry_id": entry.entry_id,
            "key": key,
            "value": _serialize_export_value(spec, validated),
            "reloaded": False,
        }
    unset_key = spec.unset_on_default and (reset or is_setting_equal(spec, validated, spec.default))

    if defn.requires_reload:
        new_opts: dict[str, object] = dict(entry.options)
        if unset_key:
            new_opts.pop(spec.option_key, None)
        else:
            new_opts[spec.option_key] = validated
        # Capture listeners before async_update_entry because eager task execution can advance
        # _async_reload_entry -> async_unload and clear entry.update_listeners synchronously.
        had_listeners = bool(entry.update_listeners)
        changed = hass.config_entries.async_update_entry(entry, options=new_opts)
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
        return {
            "ok": True,
            "entry_id": entry.entry_id,
            "key": key,
            "value": _serialize_export_value(spec, validated),
            "reloaded": bool(changed and had_listeners),
        }

    # async_update_option_value handles tick_lock, PI reset, refresh, notify, and sidebar sync.
    await entry.runtime_data.coordinator.async_update_option_value(
        spec.option_key,
        validated,
        unset=unset_key,
    )
    return {
        "ok": True,
        "entry_id": entry.entry_id,
        "key": key,
        "value": _serialize_export_value(spec, validated),
        "reloaded": False,
    }


async def async_update_setting_action(
    hass: HomeAssistant,
    *,
    key: str,
    value: object = None,
    reset: bool = False,
    entry_id: str | None = None,
    growbox: str | None = None,
    language: str | None = None,
) -> SettingsUpdateResultPayload:
    """Validate and persist a single scalar setting change for ``kraut_control/update_setting``."""
    resolved_lang = resolve_widget_language(hass, language)
    defn = SETTING_DEFINITIONS_BY_KEY.get(key)
    if defn is None:
        raise SettingValidationError(
            "unknown_setting",
            t(resolved_lang, "backend_widgets.errors.unknown_setting", key=key),
        )
    spec = defn.value_spec
    if spec is None:
        raise SettingValidationError(
            "not_editable",
            t(resolved_lang, "backend_widgets.errors.must_edit_in_ha_flow", key=key),
        )

    validated = (
        validate_setting_value(key, spec.default, language=resolved_lang)
        if reset
        else validate_setting_value(key, value, language=resolved_lang)
    )

    if spec.scope == "global":
        return await _async_update_global_setting(
            hass,
            key=key,
            spec=spec,
            validated=validated,
            lang=resolved_lang,
        )

    entry = resolve_target_entry(hass, entry_id=entry_id, growbox=growbox)
    if entry is None:
        raise SettingValidationError(
            "growbox_not_found",
            t(resolved_lang, "backend_widgets.errors.growbox_not_found"),
        )

    if spec.scope == "lung_room":
        return await _async_update_lung_room_setting_action(
            entry,
            key=key,
            spec=spec,
            validated=validated,
            lang=resolved_lang,
        )

    return await _async_update_growbox_setting(
        hass,
        entry,
        key=key,
        defn=defn,
        spec=spec,
        validated=validated,
        reset=reset,
        lang=resolved_lang,
    )


def build_export_settings_response(
    hass: HomeAssistant,
    *,
    entry_id: str | None = None,
    growbox: str | None = None,
    language: str | None = None,
) -> SettingsExportPayload:
    """Export pure scalar growbox settings (excluding all entity IDs and PII)."""
    entry = resolve_target_entry(hass, entry_id=entry_id, growbox=growbox)
    if entry is None:
        resolved_lang = resolve_widget_language(hass, language)
        raise SettingValidationError(
            "growbox_not_found",
            t(resolved_lang, "backend_widgets.errors.growbox_not_found"),
        )

    diff: dict[str, float | bool | str] = {}
    all_settings: dict[str, float | bool | str] = {}
    for key in EXPORTABLE_SETTING_KEYS:
        _defn, spec = _require_value_spec(key)
        cur = _read_entry_setting_scalar(entry, key, spec)
        serialized = _serialize_export_value(spec, cur)
        all_settings[key] = serialized
        if not is_setting_equal(spec, cur, spec.default):
            diff[key] = serialized

    return {
        "schema_version": SETTINGS_EXPORT_SCHEMA_VERSION,
        "exported_at_utc": ensure_utc(dt_util.utcnow()).isoformat(),
        "growbox": entry_display_name(entry),
        "entry_id": entry.entry_id,
        "diff_count": len(diff),
        "diff": diff,
        "all_settings": all_settings,
    }


def _extract_import_items(
    raw_settings: Mapping[str, object],
) -> tuple[tuple[object, object], ...]:
    """Extract ``(key, value)`` pairs from a flat map or KrautControl export envelope.

    Preserves exact key objects without stringifying so non-string keys in envelopes
    are consistently rejected by the ``isinstance(key, str)`` guard.
    """
    all_section = raw_settings.get("all_settings")
    if isinstance(all_section, Mapping):
        return tuple(all_section.items())
    diff_section = raw_settings.get("diff")
    if isinstance(diff_section, Mapping):
        return tuple(diff_section.items())
    return tuple(raw_settings.items())


def _effective_bound_value(
    entry: KrautControlConfigEntry,
    key: str,
    validated_updates: Mapping[str, _ValidatedUpdate],
) -> float:
    """Return the effective post-import numeric bound for one side of a coupled pair."""
    if key in validated_updates:
        return float(validated_updates[key][2])
    _defn, spec = _require_value_spec(key)
    return float(read_current_option_scalar(entry.options, spec))


def _validate_coupled_min_max_pairs(
    entry: KrautControlConfigEntry,
    validated_updates: dict[str, _ValidatedUpdate],
    invalid_keys: dict[str, str],
) -> None:
    """Reject contradictory min > max pairs (including single-sided imports vs stored state)."""
    # Dry-run previews must match applied options 100% without silent partner clamping.
    for min_key, max_key in _COUPLED_MIN_MAX_PAIRS:
        if min_key in invalid_keys or max_key in invalid_keys:
            continue
        updated_pair = [k for k in (min_key, max_key) if k in validated_updates]
        if not updated_pair:
            continue
        eff_min = _effective_bound_value(entry, min_key, validated_updates)
        eff_max = _effective_bound_value(entry, max_key, validated_updates)
        if eff_min > eff_max:
            for bad_key in updated_pair:
                invalid_keys[bad_key] = "min_exceeds_max"
                validated_updates.pop(bad_key, None)


def _plan_import_changes(
    entry: KrautControlConfigEntry,
    raw_settings: Mapping[str, object],
    *,
    lang: str,
    hub: Mapping[str, object],
    currency: str,
) -> tuple[
    dict[str, _ValidatedUpdate],
    list[SettingsImportDiffItem],
    list[str],
    dict[str, str],
]:
    """Validate an import payload against growbox-scoped scalar specs and compute diffs."""
    items_i18n = _hub_submap(hub, "items")
    validated_updates: dict[str, _ValidatedUpdate] = {}
    changes: list[SettingsImportDiffItem] = []
    skipped_keys: list[str] = []
    invalid_keys: dict[str, str] = {}

    for key, raw_val in _extract_import_items(raw_settings):
        if not isinstance(key, str) or key not in _EXPORTABLE_SETTING_KEY_SET:
            skipped_keys.append(str(key))
            continue
        defn, spec = _require_value_spec(key)
        try:
            validated = validate_setting_value(key, raw_val, language=lang)
            _check_entry_preconditions(entry, key, validated, lang=lang)
        except SettingValidationError as err:
            invalid_keys[key] = err.code
            continue

        cur = _read_entry_setting_scalar(entry, key, spec)
        if is_setting_equal(spec, cur, validated):
            continue

        validated_updates[key] = (defn, spec, validated)
        changes.append(
            {
                "key": key,
                "label": _hub_text(_hub_submap(items_i18n, key), "label", key),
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

    _validate_coupled_min_max_pairs(entry, validated_updates, invalid_keys)
    if invalid_keys:
        changes = [item for item in changes if item["key"] not in invalid_keys]

    return validated_updates, changes, skipped_keys, invalid_keys


def _build_updated_options(
    base_options: Mapping[str, object],
    validated_updates: Mapping[str, _ValidatedUpdate],
) -> tuple[dict[str, object], bool]:
    """Merge validated scalar option updates into ``base_options`` and report sidebar sync need."""
    new_opts: dict[str, object] = dict(base_options)
    needs_sidebar_sync = False
    for _defn, spec, validated in validated_updates.values():
        if spec.unset_on_default and is_setting_equal(spec, validated, spec.default):
            new_opts.pop(spec.option_key, None)
        else:
            new_opts[spec.option_key] = validated
        if spec.sync_sidebar:
            needs_sidebar_sync = True
    return new_opts, needs_sidebar_sync


async def _async_apply_import_updates(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    validated_updates: Mapping[str, _ValidatedUpdate],
    *,
    requires_reload: bool,
    lang: str,
) -> None:
    """Persist validated import updates atomically, honoring reload and PI-reset invariants."""
    coord = entry.runtime_data.coordinator
    genetics_update = validated_updates.get("genetics_type")
    option_updates = {k: v for k, v in validated_updates.items() if k != "genetics_type"}

    if genetics_update is not None:
        if coord.is_unloading:
            raise SettingValidationError(
                "growbox_not_found",
                t(lang, "backend_widgets.errors.growbox_not_found"),
            )
        await coord.async_update_run_metadata(genetics_type=str(genetics_update[2]))
        if not option_updates:
            return

    async with coord.tick_lock:
        if coord.is_unloading:
            raise SettingValidationError(
                "growbox_not_found",
                t(lang, "backend_widgets.errors.growbox_not_found"),
            )
        new_opts, needs_sidebar_sync = _build_updated_options(entry.options, option_updates)
        if (
            entry.options.get(OPT_MANUAL_TARGET_MODE) != new_opts.get(OPT_MANUAL_TARGET_MODE)
            and coord.stored_state.operating_mode is OperatingMode.MANUAL
        ):
            # Persist climate-loop PI reset before updating entry.options so failed saves
            # roll back atomically without leaving entry.options diverged from counters.
            await coord._async_reset_manual_climate_loop_locked()
            if coord.is_unloading:
                return
            # Re-snapshot entry.options after awaiting so concurrent option edits survive.
            new_opts, needs_sidebar_sync = _build_updated_options(entry.options, option_updates)
        if not requires_reload:
            update_entry_in_place(
                hass,
                entry,
                options=new_opts,
                coordinator=coord,
            )

    if coord.is_unloading:
        return
    if requires_reload:
        reload_opts, _ = _build_updated_options(entry.options, option_updates)
        hass.config_entries.async_update_entry(entry, options=reload_opts)
        async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")
        return
    await coord.async_refresh()
    if needs_sidebar_sync:
        await async_sync_sidebar_dashboard(hass)
    async_notify_frontend_update(hass, entry_id=entry.entry_id, topic="config")


async def async_import_settings_action(
    hass: HomeAssistant,
    *,
    settings: Mapping[str, object],
    dry_run: bool = True,
    entry_id: str | None = None,
    growbox: str | None = None,
    language: str | None = None,
) -> SettingsImportResultPayload:
    """Validate, preview, or atomically apply imported scalar growbox settings."""
    resolved_lang = resolve_widget_language(hass, language)
    entry = resolve_target_entry(hass, entry_id=entry_id, growbox=growbox)
    if entry is None:
        raise SettingValidationError(
            "growbox_not_found",
            t(resolved_lang, "backend_widgets.errors.growbox_not_found"),
        )

    hub = t_section(resolved_lang, "settings_hub")
    currency = opt_str(getattr(hass.config, "currency", None)) or _DEFAULT_CURRENCY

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

    await _async_apply_import_updates(
        hass,
        entry,
        validated_updates,
        requires_reload=requires_reload,
        lang=resolved_lang,
    )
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
