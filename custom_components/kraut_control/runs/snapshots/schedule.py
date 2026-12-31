"""Lights-on camera snapshot slot scheduling."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, date, datetime, time, timedelta
from typing import Final

from ...coercion import is_finite_number, is_strict_int
from ...engine.models import GrowthPhase
from ...engine.photoperiod import PhotoperiodWindow, time_to_minutes

__all__ = [
    "_resolve_cycle_slot_date",
    "_select_24h_snapshot_slot",
    "select_due_snapshot_slot",
]

# 60ms tolerance prevents 3-decimal rounding in PhotoperiodWindow from rolling 00:00:00 back 1 day.
_CYCLE_DATE_ROUNDING_TOLERANCE_MINUTES: Final = 0.001


def _parse_iso_date(raw: str) -> date | None:
    """Parse a canonical ``YYYY-MM-DD`` calendar date string, or return ``None``."""
    stripped = raw.strip()
    if not stripped:
        return None
    try:
        parsed = date.fromisoformat(stripped)
    except ValueError:
        return None
    return parsed if parsed.isoformat() == stripped else None


def _resolve_cycle_slot_date(
    *,
    photoperiod: PhotoperiodWindow,
    local_time: time,
    local_date: str,
    local_dt: datetime | None,
) -> str | None:
    """Return the DST-safe local start date of the active lights-on cycle."""
    if photoperiod.cycle_start_date is not None:
        parsed_cycle = _parse_iso_date(photoperiod.cycle_start_date)
        if parsed_cycle is not None:
            return parsed_cycle.isoformat()
    # Subtract in UTC so overnight cycles crossing DST keep a single cycle start date.
    if local_dt is not None and local_dt.tzinfo is not None and local_dt.utcoffset() is not None:
        elapsed_m = max(
            0.0,
            photoperiod.minutes_into_period - _CYCLE_DATE_ROUNDING_TOLERANCE_MINUTES,
        )
        cycle_start_utc = local_dt.astimezone(UTC) - timedelta(minutes=elapsed_m)
        return cycle_start_utc.astimezone(local_dt.tzinfo).date().isoformat()
    parsed_local = _parse_iso_date(local_date)
    if parsed_local is None:
        return None
    if (
        time_to_minutes(local_time) + _CYCLE_DATE_ROUNDING_TOLERANCE_MINUTES
        < photoperiod.minutes_into_period
    ):
        return (parsed_local - timedelta(days=1)).isoformat()
    return parsed_local.isoformat()


def _select_24h_snapshot_slot(
    *,
    snapshots_per_day: int,
    local_time: time,
    local_date: str,
    captured: set[str],
) -> str | None:
    # 24h lighting has no sunrise/sunset anchor; use fixed local clock windows (noon/9h/6h).
    if not is_strict_int(snapshots_per_day) or snapshots_per_day <= 0:
        return None
    parsed_date = _parse_iso_date(local_date)
    if parsed_date is None:
        return None
    date_key = parsed_date.isoformat()
    cur_m = time_to_minutes(local_time)
    if snapshots_per_day == 1:
        key = f"{date_key}:solar_noon"
        return key if cur_m >= 720.0 and key not in captured else None
    if snapshots_per_day >= 4:
        windows_24: tuple[tuple[str, float, float], ...] = (
            ("slot_1", 0.0, 360.0),
            ("slot_2", 360.0, 720.0),
            ("slot_3", 720.0, 1080.0),
            ("slot_4", 1080.0, 1440.0),
        )
        for name, start_m, end_m in windows_24:
            key = f"{date_key}:{name}"
            if start_m <= cur_m < end_m and key not in captured:
                return key
        return None
    morning_key = f"{date_key}:morning"
    afternoon_key = f"{date_key}:afternoon"
    if 540.0 <= cur_m < 1080.0 and morning_key not in captured:
        return morning_key
    if cur_m >= 1080.0 and afternoon_key not in captured:
        return afternoon_key
    return None


def _select_two_slot_photoperiod_key(
    *,
    slot_date: str,
    elapsed_m: float,
    total_on_m: float,
    sunrise_ramp_minutes: float,
    captured: set[str],
) -> str | None:
    morning_start = max(min(sunrise_ramp_minutes, total_on_m * 0.25), total_on_m * 0.15)
    afternoon_start = max(morning_start + 30.0, total_on_m * 0.72)
    morning_key = f"{slot_date}:morning"
    afternoon_key = f"{slot_date}:afternoon"
    if morning_start <= elapsed_m < afternoon_start and morning_key not in captured:
        return morning_key
    if elapsed_m >= afternoon_start and afternoon_key not in captured:
        return afternoon_key
    return None


def _select_four_slot_photoperiod_key(
    *,
    slot_date: str,
    elapsed_m: float,
    total_on_m: float,
    margin_end_m: float,
    sunrise_ramp_minutes: float,
    captured: set[str],
) -> str | None:
    # Delay the first slot past sunrise ramp-up so frames capture full lighting intensity.
    safe_ramp = (
        float(sunrise_ramp_minutes)
        if is_finite_number(sunrise_ramp_minutes) and sunrise_ramp_minutes > 0.0
        else 0.0
    )
    first_start = max(
        min(safe_ramp, total_on_m * 0.2),
        total_on_m * 0.12,
    )
    end_anchor = max(first_start + 30.0, min(total_on_m - margin_end_m, total_on_m * 0.88))
    step = max(10.0, (end_anchor - first_start) / 3.0)
    s2 = first_start + step
    s3 = first_start + 2.0 * step
    s4 = end_anchor
    windows_photo: tuple[tuple[str, float, float | None], ...] = (
        ("slot_1", first_start, s2),
        ("slot_2", s2, s3),
        ("slot_3", s3, s4),
        ("slot_4", s4, None),
    )
    for name, start_m, opt_end_m in windows_photo:
        key = f"{slot_date}:{name}"
        in_window = elapsed_m >= start_m and (opt_end_m is None or elapsed_m < opt_end_m)
        if in_window and key not in captured:
            return key
    return None


def select_due_snapshot_slot(
    *,
    snapshots_per_day: int,
    active_phase: GrowthPhase,
    photoperiod: PhotoperiodWindow,
    local_time: time,
    local_date: str,
    sunrise_ramp_minutes: float,
    captured_slot_keys: Iterable[str],
    hours_on: float,
    local_dt: datetime | None = None,
) -> str | None:
    """Return a due ``YYYY-MM-DD:<slot>`` key during lights-on, or ``None`` if none is due."""
    # Skip invalid cadence (including bool), curing (closed dark jars/bags), and dark periods.
    if (
        not is_strict_int(snapshots_per_day)
        or snapshots_per_day <= 0
        or active_phase is GrowthPhase.CURING
        or not photoperiod.is_lights_on
        or not is_finite_number(hours_on)
        or hours_on <= 0.0
    ):
        return None

    captured = set(captured_slot_keys)
    if hours_on >= 24.0:
        return _select_24h_snapshot_slot(
            snapshots_per_day=snapshots_per_day,
            local_time=local_time,
            local_date=local_date,
            captured=captured,
        )

    if (
        not is_finite_number(photoperiod.minutes_into_period)
        or not is_finite_number(photoperiod.minutes_until_transition)
        or photoperiod.minutes_into_period < 0.0
        or photoperiod.minutes_until_transition < 0.0
    ):
        return None

    total_on_m = photoperiod.minutes_into_period + photoperiod.minutes_until_transition
    if total_on_m <= 0.0:
        return None
    elapsed_m = photoperiod.minutes_into_period
    # Stop scheduling near lights-off so slow camera fetches cannot straddle the dark period.
    margin_end_m = min(15.0, total_on_m * 0.15)
    if photoperiod.minutes_until_transition < margin_end_m:
        return None

    slot_date = _resolve_cycle_slot_date(
        photoperiod=photoperiod,
        local_time=local_time,
        local_date=local_date,
        local_dt=local_dt,
    )
    if slot_date is None:
        return None
    if snapshots_per_day == 1:
        key = f"{slot_date}:solar_noon"
        return key if elapsed_m >= total_on_m * 0.5 and key not in captured else None

    safe_ramp_m = (
        float(sunrise_ramp_minutes)
        if is_finite_number(sunrise_ramp_minutes) and sunrise_ramp_minutes > 0.0
        else 0.0
    )
    if snapshots_per_day >= 4:
        return _select_four_slot_photoperiod_key(
            slot_date=slot_date,
            elapsed_m=elapsed_m,
            total_on_m=total_on_m,
            margin_end_m=margin_end_m,
            sunrise_ramp_minutes=safe_ramp_m,
            captured=captured,
        )

    return _select_two_slot_photoperiod_key(
        slot_date=slot_date,
        elapsed_m=elapsed_m,
        total_on_m=total_on_m,
        sunrise_ramp_minutes=safe_ramp_m,
        captured=captured,
    )
