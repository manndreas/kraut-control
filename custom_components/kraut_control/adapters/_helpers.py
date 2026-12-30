"""Shared numeric, attribute, error-formatting, and option-matching helpers for hardware adapters."""

from __future__ import annotations

import unicodedata
from typing import overload

from homeassistant.core import State

from ..coercion import opt_str, strict_finite_float
from ..engine.models import ActuatorCommand
from ..entity_state import supported_features

__all__ = [
    "attr_float",
    "command_wants_off",
    "format_adapter_error",
    "match_option",
    "normalize_option_token",
    "supported_features",
]


def format_adapter_error(err: Exception, *, timeout_s: float | None = None) -> str:
    """Format an adapter dispatch error cleanly, including timeout duration when available."""
    if isinstance(err, TimeoutError) and not str(err):
        safe_timeout = strict_finite_float(timeout_s)
        if safe_timeout is not None and safe_timeout >= 0.0:
            return f"{type(err).__name__} ({safe_timeout:g}s)"
    return str(err) or type(err).__name__


def command_wants_off(command: ActuatorCommand) -> bool:
    """Return True when ``command`` turns off or explicitly requests ``<= 0%``."""
    if not command.turn_on:
        return True
    level = strict_finite_float(command.level_pct)
    return level is not None and level <= 0.0


@overload
def attr_float(state: State | None, attr: str, default: None = None) -> float | None: ...


@overload
def attr_float(state: State | None, attr: str, default: float) -> float: ...


@overload
def attr_float(state: State | None, attr: str, default: float | None) -> float | None: ...


def attr_float(state: State | None, attr: str, default: float | None = None) -> float | None:
    """Read a finite float attribute from ``state``, returning ``default`` if absent/invalid."""
    if state is None:
        return default
    val = strict_finite_float(state.attributes.get(attr))
    return val if val is not None else default


def normalize_option_token(value: str) -> str:
    """Normalize an option or controller-mode token for Unicode case-insensitive comparison."""
    return unicodedata.normalize("NFC", value.strip()).casefold()


def _extract_string_options(raw_opts: object) -> list[str]:
    """Return plain non-blank option strings in deterministic order, or ``[]`` if unavailable."""
    if not isinstance(raw_opts, (list, tuple, set, frozenset)):
        return []
    # Ignore non-string/blank entries so e.g. None never masquerades as "None";
    # str.__str__ preserves the raw value on legacy (str, Enum) subclasses in Python 3.11+.
    opts = [str.__str__(opt) for opt in raw_opts if isinstance(opt, str) and opt.strip()]
    return sorted(opts) if isinstance(raw_opts, (set, frozenset)) else opts


def match_option(state: State | None, attr_key: str, desired: str) -> str | None:
    """Match ``desired`` case-insensitively against a state's option list when present.

    Returns trimmed ``desired`` when ``state`` or its option list is unavailable, or
    ``None`` when ``desired`` is blank or an explicit option list does not contain it.
    """
    trimmed = opt_str(desired)
    if trimmed is None:
        return None
    if state is None:
        return trimmed
    opts = _extract_string_options(state.attributes.get(attr_key))
    if not opts:
        return trimmed
    raw_desired = str.__str__(desired)
    if raw_desired in opts:
        return raw_desired
    if trimmed != raw_desired and trimmed in opts:
        return trimmed
    wanted = normalize_option_token(trimmed)
    for opt in opts:
        if normalize_option_token(opt) == wanted:
            return opt
    return None
