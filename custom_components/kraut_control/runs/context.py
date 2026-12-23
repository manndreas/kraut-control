"""Shared run-day and live-climate context helpers for journal and snapshot services."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from ..coercion import days_since
from ..persistence import StoredGrowboxState

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator


def run_and_phase_days(
    stored_state: StoredGrowboxState,
    now_utc: datetime,
) -> tuple[int, int]:
    """Return 1-indexed ``(run_day, phase_day)`` for the current run at ``now_utc``."""
    counters = stored_state.counters
    return (
        days_since(counters.run_started_at, now_utc),
        days_since(counters.phase_started_at, now_utc),
    )


def live_climate_context(
    coordinator: KrautControlCoordinator,
) -> tuple[float | None, float | None, float | None]:
    """Return live ``(canopy_temp_c, canopy_rh_pct, leaf_vpd_kpa)`` from the latest tick."""
    cur_data = coordinator.data
    if cur_data is None:
        return None, None, None
    temp_c = cur_data.snapshot.growbox.temperature_c
    rh_pct = cur_data.snapshot.growbox.relative_humidity_pct
    vpd_kpa = (
        cur_data.result.growbox_metrics.leaf_vpd_kpa
        if cur_data.result.growbox_metrics is not None
        else None
    )
    return temp_c, rh_pct, vpd_kpa
