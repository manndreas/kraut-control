"""Pure value-coercion helpers shared across KrautControl modules."""

from __future__ import annotations

import math
from datetime import UTC, datetime
from enum import Enum
from typing import TypeIs


def is_strict_int(value: object) -> TypeIs[int]:
    """Return True for ``int`` values excluding ``bool``."""
    return isinstance(value, int) and not isinstance(value, bool)


def is_finite_number(value: object) -> TypeIs[int | float]:
    """Return True for finite ``int`` or ``float`` values excluding ``bool``."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        # Reject huge ints outside IEEE-754 float range so callers can safely call float(value).
        return math.isfinite(value)
    except OverflowError:
        return False


def opt_str(val: object) -> str | None:
    """Return stripped non-empty string or ``None``."""
    if isinstance(val, str) and (stripped := val.strip()):
        return stripped
    return None


def safe_enum[EnumT: Enum](cls: type[EnumT], raw: object, fallback: EnumT) -> EnumT:
    """Parse ``raw`` into ``cls`` or return ``fallback`` on invalid input."""
    if isinstance(raw, cls):
        return raw
    if isinstance(raw, str):
        try:
            return cls(raw)
        except ValueError:
            return fallback
    return fallback


def strict_finite_float(raw: object) -> float | None:
    """Return ``float(raw)`` only for finite ``int``/``float`` values (rejecting ``bool``/``str``)."""
    return float(raw) if is_finite_number(raw) else None


def clamp_finite_float(
    value: float,
    *,
    minimum: float = 0.0,
    maximum: float | None = None,
) -> float:
    """Clamp finite ``value`` to ``[minimum, maximum]``, returning ``minimum`` when non-finite."""
    if not is_finite_number(value):
        return float(minimum)
    clamped = max(float(minimum), float(value))
    return min(clamped, float(maximum)) if maximum is not None else clamped


def ensure_utc(value: datetime) -> datetime:
    """Return ``value`` as a UTC-aware ``datetime`` (treating naive timestamps as UTC)."""
    if value.tzinfo is UTC:
        return value
    # Python treats datetimes with tzinfo.utcoffset() is None as naive; anchor both to UTC.
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def dt_to_iso(value: datetime | None) -> str | None:
    """Serialize an optional ``datetime`` as an ISO-8601 string."""
    return value.isoformat() if value is not None else None


def iso_to_dt(value: object) -> datetime | None:
    """Parse an ISO-8601 string into a UTC-aware ``datetime``, or ``None`` on invalid input."""
    text = opt_str(value)
    if text is None:
        return None
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return ensure_utc(parsed)


def opt_float(raw: object) -> float | None:
    """Return finite float parsed from ``raw``, or ``None`` on empty/bool/non-finite."""
    if is_finite_number(raw):
        return float(raw)
    if not isinstance(raw, str):
        return None
    try:
        val = float(raw)
    except ValueError:
        return None
    return val if math.isfinite(val) else None


def safe_float(raw: object, default: float) -> float:
    """Coerce a stored numeric setting safely, falling back on ``None``/bool/non-finite."""
    parsed = opt_float(raw)
    return parsed if parsed is not None else default


def safe_int(raw: object, default: int) -> int:
    """Return finite int parsed from ``raw`` (accepts ``"24.0"``), else ``default``."""
    if is_strict_int(raw):
        return int(raw)
    parsed = opt_float(raw)
    return int(parsed) if parsed is not None else default


def days_since(start: datetime | None, now: datetime | None) -> int:
    """Return 1-indexed elapsed whole days (day 1 starts at ``start``).

    Clamped to ``>= 1`` against backward clock skew; ``1`` when either bound is unknown.
    """
    if start is None or now is None:
        return 1
    return max(1, (ensure_utc(now) - ensure_utc(start)).days + 1)
