"""Unit tests for shared run-day, live-climate, and climate-triplet helpers."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta, timezone, tzinfo
from types import SimpleNamespace
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from custom_components.kraut_control.coordinator import GrowboxCoordinatorData
from custom_components.kraut_control.engine.models import (
    ControllerStatus,
    PersistentCounters,
    PriorityTier,
    PsychrometricMetrics,
    TickResult,
)
from custom_components.kraut_control.persistence import StoredGrowboxState
from custom_components.kraut_control.runs import context as runs_context
from custom_components.kraut_control.runs.context import (
    format_climate_triplet,
    live_climate_context,
    run_and_phase_days,
)

from ._helpers import make_tick


class _NullOffsetTZ(tzinfo):
    """Custom ``tzinfo`` whose ``utcoffset()`` returns ``None`` (naive per Python spec)."""

    def utcoffset(self, dt: datetime | None) -> timedelta | None:
        return None

    def dst(self, dt: datetime | None) -> timedelta | None:
        return None

    def tzname(self, dt: datetime | None) -> str | None:
        return None


def _is_positive_zero(value: float) -> bool:
    return value == 0.0 and math.copysign(1.0, value) == 1.0


def _make_metrics(leaf_vpd_kpa: Any) -> PsychrometricMetrics:
    return PsychrometricMetrics(
        air_temp_c=24.0,
        relative_humidity_pct=55.0,
        leaf_temp_c=22.5,
        saturation_vapor_pressure_air_kpa=2.98,
        actual_vapor_pressure_kpa=1.64,
        air_vpd_kpa=1.34,
        leaf_vpd_kpa=leaf_vpd_kpa,
        dew_point_c=14.4,
        air_dew_point_spread_c=9.6,
        leaf_dew_point_spread_c=8.1,
        absolute_humidity_g_m3=11.98,
        condensation_risk=False,
    )


def _make_coordinator(
    *,
    has_data: bool = True,
    temp_c: Any = 24.5,
    rh_pct: Any = 55.0,
    leaf_vpd_kpa: Any = 1.15,
    include_metrics: bool = True,
) -> Any:
    if not has_data:
        return SimpleNamespace(data=None)
    now_utc = datetime(2026, 6, 10, 12, 0, tzinfo=UTC)
    snapshot = make_tick(now_utc, temp_c=temp_c, rh_pct=rh_pct)
    result = TickResult(
        status=ControllerStatus.OPTIMAL,
        reason_key="climate_in_band",
        active_priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        commands=(),
        safety_events=(),
        next_wakeup_utc=now_utc + timedelta(minutes=1),
        counters=PersistentCounters(),
        growbox_metrics=_make_metrics(leaf_vpd_kpa) if include_metrics else None,
    )
    return SimpleNamespace(
        data=GrowboxCoordinatorData(
            snapshot=snapshot,
            result=result,
            room_arbitration=None,
            irrigation_zones={},
            sensor_degraded=False,
            in_startup_grace=False,
        )
    )


def test_module_all_exports() -> None:
    """Expose the public run-context helpers cleanly via ``__all__``."""
    assert runs_context.__all__ == [
        "format_climate_triplet",
        "live_climate_context",
        "run_and_phase_days",
    ]
    for name in runs_context.__all__:
        assert callable(getattr(runs_context, name))


def test_run_and_phase_days_bounds_none_and_clock_skew() -> None:
    """Handle unknown timestamps, exact 24h day boundaries, and backward clock skew."""
    now_utc = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    # Both timestamps absent -> day 1 for both.
    assert run_and_phase_days(StoredGrowboxState(), now_utc) == (1, 1)

    # Only run_started_at or only phase_started_at set.
    run_only = StoredGrowboxState(
        counters=PersistentCounters(
            run_started_at=now_utc - timedelta(days=9), phase_started_at=None
        )
    )
    assert run_and_phase_days(run_only, now_utc) == (10, 1)

    phase_only = StoredGrowboxState(
        counters=PersistentCounters(
            run_started_at=None, phase_started_at=now_utc - timedelta(days=3)
        )
    )
    assert run_and_phase_days(phase_only, now_utc) == (1, 4)

    # Normal multi-day run with exact microsecond boundary check.
    t0 = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    state = StoredGrowboxState(
        counters=PersistentCounters(
            run_started_at=t0,
            phase_started_at=t0 + timedelta(days=5),
        )
    )
    assert run_and_phase_days(state, t0 + timedelta(days=6) - timedelta(microseconds=1)) == (6, 1)
    assert run_and_phase_days(state, t0 + timedelta(days=6)) == (7, 2)

    # Backward clock skew (now_utc earlier than started_at) clamps to day 1.
    assert run_and_phase_days(state, t0 - timedelta(hours=3)) == (1, 1)
    assert run_and_phase_days(state, t0 + timedelta(days=2)) == (3, 1)


def test_run_and_phase_days_naive_aware_and_dst_timestamps() -> None:
    """Normalize naive, non-UTC offset, null-offset tzinfo, and DST timestamps consistently."""
    utc_start = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)
    naive_start = datetime(2026, 6, 1, 12, 0)
    offset_start = datetime(2026, 6, 1, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    null_tz_start = datetime(2026, 6, 1, 12, 0, tzinfo=_NullOffsetTZ())

    # Naive stored timestamps compared against aware now_utc.
    state_naive = StoredGrowboxState(
        counters=PersistentCounters(run_started_at=naive_start, phase_started_at=null_tz_start)
    )
    assert run_and_phase_days(state_naive, utc_start + timedelta(days=4, hours=1)) == (5, 5)

    # Aware stored timestamps compared against naive now_utc.
    state_aware = StoredGrowboxState(
        counters=PersistentCounters(run_started_at=offset_start, phase_started_at=utc_start)
    )
    assert run_and_phase_days(state_aware, datetime(2026, 6, 3, 12, 0)) == (3, 3)

    # Europe/Berlin spring-forward (2026-03-29): same local wall time is only 23 elapsed hours.
    berlin = ZoneInfo("Europe/Berlin")
    before_dst = datetime(2026, 3, 28, 12, 0, tzinfo=berlin)
    after_dst_23h = datetime(2026, 3, 29, 12, 0, tzinfo=berlin)
    after_dst_24h = datetime(2026, 3, 29, 13, 0, tzinfo=berlin)
    state_dst = StoredGrowboxState(
        counters=PersistentCounters(run_started_at=before_dst, phase_started_at=before_dst)
    )
    assert run_and_phase_days(state_dst, after_dst_23h) == (1, 1)
    assert run_and_phase_days(state_dst, after_dst_24h) == (2, 2)


def test_live_climate_context_normal_missing_and_partial() -> None:
    """Extract live canopy readings, handling missing coordinator data and metrics."""
    assert live_climate_context(_make_coordinator(has_data=False)) == (None, None, None)

    assert live_climate_context(_make_coordinator(temp_c=24.5, rh_pct=58.2, leaf_vpd_kpa=1.18)) == (
        24.5,
        58.2,
        1.18,
    )

    assert live_climate_context(
        _make_coordinator(temp_c=23.4, rh_pct=None, include_metrics=False)
    ) == (23.4, None, None)

    # Plain ints normalize to float; exact zeros and negative temperatures are preserved.
    int_result = live_climate_context(_make_coordinator(temp_c=24, rh_pct=60, leaf_vpd_kpa=1))
    assert int_result == (24.0, 60.0, 1.0)
    assert all(type(v) is float for v in int_result)

    assert live_climate_context(_make_coordinator(temp_c=-2.5, rh_pct=0, leaf_vpd_kpa=0.0)) == (
        -2.5,
        0.0,
        0.0,
    )


def test_live_climate_context_sanitizes_non_finite_bool_and_negative_zero() -> None:
    """Drop NaN/Inf/bool/overflow values and canonicalize -0.0 to +0.0."""
    assert live_climate_context(
        _make_coordinator(temp_c=float("nan"), rh_pct=float("inf"), leaf_vpd_kpa=float("-inf"))
    ) == (None, None, None)

    assert live_climate_context(
        _make_coordinator(temp_c=25.0, rh_pct=float("nan"), leaf_vpd_kpa=float("inf"))
    ) == (25.0, None, None)

    assert live_climate_context(
        _make_coordinator(temp_c=True, rh_pct=False, leaf_vpd_kpa=10**400)
    ) == (None, None, None)

    assert live_climate_context(
        _make_coordinator(temp_c="24.5", rh_pct=None, leaf_vpd_kpa="1.2")
    ) == (None, None, None)

    neg_zero = live_climate_context(_make_coordinator(temp_c=-0.0, rh_pct=-0.0, leaf_vpd_kpa=-0.0))
    assert neg_zero == (0.0, 0.0, 0.0)
    for val in neg_zero:
        assert val is not None and _is_positive_zero(val)


@pytest.mark.parametrize(
    ("temp_c", "rh_pct", "vpd_kpa", "rounded", "expected"),
    [
        (None, None, None, False, None),
        (None, None, None, True, None),
        (24.25, 55.6, 1.086, False, "24.25 °C / 55.6% RH / 1.086 kPa VPD"),
        (24.25, 55.6, 1.086, True, "24.2 °C / 56% RH / 1.09 kPa VPD"),
        (24.5, None, None, False, "24.5 °C"),
        (24.54, None, None, True, "24.5 °C"),
        (None, 55.4, None, False, "55.4% RH"),
        (None, 55.4, None, True, "55% RH"),
        (None, None, 1.2, False, "1.2 kPa VPD"),
        (None, None, 1.2, True, "1.20 kPa VPD"),
        (24.5, 55.0, None, False, "24.5 °C / 55.0% RH"),
        (24.5, 55.0, None, True, "24.5 °C / 55% RH"),
        (24.5, None, 1.05, False, "24.5 °C / 1.05 kPa VPD"),
        (24.5, None, 1.05, True, "24.5 °C / 1.05 kPa VPD"),
        (None, 55.0, 1.05, False, "55.0% RH / 1.05 kPa VPD"),
        (None, 55.0, 1.05, True, "55% RH / 1.05 kPa VPD"),
        (24, 55, 1, False, "24.0 °C / 55.0% RH / 1.0 kPa VPD"),
        (24, 55, 1, True, "24.0 °C / 55% RH / 1.00 kPa VPD"),
        (0, 0.0, 0, False, "0.0 °C / 0.0% RH / 0.0 kPa VPD"),
        (0, 0.0, 0, True, "0.0 °C / 0% RH / 0.00 kPa VPD"),
        (-1.5, -0.6, -0.01, True, "-1.5 °C / -1% RH / -0.01 kPa VPD"),
        (-1.5, -0.6, -0.01, False, "-1.5 °C / -0.6% RH / -0.01 kPa VPD"),
    ],
)
def test_format_climate_triplet_combinations(
    temp_c: float | None,
    rh_pct: float | None,
    vpd_kpa: float | None,
    rounded: bool,
    expected: str | None,
) -> None:
    """Format full and partial triplets consistently for unrounded and rounded modes."""
    assert format_climate_triplet(temp_c, rh_pct, vpd_kpa, rounded=rounded) == expected


def test_format_climate_triplet_rejects_non_finite_bool_and_non_numeric() -> None:
    """Skip NaN, +/-Inf, bool, string, overflow ints, and objects without crashing."""
    bad_values: tuple[Any, ...] = (
        float("nan"),
        float("inf"),
        float("-inf"),
        True,
        False,
        "24.5",
        10**400,
        -(10**400),
        object(),
    )
    for bad in bad_values:
        for rounded in (False, True):
            assert format_climate_triplet(bad, bad, bad, rounded=rounded) is None
            assert format_climate_triplet(24.5, bad, bad, rounded=rounded) == "24.5 °C"
            assert format_climate_triplet(bad, 55.0, bad, rounded=rounded) == (
                "55% RH" if rounded else "55.0% RH"
            )
            assert format_climate_triplet(bad, bad, 1.2, rounded=rounded) == (
                "1.20 kPa VPD" if rounded else "1.2 kPa VPD"
            )


def test_format_climate_triplet_suppresses_negative_zero() -> None:
    """Never render -0.0, -0, or -0.00 from IEEE-754 negative zero or rounded sub-zero values."""
    assert format_climate_triplet(-0.0, -0.0, -0.0, rounded=False) == (
        "0.0 °C / 0.0% RH / 0.0 kPa VPD"
    )
    assert format_climate_triplet(-0.0, -0.0, -0.0, rounded=True) == (
        "0.0 °C / 0% RH / 0.00 kPa VPD"
    )

    # Sub-precision negatives round cleanly to positive zero when rounded=True...
    assert format_climate_triplet(-0.04, -0.4, -0.004, rounded=True) == (
        "0.0 °C / 0% RH / 0.00 kPa VPD"
    )
    assert format_climate_triplet(-0.049, -0.5, -0.0049, rounded=True) == (
        "0.0 °C / 0% RH / 0.00 kPa VPD"
    )
    # ...and preserve their exact unrounded values when rounded=False.
    assert format_climate_triplet(-0.04, -0.4, -0.004, rounded=False) == (
        "-0.04 °C / -0.4% RH / -0.004 kPa VPD"
    )
