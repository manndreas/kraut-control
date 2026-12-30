"""Pure value-coercion helpers shared across KrautControl modules."""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from datetime import UTC, datetime
from enum import Enum
from typing import TypeGuard, TypeIs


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
    # Adding 0.0 canonicalizes IEEE-754 negative zero (-0.0) to +0.0.
    return float(raw) + 0.0 if is_finite_number(raw) else None


def finite_or(value: object, default: float) -> float:
    """Return finite numeric ``value`` as canonical float, or ``default``."""
    return float(value) + 0.0 if is_finite_number(value) else float(default) + 0.0


def non_negative_finite(value: object, default: float = 0.0) -> float:
    """Return finite numeric ``value >= 0`` as canonical float, or ``default``."""
    if is_finite_number(value) and (num := float(value)) >= 0.0:
        return num + 0.0
    return float(default) + 0.0


def accumulate_non_negative(current: float, delta: float, *, ndigits: int = 4) -> float:
    """Add a finite positive ``delta`` to sanitized ``current``, guarding float overflow."""
    base = non_negative_finite(current)
    if not is_finite_number(delta) or float(delta) <= 0.0:
        return round(base, ndigits) + 0.0
    total = base + float(delta)
    if not math.isfinite(total):
        return round(base, ndigits) + 0.0
    return round(total, ndigits) + 0.0


def clamp_float(value: float, low: float, high: float) -> float:
    """Clamp ``value`` into ``[low, high]``, canonicalizing ``-0.0`` to ``+0.0``."""
    return min(float(high), max(float(low), float(value))) + 0.0


def clamp_pct(
    value: object,
    *,
    default: float = 0.0,
    low: float = 0.0,
    high: float = 100.0,
) -> float:
    """Clamp finite percentage to ``[low, high]``, defaulting non-finite inputs to ``default``."""
    return clamp_float(finite_or(value, default), low, high)


def round_clean(value: float, ndigits: int = 2) -> float:
    """Round ``value`` to ``ndigits`` places and canonicalize ``-0.0`` to ``+0.0``."""
    return round(float(value), ndigits) + 0.0


def round_finite(value: object, ndigits: int = 2) -> float | None:
    """Round finite numeric ``value`` to ``ndigits`` places, or ``None`` if non-finite."""
    num = strict_finite_float(value)
    return round(num, ndigits) + 0.0 if num is not None else None


def safe_bool(value: object, default: bool = False) -> bool:
    """Return ``value`` when it is strictly a ``bool``, else ``default``."""
    return value if isinstance(value, bool) else default


def clamp_finite_float(
    value: float,
    *,
    minimum: float = 0.0,
    maximum: float | None = None,
) -> float:
    """Clamp finite ``value`` to ``[minimum, maximum]``, returning ``minimum`` when non-finite."""
    if not is_finite_number(value):
        return float(minimum) + 0.0
    clamped = max(float(minimum), float(value))
    if maximum is not None:
        clamped = min(clamped, float(maximum))
    return clamped + 0.0


def ensure_utc(value: datetime) -> datetime:
    """Return ``value`` as a UTC-aware ``datetime`` (treating naive timestamps as UTC)."""
    if value.tzinfo is UTC:
        return value
    # Python treats datetimes with tzinfo.utcoffset() is None as naive; anchor both to UTC.
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def safe_ensure_utc(value: datetime | None) -> datetime | None:
    """Normalize an optional ``datetime`` to UTC, returning ``None`` on ``None`` or overflow."""
    if not isinstance(value, datetime):
        return None
    try:
        return ensure_utc(value)
    except OverflowError, ValueError:
        return None


def is_non_text_sequence(value: object) -> TypeGuard[Sequence[object]]:
    """Return True for ``Sequence`` containers excluding ``str``, ``bytes``, and ``bytearray``."""
    return isinstance(value, Sequence) and not isinstance(
        value, (str, bytes, bytearray, memoryview)
    )


def dedupe_entity_ids(*groups: Iterable[str]) -> tuple[str, ...]:
    """Merge non-empty entity IDs across ``groups``, preserving first-seen order (case-insensitive)."""
    out: list[str] = []
    seen_lower: set[str] = set()
    for group in groups:
        for raw in group:
            if (cleaned := opt_str(raw)) is None:
                continue
            key = cleaned.lower()
            if key not in seen_lower:
                seen_lower.add(key)
                out.append(cleaned)
    return tuple(out)


def clean_entity_id_list(raw: object, *, case_insensitive: bool = True) -> list[str]:
    """Return ordered unique non-empty entity IDs from a bare string or iterable."""
    if isinstance(raw, str):
        cleaned = opt_str(raw)
        return [cleaned] if cleaned is not None else []
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, bytearray, memoryview, Mapping)):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if (cleaned := opt_str(item)) is None:
            continue
        key = cleaned.lower() if case_insensitive else cleaned
        if key not in seen:
            seen.add(key)
            out.append(cleaned)
    return out


def iter_entity_ids(raw: object) -> tuple[str, ...]:
    """Return ordered case-insensitively deduplicated non-empty entity IDs as a tuple."""
    return tuple(clean_entity_id_list(raw))


def dt_to_iso(value: datetime | None) -> str | None:
    """Serialize an optional ``datetime`` as an ISO-8601 string."""
    return value.isoformat() if value is not None else None


def iso_to_dt(value: object) -> datetime | None:
    """Parse an ISO-8601 string into a UTC-aware ``datetime``, or ``None`` on invalid input."""
    text = opt_str(value)
    if text is None:
        return None
    try:
        # Offset conversion near datetime.min/max (e.g. 9999-12-31T23:59:59-05:00) raises
        # OverflowError in astimezone(UTC); treat out-of-range timestamps as unparseable.
        return ensure_utc(datetime.fromisoformat(text))
    except OverflowError, ValueError:
        return None


def opt_float(raw: object) -> float | None:
    """Return finite float parsed from ``raw``, or ``None`` on empty/bool/non-finite."""
    if is_finite_number(raw):
        return float(raw) + 0.0
    if not isinstance(raw, str):
        return None
    try:
        val = float(raw)
    except ValueError:
        return None
    return val + 0.0 if math.isfinite(val) else None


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

    Clamped to ``>= 1`` against backward clock skew; ``1`` when either bound is unknown
    or overflows UTC conversion.
    """
    if start is None or now is None:
        return 1
    try:
        elapsed_days = (ensure_utc(now) - ensure_utc(start)).days
    except OverflowError:
        return 1
    return max(1, elapsed_days + 1)
