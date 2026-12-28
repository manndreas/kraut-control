"""Pure, DST-safe climate time-series helpers (day/night splits, coverage, sparklines)."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, time, timedelta, tzinfo
from typing import Final, Literal

from ..coercion import ensure_utc, strict_finite_float
from ..const import DEFAULT_AUTOFLOWER_HOURS_ON
from .energy_forecast import phase_light_schedule
from .models import GeneticsType, GrowthPhase
from .photoperiod import evaluate_photoperiod_window
from .profiles import PHASE_PROFILES

type LightPeriod = Literal["day", "night"]
type StatisticsResolution = Literal["day", "hour"]

_SPARKLINE_BLOCKS: Final[str] = "▁▂▃▄▅▆▇█"
_SPARKLINE_MID_BLOCK: Final[str] = "▄"
_SPARKLINE_FLAT_HALF_SPAN: Final = 0.5e-9
_SECONDS_PER_HOUR: Final = 3600.0
_SECONDS_PER_DAY: Final = 86400.0
# Probe the midpoint of a 1-hour Recorder LTS bucket [start, start + 1h) so fractional
# lights_on_time boundaries (e.g. 06:45) classify by majority-of-hour exposure.
_HOUR_BUCKET_MIDPOINT_MINUTES: Final = 30


@dataclass(frozen=True, slots=True)
class PhasePhotoperiodWindow:
    """Resolved photoperiod schedule active during one historical phase segment."""

    phase: GrowthPhase
    started_at_utc: datetime
    ended_at_utc: datetime | None
    hours_on: float
    lock_light_off: bool


@dataclass(frozen=True, slots=True)
class HourlyMetricSample:
    """One hourly Recorder LTS observation tagged with local date and light period."""

    start_utc: datetime
    local_date: str
    period: LightPeriod
    min_val: float | None = None
    mean_val: float | None = None
    max_val: float | None = None
    change_val: float | None = None


@dataclass(frozen=True, slots=True)
class PeriodAggregate:
    """Aggregated min/mean/max and sample count for a day or night subset."""

    min_val: float | None
    mean_val: float | None
    max_val: float | None
    samples: int


@dataclass(frozen=True, slots=True)
class DailyDayNightSplit:
    """Per-local-day lights-on (``day``) vs. lights-off (``night``) aggregates."""

    date: str
    day: PeriodAggregate | None
    night: PeriodAggregate | None


@dataclass(frozen=True, slots=True)
class RunDayNightSummary:
    """Run-wide lights-on vs. lights-off summary and mean day–night delta."""

    day_min: float | None
    day_mean: float | None
    day_max: float | None
    day_samples: int
    night_min: float | None
    night_mean: float | None
    night_max: float | None
    night_samples: int
    day_night_delta: float | None


def _finite_mean(values: Sequence[float]) -> float:
    """Return an overflow-free arithmetic mean for a non-empty sequence of finite floats."""
    lo = min(values)
    hi = max(values)
    # Short-circuit constant sequences so uneven downsampling chunks never drift from flat.
    if lo == hi:
        return lo
    # Pre-scale each term by 2*n before fsum so partial sums stay <= DBL_MAX / 2.
    half_denom = 2.0 * len(values)
    est = 2.0 * math.fsum(val / half_denom for val in values)
    return min(hi, max(lo, est))


def _round_clean(value: float, decimals: int) -> float:
    """Round ``value`` to ``decimals`` places and normalize ``-0.0`` to ``0.0``."""
    return round(value, decimals) + 0.0


def resolve_phase_photoperiod_hours(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    hours_on_override: float | None = None,
) -> tuple[float, bool]:
    """Return ``(hours_on, lock_light_off)`` for ``phase`` respecting genetics and recipe overrides."""
    profile = PHASE_PROFILES[phase]
    if profile.lock_light_off:
        return 0.0, True
    safe_auto_hours = strict_finite_float(autoflower_hours_on)
    hours_on, _ = phase_light_schedule(
        phase,
        genetics=genetics,
        autoflower_hours_on=(
            safe_auto_hours if safe_auto_hours is not None else DEFAULT_AUTOFLOWER_HOURS_ON
        ),
        hours_on_override=strict_finite_float(hours_on_override),
    )
    return hours_on, False


def _select_phase_window(
    probe_utc: datetime,
    phase_windows: Sequence[PhasePhotoperiodWindow],
) -> PhasePhotoperiodWindow | None:
    """Pick the phase window covering ``probe_utc`` (or nearest preceding/earliest fallback)."""
    probe = ensure_utc(probe_utc)
    matched: tuple[datetime, PhasePhotoperiodWindow] | None = None
    last_ended: tuple[datetime, datetime, PhasePhotoperiodWindow] | None = None
    earliest: tuple[datetime, PhasePhotoperiodWindow] | None = None
    for win in phase_windows:
        start_u = ensure_utc(win.started_at_utc)
        end_u = ensure_utc(win.ended_at_utc) if win.ended_at_utc is not None else None
        # Ignore empty or clock-skewed inverted segments so they cannot poison fallbacks.
        if end_u is not None and end_u <= start_u:
            continue
        if earliest is None or start_u < earliest[0]:
            earliest = (start_u, win)
        if start_u > probe:
            continue
        if end_u is None or probe < end_u:
            if matched is None or start_u >= matched[0]:
                matched = (start_u, win)
        elif last_ended is None or (end_u, start_u) >= (last_ended[0], last_ended[1]):
            last_ended = (end_u, start_u, win)
    if matched is not None:
        return matched[1]
    if last_ended is not None:
        return last_ended[2]
    return earliest[1] if earliest is not None else None


def classify_bucket_light_period(
    bucket_start_utc: datetime,
    *,
    lights_on_time: time,
    tz: tzinfo,
    phase_windows: Sequence[PhasePhotoperiodWindow] = (),
    fallback_hours_on: float = 18.0,
    fallback_lock_light_off: bool = False,
) -> LightPeriod:
    """Classify a 1-hour UTC LTS bucket as ``'day'`` (lights-on) or ``'night'`` (DST-safe)."""
    probe_utc = ensure_utc(bucket_start_utc) + timedelta(minutes=_HOUR_BUCKET_MIDPOINT_MINUTES)
    local_dt = probe_utc.astimezone(tz)
    win = _select_phase_window(probe_utc, phase_windows)
    hours_on = win.hours_on if win is not None else fallback_hours_on
    lock_light_off = win.lock_light_off if win is not None else fallback_lock_light_off
    evaluated = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        pre_dark_purge_minutes=0.0,
        local_dt=local_dt,
    )
    return "day" if evaluated.is_lights_on else "night"


def _aggregate_samples(
    samples: Sequence[HourlyMetricSample],
    *,
    decimals: int = 2,
) -> PeriodAggregate | None:
    mins: list[float] = []
    means: list[float] = []
    maxs: list[float] = []
    valid_samples = 0
    for sample in samples:
        has_valid = False
        if (min_v := strict_finite_float(sample.min_val)) is not None:
            mins.append(min_v)
            has_valid = True
        if (mean_v := strict_finite_float(sample.mean_val)) is not None:
            means.append(mean_v)
            has_valid = True
        if (max_v := strict_finite_float(sample.max_val)) is not None:
            maxs.append(max_v)
            has_valid = True
        if has_valid:
            valid_samples += 1
    if valid_samples == 0:
        return None
    return PeriodAggregate(
        min_val=_round_clean(min(mins), decimals) if mins else None,
        mean_val=_round_clean(_finite_mean(means), decimals) if means else None,
        max_val=_round_clean(max(maxs), decimals) if maxs else None,
        samples=valid_samples,
    )


def aggregate_day_night_series(
    samples: Sequence[HourlyMetricSample],
) -> tuple[list[DailyDayNightSplit], RunDayNightSummary]:
    """Compute chronological per-local-day and run-wide lights-on vs. lights-off aggregates."""
    by_date: dict[str, tuple[list[HourlyMetricSample], list[HourlyMetricSample]]] = {}
    all_day: list[HourlyMetricSample] = []
    all_night: list[HourlyMetricSample] = []

    for sample in samples:
        day_list, night_list = by_date.setdefault(sample.local_date, ([], []))
        if sample.period == "day":
            day_list.append(sample)
            all_day.append(sample)
        else:
            night_list.append(sample)
            all_night.append(sample)

    daily_splits = [
        DailyDayNightSplit(
            date=date_key,
            day=_aggregate_samples(day_list, decimals=3),
            night=_aggregate_samples(night_list, decimals=3),
        )
        for date_key, (day_list, night_list) in sorted(by_date.items())
    ]

    day_agg = _aggregate_samples(all_day, decimals=2)
    night_agg = _aggregate_samples(all_night, decimals=2)
    delta: float | None = None
    if (
        day_agg is not None
        and night_agg is not None
        and day_agg.mean_val is not None
        and night_agg.mean_val is not None
    ):
        raw_delta = day_agg.mean_val - night_agg.mean_val
        if math.isfinite(raw_delta):
            delta = _round_clean(raw_delta, 2)

    summary = RunDayNightSummary(
        day_min=day_agg.min_val if day_agg is not None else None,
        day_mean=day_agg.mean_val if day_agg is not None else None,
        day_max=day_agg.max_val if day_agg is not None else None,
        day_samples=day_agg.samples if day_agg is not None else 0,
        night_min=night_agg.min_val if night_agg is not None else None,
        night_mean=night_agg.mean_val if night_agg is not None else None,
        night_max=night_agg.max_val if night_agg is not None else None,
        night_samples=night_agg.samples if night_agg is not None else 0,
        day_night_delta=delta,
    )
    return daily_splits, summary


def compute_series_coverage_pct(
    *,
    observed_samples: int,
    start_utc: datetime,
    end_utc: datetime,
    resolution: StatisticsResolution,
) -> float:
    """Return honest Recorder coverage percentage clamped to ``[0.0, 100.0]``."""
    if observed_samples <= 0:
        return 0.0
    elapsed_s = (ensure_utc(end_utc) - ensure_utc(start_utc)).total_seconds()
    if elapsed_s <= 0.0:
        return 0.0
    bucket_s = _SECONDS_PER_HOUR if resolution == "hour" else _SECONDS_PER_DAY
    expected = max(1, math.ceil(elapsed_s / bucket_s))
    return round(min(100.0, max(0.0, (observed_samples / expected) * 100.0)), 1)


def render_unicode_sparkline(
    values: Sequence[float | None],
    *,
    max_width: int = 24,
) -> str:
    """Render a zero-dependency Unicode block sparkline (``▁▂▃▄▅▆▇█``) for Markdown tables."""
    clean = [num for val in values if (num := strict_finite_float(val)) is not None]
    if len(clean) < 2 or max_width < 2:
        return ""

    if len(clean) > max_width:
        binned: list[float] = []
        n = len(clean)
        for idx in range(max_width):
            start_i = (idx * n) // max_width
            end_i = max(start_i + 1, ((idx + 1) * n) // max_width)
            binned.append(_finite_mean(clean[start_i:end_i]))
    else:
        binned = clean

    # Half-scale bounds so hi/2 - lo/2 cannot overflow IEEE-754 float even at ±DBL_MAX.
    lo_half = min(binned) / 2.0
    hi_half = max(binned) / 2.0
    half_span = hi_half - lo_half
    if half_span <= _SPARKLINE_FLAT_HALF_SPAN:
        return _SPARKLINE_MID_BLOCK * len(binned)

    max_idx = len(_SPARKLINE_BLOCKS) - 1
    return "".join(
        _SPARKLINE_BLOCKS[
            min(max_idx, max(0, round((((val / 2.0) - lo_half) / half_span) * max_idx)))
        ]
        for val in binned
    )
