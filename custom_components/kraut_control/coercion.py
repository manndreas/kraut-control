"""Pure value-coercion helpers shared across KrautControl modules."""

from __future__ import annotations

import math
from datetime import UTC, datetime
from enum import Enum
from typing import Any, TypeIs


def is_strict_int(value: object) -> TypeIs[int]:
    """Return True for ``int`` values excluding ``bool``."""
    return isinstance(value, int) and not isinstance(value, bool)


def is_finite_number(value: object) -> TypeIs[int | float]:
    """Return True for finite ``int`` or ``float`` values excluding ``bool``."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def opt_str(val: Any) -> str | None:
    """Return stripped non-empty string or ``None``."""
    if isinstance(val, str) and val.strip():
        return val.strip()
    return None


def safe_enum[EnumT: Enum](cls: type[EnumT], raw: Any, fallback: EnumT) -> EnumT:
    """Parse ``raw`` into ``cls`` or return ``fallback`` on invalid input."""
    if isinstance(raw, str):
        try:
            return cls(raw)
        except ValueError:
            return fallback
    return fallback


def strict_finite_float(raw: Any) -> float | None:
    """Return ``float(raw)`` only for finite ``int``/``float`` values (rejecting ``bool``/``str``)."""
    return float(raw) if is_finite_number(raw) else None


def clamp_finite_float(
    value: float,
    *,
    minimum: float = 0.0,
    maximum: float | None = None,
) -> float:
    """Clamp finite ``value`` to ``[minimum, maximum]``, returning ``minimum`` when non-finite."""
    if isinstance(value, bool) or not math.isfinite(value):
        return float(minimum)
    clamped = max(float(minimum), float(value))
    return min(clamped, float(maximum)) if maximum is not None else clamped


def ensure_utc(value: datetime) -> datetime:
    """Return ``value`` as a UTC-aware ``datetime`` (treating naive timestamps as UTC)."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def dt_to_iso(value: datetime | None) -> str | None:
    """Serialize an optional ``datetime`` as an ISO-8601 string."""
    return value.isoformat() if value is not None else None


def iso_to_dt(value: Any) -> datetime | None:
    """Parse an ISO-8601 string into a UTC-aware ``datetime``, or ``None`` on invalid input."""
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return ensure_utc(parsed)


def safe_float(raw: Any, default: float) -> float:
    """Coerce a stored numeric setting safely, falling back on ``None``/bool/non-finite."""
    if isinstance(raw, bool) or raw is None:
        return default
    try:
        val = float(raw)
    except TypeError, ValueError:
        return default
    return val if math.isfinite(val) else default


def opt_float(raw: Any) -> float | None:
    """Return finite float parsed from ``raw``, or ``None`` on empty/bool/non-finite."""
    if isinstance(raw, bool) or raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    try:
        val = float(raw)
    except TypeError, ValueError:
        return None
    return val if math.isfinite(val) else None


def safe_int(raw: Any, default: int) -> int:
    """Return finite int parsed from ``raw`` (accepts ``"24.0"``), else ``default``."""
    if isinstance(raw, bool) or raw is None:
        return default
    try:
        parsed = float(raw)
    except TypeError, ValueError:
        return default
    return int(parsed) if math.isfinite(parsed) else default


def days_since(start: datetime | None, now: datetime | None) -> int:
    """Return 1-indexed elapsed whole days (day 1 starts at ``start``).

    Clamped to ``>= 1`` against backward clock skew; ``1`` when either bound is unknown.
    """
    if start is None or now is None:
        return 1
    return max(1, int((now - start).total_seconds() // 86400) + 1)
