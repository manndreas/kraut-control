"""Low-level Voluptuous/Probatio selector helpers shared across flow schema modules."""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any

import probatio as vol
from homeassistant.helpers import selector


def _safe_float(value: Any, default: float) -> float:
    """Return finite float parsed from ``value``, falling back to ``default``."""
    if value is None or isinstance(value, bool):
        return default
    try:
        parsed = float(value)
    except TypeError, ValueError:
        return default
    return parsed if math.isfinite(parsed) else default


def _safe_int(value: Any, default: int) -> int:
    """Return finite int parsed from ``value``, falling back to ``default``."""
    if value is None or isinstance(value, bool):
        return default
    try:
        parsed = float(value)
    except TypeError, ValueError:
        return default
    return int(parsed) if math.isfinite(parsed) else default


def _section_defaults(defaults: Mapping[str, Any], section_key: str) -> Mapping[str, Any]:
    """Return nested section defaults when present, otherwise fall back to flat stored data."""
    raw = defaults.get(section_key)
    return raw if isinstance(raw, Mapping) else defaults


def _opt_entity(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    current = defaults.get(key)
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


def _opt_entities(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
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


def _req_entities(
    key: str,
    defaults: Mapping[str, Any],
    *,
    domain: str | list[str],
    device_class: str | list[str] | None = None,
) -> tuple[Any, selector.EntitySelector]:
    raw = defaults.get(key)
    current = (
        [e for e in raw if isinstance(e, str) and e] if isinstance(raw, (list, tuple, set)) else []
    )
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
