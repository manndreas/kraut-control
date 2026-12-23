"""Shared numeric, attribute, and option-matching helpers for hardware adapters."""

from __future__ import annotations

import math
from typing import Any, overload

from homeassistant.core import State

from ..entity_state import supported_features

__all__ = [
    "attr_float",
    "finite_num",
    "match_option",
    "supported_features",
]


def finite_num(value: Any) -> float | None:
    """Return ``float(value)`` for finite non-bool numbers, else ``None``."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return None


@overload
def attr_float(state: State | None, attr: str) -> float | None: ...


@overload
def attr_float(state: State | None, attr: str, default: float) -> float: ...


def attr_float(state: State | None, attr: str, default: float | None = None) -> float | None:
    """Read a finite float attribute from ``state``, returning ``default`` if absent/invalid."""
    if state is None:
        return default
    val = finite_num(state.attributes.get(attr))
    return val if val is not None else default


def match_option(state: State | None, attr_key: str, desired: str) -> str | None:
    """Match ``desired`` case-insensitively against a state's option list when present.

    Returns ``desired`` unchanged when ``state`` or its option list is unavailable, or
    ``None`` when an explicit non-empty option list does not contain ``desired``.
    """
    if state is None:
        return desired
    raw_opts = state.attributes.get(attr_key)
    if not isinstance(raw_opts, (list, tuple)) or not raw_opts:
        return desired
    wanted = desired.strip().lower()
    for opt in raw_opts:
        if str(opt).strip().lower() == wanted:
            return str(opt)
    return None
