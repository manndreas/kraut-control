"""Pure, Home Assistant-free sensor calibration offset helpers and salt-test curves."""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from typing import Final, Literal

from .coercion import opt_str, strict_finite_float
from .const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_TEMP_SENSORS,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
    SENSOR_CALIBRATION_MAX_RH_OFFSET_PCT,
    SENSOR_CALIBRATION_MAX_TEMP_OFFSET_C,
    SENSOR_CALIBRATION_MIN_RH_OFFSET_PCT,
    SENSOR_CALIBRATION_MIN_TEMP_OFFSET_C,
    SENSOR_CALIBRATION_REMINDER_DAYS,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_LUNG_ROOM,
)

__all__ = [
    "SaltTestType",
    "SensorCalibrationEntry",
    "SensorCalibrationMetric",
    "apply_sensor_calibration",
    "calibration_age_days",
    "calibration_offset_bounds",
    "collect_calibratable_sensor_ids",
    "is_calibration_due",
    "normalize_calibration_date",
    "normalize_sensor_calibrations",
    "prune_sensor_calibrations",
    "resolve_sensor_calibration",
    "salt_equilibrium_rh_pct",
    "validate_calibration_offset",
]

type SensorCalibrationMetric = Literal["temp", "rh"]
type SaltTestType = Literal["nacl", "mgcl2"]

_ISO_DATE_RE: Final = re.compile(r"\A\d{4}-\d{2}-\d{2}\Z", re.ASCII)
_SALT_TEMP_MIN_C: Final = 0.0
_SALT_TEMP_MAX_C: Final = 50.0

# Greenspan (1977) NIST equilibrium RH polynomials over 0..50 °C (max error <= 0.01 %RH).
_NACL_COEFFS: Final[tuple[float, float, float, float]] = (
    75.5106293706291,
    0.040050505050585015,
    -0.0026713286713325674,
    2.874902874907814e-05,
)
_MGCL2_COEFFS: Final[tuple[float, float, float]] = (
    33.66251748251749,
    -0.007984149184149882,
    -0.001089044289044274,
)

_MAX_STORAGE_OFFSET: Final = max(
    abs(SENSOR_CALIBRATION_MIN_TEMP_OFFSET_C),
    abs(SENSOR_CALIBRATION_MAX_TEMP_OFFSET_C),
    abs(SENSOR_CALIBRATION_MIN_RH_OFFSET_PCT),
    abs(SENSOR_CALIBRATION_MAX_RH_OFFSET_PCT),
)


@dataclass(frozen=True, slots=True)
class SensorCalibrationEntry:
    """Persisted single-point calibration offset and verification date for one sensor."""

    offset: float
    calibrated_at: str | None = None


def _normalize_zero(value: float) -> float:
    """Collapse IEEE-754 ``-0.0`` to ``0.0``."""
    return 0.0 if value == 0.0 else value


def _physical_bounds(metric: SensorCalibrationMetric) -> tuple[float, float]:
    """Return physical plausibility bounds for ``metric``."""
    if metric == "temp":
        return (MIN_VALID_TEMP_C, MAX_VALID_TEMP_C)
    return (MIN_VALID_RH_PCT, MAX_VALID_RH_PCT)


def calibration_offset_bounds(metric: SensorCalibrationMetric) -> tuple[float, float]:
    """Return allowed ``(min_offset, max_offset)`` bounds for ``metric``."""
    if metric == "temp":
        return (SENSOR_CALIBRATION_MIN_TEMP_OFFSET_C, SENSOR_CALIBRATION_MAX_TEMP_OFFSET_C)
    return (SENSOR_CALIBRATION_MIN_RH_OFFSET_PCT, SENSOR_CALIBRATION_MAX_RH_OFFSET_PCT)


def validate_calibration_offset(
    raw: object,
    *,
    metric: SensorCalibrationMetric,
) -> float:
    """Validate and round a calibration offset to 2 decimals, raising ``ValueError`` if invalid."""
    val = strict_finite_float(raw)
    if val is None:
        msg = f"Calibration offset must be a finite number, got {raw!r}"
        raise ValueError(msg)
    low, high = calibration_offset_bounds(metric)
    if val < low or val > high:
        msg = f"Calibration offset {val} outside [{low}, {high}] for {metric}"
        raise ValueError(msg)
    return _normalize_zero(round(val, 2))


def normalize_calibration_date(raw: object) -> str | None:
    """Strictly validate an ASCII ``YYYY-MM-DD`` calendar date, or return ``None``."""
    cleaned = opt_str(raw)
    if cleaned is None or _ISO_DATE_RE.match(cleaned) is None:
        return None
    try:
        parsed = date.fromisoformat(cleaned)
    except ValueError:
        return None
    return parsed.isoformat()


def normalize_sensor_calibrations(raw: object) -> dict[str, SensorCalibrationEntry]:
    """Parse ``CONF_SENSOR_CALIBRATIONS`` mapping safely, filtering malformed entries."""
    if not isinstance(raw, Mapping):
        return {}
    result: dict[str, SensorCalibrationEntry] = {}
    canonical_by_lower: dict[str, str] = {}
    for raw_eid, raw_item in raw.items():
        eid = opt_str(raw_eid)
        if eid is None or not isinstance(raw_item, Mapping):
            continue
        raw_offset = strict_finite_float(raw_item.get("offset"))
        if raw_offset is None:
            continue
        clamped_offset = _normalize_zero(
            round(min(_MAX_STORAGE_OFFSET, max(-_MAX_STORAGE_OFFSET, raw_offset)), 2)
        )
        cal_date = normalize_calibration_date(raw_item.get("calibrated_at"))
        # Preserve explicit 0.0 offsets that record a verification date (resets 365-day reminder).
        if clamped_offset == 0.0 and cal_date is None:
            continue
        lower = eid.lower()
        if (prev_key := canonical_by_lower.get(lower)) is not None and prev_key != eid:
            result.pop(prev_key, None)
        canonical_by_lower[lower] = eid
        result[eid] = SensorCalibrationEntry(offset=clamped_offset, calibrated_at=cal_date)
    return result


def resolve_sensor_calibration(
    raw_calibrations: object,
    entity_id: str | None,
    *,
    metric: SensorCalibrationMetric,
) -> SensorCalibrationEntry | None:
    """Resolve calibration entry for ``entity_id`` (case-insensitively) clamped to ``metric``."""
    clean_eid = opt_str(entity_id)
    if clean_eid is None or not isinstance(raw_calibrations, Mapping):
        return None
    normalized = normalize_sensor_calibrations(raw_calibrations)
    entry = normalized.get(clean_eid)
    if entry is None:
        target = clean_eid.lower()
        for key, candidate in normalized.items():
            if key.lower() == target:
                entry = candidate
                break
    if entry is None:
        return None
    low, high = calibration_offset_bounds(metric)
    clamped = _normalize_zero(round(min(high, max(low, entry.offset)), 2))
    return SensorCalibrationEntry(offset=clamped, calibrated_at=entry.calibrated_at)


def apply_sensor_calibration(
    raw_value: float,
    offset: float,
    *,
    metric: SensorCalibrationMetric,
) -> float:
    """Apply ``offset`` to a physically plausible ``raw_value``, preserving out-of-range faults.

    Out-of-bounds or non-finite raw readings are returned unchanged so a negative offset can
    never rehabilitate a broken sensor reading past outlier rejection.
    """
    phys_min, phys_max = _physical_bounds(metric)
    if not math.isfinite(raw_value) or raw_value < phys_min or raw_value > phys_max:
        return raw_value
    safe_offset = strict_finite_float(offset)
    if safe_offset is None:
        return _normalize_zero(raw_value + 0.0)
    low, high = calibration_offset_bounds(metric)
    clamped_offset = min(high, max(low, safe_offset))
    adjusted = min(phys_max, max(phys_min, raw_value + clamped_offset))
    return _normalize_zero(round(adjusted, 3))


def calibration_age_days(
    calibrated_at: str | None,
    *,
    today: date,
) -> int | None:
    """Return non-negative whole days elapsed since ``calibrated_at``, or ``None`` if unset."""
    norm = normalize_calibration_date(calibrated_at)
    if norm is None:
        return None
    parsed = date.fromisoformat(norm)
    return max(0, (today - parsed).days)


def is_calibration_due(
    calibrated_at: str | None,
    *,
    today: date,
    reminder_days: int = SENSOR_CALIBRATION_REMINDER_DAYS,
) -> bool:
    """Return ``True`` when ``calibrated_at`` is at least ``reminder_days`` old."""
    age = calibration_age_days(calibrated_at, today=today)
    return age is not None and age >= reminder_days


def salt_equilibrium_rh_pct(salt: SaltTestType, temp_c: float) -> float:
    """Return Greenspan (1977) NIST equilibrium RH (%) for saturated NaCl or MgCl₂ at ``temp_c``."""
    safe_temp = strict_finite_float(temp_c)
    t = min(_SALT_TEMP_MAX_C, max(_SALT_TEMP_MIN_C, safe_temp)) if safe_temp is not None else 20.0
    if salt == "nacl":
        c0, c1, c2, c3 = _NACL_COEFFS
        rh = c0 + t * (c1 + t * (c2 + t * c3))
    else:
        c0, c1, c2 = _MGCL2_COEFFS
        rh = c0 + t * (c1 + t * c2)
    return _normalize_zero(round(rh, 2))


def _add_lower_sensor_ids(target: set[str], raw: object) -> None:
    """Add stripped lowercased sensor entity IDs from a string or iterable into ``target``."""
    if isinstance(raw, str):
        if (cleaned := opt_str(raw)) is not None:
            target.add(cleaned.lower())
        return
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, bytearray, Mapping)):
        return
    for item in raw:
        if (cleaned := opt_str(item)) is not None:
            target.add(cleaned.lower())


def collect_calibratable_sensor_ids(
    data: Mapping[str, object],
    options: Mapping[str, object],
    subentries: Iterable[tuple[str, Mapping[str, object]]] = (),
) -> frozenset[str]:
    """Collect lowercased calibratable climate sensor IDs across entry data, options, and subentries."""
    ids: set[str] = set()
    _add_lower_sensor_ids(ids, data.get(CONF_TEMP_SENSORS))
    _add_lower_sensor_ids(ids, data.get(CONF_HUMIDITY_SENSORS))
    _add_lower_sensor_ids(ids, options.get(CONF_IR_LEAF_TEMP_SENSOR))
    for sub_type, sub_data in subentries:
        if sub_type == SUBENTRY_TYPE_LUNG_ROOM:
            _add_lower_sensor_ids(ids, sub_data.get(CONF_ROOM_TEMP_SENSORS))
            _add_lower_sensor_ids(ids, sub_data.get(CONF_ROOM_HUMIDITY_SENSORS))
        elif sub_type == SUBENTRY_TYPE_CURING_CONTAINER:
            _add_lower_sensor_ids(ids, sub_data.get(CONF_CONTAINER_TEMP_SENSOR))
            _add_lower_sensor_ids(ids, sub_data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
    return frozenset(ids)


def prune_sensor_calibrations(
    options: Mapping[str, object],
    active_sensor_ids: Iterable[str],
) -> dict[str, object] | None:
    """Return updated ``options`` with orphaned ``sensor_calibrations`` removed, or ``None``."""
    raw_cals = options.get(CONF_SENSOR_CALIBRATIONS)
    if not isinstance(raw_cals, Mapping) or not raw_cals:
        return None
    allowed = {
        cleaned.lower() for item in active_sensor_ids if (cleaned := opt_str(item)) is not None
    }
    kept: dict[object, object] = {}
    removed = False
    for raw_key, raw_val in raw_cals.items():
        if (
            isinstance(raw_key, str)
            and (key_clean := opt_str(raw_key)) is not None
            and key_clean.lower() in allowed
        ):
            kept[raw_key] = raw_val
        else:
            removed = True
    if not removed:
        return None
    updated: dict[str, object] = dict(options)
    if kept:
        updated[CONF_SENSOR_CALIBRATIONS] = kept
    else:
        updated.pop(CONF_SENSOR_CALIBRATIONS, None)
    return updated
