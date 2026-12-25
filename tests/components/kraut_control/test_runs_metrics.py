"""Unit tests for pure run-summary metric and display-name helpers in ``runs/metrics.py``."""

from __future__ import annotations

import ast
import math
from dataclasses import FrozenInstanceError
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from types import MappingProxyType, SimpleNamespace
from typing import Any

import pytest

from custom_components.kraut_control.engine import EnergyCounters, GrowthPhase, PersistentCounters
from custom_components.kraut_control.i18n import SUPPORTED_LOCALES
from custom_components.kraut_control.persistence import LastRunSummary, RunMetadata
from custom_components.kraut_control.runs import metrics as runs_metrics
from custom_components.kraut_control.runs.metrics import (
    FLOWER_PHASES,
    RunSummaryView,
    compute_run_summary_view,
    resolve_run_display_name,
    run_display_name,
)


def test_module_is_pure_and_lookup_constants_are_immutable() -> None:
    """Keep ``runs/metrics.py`` free of Home Assistant/asyncio imports and mutable globals."""
    source_path = Path(runs_metrics.__file__)
    tree = ast.parse(source_path.read_text(encoding="utf-8"))
    imported_roots: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported_roots.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported_roots.add(node.module.split(".")[0])

    assert "homeassistant" not in imported_roots
    assert "asyncio" not in imported_roots

    assert isinstance(FLOWER_PHASES, frozenset)
    assert FLOWER_PHASES == frozenset(
        {
            GrowthPhase.STRETCH,
            GrowthPhase.EARLY_FLOWER,
            GrowthPhase.LATE_FLOWER,
        }
    )

    short_months = runs_metrics._SHORT_MONTHS
    assert isinstance(short_months, MappingProxyType)
    for locale in SUPPORTED_LOCALES:
        assert locale in short_months
        assert len(short_months[locale]) == 12
    with pytest.raises(TypeError):
        short_months["fr"] = ()  # type: ignore[index]


@pytest.mark.parametrize(
    ("started_at", "expected"),
    [
        (datetime(2026, 3, 15, 10, 0, tzinfo=UTC), (2026, 3)),
        (datetime(2026, 12, 31, 23, 59, tzinfo=timezone(timedelta(hours=-5))), (2026, 12)),
        (datetime(2025, 1, 1, 0, 0), (2025, 1)),
        ("2026-03-15T10:00:00+00:00", (2026, 3)),
        ("2026-03-15T10:00:00Z", (2026, 3)),
        ("2026-03-15t10:00:00+02:00", (2026, 3)),
        ("2026-03-15 10:00:00", (2026, 3)),
        ("2026-03-15", (2026, 3)),
        ("2026-03", (2026, 3)),
        ("  2026-10-05T00:00:00Z  ", (2026, 10)),
        ("2024-02-29", (2024, 2)),
        ("0001-01-01", (1, 1)),
        ("9999-12-31", (9999, 12)),
    ],
)
def test_extract_year_month_accepts_valid_datetimes_and_iso_strings(
    started_at: datetime | str,
    expected: tuple[int, int],
) -> None:
    """Extract ``(year, month)`` from datetimes and valid ASCII ISO-8601 prefixes."""
    assert runs_metrics._extract_year_month(started_at) == expected


@pytest.mark.parametrize(
    "invalid_started_at",
    [
        None,
        "",
        "   ",
        "invalid-date",
        "2026/03/15",
        "0000-03-15",
        "0000-03",
        "2026-00-15",
        "2026-00",
        "2026-13-15",
        "2026-13",
        "2026-02-29",
        "2026-04-31",
        "2026-03-00",
        "2026-03-32",
        "2026-035",
        "2026-03-",
        "2026-03-abc",
        "2026-03-155",
        "2026-03-15\nfoo",
        "2026-03foo",
        "٢٠٢٦-٠٣-١٥",
        "２０２６-０３-１５",
        "२०२६-०३-१५",
    ],
)
def test_extract_year_month_rejects_malformed_out_of_range_and_non_ascii_values(
    invalid_started_at: str | None,
) -> None:
    """Return ``None`` on invalid dates, ordinal dates, year 0000, bad months, or Unicode digits."""
    assert runs_metrics._extract_year_month(invalid_started_at) is None


@pytest.mark.parametrize(
    ("run_number", "run_id", "expected"),
    [
        (7, "run-002", 7),
        (1, None, 1),
        (10**18 - 1, None, 10**18 - 1),
        (0, "run-005", 5),
        (-3, "run-005", 5),
        (True, "run-005", 5),
        (False, "run-005", 5),
        (10**18, "run-005", 5),
        pytest.param(10**5000, "run-005", 5, id="oversized-run-number-with-run-id"),
        pytest.param(10**5000, None, 1, id="oversized-run-number-no-run-id"),
        (None, "run-004", 4),
        (None, "  run-042  ", 42),
        (None, "run_7", 7),
        (None, "007", 7),
        (None, "run-123456789012345678", 123456789012345678),
        pytest.param(None, f"run-{'0' * 5000}42", 42, id="5000-leading-zeros-then-42"),
        (None, "run_000", 1),
        (None, "run-000", 1),
        (None, "0000", 1),
        (None, "run_002_000", 1),
        pytest.param(None, f"run-{'0' * 5000}", 1, id="5000-trailing-zeros"),
        (None, "run-1000000000000000000", 1),
        pytest.param(None, f"run-{'9' * 5000}", 1, id="5000-trailing-nines"),
        (None, "run-٣", 1),
        (None, "run-４", 1),
        (None, "run-२", 1),
        (None, "run-12a", 1),
        (None, "run-003-archive", 1),
        (None, "no-digits", 1),
        (None, "", 1),
        (None, "   ", 1),
        (None, None, 1),
    ],
)
def test_resolve_run_number_handles_bounds_zeros_unicode_and_oversized_inputs(
    run_number: int | None,
    run_id: str | None,
    expected: int,
) -> None:
    """Parse ASCII run numbers safely without hitting Python's integer-string conversion limit."""
    assert runs_metrics._resolve_run_number(run_number, run_id) == expected


def test_resolve_run_display_name_precedence_and_all_months_en_de() -> None:
    """Enforce run_name > cultivar · Mon YYYY > bare cultivar > localized default."""
    started_mar = datetime(2026, 3, 15, 10, 0, tzinfo=UTC)

    # 1) Explicit run_name takes precedence over everything else and trims whitespace.
    assert (
        resolve_run_display_name(
            run_name="  Spring Batch  ",
            cultivar="Northern Lights",
            started_at=started_mar,
            run_number=3,
            run_id="run-003",
            lang="de",
        )
        == "Spring Batch"
    )

    # 2) Blank run_name falls through to cultivar + localized short month for all 12 months.
    expected_en = (
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
    )
    expected_de = (
        "Jan",
        "Feb",
        "Mär",
        "Apr",
        "Mai",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Okt",
        "Nov",
        "Dez",
    )
    for month_idx, (en_mon, de_mon) in enumerate(zip(expected_en, expected_de, strict=True), 1):
        ts = datetime(2026, month_idx, 10, tzinfo=UTC)
        assert (
            resolve_run_display_name(
                run_name="   ", cultivar="  Skunk #1 ", started_at=ts, lang="en"
            )
            == f"Skunk #1 · {en_mon} 2026"
        )
        assert (
            resolve_run_display_name(
                cultivar="Skunk #1",
                started_at=f"2026-{month_idx:02d}-10T00:00:00+00:00",
                lang="de-AT",
            )
            == f"Skunk #1 · {de_mon} 2026"
        )

    # Unsupported or missing language codes normalize to English.
    assert (
        resolve_run_display_name(cultivar="White Widow", started_at=started_mar, lang="fr")
        == "White Widow · Mar 2026"
    )
    assert (
        resolve_run_display_name(cultivar="White Widow", started_at=started_mar, lang=None)
        == "White Widow · Mar 2026"
    )

    # Bare cultivar when started_at is missing or invalid.
    assert resolve_run_display_name(cultivar="  White Widow  ", started_at=None) == "White Widow"
    assert (
        resolve_run_display_name(cultivar="White Widow", started_at="0000-03-15", lang="de")
        == "White Widow"
    )

    # 3) Localized default fallback when both run_name and cultivar are absent/blank.
    assert resolve_run_display_name(cultivar="   ", run_number=4, lang="en") == "Run #4"
    assert resolve_run_display_name(run_id="run-004", lang="DE_CH") == "Durchgang #4"
    assert resolve_run_display_name(run_id="run_000", lang="de") == "Durchgang #1"
    assert resolve_run_display_name(run_number=10**5000, lang="en") == "Run #1"
    assert resolve_run_display_name(run_id=f"run-{'9' * 5000}", lang="fr") == "Run #1"
    assert resolve_run_display_name(lang=None) == "Run #1"


def test_run_display_name_handles_mappings_dataclasses_and_malformed_fields() -> None:
    """Extract display names consistently from dicts, MappingProxyType, dataclasses, and stubs."""
    mapping_run = MappingProxyType(
        {
            "run_id": "run-002",
            "run_number": 2,
            "cultivar": "Skunk #1",
            "started_at": "2026-10-05T00:00:00+00:00",
        }
    )
    assert run_display_name(mapping_run, lang="de") == "Skunk #1 · Okt 2026"
    assert (
        run_display_name(
            {
                "run_name": "  Autumn Grow  ",
                "cultivar": "Ignored",
                "started_at": datetime(2026, 9, 1, tzinfo=UTC),
            },
            lang="en",
        )
        == "Autumn Grow"
    )
    assert (
        run_display_name(
            {
                "run_name": 123,
                "cultivar": False,
                "started_at": 99999,
                "run_number": True,
                "run_id": 42,
            },
            lang="en",
        )
        == "Run #1"
    )
    assert (
        run_display_name({"run_number": "5", "run_id": "  run-009  "}, lang="de") == "Durchgang #9"
    )

    archived_with_cultivar = LastRunSummary(
        finished_at=datetime(2026, 6, 1, tzinfo=UTC),
        started_at=datetime(2026, 5, 1, tzinfo=UTC),
        total_days=31,
        flower_days=0,
        total_energy_kwh=10.0,
        run_id="run-005",
        run_number=5,
        metadata=RunMetadata(cultivar="White Widow"),
    )
    assert run_display_name(archived_with_cultivar, lang="de") == "White Widow · Mai 2026"

    archived_with_name = LastRunSummary(
        finished_at=datetime(2026, 6, 1, tzinfo=UTC),
        started_at=datetime(2026, 5, 1, tzinfo=UTC),
        total_days=31,
        flower_days=0,
        total_energy_kwh=10.0,
        run_id="run-005",
        run_number=5,
        metadata=RunMetadata(run_name="  Harvest Five  ", cultivar="White Widow"),
    )
    assert run_display_name(archived_with_name, lang="de") == "Harvest Five"

    stub_no_meta = SimpleNamespace(
        metadata=None, run_number=None, run_id="run-011", started_at=None
    )
    assert run_display_name(stub_no_meta, lang="en") == "Run #11"

    stub_malformed = SimpleNamespace(
        metadata=SimpleNamespace(run_name=123, cultivar=True),
        started_at=12345,
        run_number=True,
        run_id=99,
    )
    assert run_display_name(stub_malformed, lang="en") == "Run #1"
    assert run_display_name(None, lang="de") == "Durchgang #1"


def test_compute_run_summary_view_days_and_flower_phases() -> None:
    """Compute 1-indexed total and flower days across veg, flower, post-harvest, and clock skew."""
    start = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    now = start + timedelta(days=20, hours=6)

    # Unknown run_started_at defaults to day 1; non-flower phases keep completed_flower_days only.
    for phase in (
        GrowthPhase.SEEDLING,
        GrowthPhase.EARLY_VEG,
        GrowthPhase.LATE_VEG,
        GrowthPhase.DRYING,
        GrowthPhase.CURING,
    ):
        view = compute_run_summary_view(
            now=now,
            counters=PersistentCounters(run_started_at=None, phase_started_at=start),
            active_phase=phase,
            flower_started_at=start,
            completed_flower_days=14,
        )
        assert view.total_days == 1
        assert view.flower_days == 14

    # All flowering phases count active flower days from flower_started_at (preferred over phase).
    flower_start = start + timedelta(days=10)
    phase_start = start + timedelta(days=15)
    for phase in FLOWER_PHASES:
        view = compute_run_summary_view(
            now=now,
            counters=PersistentCounters(run_started_at=start, phase_started_at=phase_start),
            active_phase=phase,
            flower_started_at=flower_start,
            completed_flower_days=3,
        )
        assert view.total_days == 21
        assert view.flower_days == 3 + 11

    # Fallback to phase_started_at when flower_started_at is None.
    fallback_view = compute_run_summary_view(
        now=now,
        counters=PersistentCounters(run_started_at=start, phase_started_at=phase_start),
        active_phase=GrowthPhase.EARLY_FLOWER,
        flower_started_at=None,
        completed_flower_days=2,
    )
    assert fallback_view.flower_days == 2 + 6

    # Both flower_started_at and phase_started_at None yields 0 active flower days.
    unanchored_view = compute_run_summary_view(
        now=now,
        counters=PersistentCounters(run_started_at=start, phase_started_at=None),
        active_phase=GrowthPhase.STRETCH,
        flower_started_at=None,
        completed_flower_days=5,
    )
    assert unanchored_view.flower_days == 5

    # Negative and boolean completed_flower_days clamp to 0; backward clock skew clamps to 1.
    skew_view = compute_run_summary_view(
        now=start - timedelta(days=3),
        counters=PersistentCounters(run_started_at=start, phase_started_at=start),
        active_phase=GrowthPhase.LATE_VEG,
        flower_started_at=None,
        completed_flower_days=-7,
    )
    assert skew_view.total_days == 1
    assert skew_view.flower_days == 0

    bool_days_view = compute_run_summary_view(
        now=now,
        counters=PersistentCounters(run_started_at=start),
        active_phase=GrowthPhase.DRYING,
        flower_started_at=None,
        completed_flower_days=True,
    )
    assert bool_days_view.flower_days == 0

    # Mixed naive/aware datetimes are normalized to UTC by days_since without TypeError.
    naive_start = datetime(2026, 1, 1, 12, 0)
    offset_now = datetime(2026, 1, 4, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    tz_view = compute_run_summary_view(
        now=offset_now,
        counters=PersistentCounters(run_started_at=naive_start),
        active_phase=GrowthPhase.EARLY_VEG,
        flower_started_at=None,
        completed_flower_days=0,
    )
    assert tz_view.total_days == 4

    with pytest.raises(FrozenInstanceError):
        tz_view.total_days = 99  # type: ignore[misc]


@pytest.mark.parametrize(
    ("raw_kwh", "expected"),
    [
        (0.0, 0.0),
        (-0.0, 0.0),
        (-1e-9, 0.0),
        (-12.5, 0.0),
        (float("nan"), 0.0),
        (float("inf"), 0.0),
        (float("-inf"), 0.0),
        (12.34567, 12.3457),
        (12.34564, 12.3456),
        (0.00004, 0.0),
    ],
)
def test_compute_run_summary_view_energy_rounding_and_non_finite_guards(
    raw_kwh: float,
    expected: float,
) -> None:
    """Round energy to 4 decimals and sanitize negative, -0.0, and non-finite counters."""
    now = datetime(2026, 3, 1, tzinfo=UTC)
    view = compute_run_summary_view(
        now=now,
        counters=PersistentCounters(energy=EnergyCounters(energy_kwh_current_run=raw_kwh)),
        active_phase=GrowthPhase.EARLY_VEG,
        flower_started_at=None,
        completed_flower_days=0,
    )
    assert view.energy_kwh == expected
    if expected == 0.0:
        assert math.copysign(1.0, view.energy_kwh) == 1.0

    # Oversized int and bool values in corrupted runtime state also sanitize to +0.0.
    bad_energy_values: tuple[Any, ...] = (10**400, True)
    for bad in bad_energy_values:
        corrupt = compute_run_summary_view(
            now=now,
            counters=PersistentCounters(energy=EnergyCounters(energy_kwh_current_run=bad)),
            active_phase=GrowthPhase.EARLY_VEG,
            flower_started_at=None,
            completed_flower_days=0,
        )
        assert corrupt.energy_kwh == 0.0
        assert math.copysign(1.0, corrupt.energy_kwh) == 1.0


@pytest.mark.parametrize(
    ("hours", "sum_hours", "ema", "expected"),
    [
        # Weighted run average rounded to 2 decimals.
        (10.0, 923.456, 80.0, 92.35),
        (10.0, 0.0, 88.0, 0.0),
        (10.0, -0.0, 88.0, 0.0),
        (1.0, 150.0, 88.0, 100.0),
        # Overflow during sum_hours / hours falls back to sanitized EMA.
        (1e-308, 1e308, 84.567, 84.57),
        # Non-positive or non-finite accumulators fall back to EMA.
        (0.0, 0.0, 87.654, 87.65),
        (-5.0, -400.0, 85.0, 85.0),
        (5.0, -10.0, 85.0, 85.0),
        (float("inf"), 100.0, 90.0, 90.0),
        (float("inf"), float("inf"), 90.0, 90.0),
        (float("nan"), 100.0, 90.0, 90.0),
        (10.0, float("nan"), 90.0, 90.0),
        (10.0, float("inf"), 90.0, 90.0),
        (10.0, float("-inf"), 90.0, 90.0),
        # EMA clamping and non-finite fallback (100.0 matches PersistentCounters default).
        (0.0, 0.0, -15.0, 0.0),
        (0.0, 0.0, -0.0, 0.0),
        (0.0, 0.0, 140.0, 100.0),
        (0.0, 0.0, float("nan"), 100.0),
        (0.0, 0.0, float("inf"), 100.0),
        (0.0, 0.0, float("-inf"), 100.0),
        (float("nan"), float("nan"), float("nan"), 100.0),
    ],
)
def test_compute_run_summary_view_stability_rounding_clamping_and_guards(
    hours: float,
    sum_hours: float,
    ema: float,
    expected: float,
) -> None:
    """Round average stability to 2 decimals, clamp to [0, 100], and guard against bad floats."""
    now = datetime(2026, 3, 1, tzinfo=UTC)
    view = compute_run_summary_view(
        now=now,
        counters=PersistentCounters(
            run_stability_hours=hours,
            run_stability_sum_hours=sum_hours,
            stability_score_ema=ema,
        ),
        active_phase=GrowthPhase.EARLY_FLOWER,
        flower_started_at=now,
        completed_flower_days=0,
    )
    assert isinstance(view, RunSummaryView)
    assert view.average_stability_score == expected
    assert math.isfinite(view.average_stability_score)
    if expected == 0.0:
        assert math.copysign(1.0, view.average_stability_score) == 1.0
