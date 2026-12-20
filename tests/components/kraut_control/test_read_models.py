"""Unit tests for the shared coordinator read models (TD-08)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from custom_components.kraut_control.coordinator.read_models import (
    classify_stability_level,
    resolve_stability_summary,
)
from custom_components.kraut_control.engine import PersistentCounters


def _result(*, limiting: str = "optimal", metrics: object | None = object()) -> SimpleNamespace:
    return SimpleNamespace(
        stability_breakdown=SimpleNamespace(limiting_factor=limiting, instant_score=91.0),
        growbox_metrics=metrics,
    )


def test_classify_stability_level_thresholds() -> None:
    assert classify_stability_level(85.0) == "good"
    assert classify_stability_level(70.0) == "warn"
    assert classify_stability_level(69.9) == "poor"


def test_stability_unknown_without_tick() -> None:
    summary = resolve_stability_summary(None, PersistentCounters())
    assert summary.current_pct is None
    assert summary.level == "unknown"
    assert summary.unavailable is True


@pytest.mark.parametrize("hours", [0.0, 12.0])
def test_stability_hidden_when_sensors_unavailable_even_with_history(hours: float) -> None:
    """One rule for every card: ``sensor_unavailable`` never shows a stale EMA."""
    counters = PersistentCounters(
        stability_score_ema=88.0, run_stability_hours=hours, run_stability_sum_hours=hours * 90.0
    )
    summary = resolve_stability_summary(_result(limiting="sensor_unavailable"), counters)  # type: ignore[arg-type]
    assert summary.current_pct is None
    assert summary.level == "poor"
    assert summary.run_avg_pct == (90.0 if hours else None)


def test_stability_ok_and_climate_sensor_override() -> None:
    counters = PersistentCounters(stability_score_ema=88.04)
    ok = resolve_stability_summary(_result(), counters)  # type: ignore[arg-type]
    assert (ok.current_pct, ok.level, ok.unavailable) == (88.0, "good", False)
    hidden = resolve_stability_summary(
        _result(),  # type: ignore[arg-type]
        counters,
        climate_sensors_unavailable=True,
    )
    assert hidden.current_pct is None
