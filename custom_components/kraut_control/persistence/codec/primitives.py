"""Primitive parsing and serialization helpers for the persistence codec."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, time
from operator import itemgetter

from homeassistant.util import dt as dt_util

from ...coercion import dt_to_iso as dt_to_iso
from ...coercion import is_finite_number, opt_str, strict_finite_float
from ...coercion import iso_to_dt as iso_to_dt
from ...const import (
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_PREFERENCES,
    MAX_EXPECTED_HARVEST_DAY,
    MIN_EXPECTED_HARVEST_DAY,
)

__all__ = [
    "bounded_float",
    "dt_to_iso",
    "finite_optional_round",
    "finite_round",
    "harvest_slot_pref",
    "iso_to_dt",
    "non_negative_float",
    "non_negative_int",
    "optional_float",
    "optional_harvest_day",
    "optional_non_negative_float",
    "optional_non_negative_int",
    "optional_positive_float",
    "optional_positive_int",
    "parse_hhmm",
    "parse_str_dt_pairs",
    "parse_str_float_pairs",
    "parse_str_int_pairs",
    "signed_float",
    "time_to_hhmm",
]

_PAIR_KEY = itemgetter(0)


def optional_float(raw: object) -> float | None:
    """Return ``float(raw)`` for finite numeric values (excluding ``bool``), normalizing ``-0.0``."""
    num = strict_finite_float(raw)
    # Adding 0.0 converts IEEE-754 negative zero (-0.0) to canonical +0.0 for clean JSON output.
    return None if num is None else num + 0.0


def _finite_int(value: object) -> int | None:
    """Convert a finite numeric value (excluding ``bool`` and huge ints) to a plain ``int``."""
    return int(value) if is_finite_number(value) else None


def finite_round(value: float, ndigits: int, *, fallback: float = 0.0) -> float:
    """Round finite numeric values to ``ndigits``, falling back on non-finite or invalid values."""
    rounded = finite_optional_round(value, ndigits)
    return rounded if rounded is not None else fallback + 0.0


def finite_optional_round(value: float | None, ndigits: int) -> float | None:
    """Round optional finite numeric values to ``ndigits``, returning ``None`` otherwise."""
    if (num := strict_finite_float(value)) is None:
        return None
    return round(num, ndigits) + 0.0


def time_to_hhmm(value: time) -> str:
    """Format a time object as ``HH:MM``."""
    return f"{value.hour:02d}:{value.minute:02d}"


def parse_hhmm(raw: object) -> time | None:
    """Parse an ``HH:MM`` time string into a minute-precision ``time``."""
    text = opt_str(raw)
    if text is None:
        return None
    parsed = dt_util.parse_time(text)
    if parsed is None:
        return None
    return time(parsed.hour, parsed.minute)


def non_negative_int(value: object) -> int:
    """Parse a finite numeric value as a non-negative int, defaulting to ``0``."""
    return max(0, val) if (val := _finite_int(value)) is not None else 0


def optional_non_negative_int(value: object) -> int | None:
    """Parse a finite numeric value as an optional non-negative int."""
    return max(0, val) if (val := _finite_int(value)) is not None else None


def optional_positive_int(value: object) -> int | None:
    """Parse a finite numeric value as a strictly positive int."""
    if (val := _finite_int(value)) is not None and val > 0:
        return val
    return None


def non_negative_float(value: object) -> float:
    """Parse a finite numeric value as a non-negative float, defaulting to ``0.0``."""
    return max(0.0, num) if (num := optional_float(value)) is not None else 0.0


def optional_non_negative_float(value: object) -> float | None:
    """Parse a finite numeric value as an optional non-negative float."""
    return max(0.0, num) if (num := optional_float(value)) is not None else None


def optional_positive_float(value: object) -> float | None:
    """Parse a finite numeric value as a strictly positive float rounded to 2 decimals."""
    if (num := optional_float(value)) is not None and (rounded := round(num, 2)) > 0.0:
        return rounded
    return None


def signed_float(value: object) -> float:
    """Parse a finite numeric value as a signed float, defaulting to ``0.0``."""
    return num if (num := optional_float(value)) is not None else 0.0


def bounded_float(value: object, default: float, low: float, high: float) -> float:
    """Parse a finite numeric value clamped to ``[low, high]``, defaulting to ``default``."""
    if (num := optional_float(value)) is None:
        return default + 0.0
    return min(high, max(low, num)) + 0.0


def optional_harvest_day(value: object) -> int | None:
    """Parse an optional expected harvest day within allowed bounds."""
    val = _finite_int(value)
    if val is not None and MIN_EXPECTED_HARVEST_DAY <= val <= MAX_EXPECTED_HARVEST_DAY:
        return val
    return None


def harvest_slot_pref(value: object) -> str:
    """Normalize a harvest slot preference string."""
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned in HARVEST_SLOT_PREFERENCES:
            return cleaned
    return HARVEST_SLOT_ANY_TIME


def parse_str_float_pairs(
    raw: object,
    *,
    ndigits: int | None = None,
    min_val: float = 0.0,
    max_val: float | None = None,
    positive_only: bool = False,
) -> tuple[tuple[str, float], ...]:
    """Parse a mapping of non-empty string keys to validated finite floats."""
    if not isinstance(raw, Mapping):
        return ()
    pairs: list[tuple[str, float]] = []
    for k, v in raw.items():
        if not isinstance(k, str) or not k.strip() or (val := optional_float(v)) is None:
            continue
        if positive_only and val <= 0.0:
            continue
        val = max(min_val, val)
        if max_val is not None:
            val = min(max_val, val)
        if ndigits is not None:
            val = round(val, ndigits)
        val += 0.0
        # Drop tiny positives that round or clamp down to zero when positive_only is set.
        if positive_only and val <= 0.0:
            continue
        pairs.append((k, val))
    pairs.sort(key=_PAIR_KEY)
    return tuple(pairs)


def parse_str_dt_pairs(raw: object) -> tuple[tuple[str, datetime], ...]:
    """Parse a mapping of non-empty string keys to UTC-aware ISO datetimes."""
    if not isinstance(raw, Mapping):
        return ()
    pairs = [
        (k, parsed_dt)
        for k, v in raw.items()
        if isinstance(k, str) and k.strip() and (parsed_dt := iso_to_dt(v)) is not None
    ]
    pairs.sort(key=_PAIR_KEY)
    return tuple(pairs)


def parse_str_int_pairs(raw: object) -> tuple[tuple[str, int], ...]:
    """Parse a mapping of non-empty string keys to positive ints."""
    if not isinstance(raw, Mapping):
        return ()
    pairs = [
        (k, cnt)
        for k, v in raw.items()
        if isinstance(k, str) and k.strip() and (cnt := optional_positive_int(v)) is not None
    ]
    pairs.sort(key=_PAIR_KEY)
    return tuple(pairs)
