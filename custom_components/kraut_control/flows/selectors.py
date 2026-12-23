"""Low-level Voluptuous/Probatio selector and section helpers shared across flow modules."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import probatio as vol
from homeassistant.helpers import selector

from ..coercion import safe_float as _safe_float
from ..coercion import safe_int as _safe_int
from ..settings_catalog import get_numeric_bounds, get_setting_spec


def section_defaults(defaults: Mapping[str, Any], section_key: str) -> Mapping[str, Any]:
    """Return nested section defaults when present, otherwise fall back to flat stored data."""
    raw = defaults.get(section_key)
    return raw if isinstance(raw, Mapping) else defaults


def flatten_sections(
    user_input: Mapping[str, Any],
    section_keys: Sequence[str],
) -> dict[str, Any]:
    """Flatten collapsible HA section dicts into flat top-level keys."""
    flat = {k: v for k, v in user_input.items() if k not in section_keys}
    for sec_key in section_keys:
        sec_val = user_input.get(sec_key)
        if isinstance(sec_val, Mapping):
            flat.update(sec_val)
    return flat


def number_field(
    option_key: str,
    default: float | int,
    *,
    min_value: float,
    max_value: float,
    step: float,
    unit: str | None = None,
    mode: selector.NumberSelectorMode = selector.NumberSelectorMode.BOX,
) -> tuple[Any, selector.NumberSelector]:
    """Build a required numeric selector field."""
    cfg: selector.NumberSelectorConfig = {
        "min": min_value,
        "max": max_value,
        "step": step,
        "mode": mode,
    }
    if unit is not None:
        cfg["unit_of_measurement"] = unit
    return vol.Required(option_key, default=default), selector.NumberSelector(cfg)


def select_field(
    option_key: str,
    default: str,
    options: Sequence[str],
    *,
    translation_key: str | None = None,
    custom_value: bool = False,
) -> tuple[Any, selector.SelectSelector]:
    """Build a required dropdown select field."""
    cfg: selector.SelectSelectorConfig = {
        "options": list(options),
        "mode": selector.SelectSelectorMode.DROPDOWN,
    }
    if translation_key is not None:
        cfg["translation_key"] = translation_key
    if custom_value:
        cfg["custom_value"] = True
    return vol.Required(option_key, default=default), selector.SelectSelector(cfg)


def catalog_number_field(
    key: str,
    defaults: Mapping[str, Any],
    *,
    unit: str | None = None,
    mode: selector.NumberSelectorMode = selector.NumberSelectorMode.BOX,
) -> tuple[Any, selector.NumberSelector]:
    """Build a required numeric selector field derived from ``settings_catalog``."""
    spec = get_setting_spec(key)
    min_val, max_val, step = get_numeric_bounds(key)
    default: int | float = (
        _safe_int(defaults.get(spec.option_key), int(spec.default))
        if spec.value_type == "int"
        else _safe_float(defaults.get(spec.option_key), float(spec.default))
    )
    return number_field(
        spec.option_key,
        default,
        min_value=min_val,
        max_value=max_val,
        step=step,
        unit=unit,
        mode=mode,
    )


def catalog_bool_field(
    key: str,
    defaults: Mapping[str, Any],
) -> tuple[Any, selector.BooleanSelector]:
    """Build a required boolean selector field derived from ``settings_catalog``."""
    spec = get_setting_spec(key)
    return (
        vol.Required(spec.option_key, default=bool(defaults.get(spec.option_key, spec.default))),
        selector.BooleanSelector(),
    )


def catalog_time_field(
    key: str,
    defaults: Mapping[str, Any],
) -> tuple[Any, selector.TimeSelector]:
    """Build a required time selector field derived from ``settings_catalog``."""
    spec = get_setting_spec(key)
    return (
        vol.Required(spec.option_key, default=defaults.get(spec.option_key, spec.default)),
        selector.TimeSelector(),
    )


def catalog_select_field(
    key: str,
    defaults: Mapping[str, Any],
    *,
    translation_key: str,
) -> tuple[Any, selector.SelectSelector]:
    """Build a required select field derived from ``settings_catalog``."""
    spec = get_setting_spec(key)
    raw = defaults.get(spec.option_key)
    raw_str = str(raw if raw is not None else spec.default)
    safe_val = raw_str if raw_str in spec.options else str(spec.default)
    return select_field(
        spec.option_key,
        safe_val,
        spec.options,
        translation_key=translation_key,
    )


def opt_entity(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    """Build an optional single-entity selector using ``suggested_value`` so clearing works."""
    current = defaults.get(key)
    # Use suggested_value instead of default so HA lets users clear the selector.
    marker = (
        vol.Optional(key, description={"suggested_value": current})
        if current
        else vol.Optional(key)
    )
    cfg = (
        selector.EntitySelectorConfig(domain=domain, device_class=device_class)
        if device_class is not None
        else selector.EntitySelectorConfig(domain=domain)
    )
    return marker, selector.EntitySelector(cfg)


def opt_entities(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    """Build an optional multi-entity selector using ``suggested_value``."""
    raw = defaults.get(key)
    current = (
        [e for e in raw if isinstance(e, str) and e] if isinstance(raw, (list, tuple, set)) else []
    )
    marker = (
        vol.Optional(key, description={"suggested_value": current})
        if current
        else vol.Optional(key)
    )
    cfg = (
        selector.EntitySelectorConfig(domain=domain, device_class=device_class, multiple=True)
        if device_class is not None
        else selector.EntitySelectorConfig(domain=domain, multiple=True)
    )
    return marker, selector.EntitySelector(cfg)


def req_entities(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    """Build a required multi-entity selector using ``suggested_value``."""
    raw = defaults.get(key)
    current = (
        [e for e in raw if isinstance(e, str) and e] if isinstance(raw, (list, tuple, set)) else []
    )
    # Use suggested_value so clearing all sensors still triggers required validation.
    marker = (
        vol.Required(key, description={"suggested_value": current})
        if current
        else vol.Required(key)
    )
    cfg = (
        selector.EntitySelectorConfig(domain=domain, device_class=device_class, multiple=True)
        if device_class is not None
        else selector.EntitySelectorConfig(domain=domain, multiple=True)
    )
    return marker, selector.EntitySelector(cfg)
