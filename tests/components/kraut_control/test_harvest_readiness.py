"""Tests for the Advisory Harvest Readiness Assistant."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from pathlib import Path
from types import MappingProxyType
from zoneinfo import ZoneInfo

import probatio as vol
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.automation import AUTOMATION_SPECS
from custom_components.kraut_control.const import (
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    DOMAIN,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    JOURNAL_TAG_TRICHOME_CHECK,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
    STORAGE_MINOR_VERSION,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator.read_models import (
    evaluate_coordinator_harvest_readiness,
)
from custom_components.kraut_control.engine import (
    GeneticsType,
    GrowthPhase,
    HarvestReadinessInputs,
    LightsOnShiftState,
    RunType,
    TrichomeSample,
    evaluate_harvest_readiness,
)
from custom_components.kraut_control.engine.harvest import (
    HarvestReadinessEvaluation,
    HarvestSlotPreference,
    HarvestSlotWindow,
    classify_trichome_stage,
    default_harvest_reference_window,
    evaluate_drying_readiness,
    evaluate_harvest_slot_window,
    evaluate_trichome_trend,
    normalize_harvest_slot_preference,
)
from custom_components.kraut_control.frontend.widgets import (
    build_journal_response,
    build_run_overview_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.persistence import (
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    StoredGrowboxState,
    TrichomeReading,
)
from custom_components.kraut_control.runs.export import format_export_markdown

from ._helpers import make_growbox_entry, status_entity_id

_BASE_TS = datetime(2026, 6, 1, 10, 0, tzinfo=UTC)
_EVAL_NOW_UTC = datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
_BERLIN = ZoneInfo("Europe/Berlin")


def _assert_unavailable_slot(
    slot: HarvestSlotWindow,
    expected_preference: HarvestSlotPreference,
) -> None:
    """Assert every field of an unavailable ``HarvestSlotWindow``."""
    assert slot == HarvestSlotWindow(
        preference=expected_preference,
        is_available=False,
        is_open_now=False,
        window_start_utc=None,
        window_end_utc=None,
        minutes_until_open=None,
        minutes_until_close=None,
    )


def _eval_harvest(
    *,
    active_phase: GrowthPhase = GrowthPhase.LATE_FLOWER,
    genetics: GeneticsType = GeneticsType.PHOTOPERIOD,
    run_day: int = 90,
    flower_day: int = 62,
    expected_harvest_day: int | None = None,
    harvest_slot_preference: str = HARVEST_SLOT_END_OF_DARK,
    harvest_ready_marked: bool = False,
    trichome_samples: Sequence[TrichomeSample] = (),
    now_utc: datetime = _EVAL_NOW_UTC,
    local_dt: datetime | None = None,
    lights_on_time: time = time(6, 0),
    hours_on: float = 12.0,
    lock_light_off: bool = False,
    has_lung_room: bool = False,
    lung_room_temp_c: float | None = None,
    lung_room_rh_pct: float | None = None,
    next_light_transition_utc: datetime | None = None,
) -> HarvestReadinessEvaluation:
    """Call ``evaluate_harvest_readiness`` with deterministic late-flower defaults."""
    return evaluate_harvest_readiness(
        HarvestReadinessInputs(
            active_phase=active_phase,
            genetics=genetics,
            run_day=run_day,
            flower_day=flower_day,
            expected_harvest_day=expected_harvest_day,
            harvest_slot_preference=harvest_slot_preference,
            harvest_ready_marked=harvest_ready_marked,
            trichome_samples=trichome_samples,
            now_utc=now_utc,
            local_dt=now_utc if local_dt is None else local_dt,
            lights_on_time=lights_on_time,
            hours_on=hours_on,
            lock_light_off=lock_light_off,
            has_lung_room=has_lung_room,
            lung_room_temp_c=lung_room_temp_c,
            lung_room_rh_pct=lung_room_rh_pct,
            next_light_transition_utc=next_light_transition_utc,
        )
    )


def test_normalize_slot_preference_and_reference_windows() -> None:
    """Verify slot preference normalization, genetics defaults, and breeder target clamping."""
    assert normalize_harvest_slot_preference("END_OF_DARK_PERIOD") == HARVEST_SLOT_END_OF_DARK
    assert normalize_harvest_slot_preference("  End_Of_Dark_Period \t") == HARVEST_SLOT_END_OF_DARK
    assert normalize_harvest_slot_preference(HARVEST_SLOT_ANY_TIME) == HARVEST_SLOT_ANY_TIME
    assert normalize_harvest_slot_preference("") == HARVEST_SLOT_ANY_TIME
    assert normalize_harvest_slot_preference("unknown") == HARVEST_SLOT_ANY_TIME
    assert normalize_harvest_slot_preference(None) == HARVEST_SLOT_ANY_TIME

    assert default_harvest_reference_window(GeneticsType.PHOTOPERIOD) == ("flower_day", 56, 70)
    assert default_harvest_reference_window(GeneticsType.AUTOFLOWER) == ("total_day", 65, 85)
    assert default_harvest_reference_window(GeneticsType.PHOTOPERIOD, expected_harvest_day=63) == (
        "flower_day",
        58,
        68,
    )
    assert default_harvest_reference_window(GeneticsType.AUTOFLOWER, expected_harvest_day=75) == (
        "total_day",
        70,
        80,
    )
    # Small positive targets clamp the start day to 1 rather than 0 or negative.
    assert default_harvest_reference_window(GeneticsType.PHOTOPERIOD, expected_harvest_day=3) == (
        "flower_day",
        1,
        8,
    )
    assert default_harvest_reference_window(GeneticsType.AUTOFLOWER, expected_harvest_day=5) == (
        "total_day",
        1,
        10,
    )
    # Non-positive targets fall back to the default genetics reference window.
    assert default_harvest_reference_window(GeneticsType.PHOTOPERIOD, expected_harvest_day=0) == (
        "flower_day",
        56,
        70,
    )
    assert default_harvest_reference_window(GeneticsType.AUTOFLOWER, expected_harvest_day=-7) == (
        "total_day",
        65,
        85,
    )


@pytest.mark.parametrize(
    ("clear_pct", "cloudy_pct", "amber_pct", "expected"),
    [
        # Nominal stages
        (50, 50, 0, "immature"),
        (25, 70, 5, "approaching"),
        (10, 75, 15, "peak_window"),
        (5, 50, 45, "late_amber"),
        # Exact amber > 40 boundary and precedence over clear >= 40
        (10, 50, 40, "peak_window"),
        (10, 49, 41, "late_amber"),
        (45, 10, 45, "late_amber"),
        # Exact clear >= 40 and mature_pct < 60 boundaries
        (40, 60, 0, "immature"),
        (39, 61, 0, "approaching"),
        (30, 50, 9, "immature"),
        (30, 50, 10, "approaching"),
        # Exact peak_window boundary (mature_pct >= 80 and clear <= 20)
        (20, 80, 0, "peak_window"),
        (21, 79, 0, "approaching"),
        (21, 80, 0, "approaching"),
        # Defensive clamping of out-of-range inputs
        (0, 150, 0, "peak_window"),
        (-10, 20, 45, "late_amber"),
    ],
)
def test_classify_trichome_stage_boundaries(
    clear_pct: int,
    cloudy_pct: int,
    amber_pct: int,
    expected: str,
) -> None:
    """Verify every trichome stage classification boundary and input clamping."""
    assert classify_trichome_stage(clear_pct, cloudy_pct, amber_pct) == expected


def test_trichome_trends_basic_paths_and_single_sample_behavior() -> None:
    """Verify empty, single-sample, mature-rate, amber-rate, peak, and flat trend outputs."""
    empty = evaluate_trichome_trend([])
    assert empty.sample_count == 0
    assert empty.latest_clear_pct is None
    assert empty.latest_cloudy_pct is None
    assert empty.latest_amber_pct is None
    assert empty.latest_timestamp_utc is None
    assert empty.latest_run_day is None
    assert empty.stage == "none"
    assert empty.amber_rate_pct_per_day is None
    assert empty.estimated_days_to_target is None

    single = evaluate_trichome_trend([TrichomeSample(_BASE_TS, 50, 60, 40, 0)])
    assert single.sample_count == 1
    assert single.latest_clear_pct == 60
    assert single.latest_cloudy_pct == 40
    assert single.latest_amber_pct == 0
    assert single.latest_timestamp_utc == _BASE_TS
    assert single.latest_run_day == 50
    assert single.stage == "immature"
    assert single.amber_rate_pct_per_day is None
    assert single.estimated_days_to_target is None

    # Single-sample peak_window and late_amber report 0 days remaining without needing a slope.
    peak_one = evaluate_trichome_trend([TrichomeSample(_BASE_TS, 60, 10, 75, 15)])
    assert peak_one.stage == "peak_window"
    assert peak_one.amber_rate_pct_per_day is None
    assert peak_one.estimated_days_to_target == 0

    late_one = evaluate_trichome_trend([TrichomeSample(_BASE_TS, 65, 5, 50, 45)])
    assert late_one.stage == "late_amber"
    assert late_one.amber_rate_pct_per_day is None
    assert late_one.estimated_days_to_target == 0

    # Approaching maturity over 4 days (+20% cloudy+amber -> +5%/day -> 20% left = 4 days).
    approaching = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 50, 60, 40, 0),
            TrichomeSample(_BASE_TS + timedelta(days=4), 54, 40, 55, 5),
        ]
    )
    assert approaching.sample_count == 2
    assert approaching.latest_clear_pct == 40
    assert approaching.latest_cloudy_pct == 55
    assert approaching.latest_amber_pct == 5
    assert approaching.latest_run_day == 54
    assert approaching.stage == "immature"
    assert approaching.amber_rate_pct_per_day == 1.25
    assert approaching.estimated_days_to_target == 4

    # Steady clear % (25%) while cloudy converts to amber (+2%/day toward 15% target -> 4 days).
    amber_climb = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 55, 25, 73, 2),
            TrichomeSample(_BASE_TS + timedelta(days=3), 58, 25, 67, 8),
        ]
    )
    assert amber_climb.stage == "approaching"
    assert amber_climb.amber_rate_pct_per_day == 2.0
    assert amber_climb.estimated_days_to_target == 4

    # Peak and late_amber trends still compute amber velocity while reporting 0 days left.
    peak = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 55, 25, 70, 5),
            TrichomeSample(_BASE_TS + timedelta(days=5), 60, 10, 75, 15),
        ]
    )
    assert peak.stage == "peak_window"
    assert peak.amber_rate_pct_per_day == 2.0
    assert peak.estimated_days_to_target == 0

    late_two = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 60, 10, 65, 25),
            TrichomeSample(_BASE_TS + timedelta(days=4), 64, 5, 50, 45),
        ]
    )
    assert late_two.stage == "late_amber"
    assert late_two.amber_rate_pct_per_day == 5.0
    assert late_two.estimated_days_to_target == 0

    # Flat/regressing samples produce no ETA estimate.
    flat_trend = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 55, 30, 60, 10),
            TrichomeSample(_BASE_TS + timedelta(days=3), 58, 30, 60, 10),
        ]
    )
    assert flat_trend.stage == "approaching"
    assert flat_trend.amber_rate_pct_per_day == 0.0
    assert flat_trend.estimated_days_to_target is None

    # Immature reading with regressing maturity must not emit an amber-only countdown.
    immature_regress = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 40, 45, 55, 0),
            TrichomeSample(_BASE_TS + timedelta(days=3), 43, 50, 47, 3),
        ]
    )
    assert immature_regress.stage == "immature"
    assert immature_regress.amber_rate_pct_per_day == 1.0
    assert immature_regress.estimated_days_to_target is None


def test_trichome_trend_span_window_thresholds_and_caps() -> None:
    """Verify 12h min span, 4-sample sliding window, rate thresholds, and 30-day ETA cap."""
    # Duplicate timestamp and sub-12h span (< 0.5 days) yield no velocity or ETA.
    same_ts = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 55, 45, 55, 0),
            TrichomeSample(_BASE_TS, 55, 35, 60, 5),
        ]
    )
    assert same_ts.sample_count == 2
    assert same_ts.amber_rate_pct_per_day is None
    assert same_ts.estimated_days_to_target is None

    just_under_12h = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 55, 45, 55, 0),
            TrichomeSample(_BASE_TS + timedelta(hours=11, minutes=59), 55, 35, 60, 5),
        ]
    )
    assert just_under_12h.stage == "approaching"
    assert just_under_12h.amber_rate_pct_per_day is None
    assert just_under_12h.estimated_days_to_target is None

    # Exact 12h span (0.5 days): +10% mature in 0.5d = +20%/d -> 15% left = ceil(0.75) = 1 day.
    exact_12h = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 55, 45, 55, 0),
            TrichomeSample(_BASE_TS + timedelta(hours=12), 55, 35, 60, 5),
        ]
    )
    assert exact_12h.stage == "approaching"
    assert exact_12h.amber_rate_pct_per_day == 10.0
    assert exact_12h.estimated_days_to_target == 1

    # Sliding window of the last 4 samples ignores an earlier immature reading at day 0.
    windowed = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 30, 80, 20, 0),
            TrichomeSample(_BASE_TS + timedelta(days=10), 40, 60, 40, 0),
            TrichomeSample(_BASE_TS + timedelta(days=11), 41, 50, 48, 2),
            TrichomeSample(_BASE_TS + timedelta(days=12), 42, 40, 55, 5),
            TrichomeSample(_BASE_TS + timedelta(days=14), 44, 30, 62, 8),
        ]
    )
    assert windowed.sample_count == 5
    # Window spans days 10..14 (4d): +30% mature (10% left -> ceil(40/30)=2d), +8% amber (+2.0/d).
    assert windowed.amber_rate_pct_per_day == 2.0
    assert windowed.estimated_days_to_target == 2

    # Minimum velocity thresholds are strict (> 0.5 mature%/d, > 0.2 amber%/d).
    at_mature_floor = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 40, 50, 50, 0),
            TrichomeSample(_BASE_TS + timedelta(days=10), 50, 45, 55, 0),
        ]
    )
    assert at_mature_floor.estimated_days_to_target is None

    at_amber_floor = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 50, 25, 70, 5),
            TrichomeSample(_BASE_TS + timedelta(days=10), 60, 25, 68, 7),
        ]
    )
    assert at_amber_floor.amber_rate_pct_per_day == 0.2
    assert at_amber_floor.estimated_days_to_target is None

    # Approaching with amber already at/above 15% and steady clear emits no amber countdown.
    amber_already_at_target = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 55, 25, 65, 10),
            TrichomeSample(_BASE_TS + timedelta(days=2), 57, 25, 60, 15),
        ]
    )
    assert amber_already_at_target.stage == "approaching"
    assert amber_already_at_target.amber_rate_pct_per_day == 2.5
    assert amber_already_at_target.estimated_days_to_target is None

    # Slow positive slopes above the floor clamp ETA at 30 days for both mature and amber paths.
    mature_capped = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 30, 70, 30, 0),
            TrichomeSample(_BASE_TS + timedelta(days=10), 40, 64, 36, 0),
        ]
    )
    assert mature_capped.estimated_days_to_target == 30

    amber_capped = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 50, 25, 75, 0),
            TrichomeSample(_BASE_TS + timedelta(days=10), 60, 25, 72, 3),
        ]
    )
    assert amber_capped.amber_rate_pct_per_day == 0.3
    assert amber_capped.estimated_days_to_target == 30


def test_trichome_trend_timestamp_normalization_exact_eta_and_clamping() -> None:
    """Verify mixed timestamps, exact integer-day ETA, non-negative zero rate, and clamping."""
    t0_naive = datetime(2026, 6, 1, 10, 0)
    t1_berlin = datetime(2026, 6, 8, 12, 0, tzinfo=_BERLIN)  # 10:00 UTC (+7 days)

    # Exact 7-day slope: +20% maturity over 7d with 20% remaining must estimate 7 days (not 8).
    exact_mature = evaluate_trichome_trend(
        [
            TrichomeSample(t1_berlin, 57, 40, 55, 5),
            TrichomeSample(t0_naive, 50, 60, 40, 0),
        ]
    )
    assert exact_mature.latest_timestamp_utc == datetime(2026, 6, 8, 10, 0, tzinfo=UTC)
    assert exact_mature.estimated_days_to_target == 7

    # Exact 7-day amber slope: +5% amber over 7d with 5% left to 15% must estimate 7 days (not 8).
    exact_amber = evaluate_trichome_trend(
        [
            TrichomeSample(t0_naive, 55, 25, 70, 5),
            TrichomeSample(t1_berlin, 62, 25, 65, 10),
        ]
    )
    assert exact_amber.stage == "approaching"
    assert exact_amber.estimated_days_to_target == 7

    # Tiny negative amber delta rounding to zero must emit +0.0 (never -0.0).
    tiny_neg = evaluate_trichome_trend(
        [
            TrichomeSample(_BASE_TS, 40, 30, 60, 10),
            TrichomeSample(_BASE_TS + timedelta(days=250), 290, 30, 61, 9),
        ]
    )
    assert tiny_neg.amber_rate_pct_per_day == 0.0
    assert math.copysign(1.0, tiny_neg.amber_rate_pct_per_day) == 1.0

    # Out-of-bounds percentages and non-positive run_day are clamped cleanly.
    clamped = evaluate_trichome_trend([TrichomeSample(_BASE_TS, 0, -10, 120, -5)])
    assert clamped.latest_clear_pct == 0
    assert clamped.latest_cloudy_pct == 100
    assert clamped.latest_amber_pct == 0
    assert clamped.latest_run_day == 1
    assert clamped.stage == "peak_window"


def test_harvest_slot_window_guards_boundaries_and_shifts() -> None:
    """Verify slot-window input guards, exact boundary instants, clamping, and projected shifts."""
    now_utc = datetime(2026, 6, 15, 4, 15, tzinfo=UTC)

    # Disabled when preference is any_time, light is locked off, or hours/window are invalid.
    _assert_unavailable_slot(
        evaluate_harvest_slot_window(
            preference=HARVEST_SLOT_ANY_TIME,
            now_utc=now_utc,
            local_dt=now_utc,
            lights_on_time=time(6, 0),
            hours_on=12.0,
        ),
        HARVEST_SLOT_ANY_TIME,
    )
    _assert_unavailable_slot(
        evaluate_harvest_slot_window(
            preference=HARVEST_SLOT_END_OF_DARK,
            now_utc=now_utc,
            local_dt=now_utc,
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=True,
        ),
        HARVEST_SLOT_END_OF_DARK,
    )
    for bad_hours in (0.0, -4.0, 24.0, 25.0, float("nan"), float("inf"), float("-inf")):
        _assert_unavailable_slot(
            evaluate_harvest_slot_window(
                preference=HARVEST_SLOT_END_OF_DARK,
                now_utc=now_utc,
                local_dt=now_utc,
                lights_on_time=time(6, 0),
                hours_on=bad_hours,
            ),
            HARVEST_SLOT_END_OF_DARK,
        )
    for bad_window in (0, -30):
        _assert_unavailable_slot(
            evaluate_harvest_slot_window(
                preference=HARVEST_SLOT_END_OF_DARK,
                now_utc=now_utc,
                local_dt=now_utc,
                lights_on_time=time(6, 0),
                hours_on=12.0,
                window_minutes=bad_window,
            ),
            HARVEST_SLOT_END_OF_DARK,
        )

    # Dark before slot opens (22:00 UTC, dark 18:00..06:00, slot 04:00..06:00).
    early_dark = datetime(2026, 6, 15, 22, 0, tzinfo=UTC)
    before_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=early_dark,
        local_dt=early_dark,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert before_slot.is_available is True
    assert before_slot.is_open_now is False
    assert before_slot.window_start_utc == datetime(2026, 6, 16, 4, 0, tzinfo=UTC)
    assert before_slot.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=UTC)
    assert before_slot.minutes_until_open == 360.0
    assert before_slot.minutes_until_close == 480.0

    # Exact slot_start is open with 0.0 minutes until open and full 120.0 minutes until close.
    exact_start = datetime(2026, 6, 16, 4, 0, tzinfo=UTC)
    at_start = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=exact_start,
        local_dt=exact_start,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert at_start.is_available is True
    assert at_start.is_open_now is True
    assert at_start.minutes_until_open == 0.0
    assert at_start.minutes_until_close == 120.0

    # Exact lights_on_time starts the new lit cycle and schedules tomorrow's slot.
    exact_lights_on = datetime(2026, 6, 16, 6, 0, tzinfo=UTC)
    at_lights_on = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=exact_lights_on,
        local_dt=exact_lights_on,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert at_lights_on.is_available is True
    assert at_lights_on.is_open_now is False
    assert at_lights_on.window_start_utc == datetime(2026, 6, 17, 4, 0, tzinfo=UTC)
    assert at_lights_on.window_end_utc == datetime(2026, 6, 17, 6, 0, tzinfo=UTC)

    # Custom window_minutes and short dark period clamping (hours_on=23 -> 60m dark < 120m default).
    custom_win = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        window_minutes=60,
    )
    assert custom_win.is_open_now is False
    assert custom_win.window_start_utc == datetime(2026, 6, 15, 5, 0, tzinfo=UTC)
    assert custom_win.window_end_utc == datetime(2026, 6, 15, 6, 0, tzinfo=UTC)
    assert custom_win.minutes_until_open == 45.0

    short_dark_normal = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=datetime(2026, 6, 15, 10, 0, tzinfo=UTC),
        local_dt=datetime(2026, 6, 15, 10, 0),  # Naive local_dt falls back cleanly to UTC now_utc.
        lights_on_time=time(6, 0),
        hours_on=23.0,
    )
    assert short_dark_normal.is_available is True
    assert short_dark_normal.window_start_utc == datetime(2026, 6, 16, 5, 0, tzinfo=UTC)
    assert short_dark_normal.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=UTC)

    # Projected next_lights_on_utc shifts slot during dark (later & earlier, including non-UTC).
    shifted_later = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        next_lights_on_utc=datetime(2026, 6, 15, 8, 30, tzinfo=_BERLIN),  # 06:30 UTC
    )
    assert shifted_later.is_available is True
    assert shifted_later.is_open_now is False
    assert shifted_later.window_start_utc == datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    assert shifted_later.window_end_utc == datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    assert shifted_later.minutes_until_open == 15.0

    shifted_earlier = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        next_lights_on_utc=datetime(2026, 6, 15, 5, 30, tzinfo=UTC),
    )
    assert shifted_earlier.is_open_now is True
    assert shifted_earlier.window_start_utc == datetime(2026, 6, 15, 3, 30, tzinfo=UTC)
    assert shifted_earlier.window_end_utc == datetime(2026, 6, 15, 5, 30, tzinfo=UTC)
    assert shifted_earlier.minutes_until_close == 75.0

    # Stale/past projected transitions and daytime lights-off transitions are ignored safely.
    past_projected = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        next_lights_on_utc=datetime(2026, 6, 15, 4, 0, tzinfo=UTC),
    )
    assert past_projected.window_end_utc == datetime(2026, 6, 15, 6, 0, tzinfo=UTC)

    daytime_utc = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    day_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=daytime_utc,
        local_dt=daytime_utc,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        next_lights_on_utc=datetime(2026, 6, 15, 18, 0, tzinfo=UTC),
    )
    assert day_slot.window_start_utc == datetime(2026, 6, 16, 4, 0, tzinfo=UTC)
    assert day_slot.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=UTC)


def test_harvest_slot_window_dst_transitions() -> None:
    """Verify DST-safe end-of-dark harvest slot on normal, spring-forward (23h), and fall-back (25h) days."""
    # Normal day: 06:00 lights-on (12/12) -> slot is 04:00..06:00 local.
    # At 10:00 CEST (lights on), next slot is tomorrow 04:00..06:00 CEST.
    day_local = datetime(2026, 6, 15, 10, 0, tzinfo=_BERLIN)
    upcoming = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=day_local.astimezone(UTC),
        local_dt=day_local,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert upcoming.is_available is True
    assert upcoming.is_open_now is False
    assert upcoming.window_start_utc == datetime(2026, 6, 16, 4, 0, tzinfo=_BERLIN).astimezone(UTC)
    assert upcoming.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=_BERLIN).astimezone(UTC)
    assert upcoming.minutes_until_open == 1080.0
    assert upcoming.minutes_until_close == 1200.0

    # Spring-forward night (2026-03-29 Europe/Berlin: clocks jump 02:00 CET -> 03:00 CEST).
    # Lights on at 06:00 CEST (04:00 UTC) -> 2h slot before lights-on is 04:00..06:00 CEST.
    spring_open = datetime(2026, 3, 29, 4, 30, tzinfo=_BERLIN)
    spring_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=spring_open.astimezone(UTC),
        local_dt=spring_open,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert spring_slot.is_available is True
    assert spring_slot.is_open_now is True
    assert spring_slot.window_start_utc == datetime(2026, 3, 29, 2, 0, tzinfo=UTC)
    assert spring_slot.window_end_utc == datetime(2026, 3, 29, 4, 0, tzinfo=UTC)
    assert spring_slot.minutes_until_open == 0.0
    assert spring_slot.minutes_until_close == 90.0

    # Spring-forward gap when lights_on_time (02:30) does not exist on 2026-03-29:
    # PEP-495 fold=0 resolves 02:30 CET -> 01:30 UTC (03:30 CEST), so the 2h slot is 23:30..01:30 UTC.
    gap_dark = datetime(2026, 3, 29, 0, 30, tzinfo=_BERLIN)  # 23:30 UTC (exact slot start)
    gap_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=gap_dark.astimezone(UTC),
        local_dt=gap_dark,
        lights_on_time=time(2, 30),
        hours_on=12.0,
    )
    assert gap_slot.is_available is True
    assert gap_slot.is_open_now is True
    assert gap_slot.window_start_utc == datetime(2026, 3, 28, 23, 30, tzinfo=UTC)
    assert gap_slot.window_end_utc == datetime(2026, 3, 29, 1, 30, tzinfo=UTC)
    assert gap_slot.minutes_until_open == 0.0
    assert gap_slot.minutes_until_close == 120.0

    # 23h spring-forward day with 23.5h photoperiod (off_utc >= next_on_utc) falls forward cleanly.
    spring_23h = datetime(2026, 3, 28, 12, 0, tzinfo=_BERLIN)
    short_dark = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=spring_23h.astimezone(UTC),
        local_dt=spring_23h,
        lights_on_time=time(6, 0),
        hours_on=23.5,
    )
    assert short_dark.is_available is True
    assert short_dark.is_open_now is False
    assert short_dark.window_start_utc == datetime(2026, 3, 30, 5, 30, tzinfo=_BERLIN).astimezone(
        UTC
    )
    assert short_dark.window_end_utc == datetime(2026, 3, 30, 6, 0, tzinfo=_BERLIN).astimezone(UTC)

    # Fall-back night (2026-10-25 Europe/Berlin: clocks repeat 02:00..03:00).
    # Lights on at 06:00 CET (05:00 UTC) -> 2h slot is 04:00..06:00 CET (03:00..05:00 UTC).
    fall_open = datetime(2026, 10, 25, 4, 15, tzinfo=_BERLIN)
    fall_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=fall_open.astimezone(UTC),
        local_dt=fall_open,
        lights_on_time=time(6, 0),
        hours_on=12.0,
    )
    assert fall_slot.is_available is True
    assert fall_slot.is_open_now is True
    assert fall_slot.window_start_utc == datetime(2026, 10, 25, 3, 0, tzinfo=UTC)
    assert fall_slot.window_end_utc == datetime(2026, 10, 25, 5, 0, tzinfo=UTC)
    assert fall_slot.minutes_until_open == 0.0
    assert fall_slot.minutes_until_close == 105.0


def test_harvest_slot_dst_edge_cases_and_subsecond_guards() -> None:
    """Verify pre-midnight DST gaps, fold normalization, huge window_minutes, and sub-second dark."""
    nuuk = ZoneInfo("America/Nuuk")

    # Pre-midnight DST spring-forward gap (America/Nuuk 2026-03-28 22:59 -> 2026-03-29 00:00).
    # At 2026-03-29 01:00 (-01:00) with lights_on=23:30 and 23.5h on, current cycle is 23h.
    nuuk_local = datetime(2026, 3, 29, 1, 0, tzinfo=nuuk)
    nuuk_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=nuuk_local.astimezone(UTC),
        local_dt=nuuk_local,
        lights_on_time=time(23, 30),
        hours_on=23.5,
    )
    assert nuuk_slot.is_available is True
    assert nuuk_slot.window_start_utc == datetime(2026, 3, 30, 23, 0, tzinfo=nuuk).astimezone(UTC)
    assert nuuk_slot.window_end_utc == datetime(2026, 3, 30, 23, 30, tzinfo=nuuk).astimezone(UTC)

    # Fall-back repeated hour (2026-10-25 02:15 CEST fold=0 vs CET fold=1) with lights_on=03:30.
    fold0 = datetime(2026, 10, 25, 2, 15, fold=0, tzinfo=_BERLIN)
    fold1 = datetime(2026, 10, 25, 2, 15, fold=1, tzinfo=_BERLIN)
    slot_fold0 = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=fold0.astimezone(UTC),
        local_dt=fold0,
        lights_on_time=time(3, 30),
        hours_on=12.0,
    )
    slot_fold1 = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=fold1.astimezone(UTC),
        local_dt=fold1,
        lights_on_time=time(3, 30),
        hours_on=12.0,
    )
    assert slot_fold0.is_open_now is False
    assert slot_fold0.minutes_until_open == 15.0
    assert slot_fold1.is_open_now is True
    assert slot_fold1.minutes_until_close == 75.0

    # Spring-forward followed by fall-back with fold=1 on lights_on_time must normalize to fold=0.
    class _SpringThenFallTz(tzinfo):
        def utcoffset(self, dt: datetime | None) -> timedelta:
            if dt is None or dt.date() <= date(2026, 6, 14):
                return timedelta(0)
            if dt.date() == date(2026, 6, 15):
                return timedelta(hours=1)
            return timedelta(0) if dt.fold else timedelta(hours=1)

        def dst(self, dt: datetime | None) -> timedelta:
            return timedelta(0)

        def tzname(self, dt: datetime | None) -> str:
            return "SF"

    sf_local = datetime(2026, 6, 14, 12, 0, tzinfo=_SpringThenFallTz())
    sf_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=sf_local.astimezone(UTC),
        local_dt=sf_local,
        lights_on_time=time(2, 30, fold=1),
        hours_on=23.5,
    )
    assert sf_slot.is_available is True
    assert sf_slot.window_start_utc == datetime(2026, 6, 16, 1, 0, tzinfo=UTC)
    assert sf_slot.window_end_utc == datetime(2026, 6, 16, 1, 30, tzinfo=UTC)

    # Back-to-back 23h days with hours_on=23.5 leave no dark interval -> unavailable slot.
    class _ConsecutiveSpringTz(tzinfo):
        def utcoffset(self, dt: datetime | None) -> timedelta:
            if dt is None or dt.date() <= date(2026, 6, 14):
                return timedelta(0)
            if dt.date() == date(2026, 6, 15):
                return timedelta(hours=1)
            return timedelta(hours=2)

        def dst(self, dt: datetime | None) -> timedelta:
            return timedelta(0)

        def tzname(self, dt: datetime | None) -> str:
            return "CS"

    cs_local = datetime(2026, 6, 14, 12, 0, tzinfo=_ConsecutiveSpringTz())
    _assert_unavailable_slot(
        evaluate_harvest_slot_window(
            preference=HARVEST_SLOT_END_OF_DARK,
            now_utc=cs_local.astimezone(UTC),
            local_dt=cs_local,
            lights_on_time=time(6, 0),
            hours_on=23.5,
        ),
        HARVEST_SLOT_END_OF_DARK,
    )

    # Huge window_minutes clamps cleanly to dark_duration without OverflowError.
    naive_now = datetime(2026, 6, 15, 10, 0)
    huge_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=naive_now,
        local_dt=None,
        lights_on_time=time(6, 0),
        hours_on=12.0,
        window_minutes=10**12,
    )
    assert huge_slot.is_available is True
    assert huge_slot.window_start_utc == datetime(2026, 6, 15, 18, 0, tzinfo=UTC)
    assert huge_slot.window_end_utc == datetime(2026, 6, 16, 6, 0, tzinfo=UTC)

    # Fractional-second dark period ceils slot_start into dark; sub-second dark is unavailable.
    now_utc = datetime(2026, 6, 15, 10, 0, tzinfo=UTC)
    frac_slot = evaluate_harvest_slot_window(
        preference=HARVEST_SLOT_END_OF_DARK,
        now_utc=now_utc,
        local_dt=now_utc,
        lights_on_time=time(6, 0),
        hours_on=23.999,
    )
    assert frac_slot.is_available is True
    assert frac_slot.window_start_utc == datetime(2026, 6, 16, 5, 59, 57, tzinfo=UTC)
    assert frac_slot.window_end_utc == datetime(2026, 6, 16, 6, 0, 0, tzinfo=UTC)

    _assert_unavailable_slot(
        evaluate_harvest_slot_window(
            preference=HARVEST_SLOT_END_OF_DARK,
            now_utc=now_utc,
            local_dt=now_utc,
            lights_on_time=time(6, 0),
            hours_on=23.9999,
        ),
        HARVEST_SLOT_END_OF_DARK,
    )


@pytest.mark.parametrize(
    ("has_lung_room", "temp_c", "rh_pct", "expected_status", "expected_t", "expected_rh"),
    [
        # No lung room ignores sensor values
        (False, 19.0, 58.0, "no_lung_room", None, None),
        # Missing one or both sensors (when present sensor is in-range)
        (True, None, None, "unavailable", None, None),
        (True, 19.0, None, "unavailable", 19.0, None),
        (True, None, 58.0, "unavailable", None, 58.0),
        # Exact inclusive 60/60 ready box and 1-decimal rounding
        (True, 16.0, 50.0, "ready", 16.0, 50.0),
        (True, 19.0, 58.0, "ready", 19.0, 58.0),
        (True, 20.5, 62.0, "ready", 20.5, 62.0),
        (True, 20.54, 62.04, "ready", 20.5, 62.0),
        # Single-axis out-of-band thresholds
        (True, 15.9, 55.0, "cold", 15.9, 55.0),
        (True, 20.6, 55.0, "warm", 20.6, 55.0),
        (True, 18.0, 49.9, "dry", 18.0, 49.9),
        (True, 18.0, 62.1, "humid", 18.0, 62.1),
        # Hazard priority order: humid > warm > dry > cold
        (True, 25.0, 68.0, "humid", 25.0, 68.0),
        (True, 12.0, 68.0, "humid", 12.0, 68.0),
        (True, 25.0, 40.0, "warm", 25.0, 40.0),
        (True, 12.0, 40.0, "dry", 12.0, 40.0),
        # Single-sensor hazard still warns while the companion sensor is missing
        (True, None, 68.0, "humid", None, 68.0),
        (True, None, 40.0, "dry", None, 40.0),
        (True, 24.0, None, "warm", 24.0, None),
        (True, 12.0, None, "cold", 12.0, None),
        # Plausibility bounds are inclusive (-40..70 C, 1..100% RH)
        (True, -40.0, 55.0, "cold", -40.0, 55.0),
        (True, 70.0, 55.0, "warm", 70.0, 55.0),
        (True, 18.0, 1.0, "dry", 18.0, 1.0),
        (True, 18.0, 100.0, "humid", 18.0, 100.0),
    ],
)
def test_drying_readiness_classifications_boundaries_and_priority(
    has_lung_room: bool,
    temp_c: float | None,
    rh_pct: float | None,
    expected_status: str,
    expected_t: float | None,
    expected_rh: float | None,
) -> None:
    """Verify drying readiness classifications, inclusive thresholds, and hazard priority."""
    res = evaluate_drying_readiness(
        has_lung_room=has_lung_room,
        room_temp_c=temp_c,
        room_rh_pct=rh_pct,
    )
    assert res.status == expected_status
    assert res.temp_c == expected_t
    assert res.rh_pct == expected_rh


def test_drying_readiness_rejects_non_finite_and_implausible_sensors() -> None:
    """Out-of-range, non-finite, or zero-RH sensor faults must never fabricate readiness states."""
    for bad_rh in (float("nan"), float("inf"), float("-inf"), -5.0, 0.0, 0.9, 100.1, 120.0):
        res = evaluate_drying_readiness(has_lung_room=True, room_temp_c=19.0, room_rh_pct=bad_rh)
        assert res.status == "unavailable"
        assert res.temp_c == 19.0
        assert res.rh_pct is None

    for bad_temp in (float("nan"), float("inf"), float("-inf"), -50.0, -40.1, 70.1, 90.0):
        res = evaluate_drying_readiness(has_lung_room=True, room_temp_c=bad_temp, room_rh_pct=58.0)
        assert res.status == "unavailable"
        assert res.temp_c is None
        assert res.rh_pct == 58.0

    # Valid hazard on one sensor still warns even when the other sensor reports a fault value.
    warm_only = evaluate_drying_readiness(has_lung_room=True, room_temp_c=24.0, room_rh_pct=-5.0)
    assert warm_only.status == "warm"
    assert warm_only.temp_c == 24.0
    assert warm_only.rh_pct is None

    # Negative-zero temperature rounds to +0.0.
    cold_zero = evaluate_drying_readiness(has_lung_room=True, room_temp_c=-0.04, room_rh_pct=58.0)
    assert cold_zero.status == "cold"
    assert cold_zero.temp_c == 0.0
    assert math.copysign(1.0, cold_zero.temp_c) == 1.0


def test_full_harvest_evaluation_genetics_relevance_and_eligibility() -> None:
    """Verify full harvest evaluation across genetics, window boundaries, phases, and shifts."""
    peak_sample = TrichomeSample(_EVAL_NOW_UTC - timedelta(hours=2), 90, 10, 75, 15)
    ev = _eval_harvest(
        flower_day=62,
        expected_harvest_day=64,
        harvest_ready_marked=True,
        trichome_samples=(peak_sample,),
        has_lung_room=True,
        lung_room_temp_c=19.2,
        lung_room_rh_pct=57.0,
    )
    assert ev.is_relevant is True
    assert ev.reference_basis == "flower_day"
    assert ev.current_day == 62
    assert ev.window_start_day == 59
    assert ev.window_end_day == 69
    assert ev.expected_harvest_day == 64
    assert ev.window_status == "in_window"
    assert ev.progress_pct == 96.9
    assert ev.trichome_trend.stage == "peak_window"
    assert ev.slot_window.is_open_now is True
    assert ev.drying_readiness.status == "ready"
    assert ev.harvest_ready_marked is True
    assert ev.slot_trigger_eligible is True

    # Autoflower uses total_day (run_day, ignoring flower_day) and clamps non-positive day to 1.
    auto_ev = _eval_harvest(
        genetics=GeneticsType.AUTOFLOWER,
        run_day=70,
        flower_day=35,
        expected_harvest_day=None,
        harvest_slot_preference=HARVEST_SLOT_ANY_TIME,
    )
    assert auto_ev.reference_basis == "total_day"
    assert auto_ev.current_day == 70
    assert auto_ev.window_start_day == 65
    assert auto_ev.window_end_day == 85
    assert auto_ev.window_status == "in_window"
    assert auto_ev.progress_pct == round((70 / 85) * 100.0, 1)

    auto_zero = _eval_harvest(genetics=GeneticsType.AUTOFLOWER, run_day=0, flower_day=0)
    assert auto_zero.current_day == 1
    assert auto_zero.window_status == "early"

    # Window status exact boundaries around default photoperiod window (56..70) and <=0 override.
    assert _eval_harvest(flower_day=55).window_status == "early"
    assert _eval_harvest(flower_day=56).window_status == "in_window"
    assert _eval_harvest(flower_day=70).window_status == "in_window"
    past_ev = _eval_harvest(flower_day=71, harvest_slot_preference=HARVEST_SLOT_ANY_TIME)
    assert past_ev.is_relevant is True
    assert past_ev.window_status == "past_window"
    assert past_ev.progress_pct == 100.0
    assert past_ev.slot_trigger_eligible is False

    ev_zero = _eval_harvest(
        active_phase=GrowthPhase.EARLY_FLOWER,
        run_day=30,
        flower_day=1,
        expected_harvest_day=0,
    )
    assert ev_zero.is_relevant is True
    assert ev_zero.expected_harvest_day is None
    assert ev_zero.window_status == "early"
    assert ev_zero.progress_pct == round((1 / 70) * 100.0, 1)
    assert ev_zero.slot_trigger_eligible is False

    # Phase relevance matrix: veg without data is irrelevant; veg with flag/samples is relevant
    # but never slot-trigger eligible; post-harvest Drying/Curing are always hidden.
    veg_idle = _eval_harvest(
        active_phase=GrowthPhase.EARLY_VEG,
        run_day=18,
        flower_day=0,
        harvest_slot_preference=HARVEST_SLOT_ANY_TIME,
        hours_on=18.0,
    )
    assert veg_idle.is_relevant is False
    assert veg_idle.current_day == 1
    assert veg_idle.window_status == "early"
    assert veg_idle.slot_trigger_eligible is False

    veg_marked = _eval_harvest(
        active_phase=GrowthPhase.LATE_VEG,
        harvest_ready_marked=True,
    )
    assert veg_marked.is_relevant is True
    assert veg_marked.slot_trigger_eligible is False

    veg_sampled = _eval_harvest(
        active_phase=GrowthPhase.EARLY_VEG,
        trichome_samples=(peak_sample,),
    )
    assert veg_sampled.is_relevant is True
    assert veg_sampled.slot_trigger_eligible is False

    for post_phase in (GrowthPhase.DRYING, GrowthPhase.CURING):
        post_ev = _eval_harvest(
            active_phase=post_phase,
            harvest_ready_marked=True,
            trichome_samples=(peak_sample,),
        )
        assert post_ev.is_relevant is False
        assert post_ev.slot_trigger_eligible is False

    # Projected next_light_transition_utc delays slot start (04:00 -> 04:30) and eligibility.
    shifted_before = _eval_harvest(
        now_utc=datetime(2026, 6, 15, 4, 15, tzinfo=UTC),
        harvest_ready_marked=True,
        next_light_transition_utc=datetime(2026, 6, 15, 6, 30, tzinfo=UTC),
    )
    assert shifted_before.slot_window.is_open_now is False
    assert shifted_before.slot_trigger_eligible is False

    shifted_open = _eval_harvest(
        now_utc=datetime(2026, 6, 15, 4, 30, tzinfo=UTC),
        harvest_ready_marked=True,
        next_light_transition_utc=datetime(2026, 6, 15, 6, 30, tzinfo=UTC),
    )
    assert shifted_open.slot_window.is_open_now is True
    assert shifted_open.slot_trigger_eligible is True


def test_persistence_v22_to_v23_roundtrip_and_hashability() -> None:
    """Verify backward-compatible v22 load, v23 round-trip, invalid reading fallback, and hashing."""
    assert STORAGE_MINOR_VERSION >= 3

    v22_raw = {
        "active_phase": "late_flower",
        "operating_mode": "autopilot",
        "current_run_metadata": {"run_name": "Legacy v22"},
        "current_run_journal": [
            {
                "entry_id": "j1",
                "timestamp_utc": "2026-06-15T10:00:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "note",
                "text": "Pre-v23 entry",
            },
            {
                "entry_id": "j_bad_tri",
                "timestamp_utc": "2026-06-15T11:00:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "trichome_check",
                "text": "Bad sum",
                "trichome_reading": {"clear_pct": 50, "cloudy_pct": 60, "amber_pct": 10},
            },
            {
                "entry_id": "j_bad_type",
                "timestamp_utc": "2026-06-15T11:05:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "trichome_check",
                "text": "Bad type",
                "trichome_reading": {"clear_pct": True, "cloudy_pct": 50, "amber_pct": 50},
            },
            {
                "entry_id": "j_bad_neg",
                "timestamp_utc": "2026-06-15T11:10:00+00:00",
                "run_day": 80,
                "phase": "late_flower",
                "phase_day": 14,
                "category": "trichome_check",
                "text": "Negative",
                "trichome_reading": {"clear_pct": -10, "cloudy_pct": 60, "amber_pct": 50},
            },
        ],
    }
    loaded_v22 = StoredGrowboxState.from_dict(v22_raw)
    assert loaded_v22.current_run_metadata.expected_harvest_day is None
    assert loaded_v22.current_run_metadata.harvest_slot_preference == HARVEST_SLOT_ANY_TIME
    assert loaded_v22.harvest_ready_marked is False
    assert all(item.trichome_reading is None for item in loaded_v22.current_run_journal)

    ts = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    tri_entry = RunJournalEntry(
        entry_id="tri-1",
        timestamp_utc=ts,
        run_day=82,
        phase="late_flower",
        phase_day=16,
        tags=(JOURNAL_TAG_TRICHOME_CHECK,),
        content="Mostly milky",
        trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=75, amber_pct=15),
    )
    archived = LastRunSummary(
        finished_at=ts,
        total_days=90,
        flower_days=63,
        total_energy_kwh=120.5,
        metadata=RunMetadata(
            expected_harvest_day=63,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        ),
        journal=(tri_entry,),
    )
    # Must remain hashable for lru_cache in persistence/codec.py.
    assert isinstance(hash(archived), int)

    state = StoredGrowboxState(
        active_phase=GrowthPhase.LATE_FLOWER,
        current_run_metadata=RunMetadata(
            run_name="Harvest Run",
            expected_harvest_day=65,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
        ),
        harvest_ready_marked=True,
        harvest_slot_fired_at=ts,
        harvest_slot_active_window_end=ts + timedelta(hours=2),
        current_run_journal=[tri_entry],
        run_history=[archived],
    )
    serialized = state.to_dict()
    # Mutating returned nested trichome dict must not poison cached archived summary dict.
    serialized["run_history"][0]["journal"][0]["trichome_reading"]["amber_pct"] = 99
    serialized_again = state.to_dict()
    assert serialized_again["run_history"][0]["journal"][0]["trichome_reading"]["amber_pct"] == 15

    roundtrip = StoredGrowboxState.from_dict(serialized_again)
    assert roundtrip.current_run_metadata.expected_harvest_day == 65
    assert roundtrip.current_run_metadata.harvest_slot_preference == HARVEST_SLOT_END_OF_DARK
    assert roundtrip.harvest_ready_marked is True
    assert roundtrip.harvest_slot_fired_at == ts
    assert roundtrip.harvest_slot_active_window_end == ts + timedelta(hours=2)
    assert roundtrip.current_run_journal[0].trichome_reading == TrichomeReading(10, 75, 15)
    assert roundtrip.run_history[0].metadata.expected_harvest_day == 63
    assert roundtrip.run_history[0].metadata.harvest_slot_preference == HARVEST_SLOT_END_OF_DARK


async def _setup_harvest_tent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    *,
    tmp_path: Path | None = None,
    monkeypatch: pytest.MonkeyPatch | None = None,
    name: str = "Harvest Tent",
    unique_id: str = "harvest_tent_1",
    phase_day: int = 60,
    initial_time: datetime = datetime(2026, 6, 15, 10, 0, tzinfo=UTC),
    light_state: str = STATE_ON,
    temp_c: str = "23.0",
    rh_pct: str = "46.0",
    include_lung_room: bool = True,
) -> tuple[MockConfigEntry, str | None, str]:
    """Set up a deterministic late-flower harvest tent in UTC at ``initial_time``."""
    if tmp_path is not None and monkeypatch is not None:
        monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(initial_time)

    hass.states.async_set("sensor.hr_temp", temp_c)
    hass.states.async_set("sensor.hr_rh", rh_pct)
    hass.states.async_set(
        "light.hr_lamp",
        light_state,
        {"brightness": 255} if light_state == STATE_ON else {},
    )
    subentries_data: list[dict[str, object]] | None = None
    if include_lung_room:
        hass.states.async_set("sensor.hr_room_temp", "19.0")
        hass.states.async_set("sensor.hr_room_rh", "57.0")
        subentries_data = [
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Cool Room",
                "unique_id": "cool_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Cool Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.hr_room_temp"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.hr_room_rh"],
                    }
                ),
            }
        ]

    entry = make_growbox_entry(
        name=name,
        unique_id=unique_id,
        temp_sensors=("sensor.hr_temp",),
        humidity_sensors=("sensor.hr_rh",),
        grow_light="light.hr_lamp",
        genetics_type="photoperiod",
        initial_phase="late_flower",
        phase_day=phase_day,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
        options={},
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    slot_uid = entity_unique_id(entry.entry_id, "harvest_slot_open")
    slot_entity_id = ent_reg.async_get_entity_id("binary_sensor", DOMAIN, slot_uid)
    return entry, slot_entity_id, status_entity_id(hass, entry.entry_id)


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_harvest_services_one_shot_trigger_and_widgets(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """End-to-end test for trichome checks, metadata, one-shot harvest_slot_open, and widgets."""
    assert any(spec.key == "harvest_slot_open" for spec in AUTOMATION_SPECS)
    entry, slot_entry, status_eid = await _setup_harvest_tent(
        hass, freezer, tmp_path=tmp_path, monkeypatch=monkeypatch
    )
    assert slot_entry is not None
    coord = entry.runtime_data.coordinator

    # 1. Invalid trichome splits (sum != 100, partial fields, out of range) rejected cleanly.
    for bad_payload in (
        {"trichome_clear_pct": 20, "trichome_cloudy_pct": 70, "trichome_amber_pct": 20},
        {"trichome_clear_pct": 20, "trichome_cloudy_pct": 80},
    ):
        with pytest.raises(ServiceValidationError):
            await hass.services.async_call(
                DOMAIN,
                SERVICE_ADD_JOURNAL_ENTRY,
                {
                    "entity_id": status_eid,
                    "tags": [JOURNAL_TAG_TRICHOME_CHECK],
                    "text": "Invalid split",
                    **bad_payload,
                },
                blocking=True,
                return_response=True,
            )
    with pytest.raises(ServiceValidationError):
        await coord.async_add_journal_entry(
            text="Negative split",
            tags=(JOURNAL_TAG_TRICHOME_CHECK,),
            trichome_clear_pct=-5,
            trichome_cloudy_pct=95,
            trichome_amber_pct=10,
        )

    # Before any trichome check is logged, run_overview exposes harvest_readiness with latest_trichomes=None.
    initial_run_widget = build_run_overview_response(hass, growbox="Harvest Tent", language="en")
    assert initial_run_widget["harvest_readiness"] is not None
    assert initial_run_widget["harvest_readiness"]["latest_trichomes"] is None

    # 2. Log valid structured trichome check + update it.
    add_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "tags": [JOURNAL_TAG_TRICHOME_CHECK],
            "text": "Upper bracts mostly cloudy",
            "trichome_clear_pct": 15,
            "trichome_cloudy_pct": 75,
            "trichome_amber_pct": 10,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(add_resp, dict)
    added_entry = add_resp["entry"]
    assert isinstance(added_entry, dict)
    entry_id = added_entry["entry_id"]
    assert added_entry["trichome_reading"] == {
        "clear_pct": 15,
        "cloudy_pct": 75,
        "amber_pct": 10,
    }

    upd_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "entry_id": entry_id,
            "trichome_clear_pct": 10,
            "trichome_cloudy_pct": 75,
            "trichome_amber_pct": 15,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(upd_resp, dict)
    updated_entry = upd_resp["entry"]
    assert isinstance(updated_entry, dict)
    assert updated_entry["trichome_reading"] == {
        "clear_pct": 10,
        "cloudy_pct": 75,
        "amber_pct": 15,
    }

    # 3. Update run metadata with expected_harvest_day, end_of_dark_period & harvest_ready_marked.
    meta_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": status_eid,
            "expected_harvest_day": 63,
            "harvest_slot_preference": HARVEST_SLOT_END_OF_DARK,
            "harvest_ready_marked": True,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(meta_resp, dict)
    meta_run = meta_resp["run"]
    assert isinstance(meta_run, dict)
    assert meta_run["expected_harvest_day"] == 63
    assert meta_run["harvest_slot_preference"] == HARVEST_SLOT_END_OF_DARK
    assert meta_run["harvest_ready_marked"] is True

    # Daytime: slot is not open yet -> binary sensor OFF.
    slot_state = hass.states.get(slot_entry)
    assert slot_state is not None and slot_state.state == STATE_OFF

    # 4. Advance into the 2h end-of-dark slot (04:30 UTC on 2026-06-16, lights-on at 06:00 UTC).
    freezer.move_to(datetime(2026, 6, 16, 4, 30, tzinfo=UTC))
    hass.states.async_set("light.hr_lamp", STATE_OFF)
    hass.states.async_set("sensor.hr_temp", "20.5")
    hass.states.async_set("sensor.hr_rh", "50.0")
    hass.states.async_set("sensor.hr_room_temp", "19.0")
    hass.states.async_set("sensor.hr_room_rh", "57.0")
    await coord.async_refresh()
    await hass.async_block_till_done()

    slot_state_open = hass.states.get(slot_entry)
    assert slot_state_open is not None and slot_state_open.state == STATE_ON
    assert coord.stored_state.harvest_slot_fired_at is not None
    assert coord.stored_state.harvest_slot_active_window_end == datetime(
        2026, 6, 16, 6, 0, tzinfo=UTC
    )
    # Invariant #4: grow light remains strictly OFF and phase never auto-switches.
    assert coord.stored_state.active_phase is GrowthPhase.LATE_FLOWER
    assert coord.data.result.is_lights_on is False

    # Check Run & Journal widgets expose harvest_readiness and trichome_reading.
    run_widget = build_run_overview_response(hass, growbox="Harvest Tent", language="en")
    assert run_widget["found"] is True
    hr = run_widget["harvest_readiness"]
    assert hr is not None
    assert hr["expected_harvest_day"] == 63
    assert hr["window_status"] == "in_window"
    assert hr["slot_open_now"] is True
    assert hr["drying_readiness_status"] == "ready"
    assert hr["latest_trichomes"] is not None
    assert hr["latest_trichomes"]["clear_pct"] == 10
    assert hr["latest_trichomes"]["cloudy_pct"] == 75
    assert hr["latest_trichomes"]["amber_pct"] == 15

    journal_widget = build_journal_response(hass, growbox="Harvest Tent", language="en")
    assert journal_widget["found"] is True
    assert journal_widget["selected_run"]["expected_harvest_day"] == 63
    tri_items = [
        item
        for item in journal_widget["timeline"]
        if JOURNAL_TAG_TRICHOME_CHECK in item.get("tags", [])
    ]
    assert len(tri_items) == 1
    assert tri_items[0]["trichome_reading"] == {"clear_pct": 10, "cloudy_pct": 75, "amber_pct": 15}
    assert tri_items[0]["primary_icon"] == "mdi:magnify"

    # 5. After slot closes (06:05 UTC), binary sensor turns OFF while one-shot latch persists.
    freezer.move_to(datetime(2026, 6, 16, 6, 5, tzinfo=UTC))
    await coord.async_refresh()
    await hass.async_block_till_done()
    slot_closed = hass.states.get(slot_entry)
    assert slot_closed is not None and slot_closed.state == STATE_OFF
    assert coord.stored_state.harvest_slot_fired_at is not None

    # 6. Next morning's slot (2026-06-17 04:30 UTC): stays OFF (one-shot).
    freezer.move_to(datetime(2026, 6, 17, 4, 30, tzinfo=UTC))
    await coord.async_refresh()
    await hass.async_block_till_done()
    slot_next = hass.states.get(slot_entry)
    assert slot_next is not None and slot_next.state == STATE_OFF

    # Toggling harvest_ready_marked off clears the one-shot latch; expected_harvest_day=0 clears to None.
    reset_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": status_eid,
            "expected_harvest_day": 0,
            "harvest_ready_marked": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(reset_resp, dict)
    reset_run = reset_resp["run"]
    assert isinstance(reset_run, dict)
    assert reset_run["expected_harvest_day"] is None
    assert reset_run["harvest_ready_marked"] is False
    assert coord.stored_state.harvest_slot_fired_at is None
    assert coord.stored_state.harvest_slot_active_window_end is None


@pytest.mark.usefixtures("entity_registry_enabled_by_default")
async def test_harvest_export_json_markdown_and_finish_run_reset(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify harvest trichome/metadata JSON & Markdown export and finish_run drying transition."""
    entry, _, status_eid = await _setup_harvest_tent(
        hass, freezer, tmp_path=tmp_path, monkeypatch=monkeypatch
    )
    coord = entry.runtime_data.coordinator

    await hass.services.async_call(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        {
            "entity_id": status_eid,
            "tags": [JOURNAL_TAG_TRICHOME_CHECK],
            "text": "Upper bracts mostly cloudy",
            "trichome_clear_pct": 10,
            "trichome_cloudy_pct": 75,
            "trichome_amber_pct": 15,
        },
        blocking=True,
        return_response=True,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        {
            "entity_id": status_eid,
            "expected_harvest_day": 63,
            "harvest_slot_preference": HARVEST_SLOT_END_OF_DARK,
            "harvest_ready_marked": True,
        },
        blocking=True,
    )

    # Export JSON & Markdown include trichome_reading and expected_harvest_day.
    exp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_RUN_DATA,
        {
            "entity_id": status_eid,
            "run_selection": "current",
            "format": "json",
            "include_statistics": False,
        },
        blocking=True,
        return_response=True,
    )
    assert isinstance(exp, dict)
    raw_gbs = exp["growboxes"]
    assert isinstance(raw_gbs, list)
    gb_export = raw_gbs[0]
    assert isinstance(gb_export, dict)
    raw_runs = gb_export["runs"]
    assert isinstance(raw_runs, list)
    run_export = raw_runs[0]
    assert isinstance(run_export, dict)
    assert run_export["expected_harvest_day"] == 63
    raw_journal = run_export["journal"]
    assert isinstance(raw_journal, list)
    first_j = raw_journal[0]
    assert isinstance(first_j, dict)
    assert first_j["trichome_reading"] == {
        "clear_pct": 10,
        "cloudy_pct": 75,
        "amber_pct": 15,
    }
    md = format_export_markdown([gb_export])
    assert "Expected harvest day | 63" in md
    assert "[Trichomes: 10% clear / 75% cloudy / 15% amber]" in md

    # Finishing run transitions to Drying and hides harvest_readiness + resets slot latch state.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {"entity_id": status_eid, "next_phase": "drying"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert coord.stored_state.harvest_ready_marked is False
    assert coord.stored_state.harvest_slot_fired_at is None
    assert coord.stored_state.harvest_slot_active_window_end is None
    run_after = build_run_overview_response(hass, growbox="Harvest Tent", language="en")
    assert run_after.get("harvest_readiness") is None


async def test_update_run_metadata_rejects_out_of_range_harvest_day(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Out-of-range expected_harvest_day values must be rejected while 0 and 21..240 succeed."""
    _, _, status_eid = await _setup_harvest_tent(
        hass,
        freezer,
        name="Range Tent",
        unique_id="range_tent_1",
        phase_day=55,
        temp_c="24.0",
        rh_pct="48.0",
        include_lung_room=False,
    )
    for bad_day in (-1, 1, 10, 20, 241):
        with pytest.raises(vol.Invalid):
            await hass.services.async_call(
                DOMAIN,
                SERVICE_UPDATE_RUN_METADATA,
                {"entity_id": status_eid, "expected_harvest_day": bad_day},
                blocking=True,
                return_response=True,
            )

    for valid_day, expected in ((21, 21), (240, 240), (0, None)):
        resp = await hass.services.async_call(
            DOMAIN,
            SERVICE_UPDATE_RUN_METADATA,
            {"entity_id": status_eid, "expected_harvest_day": valid_day},
            blocking=True,
            return_response=True,
        )
        assert isinstance(resp, dict)
        run_data = resp["run"]
        assert isinstance(run_data, dict)
        assert run_data["expected_harvest_day"] == expected


async def test_coordinator_harvest_readiness_uses_projected_later_shift_transition(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Active later-shift harvest slot must align to projected lights-on without jumping at 06:00."""
    entry, _, _ = await _setup_harvest_tent(
        hass,
        freezer,
        name="Harvest Shift Tent",
        unique_id="harvest_shift_tent_1",
        initial_time=datetime(2026, 6, 15, 4, 15, tzinfo=UTC),
        light_state=STATE_OFF,
        temp_c="20.0",
        rh_pct="48.0",
        include_lung_room=False,
    )

    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
    )
    coord.stored_state.harvest_ready_marked = True
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(6, 0),
            target_time=time(8, 0),
            max_minutes_per_day=30,
            step_direction=1,
            next_step_at_utc=datetime(2026, 6, 15, 6, 0, tzinfo=UTC),
            total_steps=4,
            completed_steps=0,
        ),
    )
    await coord.async_refresh()

    # At 04:15 UTC (before old 06:00 step): projected lights-on is 06:30 -> slot 04:30..06:30.
    now_before = datetime(2026, 6, 15, 4, 15, tzinfo=UTC)
    ev_before = evaluate_coordinator_harvest_readiness(
        coord, now_utc=now_before, local_dt=now_before
    )
    assert ev_before.slot_window.window_start_utc == datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    assert ev_before.slot_window.window_end_utc == datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    assert ev_before.slot_window.is_open_now is False
    assert ev_before.slot_window.minutes_until_open == 15.0

    # Advancing past 06:00 to 06:05 UTC keeps the exact same 04:30..06:30 window without jumping.
    freezer.move_to(datetime(2026, 6, 15, 6, 5, tzinfo=UTC))
    await coord.async_refresh()
    now_after = datetime(2026, 6, 15, 6, 5, tzinfo=UTC)
    ev_after = evaluate_coordinator_harvest_readiness(coord, now_utc=now_after, local_dt=now_after)
    assert ev_after.slot_window.window_start_utc == datetime(2026, 6, 15, 4, 30, tzinfo=UTC)
    assert ev_after.slot_window.window_end_utc == datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    assert ev_after.slot_window.is_open_now is True
    assert ev_after.slot_window.minutes_until_close == 25.0


def test_mother_run_type_suppresses_harvest_readiness_and_slot_trigger() -> None:
    """Mother-plant runs force harvest relevance and slot trigger eligibility to False."""
    standard = evaluate_harvest_readiness(
        HarvestReadinessInputs(
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            run_day=90,
            flower_day=62,
            expected_harvest_day=65,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
            harvest_ready_marked=True,
            trichome_samples=(TrichomeSample(_BASE_TS, 62, 10, 75, 15),),
            now_utc=_EVAL_NOW_UTC,
            local_dt=_EVAL_NOW_UTC,
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=False,
            has_lung_room=False,
            lung_room_temp_c=None,
            lung_room_rh_pct=None,
            run_type=RunType.STANDARD,
        )
    )
    assert standard.is_relevant is True
    assert standard.slot_trigger_eligible is True

    mother = evaluate_harvest_readiness(
        HarvestReadinessInputs(
            active_phase=GrowthPhase.LATE_FLOWER,
            genetics=GeneticsType.PHOTOPERIOD,
            run_day=90,
            flower_day=62,
            expected_harvest_day=65,
            harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
            harvest_ready_marked=True,
            trichome_samples=(TrichomeSample(_BASE_TS, 62, 10, 75, 15),),
            now_utc=_EVAL_NOW_UTC,
            local_dt=_EVAL_NOW_UTC,
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=False,
            has_lung_room=False,
            lung_room_temp_c=None,
            lung_room_rh_pct=None,
            run_type=RunType.MOTHER,
        )
    )
    assert mother.is_relevant is False
    assert mother.slot_trigger_eligible is False
