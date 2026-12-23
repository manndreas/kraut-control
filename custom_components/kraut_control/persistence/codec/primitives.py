"""Primitive parsing and serialization helpers for the persistence codec."""

from __future__ import annotations

import math
from datetime import UTC, datetime, time
from enum import Enum
from typing import Any

from homeassistant.util import dt as dt_util

from ...coercion import opt_str, safe_enum
from ...const import (
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_PREFERENCES,
    MAX_EXPECTED_HARVEST_DAY,
    MIN_EXPECTED_HARVEST_DAY,
)


def finite_round(value: float, ndigits: int, *, fallback: float = 0.0) -> float:
    """Round finite floats to ``ndigits``, falling back on non-finite values."""
    return round(value, ndigits) if math.isfinite(value) else fallback


def finite_optional_round(value: float | None, ndigits: int) -> float | None:
    """Round optional finite floats to ``ndigits``, returning ``None`` otherwise."""
    if value is None or not math.isfinite(value):
        return None
    return round(value, ndigits)


def dt_to_iso(value: datetime | None) -> str | None:
    """Serialize an optional datetime as an ISO-8601 string."""
    return value.isoformat() if value is not None else None


def iso_to_dt(value: Any) -> datetime | None:
    """Parse an ISO-8601 string into a UTC-aware datetime."""
    if not isinstance(value, str) or not value:
        return None
    parsed = dt_util.parse_datetime(value)
    if parsed is None:
        return None
    # Treat legacy naive timestamps as UTC so all in-memory datetimes stay tz-aware.
    return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)


def time_to_hhmm(value: time) -> str:
    """Format a time object as ``HH:MM``."""
    return f"{value.hour:02d}:{value.minute:02d}"


def parse_hhmm(raw: Any) -> time | None:
    """Parse an ``HH:MM`` time string into a minute-precision ``time``."""
    if not isinstance(raw, str) or not raw:
        return None
    parsed = dt_util.parse_time(raw)
    if parsed is None:
        return None
    return time(parsed.hour, parsed.minute)


def non_negative_int(value: Any) -> int:
    """Parse a finite numeric value as a non-negative int, defaulting to ``0``."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0, int(value))
    return 0


def optional_non_negative_int(value: Any) -> int | None:
    """Parse a finite numeric value as an optional non-negative int."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0, int(value))
    return None


def optional_positive_int(value: Any) -> int | None:
    """Parse a finite numeric value as a strictly positive int."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        val = int(value)
        return val if val > 0 else None
    return None


def optional_float(value: Any) -> float | None:
    """Parse a finite numeric value as an optional float."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return None


def non_negative_float(value: Any) -> float:
    """Parse a finite numeric value as a non-negative float, defaulting to ``0.0``."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0.0, float(value))
    return 0.0


def optional_non_negative_float(value: Any) -> float | None:
    """Parse a finite numeric value as an optional non-negative float."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return max(0.0, float(value))
    return None


def optional_positive_float(value: Any) -> float | None:
    """Parse a finite numeric value as a strictly positive float rounded to 2 decimals."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        val = float(value)
        return round(val, 2) if val > 0.0 else None
    return None


def signed_float(value: Any) -> float:
    """Parse a finite numeric value as a signed float, defaulting to ``0.0``."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return 0.0


def bounded_float(value: Any, default: float, low: float, high: float) -> float:
    """Parse a finite numeric value clamped to ``[low, high]``, defaulting to ``default``."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return min(high, max(low, float(value)))
    return default


def parse_enum[EnumT: Enum](enum_cls: type[EnumT], raw_value: Any, fallback: EnumT) -> EnumT:
    """Parse ``raw_value`` into ``enum_cls`` or return ``fallback``."""
    return safe_enum(enum_cls, raw_value, fallback)


def optional_str(value: Any) -> str | None:
    """Return a stripped non-empty string or ``None``."""
    return opt_str(value)


def optional_harvest_day(value: Any) -> int | None:
    """Parse an optional expected harvest day within allowed bounds."""
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        val = int(value)
        if MIN_EXPECTED_HARVEST_DAY <= val <= MAX_EXPECTED_HARVEST_DAY:
            return val
    return None


def harvest_slot_pref(value: Any) -> str:
    """Normalize a harvest slot preference string."""
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned in HARVEST_SLOT_PREFERENCES:
            return cleaned
    return HARVEST_SLOT_ANY_TIME


def parse_str_float_pairs(
    raw: Any,
    *,
    ndigits: int | None = None,
    min_val: float = 0.0,
    max_val: float | None = None,
    positive_only: bool = False,
) -> tuple[tuple[str, float], ...]:
    """Parse a mapping of non-empty string keys to validated finite floats."""
    if not isinstance(raw, dict):
        return ()
    pairs: list[tuple[str, float]] = []
    for k, v in sorted(raw.items()):
        if (
            not isinstance(k, str)
            or not k
            or not isinstance(v, (int, float))
            or isinstance(v, bool)
            or not math.isfinite(v)
        ):
            continue
        val = float(v)
        if positive_only and val <= 0.0:
            continue
        val = max(min_val, val)
        if max_val is not None:
            val = min(max_val, val)
        if ndigits is not None:
            val = round(val, ndigits)
        pairs.append((k, val))
    return tuple(pairs)


def parse_str_dt_pairs(raw: Any) -> tuple[tuple[str, datetime], ...]:
    """Parse a mapping of non-empty string keys to UTC-aware ISO datetimes."""
    return (
        tuple(
            (k, parsed_dt)
            for k, v in sorted(raw.items())
            if isinstance(k, str) and k and (parsed_dt := iso_to_dt(v)) is not None
        )
        if isinstance(raw, dict)
        else ()
    )


def parse_str_int_pairs(raw: Any) -> tuple[tuple[str, int], ...]:
    """Parse a mapping of non-empty string keys to positive ints."""
    return (
        tuple(
            (k, cnt)
            for k, v in sorted(raw.items())
            if isinstance(k, str) and k and (cnt := non_negative_int(v)) > 0
        )
        if isinstance(raw, dict)
        else ()
    )
