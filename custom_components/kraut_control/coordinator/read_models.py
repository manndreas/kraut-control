"""Derived, typed read models shared by sensors and dashboard widgets (TD-08).

Widgets must not re-derive domain rules; they ask these functions.
"""

from __future__ import annotations

from dataclasses import dataclass

from ..engine import PersistentCounters, TickResult

STABILITY_GOOD_MIN = 85.0
STABILITY_WARN_MIN = 70.0
LIMITING_SENSOR_UNAVAILABLE = "sensor_unavailable"


def classify_stability_level(score: float) -> str:
    """Map a 0-100 stability score to ``good`` / ``warn`` / ``poor``."""
    if score >= STABILITY_GOOD_MIN:
        return "good"
    if score >= STABILITY_WARN_MIN:
        return "warn"
    return "poor"


@dataclass(frozen=True, slots=True)
class StabilitySummary:
    """Single resolved stability view of one growbox tick."""

    current_pct: float | None
    """EMA score (0-100, 1 decimal); ``None`` when no trustworthy value exists."""
    level: str
    """``unknown`` (no tick yet), ``poor`` (sensors unavailable) or good/warn/poor."""
    run_avg_pct: float | None
    """Run average (0-100, 1 decimal); ``None`` before any stability hours."""
    run_avg_score: float
    """Unclamped run average, 2 decimals, falling back to the EMA (sensor attributes)."""
    limiting_factor: str | None
    instant_score: float | None
    unavailable: bool


def resolve_stability_summary(
    result: TickResult | None,
    counters: PersistentCounters,
    *,
    climate_sensors_unavailable: bool = False,
) -> StabilitySummary:
    """Resolve the one stability rule used by sensor, overview and run card.

    The EMA is hidden when there is no tick yet, no growbox metrics, the climate sensors are
    unavailable, or the engine reports ``sensor_unavailable`` as limiting factor.
    """
    breakdown = result.stability_breakdown if result is not None else None
    hours = counters.run_stability_hours
    run_avg_raw = counters.run_stability_sum_hours / hours if hours > 0.0 else None
    run_avg_pct = round(max(0.0, min(100.0, run_avg_raw)), 1) if run_avg_raw is not None else None
    run_avg_score = round(
        run_avg_raw if run_avg_raw is not None else counters.stability_score_ema, 2
    )
    limiting = breakdown.limiting_factor if breakdown is not None else None
    instant = breakdown.instant_score if breakdown is not None else None
    if breakdown is None:
        return StabilitySummary(
            None, "unknown", run_avg_pct, run_avg_score, limiting, instant, unavailable=True
        )
    unavailable = (
        climate_sensors_unavailable
        or result is None
        or result.growbox_metrics is None
        or limiting == LIMITING_SENSOR_UNAVAILABLE
    )
    if unavailable:
        return StabilitySummary(
            None, "poor", run_avg_pct, run_avg_score, limiting, instant, unavailable=True
        )
    current = round(max(0.0, min(100.0, counters.stability_score_ema)), 1)
    return StabilitySummary(
        current,
        classify_stability_level(current),
        run_avg_pct,
        run_avg_score,
        limiting,
        instant,
        unavailable=False,
    )
