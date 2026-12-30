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
    DEFAULT_MOTHER_ENERGY_ROLLING_DAYS,
)
from .models import ActuatorRole, GeneticsType, GrowthPhase, RunType
from .profiles import PHASE_PROFILES, PLAN_PHASES

_MIN_PHASE_PLAN_DAYS: Final = 1
_MAX_PHASE_PLAN_DAYS: Final = 365
_MIN_PHASE_HOURS_FOR_DIRECT_RATE: Final = 12.0
_MIN_WARMUP_FLOOR_HOURS: Final = 1.0
_MIN_LIGHT_SHARE: Final = 0.10
_MAX_LIGHT_SHARE: Final = 0.95
_MIN_BASELINE_FRACTION: Final = 0.05
_MIN_LINEAR_FIT_VAR_X: Final = 0.5
_PRIOR_HISTORY_WEIGHT: Final = 0.75
_CURRENT_MODEL_WEIGHT: Final = 0.25

DEFAULT_PHOTOPERIOD_PHASE_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    {
        GrowthPhase.PROPAGATION: 10,
        GrowthPhase.SEEDLING: 15,
        GrowthPhase.EARLY_VEG: 15,
        GrowthPhase.LATE_VEG: 10,
        GrowthPhase.STRETCH: 20,
        GrowthPhase.EARLY_FLOWER: 21,
        GrowthPhase.LATE_FLOWER: 7,
        GrowthPhase.DRYING: 14,
    }
)

DEFAULT_AUTOFLOWER_PHASE_DAYS: Final[Mapping[GrowthPhase, int]] = MappingProxyType(
    {
        GrowthPhase.PROPAGATION: 10,
        GrowthPhase.SEEDLING: 14,
        GrowthPhase.EARLY_VEG: 13,
        GrowthPhase.LATE_VEG: 7,
        GrowthPhase.STRETCH: 12,
        GrowthPhase.EARLY_FLOWER: 14,
        GrowthPhase.LATE_FLOWER: 5,
        GrowthPhase.DRYING: 14,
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
        if (
            isinstance(raw, int)
            and not isinstance(raw, bool)
            and _MIN_PHASE_PLAN_DAYS <= raw <= _MAX_PHASE_PLAN_DAYS
        ):
            resolved[phase] = raw
    return resolved


def is_phase_plan_due(
    *,
    active_phase: GrowthPhase,
    phase_day: int,
    genetics: GeneticsType,
    custom_plan: Mapping[str, int] | None = None,
    run_type: RunType = RunType.STANDARD,
) -> tuple[bool, int | None]:
    """Return ``(is_due, planned_days)`` when ``phase_day`` exceeds the phase's planned days.

    ``phase_day`` is 1-indexed (day 1 = first 24h), so ``phase_day > planned`` fires once the
    full planned duration has elapsed rather than prematurely on the final morning.
    """
    if run_type is RunType.MOTHER or active_phase not in PLAN_PHASES:
        return False, None
    planned = resolve_phase_plan_days(genetics, custom_plan)[active_phase]
    return int(phase_day) > planned, planned


type ForecastMethod = Literal[
    "light_index",
    "phase_history",
    "dim_curve",
    "actual_final",
    "rolling_30d",
]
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


def estimate_remaining_run_days(
    phase: GrowthPhase,
    genetics: GeneticsType,
    *,
    phase_day: int = 1,
    phase_plan: Mapping[str, int] | None = None,
    run_type: RunType = RunType.STANDARD,
) -> int:
    """Return typical or planned remaining run days adjusted for elapsed days in ``phase``."""
    if run_type is RunType.MOTHER:
        return DEFAULT_MOTHER_ENERGY_ROLLING_DAYS
    return sum(
        days
        for _, days in _remaining_days_by_phase(
            phase, genetics, phase_day=phase_day, phase_plan=phase_plan
        )
    )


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
        # Match profiles.resolve_effective_targets: non-finite autoflower hours fall back to 18 h.
        safe_auto_hours = (
            float(autoflower_hours_on)
            if math.isfinite(autoflower_hours_on)
            else DEFAULT_AUTOFLOWER_HOURS_ON
        )
        hours_on = min(24.0, max(1.0, safe_auto_hours))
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


def _interpolate_dim_points(
    points: Sequence[tuple[int, float]],
    intensity_pct: float,
) -> float | None:
    """Interpolate lamp wattage from pre-normalized, ascending ``(bucket%, watts)`` points."""
    clamped = min(100.0, max(0.0, float(intensity_pct)))
    if clamped <= 0.0:
        return 0.0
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
    extrapolated = max_y * (clamped / max(1.0, max_x))
    return extrapolated if math.isfinite(extrapolated) else None


def interpolate_dim_curve_watts(
    dim_curve: Mapping[int, float] | Sequence[tuple[int, float]],
    intensity_pct: float,
) -> float | None:
    """Estimate lamp wattage at ``intensity_pct`` from calibrated 10%-step dim buckets."""
    if not dim_curve or not math.isfinite(intensity_pct):
        return None
    points = sorted(_normalize_dim_curve(dim_curve).items())
    if not points:
        return None
    return _interpolate_dim_points(points, intensity_pct)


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


def _split_daily_by_light_share(
    daily_kwh: float,
    light_index: float,
    light_share: float,
) -> tuple[float, float]:
    """Split daily energy into ``(baseline, k_per_l)`` using a bounded light-load share."""
    clamped_share = min(_MAX_LIGHT_SHARE, max(_MIN_LIGHT_SHARE, light_share))
    if light_index > 0.0:
        baseline = daily_kwh * (1.0 - clamped_share)
        slope = (daily_kwh * clamped_share) / light_index
        if math.isfinite(slope):
            return baseline, slope
    return daily_kwh, 0.0


def _fit_ols_energy_line(
    valid: Sequence[tuple[float, float]],
) -> tuple[float, float] | None:
    """Fit ``kwh_day = baseline + k * L`` via bounded OLS when light-index spread is sufficient."""
    if len(valid) < 2:
        return None
    mean_x = sum(x for x, _ in valid) / len(valid)
    mean_y = sum(y for _, y in valid) / len(valid)
    var_x = sum((x - mean_x) ** 2 for x, _ in valid)
    if not math.isfinite(mean_y) or var_x < _MIN_LINEAR_FIT_VAR_X:
        return None
    cov_xy = sum((x - mean_x) * (y - mean_y) for x, y in valid)
    raw_slope = cov_xy / var_x
    slope = max(0.0, raw_slope)
    raw_intercept = mean_y - slope * mean_x
    if not (math.isfinite(raw_slope) and math.isfinite(raw_intercept)):
        return None
    intercept = max(0.0, raw_intercept)
    # Keep baseline at least 5% of observed daily load so lights-off phases stay positive.
    min_base = min(y for _, y in valid) * _MIN_BASELINE_FRACTION
    if intercept < min_base and mean_x > 0.0:
        intercept = min_base
        # Recomputed slope stays strictly below the already-finite OLS slope, so it cannot overflow.
        slope = max(0.0, (mean_y - intercept) / mean_x)
    return intercept, slope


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
    if (fitted := _fit_ols_energy_line(valid)) is not None:
        return fitted
    return _split_daily_by_light_share(fallback_daily, fallback_light_index, light_share)


def _normalize_dim_curve(
    raw: Mapping[int, float] | Sequence[tuple[int, float]] | None,
) -> dict[int, float]:
    if not raw:
        return {}
    items = raw.items() if isinstance(raw, Mapping) else raw
    normalized: dict[int, float] = {}
    for raw_k, raw_v in items:
        if (
            not isinstance(raw_k, bool)
            and not isinstance(raw_v, bool)
            and 1 <= (bucket := int(raw_k)) <= 100
            and math.isfinite(watts := float(raw_v))
            and watts > 0.0
        ):
            normalized[bucket] = watts
    return normalized


def _normalize_positive_named_floats(
    raw: Mapping[str, float] | Sequence[tuple[str, float]] | None,
) -> dict[str, float]:
    if not raw:
        return {}
    items = raw.items() if isinstance(raw, Mapping) else raw
    normalized: dict[str, float] = {}
    for raw_k, raw_v in items:
        if (
            raw_k
            and not isinstance(raw_v, bool)
            and math.isfinite(val := float(raw_v))
            and val > 0.0
        ):
            normalized[str(raw_k)] = val
    return normalized


def _resolve_uncertainty_sigma(
    *,
    method: ForecastMethod,
    has_measured_split: bool,
    has_completed_phases: bool,
) -> float:
    """Return half-width uncertainty fraction applied to remaining unspent kWh."""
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
    dim_curve_points: tuple[tuple[int, float], ...]
    dim_baseline: float
    drying_daily_kwh: float
    prior_map: dict[str, float]


def _resolve_direct_phase_daily_kwh(
    phase_energy_kwh: float | None,
    phase_energy_hours: float | None,
) -> float | None:
    """Return observed kWh/day for the active phase once >= 12 h have been metered."""
    if (
        phase_energy_kwh is None
        or phase_energy_hours is None
        or isinstance(phase_energy_kwh, bool)
        or isinstance(phase_energy_hours, bool)
        or not (math.isfinite(phase_energy_kwh) and math.isfinite(phase_energy_hours))
        or phase_energy_kwh <= 0.0
        or phase_energy_hours < _MIN_PHASE_HOURS_FOR_DIRECT_RATE
    ):
        return None
    rate = float(phase_energy_kwh) / (float(phase_energy_hours) / 24.0)
    return rate if math.isfinite(rate) else None


def _collect_completed_phase_observations(
    completed_phase_rates: Mapping[str, float] | None,
    *,
    genetics: GeneticsType,
    autoflower_hours_on: float,
) -> tuple[list[tuple[float, float]], bool]:
    """Convert valid completed-phase daily rates into ``(light_index, kwh_day)`` fit points."""
    fit_points: list[tuple[float, float]] = []
    for p_key, p_rate in (completed_phase_rates or {}).items():
        if isinstance(p_rate, bool) or not (math.isfinite(p_rate) and p_rate > 0.0):
            continue
        try:
            p_enum = GrowthPhase(p_key)
        except ValueError:
            continue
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
    return fit_points, bool(fit_points)


def _resolve_drying_daily_kwh(
    *,
    phase: GrowthPhase,
    has_direct_phase_rate: bool,
    cur_daily_kwh: float,
    run_avg_daily_kwh: float,
    cur_light_index: float,
    baseline_kwh_day: float,
    measured_baseline_daily: float | None,
) -> float:
    """Resolve the lights-off daily kWh baseline used to project Drying segments."""
    if phase is GrowthPhase.DRYING and has_direct_phase_rate:
        return cur_daily_kwh
    if measured_baseline_daily is not None and measured_baseline_daily > 0.0:
        return measured_baseline_daily
    if cur_light_index > 0.0:
        return min(baseline_kwh_day, cur_daily_kwh * DEFAULT_FORECAST_DRYING_BASELINE_FACTOR)
    return run_avg_daily_kwh * DEFAULT_FORECAST_DRYING_BASELINE_FACTOR


def _build_phase_energy_model(
    *,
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
    direct_daily_kwh = _resolve_direct_phase_daily_kwh(phase_energy_kwh, phase_energy_hours)
    has_direct_phase_rate = direct_daily_kwh is not None
    cur_daily_kwh = direct_daily_kwh if direct_daily_kwh is not None else run_avg_daily_kwh
    cur_hours, cur_int = phase_light_schedule(
        phase,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
        hours_on_override=active_hours_on,
        intensity_override_pct=active_light_intensity_pct,
    )
    cur_light_index = round((cur_int * cur_hours) / 100.0, 4)

    role_map = _normalize_positive_named_floats(role_energy_kwh)
    role_total = sum(role_map.values())
    light_role_kwh = role_map.get(ActuatorRole.GROW_LIGHT.value, 0.0)
    has_measured_role_split = (
        math.isfinite(role_total) and role_total > 0.0 and light_role_kwh > 0.0
    )
    measured_light_share = (
        min(_MAX_LIGHT_SHARE, max(_MIN_LIGHT_SHARE, light_role_kwh / role_total))
        if has_measured_role_split
        else DEFAULT_FORECAST_INITIAL_LIGHT_SHARE
    )
    measured_baseline_daily = (
        max(0.0, run_avg_daily_kwh * (1.0 - measured_light_share))
        if has_measured_role_split
        else None
    )

    fit_points, has_completed_phases = _collect_completed_phase_observations(
        completed_phase_rates,
        genetics=genetics,
        autoflower_hours_on=autoflower_hours_on,
    )
    if has_direct_phase_rate or not fit_points:
        fit_points.append((cur_light_index, cur_daily_kwh))

    if has_measured_role_split and cur_light_index > 0.0:
        baseline_kwh_day, k_per_l = _split_daily_by_light_share(
            cur_daily_kwh, cur_light_index, measured_light_share
        )
    else:
        baseline_kwh_day, k_per_l = _fit_linear_energy_model(
            fit_points,
            fallback_daily=cur_daily_kwh,
            fallback_light_index=cur_light_index,
            light_share=measured_light_share,
        )

    dim_curve_points = tuple(sorted(_normalize_dim_curve(light_dim_curve).items()))
    dim_baseline = (
        measured_baseline_daily if measured_baseline_daily is not None else baseline_kwh_day
    )
    if dim_curve_points and cur_light_index > 0.0 and measured_baseline_daily is None:
        cur_dim_w = _interpolate_dim_points(dim_curve_points, cur_int)
        if cur_dim_w is not None:
            inferred_base = max(0.0, cur_daily_kwh - cur_dim_w * (cur_hours / 1000.0))
            dim_baseline = max(cur_daily_kwh * _MIN_BASELINE_FRACTION, inferred_base)

    drying_daily_kwh = _resolve_drying_daily_kwh(
        phase=phase,
        has_direct_phase_rate=has_direct_phase_rate,
        cur_daily_kwh=cur_daily_kwh,
        run_avg_daily_kwh=run_avg_daily_kwh,
        cur_light_index=cur_light_index,
        baseline_kwh_day=baseline_kwh_day,
        measured_baseline_daily=measured_baseline_daily,
    )
    prior_map = _normalize_positive_named_floats(prior_phase_rates)
    return _PhaseEnergyModel(
        cur_daily_kwh=cur_daily_kwh,
        has_direct_phase_rate=has_direct_phase_rate,
        has_measured_role_split=has_measured_role_split,
        has_completed_phases=has_completed_phases,
        baseline_kwh_day=baseline_kwh_day,
        k_per_l=k_per_l,
        dim_curve_points=dim_curve_points,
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
            seg_daily = (
                _PRIOR_HISTORY_WEIGHT * prior_dry + _CURRENT_MODEL_WEIGHT * model.drying_daily_kwh
            )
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
            model.dim_curve_points
            and seg_hours > 0.0
            and (est_w := _interpolate_dim_points(model.dim_curve_points, seg_int)) is not None
        ):
            model_daily = model.dim_baseline + est_w * (seg_hours / 1000.0)
            model_source = "dim_curve"
        else:
            model_daily = model.baseline_kwh_day + model.k_per_l * seg_li
            model_source = "light_index"

        if (prior_rate := model.prior_map.get(seg_phase.value)) is not None:
            # Blend prior-run phase observation with current-run scale for hardware resilience.
            seg_daily = _PRIOR_HISTORY_WEIGHT * prior_rate + _CURRENT_MODEL_WEIGHT * model_daily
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


def _build_actual_final_projection(
    *,
    safe_kwh: float,
    safe_price: float,
    elapsed_days: float,
) -> ProjectedRunCost | None:
    """Build final accrued cost projection when no active cultivation days remain."""
    # Require >= 1h runtime before dividing to avoid exploding daily averages on fresh runs.
    avg_daily_kwh = safe_kwh / elapsed_days if elapsed_days >= (1.0 / 24.0) else 0.0
    avg_daily_cost = avg_daily_kwh * safe_price
    raw_final_cost = safe_kwh * safe_price
    if not (
        math.isfinite(avg_daily_kwh)
        and math.isfinite(avg_daily_cost)
        and math.isfinite(raw_final_cost)
    ):
        return None
    final_cost = round(raw_final_cost, 2)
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


def _project_mother_rolling_cost(
    *,
    safe_kwh: float,
    safe_price: float,
    safe_elapsed_hours: float,
    elapsed_days: float,
    min_warmup_hours: float,
    phase_energy_kwh: float | None,
    phase_energy_hours: float | None,
) -> ProjectedRunCost | None:
    """Project an ongoing 30-day rolling electricity budget for continuous mother plants."""
    if (
        safe_elapsed_hours < max(_MIN_WARMUP_FLOOR_HOURS, float(min_warmup_hours))
        or safe_kwh <= 0.0
    ):
        return None
    # Respect a full >= 24h zero-draw phase window (e.g. standby) instead of projecting stale load.
    if (
        phase_energy_hours is not None
        and not isinstance(phase_energy_hours, bool)
        and math.isfinite(phase_energy_hours)
        and phase_energy_hours >= 24.0
        and phase_energy_kwh is not None
        and not isinstance(phase_energy_kwh, bool)
        and math.isfinite(phase_energy_kwh)
        and phase_energy_kwh == 0.0
    ):
        daily_kwh = 0.0
    else:
        direct_daily_kwh = _resolve_direct_phase_daily_kwh(phase_energy_kwh, phase_energy_hours)
        daily_kwh = direct_daily_kwh if direct_daily_kwh is not None else (safe_kwh / elapsed_days)
    horizon = DEFAULT_MOTHER_ENERGY_ROLLING_DAYS
    rolling_kwh = daily_kwh * horizon
    rolling_cost = rolling_kwh * safe_price
    daily_cost = daily_kwh * safe_price
    if not (
        math.isfinite(daily_kwh)
        and math.isfinite(rolling_kwh)
        and math.isfinite(rolling_cost)
        and math.isfinite(daily_cost)
    ):
        return None
    rounded_cost = round(rolling_cost, 2)
    return ProjectedRunCost(
        projected_total_cost=rounded_cost,
        projected_total_kwh=round(rolling_kwh, 2),
        avg_daily_kwh=round(daily_kwh, 2),
        avg_daily_cost=round(daily_cost, 2),
        assumed_remaining_days=horizon,
        elapsed_days=round(elapsed_days, 2),
        projected_total_cost_low=rounded_cost,
        projected_total_cost_high=rounded_cost,
        forecast_method="rolling_30d",
        phase_breakdown=(),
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
    run_type: RunType = RunType.STANDARD,
) -> ProjectedRunCost | None:
    """Project total run electricity cost using phase-aware light-index scaling and history.

    Returns ``None`` before ``min_warmup_hours`` of runtime have elapsed (except in
    ``CURING``, where ``assumed_remaining_days == 0`` so actual accrued cost is final).
    For ``RunType.MOTHER`` runs, projects an ongoing 30-day rolling electricity budget instead.
    """
    if not (
        math.isfinite(current_energy_kwh)
        and math.isfinite(elapsed_hours)
        and math.isfinite(price_per_kwh)
        and math.isfinite(min_warmup_hours)
    ):
        return None
    safe_kwh = max(0.0, float(current_energy_kwh))
    safe_price = max(0.0, float(price_per_kwh))
    safe_elapsed_hours = max(0.0, float(elapsed_hours))
    elapsed_days = safe_elapsed_hours / 24.0
    if phase is GrowthPhase.CURING:
        return _build_actual_final_projection(
            safe_kwh=safe_kwh,
            safe_price=safe_price,
            elapsed_days=elapsed_days,
        )
    if run_type is RunType.MOTHER:
        return _project_mother_rolling_cost(
            safe_kwh=safe_kwh,
            safe_price=safe_price,
            safe_elapsed_hours=safe_elapsed_hours,
            elapsed_days=elapsed_days,
            min_warmup_hours=min_warmup_hours,
            phase_energy_kwh=phase_energy_kwh,
            phase_energy_hours=phase_energy_hours,
        )
    remaining_segments = _remaining_days_by_phase(
        phase, genetics, phase_day=phase_day, phase_plan=phase_plan
    )
    remaining_days = sum(days for _, days in remaining_segments)

    if (
        safe_elapsed_hours < max(_MIN_WARMUP_FLOOR_HOURS, float(min_warmup_hours))
        or safe_kwh <= 0.0
    ):
        return None

    run_avg_daily_kwh = safe_kwh / elapsed_days
    run_avg_daily_cost = run_avg_daily_kwh * safe_price
    if not (math.isfinite(run_avg_daily_kwh) and math.isfinite(run_avg_daily_cost)):
        return None
    model = _build_phase_energy_model(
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
    raw_total_cost = projected_total_kwh * safe_price
    raw_low_cost = low_kwh * safe_price
    raw_high_cost = high_kwh * safe_price
    if not (
        math.isfinite(high_kwh)
        and math.isfinite(raw_high_cost)
        and all(math.isfinite(seg.projected_cost) for seg in breakdown)
    ):
        return None
    projected_total_cost = round(raw_total_cost, 2)
    cost_low = min(projected_total_cost, round(raw_low_cost, 2))
    cost_high = max(projected_total_cost, round(raw_high_cost, 2))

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
