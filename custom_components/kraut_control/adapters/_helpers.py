"""Shared numeric, attribute, and option-matching helpers for hardware adapters."""

from __future__ import annotations

from typing import overload

from homeassistant.core import State

from ..coercion import strict_finite_float as finite_num
from ..engine.models import ActuatorCommand
from ..entity_state import supported_features

__all__ = [
    "attr_float",
    "command_wants_off",
    "finite_num",
    "match_option",
    "supported_features",
]


def command_wants_off(command: ActuatorCommand) -> bool:
    """Return True when ``command`` turns off or explicitly requests ``<= 0%``."""
    if not command.turn_on:
        return True
    level = finite_num(command.level_pct)
    return level is not None and level <= 0.0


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
