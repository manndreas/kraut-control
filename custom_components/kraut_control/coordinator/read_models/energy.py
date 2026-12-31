"""Run electricity-cost projection and genetics normalization read models."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final

from ...coercion import (
    days_since,
    ensure_utc,
    is_finite_number,
    is_strict_int,
    opt_str,
    safe_enum,
)
from ...const import DEFAULT_AUTOFLOWER_HOURS_ON
from ...engine import (
    EnergyForecastInputs,
    GeneticsType,
    GrowthPhase,
    PersistentCounters,
    ProjectedRunCost,
    RunType,
    estimate_remaining_run_days,
    normalize_run_type,
    project_run_electricity_cost,
)

if TYPE_CHECKING:
    from ...persistence import LastRunSummary, PhaseRecord
    from . import ReadModelCache

__all__ = [
    "RunEnergyProjection",
    "collect_completed_phase_rates",
    "collect_prior_phase_rates",
    "compute_run_energy_projection",
    "entry_genetics",
]

_WARMUP_HOURS: Final = 24.0
_MIN_REMAINING_WARMUP_HOURS: Final = 0.1
_MAX_HOURS_PER_DAY: Final = 24.0
_MIN_AUTOFLOWER_HOURS_ON: Final = 1.0
_MAX_LIGHT_INTENSITY_PCT: Final = 100.0
_RATE_DECIMALS: Final = 4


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
        if self.warmup_complete:
            return 0.0
        safe_elapsed = (
            max(0.0, float(self.elapsed_hours)) if is_finite_number(self.elapsed_hours) else 0.0
        )
        remaining = _WARMUP_HOURS - safe_elapsed
        if remaining <= 0.0:
            return 0.0
        # Keep > 0 until 24.0 h elapses so the UI never displays "No usage yet" mid-warmup.
        return max(_MIN_REMAINING_WARMUP_HOURS, round(remaining, 1))


def entry_genetics(raw: object) -> GeneticsType:
    """Normalize a stored genetics value to :class:`GeneticsType`."""
    if isinstance(raw, GeneticsType):
        return raw
    normalized = raw.strip().lower() if isinstance(raw, str) else raw
    return safe_enum(GeneticsType, normalized, GeneticsType.PHOTOPERIOD)


def _normalize_text_key(raw: object) -> str | None:
    """Return stripped lowercase identifier, or ``None`` when blank/non-string."""
    text = opt_str(raw)
    return text.lower() if text is not None else None


def _validated_phase_energy(
    energy_kwh: object,
    duration_days: object,
) -> tuple[float, int] | None:
    """Return ``(kwh, days)`` when energy is finite > 0 and days is a finite strict int >= 1."""
    if (
        is_finite_number(energy_kwh)
        and energy_kwh > 0.0
        and is_strict_int(duration_days)
        and is_finite_number(duration_days)
        and duration_days >= 1
    ):
        return float(energy_kwh), duration_days
    return None


def _positive_daily_rate(energy_kwh: object, duration_days: object) -> float | None:
    """Return finite positive kWh/day for valid energy and integer duration >= 1, else ``None``."""
    validated = _validated_phase_energy(energy_kwh, duration_days)
    if validated is None:
        return None
    kwh, days = validated
    rate = kwh / float(days)
    return rate if rate > 0.0 else None


def _round_positive_rate(rate: float | None) -> float | None:
    """Round a finite positive rate to 4 decimals, returning ``None`` when invalid or zero."""
    if not is_finite_number(rate) or rate <= 0.0:
        return None
    rounded = round(float(rate), _RATE_DECIMALS)
    return rounded if rounded > 0.0 else None


def _safe_median(values: Sequence[float]) -> float | None:
    """Return an overflow-safe median of positive finite numbers, or ``None`` if none remain."""
    ordered = sorted(float(v) for v in values if is_finite_number(v) and v > 0.0)
    count = len(ordered)
    if count == 0:
        return None
    mid = count // 2
    if count % 2 == 1:
        return ordered[mid]
    lo = ordered[mid - 1]
    hi = ordered[mid]
    # Avoid (lo + hi) / 2 overflow on extreme finite values (0 < lo <= hi).
    return lo + (hi - lo) / 2.0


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
        phase = _normalize_text_key(rec.phase)
        validated = _validated_phase_energy(rec.energy_kwh, rec.duration_days)
        if phase is None or validated is None:
            continue
        kwh, days = validated
        prev_kwh, prev_days = totals.get(phase, (0.0, 0))
        totals[phase] = (prev_kwh + kwh, prev_days + days)
    rates: dict[str, float] = {}
    for phase, (total_kwh, total_days) in totals.items():
        if (
            rounded := _round_positive_rate(_positive_daily_rate(total_kwh, total_days))
        ) is not None:
            rates[phase] = rounded
    return rates


def _record_prior_sample(
    phase: str,
    rate: float,
    *,
    gen_match: bool,
    all_samples: dict[str, list[float]],
    same_gen_samples: dict[str, list[float]],
) -> None:
    all_samples.setdefault(phase, []).append(rate)
    if gen_match:
        same_gen_samples.setdefault(phase, []).append(rate)


def _collect_summary_phase_samples(
    summary: LastRunSummary,
    *,
    genetics: GeneticsType,
    all_samples: dict[str, list[float]],
    same_gen_samples: dict[str, list[float]],
) -> None:
    gen_match = _normalize_text_key(summary.metadata.genetics_type) == genetics.value
    has_drying_phase_record = False
    for rec in summary.phase_history:
        phase = _normalize_text_key(rec.phase)
        rate = _positive_daily_rate(rec.energy_kwh, rec.duration_days)
        if phase is None or rate is None:
            continue
        _record_prior_sample(
            phase,
            rate,
            gen_match=gen_match,
            all_samples=all_samples,
            same_gen_samples=same_gen_samples,
        )
        if phase == GrowthPhase.DRYING.value:
            has_drying_phase_record = True
    if (
        not has_drying_phase_record
        and (dry_rate := _positive_daily_rate(summary.drying_energy_kwh, summary.drying_days))
        is not None
    ):
        _record_prior_sample(
            GrowthPhase.DRYING.value,
            dry_rate,
            gen_match=gen_match,
            all_samples=all_samples,
            same_gen_samples=same_gen_samples,
        )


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
        _collect_summary_phase_samples(
            summary,
            genetics=genetics,
            all_samples=all_samples,
            same_gen_samples=same_gen_samples,
        )
    resolved: dict[str, float] = {}
    for phase_key, values in all_samples.items():
        chosen = same_gen_samples.get(phase_key) or values
        if (rounded := _round_positive_rate(_safe_median(chosen))) is not None:
            resolved[phase_key] = rounded
    return resolved


def _cache_float_token(value: object) -> float | None:
    """Normalize a numeric cache-key token (collapsing non-finite/bool to ``None``)."""
    if not is_finite_number(value):
        return None
    return float(value) + 0.0


def _cache_days_token(value: object) -> int | None:
    """Normalize a strict integer day-count cache token."""
    return value if is_strict_int(value) and is_finite_number(value) else None


def _prior_rates_cache_key(
    genetics: GeneticsType,
    run_history: Sequence[LastRunSummary] | None,
) -> tuple[object, ...]:
    history_sig = (
        tuple(
            (
                summary.run_id,
                ensure_utc(summary.finished_at),
                _normalize_text_key(summary.metadata.genetics_type),
                _cache_days_token(summary.drying_days),
                _cache_float_token(summary.drying_energy_kwh),
                tuple(
                    (
                        _normalize_text_key(rec.phase),
                        _cache_days_token(rec.duration_days),
                        _cache_float_token(rec.energy_kwh),
                    )
                    for rec in summary.phase_history
                ),
            )
            for summary in run_history
        )
        if run_history
        else ()
    )
    return (genetics.value, history_sig)


def _sanitize_non_negative_float(value: object) -> float | None:
    """Return finite float clamped to ``>= 0.0`` (normalizing ``-0.0``), or ``None`` if invalid."""
    if not is_finite_number(value):
        return None
    return max(0.0, float(value)) + 0.0


def _sanitize_optional_bounded(value: object, *, maximum: float) -> float | None:
    """Return finite float clamped to ``[0.0, maximum]`` (no ``-0.0``), or ``None`` if invalid."""
    if not is_finite_number(value):
        return None
    return min(maximum, max(0.0, float(value))) + 0.0


def _sanitize_autoflower_hours(value: object) -> float:
    """Clamp finite autoflower photoperiod hours to ``[1.0, 24.0]`` with default 18 h fallback."""
    if not is_finite_number(value):
        return DEFAULT_AUTOFLOWER_HOURS_ON
    return min(_MAX_HOURS_PER_DAY, max(_MIN_AUTOFLOWER_HOURS_ON, float(value)))


@dataclass(frozen=True, slots=True)
class _EnergyCacheLookup:
    """Normalized cache key components computed once for lookup and store."""

    cache: ReadModelCache
    energy_key: tuple[object, ...]
    prior_key: tuple[object, ...] | None
    phase_plan: dict[str, int] | None
    phase_history: tuple[PhaseRecord, ...] | None

    def store(self, counters: PersistentCounters, forecast: RunEnergyProjection) -> None:
        """Persist ``forecast`` in the single-slot coordinator read-model cache."""
        self.cache.energy_key = self.energy_key
        self.cache.energy_counters = counters
        self.cache.energy_phase_plan = self.phase_plan
        self.cache.energy_phase_history = self.phase_history
        self.cache.energy_value = forecast


def _build_energy_cache_lookup(
    cache: ReadModelCache,
    *,
    state_revision: int | None,
    now_utc: datetime,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    run_type: RunType,
    price_per_kwh: float | None,
    autoflower_hours_on: float,
    active_hours_on: float | None,
    active_light_intensity_pct: float | None,
    phase_plan: Mapping[str, int] | None,
    phase_history: Sequence[PhaseRecord] | None,
    run_history: Sequence[LastRunSummary] | None,
) -> _EnergyCacheLookup:
    if state_revision is not None:
        return _EnergyCacheLookup(
            cache=cache,
            energy_key=(
                "rev",
                state_revision,
                now_utc,
                active_phase.value,
                genetics.value,
                run_type.value,
                price_per_kwh,
                autoflower_hours_on,
                active_hours_on,
                active_light_intensity_pct,
            ),
            prior_key=None,
            phase_plan=None,
            phase_history=None,
        )
    prior_key = _prior_rates_cache_key(genetics, run_history)
    return _EnergyCacheLookup(
        cache=cache,
        energy_key=(
            "full",
            now_utc,
            active_phase.value,
            genetics.value,
            run_type.value,
            price_per_kwh,
            autoflower_hours_on,
            active_hours_on,
            active_light_intensity_pct,
            prior_key,
        ),
        prior_key=prior_key,
        phase_plan=dict(phase_plan) if phase_plan else None,
        phase_history=tuple(phase_history) if phase_history else None,
    )


def _lookup_cached_energy(
    lookup: _EnergyCacheLookup,
    counters: PersistentCounters,
    *,
    has_revision: bool,
) -> RunEnergyProjection | None:
    cache = lookup.cache
    if (
        cache.energy_key != lookup.energy_key
        or cache.energy_counters is not counters
        or cache.energy_value is None
    ):
        return None
    if not has_revision and (
        cache.energy_phase_plan != lookup.phase_plan
        or cache.energy_phase_history != lookup.phase_history
    ):
        return None
    return cache.energy_value


def _resolve_cached_prior_rates(
    *,
    genetics: GeneticsType,
    run_history: Sequence[LastRunSummary] | None,
    cache: ReadModelCache | None,
    prior_key: tuple[object, ...] | None,
) -> dict[str, float]:
    if cache is None:
        return collect_prior_phase_rates(run_history, genetics=genetics)
    resolved_key = (
        prior_key if prior_key is not None else _prior_rates_cache_key(genetics, run_history)
    )
    if cache.prior_rates_key == resolved_key and cache.prior_rates_value is not None:
        return cache.prior_rates_value
    prior_rates = collect_prior_phase_rates(run_history, genetics=genetics)
    cache.prior_rates_key = resolved_key
    cache.prior_rates_value = prior_rates
    return prior_rates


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
    run_type: RunType = RunType.STANDARD,
) -> RunEnergyProjection:
    """Compute the phase-aware run-cost forecast used by sensors and the run card."""
    safe_now = ensure_utc(now_utc)
    resolved_run_type = normalize_run_type(run_type)
    safe_price = _sanitize_non_negative_float(price_per_kwh)
    safe_autoflower_hours = _sanitize_autoflower_hours(autoflower_hours_on)
    safe_active_hours = _sanitize_optional_bounded(active_hours_on, maximum=_MAX_HOURS_PER_DAY)
    safe_active_intensity = _sanitize_optional_bounded(
        active_light_intensity_pct, maximum=_MAX_LIGHT_INTENSITY_PCT
    )

    lookup: _EnergyCacheLookup | None = None
    if cache is not None:
        lookup = _build_energy_cache_lookup(
            cache,
            state_revision=state_revision,
            now_utc=safe_now,
            active_phase=active_phase,
            genetics=genetics,
            run_type=resolved_run_type,
            price_per_kwh=safe_price,
            autoflower_hours_on=safe_autoflower_hours,
            active_hours_on=safe_active_hours,
            active_light_intensity_pct=safe_active_intensity,
            phase_plan=phase_plan,
            phase_history=phase_history,
            run_history=run_history,
        )
        cached = _lookup_cached_energy(lookup, counters, has_revision=state_revision is not None)
        if cached is not None:
            return cached

    elapsed_hours = (
        max(0.0, (safe_now - ensure_utc(counters.run_started_at)).total_seconds() / 3600.0) + 0.0
        if counters.run_started_at is not None
        else 0.0
    )
    phase_day = days_since(counters.phase_started_at, safe_now)
    energy = counters.energy
    safe_current_kwh = _sanitize_non_negative_float(energy.energy_kwh_current_run)

    projection: ProjectedRunCost | None
    if safe_current_kwh is None or safe_price is None:
        projection = None
    else:
        completed_rates = collect_completed_phase_rates(phase_history)
        prior_rates = _resolve_cached_prior_rates(
            genetics=genetics,
            run_history=run_history,
            cache=cache,
            prior_key=lookup.prior_key if lookup is not None else None,
        )
        projection = project_run_electricity_cost(
            EnergyForecastInputs(
                current_energy_kwh=safe_current_kwh,
                elapsed_hours=elapsed_hours,
                price_per_kwh=safe_price,
                phase=active_phase,
                genetics=genetics,
                phase_day=phase_day,
                phase_plan=phase_plan,
                autoflower_hours_on=safe_autoflower_hours,
                active_hours_on=safe_active_hours,
                active_light_intensity_pct=safe_active_intensity,
                phase_energy_kwh=energy.phase_energy_kwh,
                phase_energy_hours=energy.phase_energy_hours,
                role_energy_kwh=energy.role_energy_kwh,
                completed_phase_rates=completed_rates or None,
                prior_phase_rates=prior_rates or None,
                light_dim_curve=energy.light_dim_curve or None,
                run_type=resolved_run_type,
            )
        )

    remaining = (
        projection.assumed_remaining_days
        if projection is not None
        else estimate_remaining_run_days(
            active_phase,
            genetics,
            phase_day=phase_day,
            phase_plan=phase_plan,
            run_type=resolved_run_type,
        )
    )
    forecast = RunEnergyProjection(projection, elapsed_hours, phase_day, remaining)
    if lookup is not None:
        lookup.store(counters, forecast)
    return forecast
