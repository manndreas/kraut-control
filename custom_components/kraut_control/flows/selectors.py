"""Low-level Voluptuous/Probatio selector and section helpers shared across flow modules."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any, Protocol, overload

import probatio as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentry,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from ..coercion import is_finite_number, is_strict_int
from ..coercion import opt_float as _opt_float
from ..coercion import opt_str as _opt_str
from ..settings_catalog import (
    SETTING_DEFINITIONS_BY_KEY,
    SettingValidationError,
    SettingValueSpec,
    get_numeric_bounds,
    get_setting_spec,
    is_setting_equal,
    normalize_time_str,
    validate_setting_value,
)
from ..settings_catalog.specs import SettingScalarValue

__all__ = [
    "catalog_bool_field",
    "catalog_number_field",
    "catalog_select_field",
    "catalog_time_field",
    "finish_reconfigure",
    "flatten_sections",
    "has_custom_catalog_values",
    "number_field",
    "opt_entities",
    "opt_entity",
    "req_entities",
    "schema_from_fields",
    "section_defaults",
    "section_entry",
    "select_field",
]


def schema_from_fields(*entries: tuple[vol.Marker | str, Any]) -> vol.Schema:
    """Build a Voluptuous/Probatio schema directly from ``(marker, selector)`` pairs."""
    return vol.Schema(dict(entries))


def section_entry(
    key: str,
    fields: Iterable[tuple[vol.Marker | str, Any]],
    *,
    collapsed: bool,
) -> tuple[vol.Optional, section]:
    """Build a collapsible HA ``section(...)`` entry from ``(marker, selector)`` pairs."""
    return (
        vol.Optional(key),
        section(vol.Schema(dict(fields)), {"collapsed": collapsed}),
    )


def section_defaults(defaults: Mapping[str, Any], section_key: str) -> Mapping[str, Any]:
    """Return nested section defaults when present, otherwise fall back to flat stored data."""
    raw = defaults.get(section_key)
    return raw if isinstance(raw, Mapping) else defaults


def flatten_sections(
    user_input: Mapping[str, Any],
    section_keys: Sequence[str],
) -> dict[str, Any]:
    """Flatten collapsible HA section dicts into flat top-level keys."""
    if isinstance(section_keys, (str, bytes)):
        raise TypeError("section_keys must be a sequence of section key names, not a bare string")
    section_key_set = frozenset(section_keys)
    flat: dict[str, Any] = {k: v for k, v in user_input.items() if k not in section_key_set}
    for sec_key in section_keys:
        sec_val = user_input.get(sec_key)
        if isinstance(sec_val, Mapping):
            flat.update(sec_val)
    return flat


class _ReconfigureFlow[TResult](Protocol):
    """Protocol shared by ConfigFlow and ConfigSubentryFlow reconfigure updates."""

    def async_update_and_abort(self, *args: Any, **kwargs: Any) -> TResult: ...
    def async_update_reload_and_abort(self, *args: Any, **kwargs: Any) -> TResult: ...


@overload
def finish_reconfigure(
    flow: ConfigFlow,
    entry: ConfigEntry[Any],
    *,
    title: str,
    data: Mapping[str, object],
    unique_id: str,
    options: Mapping[str, object] | None = None,
    reason: str = "reconfigure_successful",
) -> ConfigFlowResult: ...


@overload
def finish_reconfigure(
    flow: ConfigSubentryFlow,
    entry: ConfigEntry[Any],
    subentry: ConfigSubentry,
    *,
    title: str,
    data: Mapping[str, object],
    unique_id: str,
    reason: str = "reconfigure_successful",
) -> SubentryFlowResult: ...


def finish_reconfigure[TResult](
    flow: _ReconfigureFlow[TResult],
    entry: ConfigEntry[Any],
    subentry: ConfigSubentry | None = None,
    *,
    title: str,
    data: Mapping[str, object],
    unique_id: str,
    options: Mapping[str, object] | None = None,
    reason: str = "reconfigure_successful",
) -> TResult:
    """Update an entry or subentry safely whether its parent entry is loaded or unloaded."""
    targets: tuple[ConfigEntry[Any], ConfigSubentry] | tuple[ConfigEntry[Any]] = (
        (entry, subentry) if subentry is not None else (entry,)
    )
    extra_kwargs: dict[str, Any] = {}
    if subentry is None and options is not None:
        extra_kwargs["options"] = options
    # Loaded entries already reload via _async_reload_entry; avoid double reload.
    if entry.update_listeners:
        return flow.async_update_and_abort(
            *targets,
            title=title,
            data=data,
            unique_id=unique_id,
            reason=reason,
            **extra_kwargs,
        )
    return flow.async_update_reload_and_abort(
        *targets,
        title=title,
        data=data,
        unique_id=unique_id,
        reason=reason,
        reload_even_if_entry_is_unchanged=False,
        **extra_kwargs,
    )


def _coerce_catalog_number(
    spec: SettingValueSpec,
    raw: object,
    *,
    min_value: float,
    max_value: float,
) -> float | int:
    parsed = _opt_float(raw)
    if parsed is None:
        return int(spec.default) if spec.value_type == "int" else float(spec.default)
    clamped = min(max(parsed, min_value), max_value) + 0.0
    return int(round(clamped)) if spec.value_type == "int" else clamped


def _coerce_catalog_bool(spec: SettingValueSpec, raw: object) -> bool:
    return raw if isinstance(raw, bool) else bool(spec.default)


def _coerce_catalog_time(spec: SettingValueSpec, raw: object) -> str:
    if raw is None:
        return normalize_time_str(spec.default)
    try:
        return normalize_time_str(raw)
    except SettingValidationError:
        return normalize_time_str(spec.default)


def _coerce_catalog_select(key: str, spec: SettingValueSpec, raw: object) -> SettingScalarValue:
    if raw is None:
        return spec.default
    try:
        return validate_setting_value(key, raw)
    except SettingValidationError:
        return spec.default


def _coerce_catalog_value(key: str, spec: SettingValueSpec, raw: object) -> SettingScalarValue:
    if spec.value_type == "bool":
        return _coerce_catalog_bool(spec, raw)
    if spec.value_type in ("number", "int"):
        min_val, max_val, _ = get_numeric_bounds(key)
        return _coerce_catalog_number(spec, raw, min_value=min_val, max_value=max_val)
    if spec.value_type == "time":
        return _coerce_catalog_time(spec, raw)
    return _coerce_catalog_select(key, spec, raw)


def has_custom_catalog_values(defaults: Mapping[str, object], keys: Sequence[str]) -> bool:
    """Return True when any catalog setting in ``keys`` differs from its catalog default."""
    if isinstance(keys, (str, bytes)):
        raise TypeError("keys must be a sequence of catalog setting keys, not a bare string")
    for key in keys:
        spec = get_setting_spec(key)
        raw = defaults.get(spec.option_key)
        if raw is None:
            continue
        val = _coerce_catalog_value(key, spec, raw)
        if not is_setting_equal(spec, val, spec.default):
            return True
    return False


def _sanitize_number_default(
    default: float | int,
    *,
    min_value: float,
    max_value: float,
) -> float | int:
    if not is_finite_number(default):
        return float(min_value) + 0.0
    clamped = min(max(float(default), float(min_value)), float(max_value)) + 0.0
    if is_strict_int(default) and clamped.is_integer():
        return int(clamped)
    return clamped


def number_field(
    option_key: str,
    default: float | int,
    *,
    min_value: float,
    max_value: float,
    step: float,
    unit: str | None = None,
    mode: selector.NumberSelectorMode = selector.NumberSelectorMode.BOX,
) -> tuple[vol.Required, selector.NumberSelector]:
    """Build a required numeric selector field with clamped finite defaults."""
    if (
        not is_finite_number(min_value)
        or not is_finite_number(max_value)
        or not is_finite_number(step)
    ):
        raise ValueError("min_value, max_value, and step must be finite numbers")
    if min_value > max_value:
        raise ValueError(f"min_value ({min_value}) must be <= max_value ({max_value})")
    if step <= 0:
        raise ValueError(f"step ({step}) must be > 0")
    safe_default = _sanitize_number_default(default, min_value=min_value, max_value=max_value)
    cfg: selector.NumberSelectorConfig = {
        "min": min_value,
        "max": max_value,
        "step": step,
        "mode": mode,
    }
    if unit:
        cfg["unit_of_measurement"] = unit
    return vol.Required(option_key, default=safe_default), selector.NumberSelector(cfg)


def select_field(
    option_key: str,
    default: str,
    options: Sequence[str],
    *,
    translation_key: str | None = None,
    custom_value: bool = False,
) -> tuple[vol.Required, selector.SelectSelector]:
    """Build a required dropdown select field, omitting invalid non-custom defaults."""
    if isinstance(options, (str, bytes)):
        raise TypeError("options must be a sequence of option strings, not a bare string")
    option_list = list(dict.fromkeys(options))
    cfg: selector.SelectSelectorConfig = {
        "options": option_list,
        "mode": selector.SelectSelectorMode.DROPDOWN,
    }
    if translation_key:
        cfg["translation_key"] = translation_key
    if custom_value:
        cfg["custom_value"] = True
    has_valid_default = isinstance(default, str) and (
        default in option_list or (custom_value and bool(default.strip()))
    )
    marker = (
        vol.Required(option_key, default=default) if has_valid_default else vol.Required(option_key)
    )
    return marker, selector.SelectSelector(cfg)


def catalog_number_field(
    key: str,
    defaults: Mapping[str, object],
    *,
    mode: selector.NumberSelectorMode = selector.NumberSelectorMode.BOX,
) -> tuple[vol.Required, selector.NumberSelector]:
    """Build a required numeric selector field derived from ``settings_catalog``."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    spec = get_setting_spec(key)
    min_val, max_val, step = get_numeric_bounds(key)
    default = _coerce_catalog_number(
        spec,
        defaults.get(spec.option_key),
        min_value=min_val,
        max_value=max_val,
    )
    return number_field(
        spec.option_key,
        default,
        min_value=min_val,
        max_value=max_val,
        step=step,
        unit=defn.unit,
        mode=mode,
    )


def catalog_bool_field(
    key: str,
    defaults: Mapping[str, object],
) -> tuple[vol.Required, selector.BooleanSelector]:
    """Build a required boolean selector field derived from ``settings_catalog``."""
    spec = get_setting_spec(key)
    if spec.value_type != "bool":
        raise ValueError(f"Setting '{key}' is not a boolean setting")
    default = _coerce_catalog_bool(spec, defaults.get(spec.option_key))
    return vol.Required(spec.option_key, default=default), selector.BooleanSelector()


def catalog_time_field(
    key: str,
    defaults: Mapping[str, object],
) -> tuple[vol.Required, selector.TimeSelector]:
    """Build a required time selector field derived from ``settings_catalog``."""
    spec = get_setting_spec(key)
    if spec.value_type != "time":
        raise ValueError(f"Setting '{key}' is not a time setting")
    default = _coerce_catalog_time(spec, defaults.get(spec.option_key))
    return vol.Required(spec.option_key, default=default), selector.TimeSelector()


def catalog_select_field(
    key: str,
    defaults: Mapping[str, object],
) -> tuple[vol.Required, selector.SelectSelector]:
    """Build a required select field derived from ``settings_catalog``."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    spec = get_setting_spec(key)
    if spec.value_type != "select":
        raise ValueError(f"Setting '{key}' is not a select setting")
    coerced = _coerce_catalog_select(key, spec, defaults.get(spec.option_key))
    return select_field(
        spec.option_key,
        str(coerced),
        spec.options,
        translation_key=defn.enum_section or key,
    )


def _entity_selector(
    *,
    domain: str | list[str],
    device_class: str | list[str] | None,
    multiple: bool = False,
) -> selector.EntitySelector:
    cfg: selector.EntitySelectorConfig = (
        {"domain": domain, "multiple": True} if multiple else {"domain": domain}
    )
    if device_class is not None:
        cfg["device_class"] = device_class
    return selector.EntitySelector(cfg)


def _clean_entity_ids(raw: object) -> list[str]:
    if isinstance(raw, str):
        cleaned = _opt_str(raw)
        return [cleaned] if cleaned is not None else []
    if not isinstance(raw, (list, tuple, set, frozenset)):
        return []
    cleaned_ids = [cleaned for item in raw if (cleaned := _opt_str(item)) is not None]
    if isinstance(raw, (set, frozenset)):
        return sorted(set(cleaned_ids))
    return list(dict.fromkeys(cleaned_ids))


def opt_entity(
    key: str,
    defaults: Mapping[str, object],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[vol.Optional, selector.EntitySelector]:
    """Build an optional single-entity selector using ``suggested_value`` so clearing works."""
    current = _opt_str(defaults.get(key))
    # Use suggested_value instead of default so HA lets users clear the selector.
    marker = (
        vol.Optional(key, description={"suggested_value": current})
        if current is not None
        else vol.Optional(key)
    )
    return marker, _entity_selector(domain=domain, device_class=device_class)


def opt_entities(
    key: str,
    defaults: Mapping[str, object],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[vol.Optional, selector.EntitySelector]:
    """Build an optional multi-entity selector using ``suggested_value``."""
    current = _clean_entity_ids(defaults.get(key))
    marker = (
        vol.Optional(key, description={"suggested_value": current})
        if current
        else vol.Optional(key)
    )
    return marker, _entity_selector(domain=domain, device_class=device_class, multiple=True)


def req_entities(
    key: str,
    defaults: Mapping[str, object],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[vol.Required, selector.EntitySelector]:
    """Build a required multi-entity selector using ``suggested_value``."""
    current = _clean_entity_ids(defaults.get(key))
    # Use suggested_value so clearing all sensors still triggers required validation.
    marker = (
        vol.Required(key, description={"suggested_value": current})
        if current
        else vol.Required(key)
    )
    return marker, _entity_selector(domain=domain, device_class=device_class, multiple=True)
