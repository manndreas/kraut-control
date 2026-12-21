"""Single typed source for derived run-summary numbers (TD-07).

Pure helper shared by the archive (``runs/lifecycle``), the export (``runs/export``) and the
journal widget. Rounding is fixed here: energy 4 decimals, stability 2 decimals;
presentation layers round further for display only.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from ..coercion import days_since
from ..engine import GrowthPhase, PersistentCounters

FLOWER_PHASES = frozenset(
    {
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    }
)


@dataclass(frozen=True, slots=True)
class RunSummaryView:
    """Derived day/energy/stability numbers of one cultivation run."""

    total_days: int
    flower_days: int
    energy_kwh: float
    average_stability_score: float


def _elapsed_days(start: datetime, now: datetime) -> int:
    return days_since(start, now)


def compute_run_summary_view(
    *,
    now: datetime,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    flower_started_at: datetime | None,
    completed_flower_days: int,
) -> RunSummaryView:
    """Compute run days, flower days, energy and average stability at ``now``."""
    total_days = _elapsed_days(counters.run_started_at, now) if counters.run_started_at else 1
    active_flower_days = 0
    if active_phase in FLOWER_PHASES:
        anchor = flower_started_at or counters.phase_started_at
        if anchor is not None:
            active_flower_days = _elapsed_days(anchor, now)
    avg_stability = (
        counters.run_stability_sum_hours / counters.run_stability_hours
        if counters.run_stability_hours > 0.0
        else counters.stability_score_ema
    )
    return RunSummaryView(
        total_days=total_days,
        flower_days=max(0, completed_flower_days) + active_flower_days,
        energy_kwh=round(counters.energy_kwh_current_run, 4),
        average_stability_score=round(avg_stability, 2),
    )
