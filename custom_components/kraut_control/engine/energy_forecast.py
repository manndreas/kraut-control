"""Pure phase-plan duration estimation and phase-aware electricity cost forecasting."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, Literal

from ..const import (
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_FORECAST_DRYING_BASELINE_FACTOR,
    DEFAULT_FORECAST_INITIAL_LIGHT_SHARE,
)
from .models import GeneticsType, GrowthPhase
from .profiles import PHASE_PROFILES, PLAN_PHASES

DEFAULT_PHOTOPERIOD_PHASE_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    {
        GrowthPhase.SEEDLING: 15,
        GrowthPhase.EARLY_VEG: 15,
        GrowthPhase.LATE_VEG: 10,
        GrowthPhase.STRETCH: 20,
        GrowthPhase.EARLY_FLOWER: 21,
        GrowthPhase.LATE_FLOWER: 7,
        GrowthPhase.DRYING: 10,
    }
)

DEFAULT_AUTOFLOWER_PHASE_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    {
        GrowthPhase.SEEDLING: 14,
        GrowthPhase.EARLY_VEG: 13,
        GrowthPhase.LATE_VEG: 7,
        GrowthPhase.STRETCH: 12,
        GrowthPhase.EARLY_FLOWER: 14,
        GrowthPhase.LATE_FLOWER: 5,
        GrowthPhase.DRYING: 10,
    }
)


def default_phase_plan_days(genetics: GeneticsType) -> dict[GrowthPhase, int]:
    """Return a mutable copy of typical per-phase durations (days) for ``genetics``."""
    base = (
        DEFAULT_AUTOFLOWER_PHASE_DAYS
        if genetics is GeneticsType.AUTOFLOWER
        else DEFAULT_PHOTOPERIOD_PHASE_DAYS
    )
    return {phase: base[phase] for phase in PLAN_PHASES}


def resolve_phase_plan_days(
    genetics: GeneticsType,
    custom_plan: Mapping[str, int] | None = None,
) -> dict[GrowthPhase, int]:
    """Resolve effective per-phase planned durations overlaying valid ``custom_plan`` overrides."""
    resolved = default_phase_plan_days(genetics)
    if not custom_plan:
        return resolved
    for phase in PLAN_PHASES:
        raw = custom_plan.get(phase.value)
        if isinstance(raw, int) and not isinstance(raw, bool) and 1 <= raw <= 365:
            resolved[phase] = raw
    return resolved


def is_phase_plan_due(
    *,
    active_phase: GrowthPhase,
    phase_day: int,
    genetics: GeneticsType,
    custom_plan: Mapping[str, int] | None = None,
) -> tuple[bool, int | None]:
    """Return ``(is_due, planned_days)`` when ``phase_day`` exceeds the phase's planned days.

    ``phase_day`` is 1-indexed (day 1 = first 24h), so ``phase_day > planned`` fires once the
    full planned duration has elapsed rather than prematurely on the final morning.
    """
    if active_phase not in PLAN_PHASES:
        return False, None
    planned = resolve_phase_plan_days(genetics, custom_plan)[active_phase]
    return int(phase_day) > planned, planned


def _cumulative_remaining_days(
    phase_days: Mapping[GrowthPhase, int],
) -> dict[GrowthPhase, int]:
    """Compute cumulative remaining run days from each phase start through Drying."""
    out: dict[GrowthPhase, int] = {GrowthPhase.CURING: 0}
    running = 0
    for phase in reversed(PLAN_PHASES):
        running += phase_days[phase]
        out[phase] = running
    return out


_PHOTOPERIOD_REMAINING_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    _cumulative_remaining_days(DEFAULT_PHOTOPERIOD_PHASE_DAYS)
)

_AUTOFLOWER_REMAINING_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    _cumulative_remaining_days(DEFAULT_AUTOFLOWER_PHASE_DAYS)
)


type ForecastMethod = Literal["light_index", "phase_history", "dim_curve", "actual_final"]
type PhaseForecastSource = Literal["current_measured", "prior_history", "dim_curve", "light_index"]


@dataclass(frozen=True, slots=True)
class PhaseForecastSegment:
    """Projected remaining energy and cost for one lifecycle phase."""

    phase: str
    remaining_days: int
    projected_daily_kwh: float
    projected_kwh: float
    projected_cost: float
    source: PhaseForecastSource


@dataclass(frozen=True, slots=True)
class ProjectedRunCost:
    """Transparent phase-aware projected electricity cost summary for the active grow run."""

    projected_total_cost: float
    projected_total_kwh: float
    avg_daily_kwh: float
    avg_daily_cost: float
    assumed_remaining_days: int
    elapsed_days: float
    projected_total_cost_low: float = 0.0
    projected_total_cost_high: float = 0.0
    forecast_method: ForecastMethod = "light_index"
    phase_breakdown: tuple[PhaseForecastSegment, ...] = ()


_PHASE_REMAINING_FLOOR_NEXT: Final[Mapping[GrowthPhase, GrowthPhase | None]] = MappingProxyType(
    {
        GrowthPhase.SEEDLING: GrowthPhase.EARLY_VEG,
        GrowthPhase.EARLY_VEG: GrowthPhase.LATE_VEG,
        GrowthPhase.LATE_VEG: GrowthPhase.STRETCH,
        GrowthPhase.STRETCH: GrowthPhase.EARLY_FLOWER,
        GrowthPhase.EARLY_FLOWER: GrowthPhase.LATE_FLOWER,
        GrowthPhase.LATE_FLOWER: GrowthPhase.DRYING,
        GrowthPhase.DRYING: None,
        GrowthPhase.CURING: None,
    }
)


def estimate_remaining_run_days(
    phase: GrowthPhase,
    genetics: GeneticsType,
    *,
    phase_day: int = 1,
    phase_plan: Mapping[str, int] | None = None,
) -> int:
    """Return typical or planned remaining run days adjusted for elapsed days in ``phase``."""
    table: Mapping[GrowthPhase, int] = (
        _cumulative_remaining_days(resolve_phase_plan_days(genetics, phase_plan))
        if phase_plan
        else (
            _AUTOFLOWER_REMAINING_DAYS
            if genetics is GeneticsType.AUTOFLOWER
            else _PHOTOPERIOD_REMAINING_DAYS
        )
    )
    base = table.get(phase, 0)
    if base <= 0:
        return 0
    elapsed_in_phase = max(0, int(phase_day) - 1)
    next_phase = _PHASE_REMAINING_FLOOR_NEXT.get(phase)
    # Clamp to the next phase's remaining-days baseline (or 1d in Drying) so overdue phases
    # never under-project remaining downstream stages.
    floor = table.get(next_phase, 1) if next_phase is not None else 1
    return max(floor, base - elapsed_in_phase)


_MIN_PHASE_HOURS_FOR_DIRECT_RATE: Final = 12.0


def phase_light_schedule(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    hours_on_override: float | None = None,
    intensity_override_pct: float | None = None,
) -> tuple[float, float]:
    """Return ``(hours_on, intensity_pct)`` used to model energy scaling for ``phase``."""
    profile = PHASE_PROFILES[phase]
    if profile.lock_light_off:
        return 0.0, 0.0
    if hours_on_override is not None and math.isfinite(hours_on_override):
        hours_on = min(24.0, max(0.0, float(hours_on_override)))
    elif genetics is GeneticsType.AUTOFLOWER:
        hours_on = min(24.0, max(1.0, float(autoflower_hours_on)))
    else:
        hours_on = profile.photoperiod_hours_on
    if intensity_override_pct is not None and math.isfinite(intensity_override_pct):
        intensity = min(100.0, max(0.0, float(intensity_override_pct)))
    else:
        intensity = profile.default_light_intensity_pct
    return hours_on, intensity


def phase_light_index(
    phase: GrowthPhase,
    *,
    genetics: GeneticsType,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    hours_on_override: float | None = None,
    intensity_override_pct: float | None = None,
) -> float:
    """Return dimensionless daily light index ``L = intensity% * hours_on / 100``."""
    hours_on, intensity = phase_light_schedule(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        hours_on_override=hours_on_override,
        intensity_override_pct=intensity_override_pct,
    )
    return round((intensity * hours_on) / 100.0, 4)


def interpolate_dim_curve_watts(
    dim_curve: Mapping[int, float],
    intensity_pct: float,
) -> float | None:
    """Estimate lamp wattage at ``intensity_pct`` from calibrated 10%-step dim buckets."""
    if not dim_curve or not math.isfinite(intensity_pct):
        return None
    clamped = min(100.0, max(0.0, float(intensity_pct)))
    if clamped <= 0.0:
        return 0.0
    points = sorted(
        (int(k), float(v))
        for k, v in dim_curve.items()
        if 1 <= int(k) <= 100 and math.isfinite(v) and v > 0.0
    )
    if not points:
        return None
    # Anchor at (0%, 0 W) so piecewise-linear interpolation covers low dim levels cleanly.
    anchors: list[tuple[float, float]] = [(0.0, 0.0), *((float(k), w) for k, w in points)]
    for idx in range(len(anchors) - 1):
        x0, y0 = anchors[idx]
        x1, y1 = anchors[idx + 1]
        if x0 <= clamped <= x1:
            span = max(1e-6, x1 - x0)
            return y0 + ((clamped - x0) / span) * (y1 - y0)
    # Above highest observed bucket: scale proportionally from the highest observed point.
    max_x, max_y = anchors[-1]
    return max_y * (clamped / max(1.0, max_x))


def _remaining_days_by_phase(
    phase: GrowthPhase,
    genetics: GeneticsType,
    *,
    phase_day: int,
    phase_plan: Mapping[str, int] | None,
) -> tuple[tuple[GrowthPhase, int], ...]:
    """Split ``estimate_remaining_run_days`` into exact per-phase remaining day segments."""
    if phase not in PLAN_PHASES:
        return ()
    plan_days = resolve_phase_plan_days(genetics, phase_plan)
    start_idx = PLAN_PHASES.index(phase)
    elapsed_in_phase = max(0, int(phase_day) - 1)
    segments: list[tuple[GrowthPhase, int]] = []
    for idx in range(start_idx, len(PLAN_PHASES)):
        p = PLAN_PHASES[idx]
        if idx == start_idx:
            rem = (
                max(1, plan_days[p] - elapsed_in_phase)
                if p is GrowthPhase.DRYING
                else max(0, plan_days[p] - elapsed_in_phase)
            )
        else:
            rem = plan_days[p]
        if rem > 0:
            segments.append((p, rem))
    return tuple(segments)


def _fit_linear_energy_model(
    observations: Sequence[tuple[float, float]],
    *,
    fallback_daily: float,
    fallback_light_index: float,
    light_share: float,
) -> tuple[float, float]:
    """Fit ``kwh_day = baseline + k * L`` with safe non-negative bounds."""
    valid = [
        (li, rate)
        for li, rate in observations
        if math.isfinite(li) and math.isfinite(rate) and li >= 0.0 and rate > 0.0
    ]
    if len(valid) >= 2:
        mean_x = sum(x for x, _ in valid) / len(valid)
        mean_y = sum(y for _, y in valid) / len(valid)
        var_x = sum((x - mean_x) ** 2 for x, _ in valid)
        if var_x >= 0.5:
            cov_xy = sum((x - mean_x) * (y - mean_y) for x, y in valid)
            slope = max(0.0, cov_xy / var_x)
            intercept = max(0.0, mean_y - slope * mean_x)
            # Keep baseline at least 5% of observed daily load so lights-off phases stay positive.
            min_base = max(0.0, min(y for _, y in valid) * 0.05)
            if intercept < min_base and mean_x > 0.0:
                intercept = min_base
                slope = max(0.0, (mean_y - intercept) / mean_x)
            return intercept, slope
    clamped_share = min(0.95, max(0.10, light_share))
    if fallback_light_index > 0.0:
        baseline = fallback_daily * (1.0 - clamped_share)
        slope = (fallback_daily * clamped_share) / fallback_light_index
        return baseline, slope
    return fallback_daily, 0.0


def _normalize_dim_curve(
    raw: Mapping[int, float] | Sequence[tuple[int, float]] | None,
) -> dict[int, float]:
    if not raw:
        return {}
    items = raw.items() if isinstance(raw, Mapping) else raw
    return {
        int(k): float(v)
        for k, v in items
        if 1 <= int(k) <= 100 and math.isfinite(float(v)) and float(v) > 0.0
    }


def _normalize_role_energy(
    raw: Mapping[str, float] | Sequence[tuple[str, float]] | None,
) -> dict[str, float]:
    if not raw:
        return {}
    items = raw.items() if isinstance(raw, Mapping) else raw
    return {str(k): float(v) for k, v in items if k and math.isfinite(float(v)) and float(v) > 0.0}


def _resolve_uncertainty_sigma(
    *,
    method: ForecastMethod,
    has_measured_split: bool,
    has_completed_phases: bool,
) -> float:
    """Return half-width uncertainty fraction applied to remaining unspent kWh."""
    if method == "actual_final":
        return 0.0
    if method == "phase_history":
        return 0.10
    if method == "dim_curve":
        return 0.12
    if has_measured_split or has_completed_phases:
        return 0.15
    return 0.20


@dataclass(frozen=True, slots=True)
class _PhaseEnergyModel:
    """Resolved current-run energy scaling parameters for phase-aware forecasting."""

    cur_daily_kwh: float
    has_direct_phase_rate: bool
    has_measured_role_split: bool
    has_completed_phases: bool
    baseline_kwh_day: float
    k_per_l: float
    dim_curve: dict[int, float]
    dim_baseline: float
    drying_daily_kwh: float
    prior_map: dict[str, float]


def _build_phase_energy_model(
    *,
    safe_kwh: float,
    elapsed_days: float,
    run_avg_daily_kwh: float,
    phase: GrowthPhase,
    genetics: GeneticsType,
    autoflower_hours_on: float,
    active_hours_on: float | None,
    active_light_intensity_pct: float | None,
    phase_energy_kwh: float | None,
    phase_energy_hours: float | None,
    role_energy_kwh: Mapping[str, float] | Sequence[tuple[str, float]] | None,
    completed_phase_rates: Mapping[str, float] | None,
    prior_phase_rates: Mapping[str, float] | None,
    light_dim_curve: Mapping[int, float] | Sequence[tuple[int, float]] | None,
) -> _PhaseEnergyModel:
    direct_daily_kwh: float | None = None
    if (
        phase_energy_kwh is not None
        and phase_energy_hours is not None
        and math.isfinite(phase_energy_kwh)
        and math.isfinite(phase_energy_hours)
        and phase_energy_kwh > 0.0
        and phase_energy_hours >= _MIN_PHASE_HOURS_FOR_DIRECT_RATE
    ):
        direct_daily_kwh = float(phase_energy_kwh) / (float(phase_energy_hours) / 24.0)
    has_direct_phase_rate = direct_daily_kwh is not None
    cur_daily_kwh = direct_daily_kwh if direct_daily_kwh is not None else run_avg_daily_kwh
    cur_light_index = phase_light_index(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        hours_on_override=active_hours_on,
        intensity_override_pct=active_light_intensity_pct,
    )
    role_map = _normalize_role_energy(role_energy_kwh)
    role_total = sum(role_map.values())
    light_role_kwh = role_map.get("grow_light", 0.0)
    has_measured_role_split = role_total > 0.0 and light_role_kwh > 0.0
    measured_light_share = (
        min(0.95, max(0.10, light_role_kwh / role_total))
        if has_measured_role_split
        else DEFAULT_FORECAST_INITIAL_LIGHT_SHARE
    )
    measured_baseline_daily = (
        max(0.0, (safe_kwh * (1.0 - measured_light_share)) / elapsed_days)
        if has_measured_role_split
        else None
    )

    fit_points: list[tuple[float, float]] = []
    valid_completed: dict[str, float] = {}
    for p_key, p_rate in (completed_phase_rates or {}).items():
        if not (math.isfinite(p_rate) and p_rate > 0.0):
            continue
        try:
            p_enum = GrowthPhase(p_key)
        except ValueError:
            continue
        valid_completed[p_key] = float(p_rate)
        fit_points.append(
            (
                phase_light_index(
                    p_enum,
                    genetics=genetics,
                    autoflower_hours_on=autoflower_hours_on,
                ),
                float(p_rate),
            )
        )
    if has_direct_phase_rate or not fit_points:
        fit_points.append((cur_light_index, cur_daily_kwh))

    if has_measured_role_split and cur_light_index > 0.0:
        baseline_kwh_day = (
            cur_daily_kwh * (1.0 - measured_light_share)
            if has_direct_phase_rate
            else (measured_baseline_daily or cur_daily_kwh * (1.0 - measured_light_share))
        )
        k_per_l = max(0.0, (cur_daily_kwh - baseline_kwh_day) / cur_light_index)
    else:
        baseline_kwh_day, k_per_l = _fit_linear_energy_model(
            fit_points,
            fallback_daily=cur_daily_kwh,
            fallback_light_index=cur_light_index,
            light_share=measured_light_share,
        )

    dim_curve = _normalize_dim_curve(light_dim_curve)
    dim_baseline = (
        measured_baseline_daily if measured_baseline_daily is not None else baseline_kwh_day
    )
    if dim_curve and cur_light_index > 0.0:
        cur_hours, cur_int = phase_light_schedule(
            phase,
            genetics=genetics,
            autoflower_hours_on=autoflower_hours_on,
            hours_on_override=active_hours_on,
            intensity_override_pct=active_light_intensity_pct,
        )
        cur_dim_w = interpolate_dim_curve_watts(dim_curve, cur_int)
        if cur_dim_w is not None and measured_baseline_daily is None:
            inferred_base = max(0.0, cur_daily_kwh - (cur_dim_w * cur_hours) / 1000.0)
            dim_baseline = max(cur_daily_kwh * 0.05, inferred_base)

    if phase is GrowthPhase.DRYING and has_direct_phase_rate:
        drying_daily_kwh = cur_daily_kwh
    elif measured_baseline_daily is not None and measured_baseline_daily > 0.0:
        drying_daily_kwh = measured_baseline_daily
    elif cur_light_index > 0.0:
        drying_daily_kwh = min(
            baseline_kwh_day,
            cur_daily_kwh * DEFAULT_FORECAST_DRYING_BASELINE_FACTOR,
        )
    else:
        drying_daily_kwh = run_avg_daily_kwh * DEFAULT_FORECAST_DRYING_BASELINE_FACTOR

    prior_map = {
        str(k): float(v)
        for k, v in (prior_phase_rates or {}).items()
        if math.isfinite(float(v)) and float(v) > 0.0
    }
    return _PhaseEnergyModel(
        cur_daily_kwh=cur_daily_kwh,
        has_direct_phase_rate=has_direct_phase_rate,
        has_measured_role_split=has_measured_role_split,
        has_completed_phases=bool(valid_completed),
        baseline_kwh_day=baseline_kwh_day,
        k_per_l=k_per_l,
        dim_curve=dim_curve,
        dim_baseline=dim_baseline,
        drying_daily_kwh=drying_daily_kwh,
        prior_map=prior_map,
    )


def _project_phase_segment(
    seg_phase: GrowthPhase,
    seg_days: int,
    *,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    autoflower_hours_on: float,
    safe_price: float,
    model: _PhaseEnergyModel,
) -> PhaseForecastSegment:
    seg_source: PhaseForecastSource
    if seg_phase is active_phase:
        if model.has_direct_phase_rate:
            seg_daily = model.cur_daily_kwh
            seg_source = "current_measured"
        elif (
            seg_phase is GrowthPhase.DRYING
            and (prior_dry := model.prior_map.get(seg_phase.value)) is not None
        ):
            seg_daily = 0.75 * prior_dry + 0.25 * model.drying_daily_kwh
            seg_source = "prior_history"
        elif seg_phase is GrowthPhase.DRYING:
            seg_daily = model.drying_daily_kwh
            seg_source = "light_index"
        else:
            seg_daily = model.cur_daily_kwh
            seg_source = "light_index"
    else:
        seg_hours, seg_int = phase_light_schedule(
            seg_phase,
            genetics=genetics,
            autoflower_hours_on=autoflower_hours_on,
        )
        seg_li = (seg_int * seg_hours) / 100.0
        if seg_phase is GrowthPhase.DRYING:
            model_daily = model.drying_daily_kwh
            model_source: PhaseForecastSource = "light_index"
        elif (
            model.dim_curve
            and seg_hours > 0.0
            and (est_w := interpolate_dim_curve_watts(model.dim_curve, seg_int)) is not None
        ):
            model_daily = model.dim_baseline + (est_w * seg_hours) / 1000.0
            model_source = "dim_curve"
        else:
            model_daily = model.baseline_kwh_day + model.k_per_l * seg_li
            model_source = "light_index"

        if (prior_rate := model.prior_map.get(seg_phase.value)) is not None:
            # Blend prior-run phase observation with current-run scale for hardware resilience.
            seg_daily = 0.75 * prior_rate + 0.25 * model_daily
            seg_source = "prior_history"
        else:
            seg_daily = model_daily
            seg_source = model_source

    seg_daily = max(0.0, seg_daily)
    seg_kwh = seg_daily * seg_days
    return PhaseForecastSegment(
        phase=seg_phase.value,
        remaining_days=seg_days,
        projected_daily_kwh=round(seg_daily, 3),
        projected_kwh=round(seg_kwh, 2),
        projected_cost=round(seg_kwh * safe_price, 2),
        source=seg_source,
    )


def project_run_electricity_cost(
    *,
    current_energy_kwh: float,
    elapsed_hours: float,
    price_per_kwh: float,
    phase: GrowthPhase,
    genetics: GeneticsType,
    phase_day: int = 1,
    phase_plan: Mapping[str, int] | None = None,
    min_warmup_hours: float = 24.0,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    active_hours_on: float | None = None,
    active_light_intensity_pct: float | None = None,
    phase_energy_kwh: float | None = None,
    phase_energy_hours: float | None = None,
    role_energy_kwh: Mapping[str, float] | Sequence[tuple[str, float]] | None = None,
    completed_phase_rates: Mapping[str, float] | None = None,
    prior_phase_rates: Mapping[str, float] | None = None,
    light_dim_curve: Mapping[int, float] | Sequence[tuple[int, float]] | None = None,
) -> ProjectedRunCost | None:
    """Project total run electricity cost using phase-aware light-index scaling and history.

    Returns ``None`` before ``min_warmup_hours`` of runtime have elapsed (except in
    ``CURING``, where ``assumed_remaining_days == 0`` so actual accrued cost is final).
    """
    if not (
        math.isfinite(current_energy_kwh)
        and math.isfinite(elapsed_hours)
        and math.isfinite(price_per_kwh)
        and math.isfinite(min_warmup_hours)
    ):
        return None
    remaining_days = estimate_remaining_run_days(
        phase, genetics, phase_day=phase_day, phase_plan=phase_plan
    )
    safe_kwh = max(0.0, float(current_energy_kwh))
    safe_price = max(0.0, float(price_per_kwh))
    safe_elapsed_hours = max(0.0, float(elapsed_hours))
    elapsed_days = safe_elapsed_hours / 24.0

    if remaining_days == 0:
        # Require >= 1h runtime before dividing to avoid exploding daily averages on fresh runs.
        avg_daily_kwh = safe_kwh / elapsed_days if elapsed_days >= (1.0 / 24.0) else 0.0
        avg_daily_cost = avg_daily_kwh * safe_price
        final_cost = round(safe_kwh * safe_price, 2)
        return ProjectedRunCost(
            projected_total_cost=final_cost,
            projected_total_kwh=round(safe_kwh, 2),
            avg_daily_kwh=round(avg_daily_kwh, 2),
            avg_daily_cost=round(avg_daily_cost, 2),
            assumed_remaining_days=0,
            elapsed_days=round(elapsed_days, 2),
            projected_total_cost_low=final_cost,
            projected_total_cost_high=final_cost,
            forecast_method="actual_final",
            phase_breakdown=(),
        )

    if safe_elapsed_hours < max(1.0, float(min_warmup_hours)) or safe_kwh <= 0.0:
        return None

    run_avg_daily_kwh = safe_kwh / elapsed_days
    run_avg_daily_cost = run_avg_daily_kwh * safe_price
    model = _build_phase_energy_model(
        safe_kwh=safe_kwh,
        elapsed_days=elapsed_days,
        run_avg_daily_kwh=run_avg_daily_kwh,
        phase=phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        active_hours_on=active_hours_on,
        active_light_intensity_pct=active_light_intensity_pct,
        phase_energy_kwh=phase_energy_kwh,
        phase_energy_hours=phase_energy_hours,
        role_energy_kwh=role_energy_kwh,
        completed_phase_rates=completed_phase_rates,
        prior_phase_rates=prior_phase_rates,
        light_dim_curve=light_dim_curve,
    )
    remaining_segments = _remaining_days_by_phase(
        phase, genetics, phase_day=phase_day, phase_plan=phase_plan
    )
    breakdown = tuple(
        _project_phase_segment(
            seg_phase,
            seg_days,
            active_phase=phase,
            genetics=genetics,
            autoflower_hours_on=autoflower_hours_on,
            safe_price=safe_price,
            model=model,
        )
        for seg_phase, seg_days in remaining_segments
    )

    remaining_kwh = sum(seg.projected_daily_kwh * seg.remaining_days for seg in breakdown)
    # Monotonicity invariant: projected total can never drop below already-consumed energy.
    projected_total_kwh = max(safe_kwh, safe_kwh + remaining_kwh)
    projected_total_cost = round(projected_total_kwh * safe_price, 2)

    if any(s.source == "prior_history" for s in breakdown) or (
        model.has_completed_phases and not model.has_measured_role_split
    ):
        method: ForecastMethod = "phase_history"
    elif any(s.source == "dim_curve" for s in breakdown):
        method = "dim_curve"
    else:
        method = "light_index"

    sigma = _resolve_uncertainty_sigma(
        method=method,
        has_measured_split=model.has_measured_role_split,
        has_completed_phases=model.has_completed_phases,
    )
    low_kwh = max(safe_kwh, safe_kwh + remaining_kwh * (1.0 - sigma))
    high_kwh = max(projected_total_kwh, safe_kwh + remaining_kwh * (1.0 + sigma))
    cost_low = min(projected_total_cost, round(low_kwh * safe_price, 2))
    cost_high = max(projected_total_cost, round(high_kwh * safe_price, 2))

    return ProjectedRunCost(
        projected_total_cost=projected_total_cost,
        projected_total_kwh=round(projected_total_kwh, 2),
        avg_daily_kwh=round(run_avg_daily_kwh, 2),
        avg_daily_cost=round(run_avg_daily_cost, 2),
        assumed_remaining_days=remaining_days,
        elapsed_days=round(elapsed_days, 2),
        projected_total_cost_low=cost_low,
        projected_total_cost_high=cost_high,
        forecast_method=method,
        phase_breakdown=breakdown,
    )
