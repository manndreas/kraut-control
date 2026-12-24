"""Run electricity-cost projection and genetics normalization read models."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from statistics import median
from typing import TYPE_CHECKING

from ...coercion import days_since, safe_enum
from ...const import DEFAULT_AUTOFLOWER_HOURS_ON
from ...engine import (
    GeneticsType,
    GrowthPhase,
    PersistentCounters,
    ProjectedRunCost,
    estimate_remaining_run_days,
    project_run_electricity_cost,
)

if TYPE_CHECKING:
    from ...persistence import LastRunSummary, PhaseRecord
    from . import ReadModelCache


@dataclass(frozen=True, slots=True)
class RunEnergyProjection:
    """Electricity cost forecast of the active run (``projection`` is ``None`` during warmup)."""

    projection: ProjectedRunCost | None
    elapsed_hours: float
    phase_day: int
    assumed_remaining_days: int

    @property
    def warmup_complete(self) -> bool:
        """True once the engine produced a forecast."""
        return self.projection is not None

    @property
    def warmup_remaining_hours(self) -> float:
        """Hours until the 24 h warmup completes (0 when done)."""
        return 0.0 if self.warmup_complete else round(max(0.0, 24.0 - self.elapsed_hours), 1)


def entry_genetics(raw: object) -> GeneticsType:
    """Normalize a stored genetics value to :class:`GeneticsType`."""
    return safe_enum(GeneticsType, raw, GeneticsType.PHOTOPERIOD)


def collect_completed_phase_rates(
    phase_history: Sequence[PhaseRecord] | None,
) -> dict[str, float]:
    """Derive observed daily kWh/day per closed phase from current-run ``phase_history``."""
    if not phase_history:
        return {}
    totals: dict[str, tuple[float, int]] = {}
    for rec in phase_history:
        if rec.ended_at is None:
            continue
        kwh = rec.energy_kwh
        days = rec.duration_days
        phase = rec.phase
        if phase and kwh is not None and kwh > 0.0 and days is not None and days >= 1:
            prev_kwh, prev_days = totals.get(phase, (0.0, 0))
            totals[phase] = (prev_kwh + float(kwh), prev_days + days)
    return {p: round(kwh / days, 4) for p, (kwh, days) in totals.items() if days > 0}


def collect_prior_phase_rates(
    run_history: Sequence[LastRunSummary] | None,
    *,
    genetics: GeneticsType,
) -> dict[str, float]:
    """Derive median daily kWh/day per phase from archived runs (preferring matching genetics)."""
    if not run_history:
        return {}
    same_gen_samples: dict[str, list[float]] = {}
    all_samples: dict[str, list[float]] = {}
    for summary in run_history:
        gen_match = summary.metadata.genetics_type == genetics.value
        has_drying_phase_record = False
        for rec in summary.phase_history:
            kwh = rec.energy_kwh
            days = rec.duration_days
            phase = rec.phase
            if phase and kwh is not None and kwh > 0.0 and days is not None and days >= 1:
                rate = float(kwh) / days
                all_samples.setdefault(phase, []).append(rate)
                if gen_match:
                    same_gen_samples.setdefault(phase, []).append(rate)
                if phase == GrowthPhase.DRYING.value:
                    has_drying_phase_record = True
        dry_kwh = summary.drying_energy_kwh
        dry_days = summary.drying_days
        if (
            not has_drying_phase_record
            and dry_kwh is not None
            and dry_kwh > 0.0
            and dry_days is not None
            and dry_days >= 1
        ):
            dry_rate = float(dry_kwh) / dry_days
            all_samples.setdefault(GrowthPhase.DRYING.value, []).append(dry_rate)
            if gen_match:
                same_gen_samples.setdefault(GrowthPhase.DRYING.value, []).append(dry_rate)

    resolved: dict[str, float] = {}
    for phase_key, values in all_samples.items():
        chosen = same_gen_samples.get(phase_key) or values
        resolved[phase_key] = round(float(median(chosen)), 4)
    return resolved


def _prior_rates_cache_key(
    genetics: GeneticsType,
    run_history: Sequence[LastRunSummary] | None,
) -> tuple[object, ...]:
    history_sig = (
        tuple(
            (
                summary.run_id,
                summary.finished_at,
                summary.metadata.genetics_type,
                summary.drying_days,
                summary.drying_energy_kwh,
                len(summary.phase_history),
            )
            for summary in run_history
        )
        if run_history
        else ()
    )
    return (genetics.value, history_sig)


def compute_run_energy_projection(
    *,
    counters: PersistentCounters,
    now_utc: datetime,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    price_per_kwh: float,
    phase_plan: Mapping[str, int] | None = None,
    autoflower_hours_on: float = DEFAULT_AUTOFLOWER_HOURS_ON,
    active_hours_on: float | None = None,
    active_light_intensity_pct: float | None = None,
    phase_history: Sequence[PhaseRecord] | None = None,
    run_history: Sequence[LastRunSummary] | None = None,
    cache: ReadModelCache | None = None,
    state_revision: int | None = None,
) -> RunEnergyProjection:
    """Compute the phase-aware run-cost forecast used by sensors and the run card."""
    energy = counters.energy
    prior_key: tuple[object, ...] | None = None
    energy_key: tuple[object, ...] | None = None
    if cache is not None:
        if state_revision is not None:
            energy_key = (
                state_revision,
                now_utc,
                price_per_kwh,
                active_hours_on,
                active_light_intensity_pct,
            )
            if (
                cache.energy_key == energy_key
                and cache.energy_counters is counters
                and cache.energy_value is not None
            ):
                return cache.energy_value
        else:
            prior_key = _prior_rates_cache_key(genetics, run_history)
            energy_key = (
                now_utc,
                active_phase.value,
                price_per_kwh,
                genetics.value,
                autoflower_hours_on,
                active_hours_on,
                active_light_intensity_pct,
                prior_key,
            )
            if (
                cache.energy_key == energy_key
                and cache.energy_counters is counters
                and cache.energy_phase_plan == phase_plan
                and cache.energy_phase_history == phase_history
                and cache.energy_value is not None
            ):
                return cache.energy_value

    elapsed_hours = (
        max(0.0, (now_utc - counters.run_started_at).total_seconds() / 3600.0)
        if counters.run_started_at is not None
        else 0.0
    )
    phase_day = days_since(counters.phase_started_at, now_utc)
    completed_rates = collect_completed_phase_rates(phase_history)

    if cache is not None:
        if prior_key is None:
            prior_key = _prior_rates_cache_key(genetics, run_history)
        if cache.prior_rates_key == prior_key and cache.prior_rates_value is not None:
            prior_rates = cache.prior_rates_value
        else:
            prior_rates = collect_prior_phase_rates(run_history, genetics=genetics)
            cache.prior_rates_key = prior_key
            cache.prior_rates_value = prior_rates
    else:
        prior_rates = collect_prior_phase_rates(run_history, genetics=genetics)

    projection = project_run_electricity_cost(
        current_energy_kwh=max(0.0, energy.energy_kwh_current_run),
        elapsed_hours=elapsed_hours,
        price_per_kwh=price_per_kwh,
        phase=active_phase,
        genetics=genetics,
        phase_day=phase_day,
        phase_plan=phase_plan,
        autoflower_hours_on=autoflower_hours_on,
        active_hours_on=active_hours_on,
        active_light_intensity_pct=active_light_intensity_pct,
        phase_energy_kwh=energy.phase_energy_kwh,
        phase_energy_hours=energy.phase_energy_hours,
        role_energy_kwh=energy.role_energy_kwh,
        completed_phase_rates=completed_rates or None,
        prior_phase_rates=prior_rates or None,
        light_dim_curve=energy.light_dim_curve or None,
    )
    remaining = (
        projection.assumed_remaining_days
        if projection is not None
        else estimate_remaining_run_days(
            active_phase, genetics, phase_day=phase_day, phase_plan=phase_plan
        )
    )
    forecast = RunEnergyProjection(projection, elapsed_hours, phase_day, remaining)
    if cache is not None and energy_key is not None:
        cache.energy_key = energy_key
        cache.energy_counters = counters
        cache.energy_phase_plan = (
            dict(phase_plan) if (state_revision is None and phase_plan) else None
        )
        cache.energy_phase_history = (
            tuple(phase_history) if (state_revision is None and phase_history) else None
        )
        cache.energy_value = forecast
    return forecast
