"""Shared run-day, live-climate, and climate-triplet helpers for runs and advisors."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from ..coercion import days_since, strict_finite_float

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator
    from ..persistence import StoredGrowboxState

__all__ = [
    "format_climate_triplet",
    "live_climate_context",
    "run_and_phase_days",
]


def _finite_float(raw: object) -> float | None:
    """Return a finite ``float`` for ``int``/``float`` values, normalizing ``-0.0`` to ``0.0``."""
    val = strict_finite_float(raw)
    # Normalize IEEE-754 -0.0 to +0.0 so downstream logs, JSON, and Markdown never emit -0.0.
    return val + 0.0 if val is not None else None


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
    growbox = cur_data.snapshot.growbox
    metrics = cur_data.result.growbox_metrics
    return (
        _finite_float(growbox.temperature_c),
        _finite_float(growbox.relative_humidity_pct),
        _finite_float(metrics.leaf_vpd_kpa) if metrics is not None else None,
    )


def format_climate_triplet(
    canopy_temp_c: float | None,
    canopy_rh_pct: float | None,
    leaf_vpd_kpa: float | None,
    *,
    rounded: bool = False,
) -> str | None:
    """Format available canopy temp, RH, and leaf VPD as a slash-joined triplet."""
    parts: list[str] = []
    # The PEP 682 'z' specifier coerces values that round to -0.0 (e.g. -0.04) into positive zero.
    if (temp_c := _finite_float(canopy_temp_c)) is not None:
        parts.append(f"{temp_c:z.1f} °C" if rounded else f"{temp_c} °C")
    if (rh_pct := _finite_float(canopy_rh_pct)) is not None:
        parts.append(f"{rh_pct:z.0f}% RH" if rounded else f"{rh_pct}% RH")
    if (vpd_kpa := _finite_float(leaf_vpd_kpa)) is not None:
        parts.append(f"{vpd_kpa:z.2f} kPa VPD" if rounded else f"{vpd_kpa} kPa VPD")
    return " / ".join(parts) if parts else None
