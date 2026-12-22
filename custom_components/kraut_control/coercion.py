"""Pure value-coercion helpers shared across KrautControl modules (TD-09)."""

from __future__ import annotations

import math
from datetime import datetime
from enum import Enum
from typing import Any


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
