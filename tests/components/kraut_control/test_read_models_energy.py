"""Unit tests for coordinator energy read models and rate collectors."""

from __future__ import annotations

import math
from dataclasses import FrozenInstanceError, replace
from datetime import UTC, datetime, timedelta, timezone
from types import MappingProxyType
from typing import cast
from unittest.mock import patch

import pytest

from custom_components.kraut_control.const import DEFAULT_AUTOFLOWER_HOURS_ON
from custom_components.kraut_control.coordinator.read_models import (
    ReadModelCache,
    RunEnergyProjection,
    collect_completed_phase_rates,
    collect_prior_phase_rates,
    compute_run_energy_projection,
    entry_genetics,
)
from custom_components.kraut_control.coordinator.read_models import energy as energy_mod
from custom_components.kraut_control.engine import (
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
    PersistentCounters,
    ProjectedRunCost,
    project_run_electricity_cost,
)
from custom_components.kraut_control.persistence import LastRunSummary, PhaseRecord, RunMetadata


def _phase_record(
    phase: str = "early_veg",
    *,
    started_at: datetime | None = None,
    ended_at: datetime | None = None,
    duration_days: object = 10,
    energy_kwh: object = 20.0,
) -> PhaseRecord:
    base = started_at or datetime(2026, 5, 1, 0, 0, tzinfo=UTC)
    return PhaseRecord(
        phase=phase,
        started_at=base,
        ended_at=ended_at,
        duration_days=cast(int | None, duration_days),
        energy_kwh=cast(float | None, energy_kwh),
    )


def _summary(
    *,
    run_id: str = "run-001",
    genetics_type: object = "photoperiod",
    phase_history: tuple[PhaseRecord, ...] = (),
    drying_days: object = None,
    drying_energy_kwh: object = None,
    finished_at: datetime | None = None,
) -> LastRunSummary:
    done = finished_at or datetime(2026, 5, 1, 12, 0, tzinfo=UTC)
    return LastRunSummary(
        finished_at=done,
        total_days=80,
        flower_days=45,
        total_energy_kwh=200.0,
        run_id=run_id,
        run_number=1,
        metadata=RunMetadata(genetics_type=cast(str | None, genetics_type)),
        phase_history=phase_history,
        drying_days=cast(int | None, drying_days),
        drying_energy_kwh=cast(float | None, drying_energy_kwh),
    )


def test_public_exports_and_projection_dataclass_invariants() -> None:
    """Verify explicit __all__, frozen slotted dataclass, and warmup countdown clamping."""
    assert set(energy_mod.__all__) == {
        "RunEnergyProjection",
        "collect_completed_phase_rates",
        "collect_prior_phase_rates",
        "compute_run_energy_projection",
        "entry_genetics",
    }

    proj = ProjectedRunCost(
        projected_total_cost=12.34,
        projected_total_kwh=40.0,
        avg_daily_kwh=2.0,
        avg_daily_cost=0.6,
        assumed_remaining_days=10,
        elapsed_days=2.0,
    )
    complete = RunEnergyProjection(proj, elapsed_hours=10.0, phase_day=1, assumed_remaining_days=10)
    assert complete.warmup_complete is True
    assert complete.warmup_remaining_hours == 0.0
    assert math.copysign(1.0, complete.warmup_remaining_hours) == 1.0
    assert not hasattr(complete, "__dict__")
    with pytest.raises(FrozenInstanceError):
        complete.phase_day = 2  # type: ignore[misc]

    # Normal warmup countdown
    mid = RunEnergyProjection(None, elapsed_hours=10.25, phase_day=1, assumed_remaining_days=80)
    assert mid.warmup_complete is False
    assert mid.warmup_remaining_hours == 13.8

    # Final minutes of warmup stay >= 0.1 h so UI does not flash "No usage yet" early
    near_end = RunEnergyProjection(
        None, elapsed_hours=23.98, phase_day=1, assumed_remaining_days=80
    )
    assert near_end.warmup_remaining_hours == 0.1

    # At or past 24 h without a forecast (e.g. 0 kWh metered) returns +0.0
    for elapsed in (24.0, 48.0):
        done_warmup = RunEnergyProjection(
            None, elapsed_hours=elapsed, phase_day=2, assumed_remaining_days=79
        )
        assert done_warmup.warmup_remaining_hours == 0.0
        assert math.copysign(1.0, done_warmup.warmup_remaining_hours) == 1.0

    # Negative, -0.0, non-finite, and bool elapsed_hours clamp cleanly to 24.0 h remaining
    for bad_elapsed in (0.0, -0.0, -5.0, math.nan, math.inf, -math.inf, cast(float, True)):
        invalid = RunEnergyProjection(
            None, elapsed_hours=bad_elapsed, phase_day=1, assumed_remaining_days=80
        )
        assert invalid.warmup_remaining_hours == 24.0


def test_entry_genetics_normalization_and_fallbacks() -> None:
    """entry_genetics accepts enum values and padded/cased strings, falling back to photoperiod."""
    assert entry_genetics(GeneticsType.AUTOFLOWER) is GeneticsType.AUTOFLOWER
    assert entry_genetics(GeneticsType.PHOTOPERIOD) is GeneticsType.PHOTOPERIOD
    assert entry_genetics("autoflower") is GeneticsType.AUTOFLOWER
    assert entry_genetics("  AutoFlower \t") is GeneticsType.AUTOFLOWER
    assert entry_genetics("PHOTOPERIOD") is GeneticsType.PHOTOPERIOD
    for invalid in (None, "", "   ", "hybrid", 42, True, object()):
        assert entry_genetics(invalid) is GeneticsType.PHOTOPERIOD


def test_rate_and_median_helpers_guard_non_finite_bool_and_overflow() -> None:
    """Internal numeric guards reject non-finite/bool/underflow values and avoid median overflow."""
    assert energy_mod._safe_median([]) is None
    assert (
        energy_mod._safe_median(
            cast(list[float], [math.nan, math.inf, -math.inf, 0.0, -0.0, -3.0, True, False])
        )
        is None
    )
    assert energy_mod._safe_median([5.0, 1.0, 3.0]) == 3.0
    assert energy_mod._safe_median([1.0, 3.0]) == 2.0
    # Extreme finite pair must not overflow (lo + hi) / 2 into inf
    assert energy_mod._safe_median([1e308, 1e308]) == 1e308
    assert math.isfinite(energy_mod._safe_median([1.5e308, 1.7e308]) or math.nan)

    # _positive_daily_rate rejects invalid energy/days and subnormal underflow to 0.0
    assert energy_mod._positive_daily_rate(10.0, 5) == 2.0
    assert energy_mod._positive_daily_rate(5e-324, 2) is None
    for bad_kwh, bad_days in (
        (None, 5),
        (0.0, 5),
        (-0.0, 5),
        (-1.0, 5),
        (math.nan, 5),
        (math.inf, 5),
        (-math.inf, 5),
        (True, 5),
        ("10.0", 5),
        (10**400, 5),
        (10.0, None),
        (10.0, 0),
        (10.0, -2),
        (10.0, True),
        (10.0, 2.5),
        (10.0, 10**400),
    ):
        assert energy_mod._positive_daily_rate(bad_kwh, bad_days) is None

    assert energy_mod._round_positive_rate(None) is None
    assert energy_mod._round_positive_rate(math.nan) is None
    assert energy_mod._round_positive_rate(-1.0) is None
    assert energy_mod._round_positive_rate(1e-6) is None
    assert energy_mod._round_positive_rate(2.34567) == 2.3457


def test_collect_completed_phase_rates_filters_corrupt_entries_and_aggregates() -> None:
    """Completed phase rates weight valid closed segments and drop corrupt/overflowing records."""
    assert collect_completed_phase_rates(None) == {}
    assert collect_completed_phase_rates(()) == {}

    t0 = datetime(2026, 4, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(days=5)
    records = [
        # Open segment (ignored)
        _phase_record("seedling", started_at=t0, ended_at=None, duration_days=5, energy_kwh=10.0),
        # Blank/whitespace phase name (ignored)
        _phase_record("   ", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=10.0),
        # Valid weighted segments (mixed case & whitespace normalized)
        _phase_record(" Early_Veg ", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=15.0),
        _phase_record("early_veg", started_at=t1, ended_at=t1, duration_days=15, energy_kwh=25.0),
        # Corrupt energy / duration values on the same phase must not poison early_veg
        _phase_record("early_veg", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=None),
        _phase_record("early_veg", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=0.0),
        _phase_record("early_veg", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=-4.0),
        _phase_record(
            "early_veg", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=math.nan
        ),
        _phase_record(
            "early_veg", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=math.inf
        ),
        _phase_record(
            "early_veg", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=-math.inf
        ),
        _phase_record("early_veg", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=True),
        _phase_record("early_veg", started_at=t0, ended_at=t1, duration_days=True, energy_kwh=10.0),
        _phase_record("early_veg", started_at=t0, ended_at=t1, duration_days=0, energy_kwh=10.0),
        _phase_record("early_veg", started_at=t0, ended_at=t1, duration_days=-3, energy_kwh=10.0),
        _phase_record(
            "early_veg", started_at=t0, ended_at=t1, duration_days=10**400, energy_kwh=10.0
        ),
        # Sum energy overflow -> safely omitted
        _phase_record("stretch", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=1e308),
        _phase_record("stretch", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=1e308),
        # Sum duration overflow beyond IEEE-754 float -> safely omitted
        _phase_record(
            "late_veg", started_at=t0, ended_at=t1, duration_days=10**308, energy_kwh=10.0
        ),
        _phase_record(
            "late_veg", started_at=t0, ended_at=t1, duration_days=10**308, energy_kwh=10.0
        ),
        # Sub-rounding rate (1e-7 -> rounds to 0.0) -> safely omitted
        _phase_record("drying", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=1e-6),
    ]

    rates = collect_completed_phase_rates(records)
    assert rates == {"early_veg": 2.0}


def test_collect_prior_phase_rates_genetics_median_overflow_and_corrupt_guards() -> None:
    """Prior phase rates prefer matching genetics, avoid double-counting drying, and reject corruption."""
    assert collect_prior_phase_rates(None, genetics=GeneticsType.PHOTOPERIOD) == {}
    assert collect_prior_phase_rates((), genetics=GeneticsType.PHOTOPERIOD) == {}

    t0 = datetime(2026, 3, 1, 0, 0, tzinfo=UTC)
    t1 = t0 + timedelta(days=10)
    history = [
        # Matching photoperiod (cased/padded), valid early_flower + corrupt entries + mixed-case drying record
        _summary(
            run_id="run-1",
            genetics_type="  PhotoPeriod ",
            phase_history=(
                _phase_record(
                    "early_flower", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=40.0
                ),
                _phase_record("   ", started_at=t0, ended_at=t1, duration_days=5, energy_kwh=10.0),
                _phase_record(
                    "early_flower",
                    started_at=t0,
                    ended_at=t1,
                    duration_days=10,
                    energy_kwh=math.inf,
                ),
                _phase_record(
                    "early_flower",
                    started_at=t0,
                    ended_at=t1,
                    duration_days=10,
                    energy_kwh=math.nan,
                ),
                _phase_record(
                    "early_flower", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=-5.0
                ),
                _phase_record(
                    "early_flower", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=True
                ),
                _phase_record(
                    "early_flower", started_at=t0, ended_at=t1, duration_days=True, energy_kwh=20.0
                ),
                # Mixed-case drying record suppresses duplicate drying_energy_kwh fallback
                _phase_record(
                    " DRYING ", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=10.0
                ),
            ),
            drying_days=10,
            drying_energy_kwh=99.0,
        ),
        # Second photoperiod run: drying record has invalid energy, so drying_energy_kwh fallback IS used
        _summary(
            run_id="run-2",
            genetics_type=GeneticsType.PHOTOPERIOD,
            phase_history=(
                _phase_record(
                    "early_flower", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=60.0
                ),
                _phase_record(
                    "drying", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=math.nan
                ),
                # Tiny rate rounds to 0.0 -> omitted
                _phase_record(
                    "seedling", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=1e-6
                ),
            ),
            drying_days=10,
            drying_energy_kwh=30.0,
        ),
        # Non-matching autoflower run: provides fallback for late_flower and extreme pair check
        _summary(
            run_id="run-3",
            genetics_type="autoflower",
            phase_history=(
                _phase_record(
                    "early_flower", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=200.0
                ),
                _phase_record(
                    "late_flower", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=50.0
                ),
                _phase_record(
                    "stretch", started_at=t0, ended_at=t1, duration_days=1, energy_kwh=1e308
                ),
            ),
            drying_days=10,
            drying_energy_kwh=math.inf,
        ),
        # Unknown genetics (None) does NOT count as matching photoperiod, contributes to fallback pool
        _summary(
            run_id="run-4",
            genetics_type=None,
            phase_history=(
                _phase_record(
                    "early_flower", started_at=t0, ended_at=t1, duration_days=10, energy_kwh=300.0
                ),
                _phase_record(
                    "stretch", started_at=t0, ended_at=t1, duration_days=1, energy_kwh=1e308
                ),
            ),
            drying_days=True,
            drying_energy_kwh=15.0,
        ),
    ]

    rates = collect_prior_phase_rates(history, genetics=GeneticsType.PHOTOPERIOD)
    # Photoperiod early_flower median of [4.0, 6.0] = 5.0 (autoflower/None 20.0 & 30.0 ignored)
    assert rates["early_flower"] == 5.0
    # Photoperiod drying median of [1.0, 3.0] = 2.0 (run-1 drying_energy_kwh 99.0 not double-counted)
    assert rates["drying"] == 2.0
    # No photoperiod late_flower -> falls back to autoflower sample 5.0
    assert rates["late_flower"] == 5.0
    # Extreme finite pair [1e308, 1e308] median stays finite 1e308 instead of overflowing to inf
    assert rates["stretch"] == 1e308
    # Tiny seedling rate rounded to 0.0 is omitted
    assert "seedling" not in rates


def test_compute_run_energy_projection_utc_naive_and_clock_skew() -> None:
    """UTC/naive/offset timestamps and backward clock skew never raise or yield negative hours."""
    # Missing start timestamps -> 0.0 elapsed, day 1, no projection yet
    empty_res = compute_run_energy_projection(
        counters=PersistentCounters(energy=EnergyCounters(energy_kwh_current_run=10.0)),
        now_utc=datetime(2026, 6, 3, 12, 0, tzinfo=UTC),
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=0.30,
    )
    assert empty_res.projection is None
    assert empty_res.elapsed_hours == 0.0
    assert math.copysign(1.0, empty_res.elapsed_hours) == 1.0
    assert empty_res.phase_day == 1
    assert empty_res.assumed_remaining_days > 0

    # Backward clock skew clamps elapsed_hours to +0.0 and phase_day to 1
    now_aware = datetime(2026, 6, 3, 12, 0, tzinfo=UTC)
    skewed = compute_run_energy_projection(
        counters=PersistentCounters(
            run_started_at=now_aware + timedelta(hours=5),
            phase_started_at=now_aware + timedelta(days=2),
            energy=EnergyCounters(energy_kwh_current_run=10.0),
        ),
        now_utc=now_aware,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=0.30,
    )
    assert skewed.elapsed_hours == 0.0
    assert math.copysign(1.0, skewed.elapsed_hours) == 1.0
    assert skewed.phase_day == 1

    # Naive run/phase start with aware now_utc, aware start with naive now_utc, and +02:00 offset
    naive_start = datetime(2026, 6, 1, 12, 0)
    aware_start = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    offset_start = datetime(2026, 6, 1, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    naive_now = datetime(2026, 6, 3, 12, 0)

    for start_dt, now_dt in (
        (naive_start, now_aware),
        (aware_start, naive_now),
        (offset_start, now_aware),
    ):
        res = compute_run_energy_projection(
            counters=PersistentCounters(
                run_started_at=start_dt,
                phase_started_at=start_dt,
                energy=EnergyCounters(energy_kwh_current_run=12.0),
            ),
            now_utc=now_dt,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
        )
        assert res.elapsed_hours == pytest.approx(48.0)
        assert res.phase_day == 3
        assert res.projection is not None
        assert res.assumed_remaining_days == res.projection.assumed_remaining_days


def test_compute_run_energy_projection_sanitizes_inputs_and_overflow() -> None:
    """Non-finite/bool counters or tariff, autoflower fallbacks, -0.0, and cost overflow stay safe."""
    start = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    now = start + timedelta(hours=48)

    # Corrupt current energy returns projection=None even in CURING (never false 0.0 EUR final)
    for bad_kwh in (math.nan, math.inf, -math.inf, cast(float, True)):
        res = compute_run_energy_projection(
            counters=PersistentCounters(
                run_started_at=start,
                phase_started_at=start,
                energy=EnergyCounters(energy_kwh_current_run=bad_kwh),
            ),
            now_utc=now,
            active_phase=GrowthPhase.CURING,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
        )
        assert res.projection is None
        assert res.assumed_remaining_days == 0

    # Corrupt price_per_kwh (including bool True) returns projection=None even in CURING
    for bad_price in (math.nan, math.inf, -math.inf, cast(float, True)):
        res = compute_run_energy_projection(
            counters=PersistentCounters(
                run_started_at=start,
                phase_started_at=start,
                energy=EnergyCounters(energy_kwh_current_run=25.0),
            ),
            now_utc=now,
            active_phase=GrowthPhase.CURING,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=bad_price,
        )
        assert res.projection is None
        assert res.assumed_remaining_days == 0

    # Negative / -0.0 tariff and energy normalize cleanly to +0.0 without -0.0 sign bit
    curing_zero = compute_run_energy_projection(
        counters=PersistentCounters(
            run_started_at=start,
            phase_started_at=start,
            energy=EnergyCounters(energy_kwh_current_run=-0.0),
        ),
        now_utc=now,
        active_phase=GrowthPhase.CURING,
        genetics=GeneticsType.PHOTOPERIOD,
        price_per_kwh=-0.0,
    )
    assert curing_zero.projection is not None
    assert curing_zero.projection.projected_total_cost == 0.0
    assert math.copysign(1.0, curing_zero.projection.projected_total_cost) == 1.0
    assert curing_zero.projection.projected_total_kwh == 0.0
    assert math.copysign(1.0, curing_zero.projection.projected_total_kwh) == 1.0

    # Overflow in run_kwh * price returns projection=None with finite fallback metadata
    for phase in (GrowthPhase.EARLY_VEG, GrowthPhase.CURING):
        overflowed = compute_run_energy_projection(
            counters=PersistentCounters(
                run_started_at=start,
                phase_started_at=start,
                energy=EnergyCounters(energy_kwh_current_run=1e308),
            ),
            now_utc=now,
            active_phase=phase,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=10.0,
        )
        assert overflowed.projection is None
        assert overflowed.elapsed_hours == pytest.approx(48.0)

    # Non-finite / bool autoflower_hours_on matches DEFAULT_AUTOFLOWER_HOURS_ON (18 h)
    # and invalid active overrides are ignored cleanly
    baseline_auto = compute_run_energy_projection(
        counters=PersistentCounters(
            run_started_at=start,
            phase_started_at=start,
            energy=EnergyCounters(energy_kwh_current_run=10.0),
        ),
        now_utc=now,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.AUTOFLOWER,
        price_per_kwh=0.30,
        autoflower_hours_on=DEFAULT_AUTOFLOWER_HOURS_ON,
    )
    for bad_auto in (math.nan, math.inf, -math.inf, cast(float, True)):
        fallback_auto = compute_run_energy_projection(
            counters=PersistentCounters(
                run_started_at=start,
                phase_started_at=start,
                energy=EnergyCounters(energy_kwh_current_run=10.0),
            ),
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.AUTOFLOWER,
            price_per_kwh=0.30,
            autoflower_hours_on=bad_auto,
            active_hours_on=cast(float, True),
            active_light_intensity_pct=math.nan,
        )
        assert fallback_auto == baseline_auto

    # Bounded active overrides clamp cleanly without -0.0
    clamped = compute_run_energy_projection(
        counters=PersistentCounters(
            run_started_at=start,
            phase_started_at=start,
            energy=EnergyCounters(energy_kwh_current_run=10.0),
        ),
        now_utc=now,
        active_phase=GrowthPhase.EARLY_VEG,
        genetics=GeneticsType.AUTOFLOWER,
        price_per_kwh=0.30,
        autoflower_hours_on=30.0,
        active_hours_on=-0.0,
        active_light_intensity_pct=150.0,
    )
    assert clamped.projection is not None


def test_compute_run_energy_projection_cache_hits_and_invalidations() -> None:
    """Verify revisioned and unrevisioned cache hits, list/empty parity, and deep invalidation."""
    start = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)
    now = start + timedelta(hours=48)
    counters = PersistentCounters(
        run_started_at=start,
        phase_started_at=start,
        energy=EnergyCounters(energy_kwh_current_run=12.0),
    )
    closed_rec = _phase_record(
        "seedling",
        started_at=start - timedelta(days=15),
        ended_at=start,
        duration_days=15,
        energy_kwh=15.0,
    )
    phase_plan: dict[str, int] = {"early_veg": 14}
    phase_history: list[PhaseRecord] = [closed_rec]
    archived = [
        _summary(
            run_id="run-1",
            genetics_type="photoperiod",
            phase_history=(
                _phase_record(
                    "early_flower",
                    started_at=start - timedelta(days=60),
                    ended_at=start - timedelta(days=40),
                    duration_days=20,
                    energy_kwh=80.0,
                ),
            ),
            drying_days=7,
            drying_energy_kwh=math.nan,
        )
    ]

    cache = ReadModelCache()
    with (
        patch.object(
            energy_mod,
            "project_run_electricity_cost",
            wraps=project_run_electricity_cost,
        ) as spy_proj,
        patch.object(
            energy_mod,
            "collect_prior_phase_rates",
            wraps=collect_prior_phase_rates,
        ) as spy_prior,
    ):
        # 1) Unrevisioned cache hits with list phase_history and MappingProxyType phase_plan
        r1 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            phase_plan=phase_plan,
            phase_history=phase_history,
            run_history=archived,
            cache=cache,
        )
        r2 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            phase_plan=MappingProxyType({"early_veg": 14}),
            phase_history=phase_history,
            run_history=archived,
            cache=cache,
        )
        assert r1 is r2
        assert spy_proj.call_count == 1
        assert spy_prior.call_count == 1

        # Mutating caller phase_plan dict in place invalidates unrevisioned cache
        phase_plan["early_veg"] = 20
        r3 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            phase_plan=phase_plan,
            phase_history=phase_history,
            run_history=archived,
            cache=cache,
        )
        assert r3 is not r1
        assert spy_proj.call_count == 2
        assert spy_prior.call_count == 1

        # Mutating caller phase_history list in place invalidates unrevisioned cache
        phase_history.append(
            _phase_record(
                "seedling",
                started_at=start - timedelta(days=5),
                ended_at=start,
                duration_days=5,
                energy_kwh=20.0,
            )
        )
        r4 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            phase_plan=phase_plan,
            phase_history=phase_history,
            run_history=archived,
            cache=cache,
        )
        assert r4 is not r3
        assert spy_proj.call_count == 3

        # Empty {} / () matches None in unrevisioned cache (no false cache misses)
        r5 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            phase_plan={},
            phase_history=(),
            run_history=(),
            cache=cache,
        )
        r6 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            phase_plan=None,
            phase_history=None,
            run_history=None,
            cache=cache,
        )
        assert r5 is r6
        assert spy_proj.call_count == 4

        # 2) Switching to revisioned cache never collides with unrevisioned cache
        rev1 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=cache,
            state_revision=1,
        )
        rev2 = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=0.30,
            run_history=archived,
            cache=cache,
            state_revision=1,
        )
        assert rev1 is rev2
        assert spy_proj.call_count == 5
        prior_calls_before = spy_prior.call_count

        # Changing genetics, active_phase, or autoflower_hours_on invalidates revisioned cache
        rev_auto = compute_run_energy_projection(
            counters=counters,
            now_utc=now,
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.AUTOFLOWER,
            price_per_kwh=0.30,
            autoflower_hours_on=20.0,
            run_history=archived,
            cache=cache,
            state_revision=1,
        )
        assert rev_auto is not rev1
        assert spy_proj.call_count == 6

        # Next tick reuses cached prior_rates when archived history is unchanged
        counters_next = replace(counters, energy=EnergyCounters(energy_kwh_current_run=14.0))
        prior_calls_after_auto = spy_prior.call_count
        rev_tick2 = compute_run_energy_projection(
            counters=counters_next,
            now_utc=now + timedelta(seconds=60),
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.AUTOFLOWER,
            price_per_kwh=0.30,
            autoflower_hours_on=20.0,
            run_history=archived,
            cache=cache,
            state_revision=2,
        )
        assert rev_tick2 is not rev_auto
        assert spy_prior.call_count == prior_calls_after_auto
        assert prior_calls_after_auto > prior_calls_before

        # Editing PhaseRecord energy_kwh inside archived run (same length!) invalidates prior_rates
        edited_archived = [
            replace(
                archived[0],
                phase_history=(replace(archived[0].phase_history[0], energy_kwh=120.0),),
            )
        ]
        rev_edited = compute_run_energy_projection(
            counters=counters_next,
            now_utc=now + timedelta(seconds=120),
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.AUTOFLOWER,
            price_per_kwh=0.30,
            autoflower_hours_on=20.0,
            run_history=edited_archived,
            cache=cache,
            state_revision=3,
        )
        assert rev_edited is not rev_tick2
        assert spy_prior.call_count == prior_calls_after_auto + 1

        # Fresh NaN inputs still hit cache cleanly instead of thrashing on nan != nan
        nan1 = compute_run_energy_projection(
            counters=counters_next,
            now_utc=now + timedelta(seconds=120),
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=float("nan"),
            active_hours_on=float("nan"),
            run_history=archived,
            cache=cache,
        )
        nan2 = compute_run_energy_projection(
            counters=counters_next,
            now_utc=now + timedelta(seconds=120),
            active_phase=GrowthPhase.EARLY_VEG,
            genetics=GeneticsType.PHOTOPERIOD,
            price_per_kwh=float("nan"),
            active_hours_on=float("nan"),
            run_history=archived,
            cache=cache,
        )
        assert nan1 is nan2
        assert nan1.projection is None
