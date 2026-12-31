"""Pure, clock-free Harvest Readiness Assistant physics & scheduling helpers.

Strictly advisory: computes reference harvest windows, trichome maturity trends,
DST-safe pre-lights-on harvest slots, and Lung Room 60/60 drying readiness without
ever controlling grow lights or triggering automatic phase transitions.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from typing import Final, Literal

from ..coercion import clamp_pct, ensure_utc
from ..const import (
    AUTOFLOWER_HARVEST_TOTAL_DAY_WINDOW,
    DEFAULT_HARVEST_SLOT_WINDOW_MINUTES,
    DRYING_READY_RH_MAX_PCT,
    DRYING_READY_RH_MIN_PCT,
    DRYING_READY_TEMP_MAX_C,
    DRYING_READY_TEMP_MIN_C,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
    PHOTOPERIOD_HARVEST_FLOWER_DAY_WINDOW,
)
from .models import GeneticsType, GrowthPhase, RunType
from .photoperiod import resolve_local_cycle_anchors

type HarvestReferenceBasis = Literal["flower_day", "total_day"]
type HarvestWindowStatus = Literal["early", "in_window", "past_window"]
type TrichomeStage = Literal["none", "immature", "approaching", "peak_window", "late_amber"]
type HarvestSlotPreference = Literal["any_time", "end_of_dark_period"]
type DryingReadinessStatus = Literal[
    "ready",
    "warm",
    "humid",
    "dry",
    "cold",
    "no_lung_room",
    "unavailable",
]

HARVEST_ADVISORY_PHASES: Final = frozenset({GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER})
_POST_HARVEST_PHASES: Final = frozenset({GrowthPhase.DRYING, GrowthPhase.CURING})

_TARGET_MATURE_PCT: Final = 80.0
_TARGET_AMBER_PCT: Final = 15.0
_MIN_TREND_SPAN_DAYS: Final = 0.5
_MAX_ESTIMATED_DAYS: Final = 30
_TREND_WINDOW_SAMPLES: Final = 4
_BREEDER_WINDOW_HALF_SPAN_DAYS: Final = 5
_MIN_MATURE_RATE_PCT_PER_DAY: Final = 0.5
_MIN_AMBER_RATE_PCT_PER_DAY: Final = 0.2
_SECONDS_PER_DAY: Final = 86400.0


@dataclass(frozen=True, slots=True)
class TrichomeSample:
    """Single timestamped trichome reading (clear + cloudy + amber == 100)."""

    timestamp_utc: datetime
    run_day: int
    clear_pct: int
    cloudy_pct: int
    amber_pct: int


@dataclass(frozen=True, slots=True)
class TrichomeTrend:
    """Advisory trichome maturity summary and linear trend estimate."""

    sample_count: int
    latest_clear_pct: int | None
    latest_cloudy_pct: int | None
    latest_amber_pct: int | None
    latest_timestamp_utc: datetime | None
    latest_run_day: int | None
    stage: TrichomeStage
    amber_rate_pct_per_day: float | None
    estimated_days_to_target: int | None


@dataclass(frozen=True, slots=True)
class HarvestSlotWindow:
    """DST-safe advisory harvest slot window at the end of the dark period."""

    preference: HarvestSlotPreference
    is_available: bool
    is_open_now: bool
    window_start_utc: datetime | None
    window_end_utc: datetime | None
    minutes_until_open: float | None
    minutes_until_close: float | None


@dataclass(frozen=True, slots=True)
class DryingReadinessAssessment:
    """Compact check of coupled Lung Room climate against 60/60 drying targets."""

    status: DryingReadinessStatus
    temp_c: float | None
    rh_pct: float | None


@dataclass(frozen=True, slots=True)
class HarvestReadinessEvaluation:
    """Complete advisory Harvest Readiness readout for a growbox run."""

    is_relevant: bool
    reference_basis: HarvestReferenceBasis
    current_day: int
    window_start_day: int
    window_end_day: int
    expected_harvest_day: int | None
    window_status: HarvestWindowStatus
    progress_pct: float
    trichome_trend: TrichomeTrend
    slot_window: HarvestSlotWindow
    drying_readiness: DryingReadinessAssessment
    harvest_ready_marked: bool
    slot_trigger_eligible: bool


def normalize_harvest_slot_preference(raw: str | None) -> HarvestSlotPreference:
    """Return a validated harvest slot preference, defaulting to ``any_time``."""
    if isinstance(raw, str) and raw.strip().lower() == HARVEST_SLOT_END_OF_DARK:
        return HARVEST_SLOT_END_OF_DARK
    return HARVEST_SLOT_ANY_TIME


def default_harvest_reference_window(
    genetics: GeneticsType,
    *,
    expected_harvest_day: int | None = None,
) -> tuple[HarvestReferenceBasis, int, int]:
    """Return ``(basis, window_start_day, window_end_day)`` for ``genetics`` and optional target."""
    if genetics is GeneticsType.AUTOFLOWER:
        basis: HarvestReferenceBasis = "total_day"
        default_start, default_end = AUTOFLOWER_HARVEST_TOTAL_DAY_WINDOW
    else:
        basis = "flower_day"
        default_start, default_end = PHOTOPERIOD_HARVEST_FLOWER_DAY_WINDOW

    if expected_harvest_day is not None and expected_harvest_day > 0:
        # Center a +-5 day advisory maturity window around the breeder/cultivar target day.
        start_day = max(1, expected_harvest_day - _BREEDER_WINDOW_HALF_SPAN_DAYS)
        end_day = expected_harvest_day + _BREEDER_WINDOW_HALF_SPAN_DAYS
        return basis, start_day, end_day

    return basis, default_start, default_end


def classify_trichome_stage(clear_pct: int, cloudy_pct: int, amber_pct: int) -> TrichomeStage:
    """Classify one trichome percentage split into an advisory maturity stage."""
    clear = int(clamp_pct(clear_pct))
    cloudy = int(clamp_pct(cloudy_pct))
    amber = int(clamp_pct(amber_pct))
    mature_pct = min(100, cloudy + amber)
    if amber > 40:
        return "late_amber"
    if clear >= 40 or mature_pct < 60:
        return "immature"
    if mature_pct >= 80 and clear <= 20:
        return "peak_window"
    return "approaching"


def _estimate_days_to_target(
    *,
    stage: TrichomeStage,
    first_cloudy: int,
    first_amber: int,
    latest_cloudy: int,
    latest_amber: int,
    span_days: float,
) -> tuple[float, int | None]:
    """Return ``(amber_rate_pct_per_day, estimated_days_to_target)`` over ``span_days``."""
    amber_delta = latest_amber - first_amber
    raw_amber_rate = amber_delta / span_days
    amber_rate = round(raw_amber_rate, 2) + 0.0
    if stage in ("peak_window", "late_amber"):
        return amber_rate, 0

    mature_first = min(100, first_cloudy + first_amber)
    mature_latest = min(100, latest_cloudy + latest_amber)
    mature_delta = mature_latest - mature_first
    mature_rate = mature_delta / span_days

    # Multiply by span_days before dividing by delta to avoid IEEE-754 ceil inflation on exact days.
    if mature_latest < _TARGET_MATURE_PCT and mature_rate > _MIN_MATURE_RATE_PCT_PER_DAY:
        days = math.ceil(((_TARGET_MATURE_PCT - mature_latest) * span_days) / mature_delta)
        return amber_rate, max(1, min(_MAX_ESTIMATED_DAYS, days))
    if (
        stage != "immature"
        and latest_amber < _TARGET_AMBER_PCT
        and raw_amber_rate > _MIN_AMBER_RATE_PCT_PER_DAY
    ):
        days = math.ceil(((_TARGET_AMBER_PCT - latest_amber) * span_days) / amber_delta)
        return amber_rate, max(1, min(_MAX_ESTIMATED_DAYS, days))
    return amber_rate, None


def evaluate_trichome_trend(samples: Sequence[TrichomeSample]) -> TrichomeTrend:
    """Compute latest trichome state and conservative linear trend estimate from samples."""
    if not samples:
        return TrichomeTrend(
            sample_count=0,
            latest_clear_pct=None,
            latest_cloudy_pct=None,
            latest_amber_pct=None,
            latest_timestamp_utc=None,
            latest_run_day=None,
            stage="none",
            amber_rate_pct_per_day=None,
            estimated_days_to_target=None,
        )

    ordered = sorted(
        ((ensure_utc(item.timestamp_utc), item) for item in samples),
        key=lambda pair: pair[0],
    )
    latest_ts, latest = ordered[-1]
    latest_clear = int(clamp_pct(latest.clear_pct))
    latest_cloudy = int(clamp_pct(latest.cloudy_pct))
    latest_amber = int(clamp_pct(latest.amber_pct))
    stage = classify_trichome_stage(latest_clear, latest_cloudy, latest_amber)

    amber_rate: float | None = None
    # Single-sample peak/late readings are already in-window (0 days left) without needing a slope.
    est_days: int | None = 0 if stage in ("peak_window", "late_amber") else None
    if len(ordered) >= 2:
        # Use up to the last 4 samples so earlier immature weeks do not skew late-flower velocity.
        first_ts, first = ordered[max(0, len(ordered) - _TREND_WINDOW_SAMPLES)]
        span_days = (latest_ts - first_ts).total_seconds() / _SECONDS_PER_DAY
        if span_days >= _MIN_TREND_SPAN_DAYS:
            amber_rate, est_days = _estimate_days_to_target(
                stage=stage,
                first_cloudy=int(clamp_pct(first.cloudy_pct)),
                first_amber=int(clamp_pct(first.amber_pct)),
                latest_cloudy=latest_cloudy,
                latest_amber=latest_amber,
                span_days=span_days,
            )

    return TrichomeTrend(
        sample_count=len(ordered),
        latest_clear_pct=latest_clear,
        latest_cloudy_pct=latest_cloudy,
        latest_amber_pct=latest_amber,
        latest_timestamp_utc=latest_ts,
        latest_run_day=max(1, latest.run_day),
        stage=stage,
        amber_rate_pct_per_day=amber_rate,
        estimated_days_to_target=est_days,
    )


def _unavailable_slot(preference: HarvestSlotPreference) -> HarvestSlotWindow:
    return HarvestSlotWindow(
        preference=preference,
        is_available=False,
        is_open_now=False,
        window_start_utc=None,
        window_end_utc=None,
        minutes_until_open=None,
        minutes_until_close=None,
    )


def evaluate_harvest_slot_window(
    *,
    preference: str,
    now_utc: datetime,
    local_dt: datetime | None,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool = False,
    window_minutes: int = DEFAULT_HARVEST_SLOT_WINDOW_MINUTES,
    next_lights_on_utc: datetime | None = None,
) -> HarvestSlotWindow:
    """Compute the DST-safe advisory end-of-dark-period harvest slot window.

    Strictly advisory: derives the final ``window_minutes`` before ``lights_on_time``
    from the active photoperiod using local timezone anchors so spring-forward (23h)
    and fall-back (25h) transitions stay exact. When ``next_lights_on_utc`` is supplied
    during dark (e.g. a later-shift projected transition), it anchors the slot end directly.
    """
    pref = normalize_harvest_slot_preference(preference)
    if (
        pref != HARVEST_SLOT_END_OF_DARK
        or lock_light_off
        or not math.isfinite(hours_on)
        or hours_on <= 0.0
        or hours_on >= 24.0
        or window_minutes <= 0
    ):
        return _unavailable_slot(pref)

    ref_local = (
        local_dt
        if (
            local_dt is not None
            and local_dt.tzinfo is not None
            and local_dt.utcoffset() is not None
        )
        else ensure_utc(now_utc)
    )
    cur_utc, anchor_utc, next_on_utc, _ = resolve_local_cycle_anchors(ref_local, lights_on_time)
    on_duration = timedelta(minutes=hours_on * 60.0)
    off_utc = anchor_utc + on_duration

    if next_lights_on_utc is not None:
        projected_on_utc = ensure_utc(next_lights_on_utc)
        # Only adopt a projected lights-on boundary while currently dark (never mistake a
        # daytime lights-off transition for lights-on).
        if cur_utc >= off_utc and projected_on_utc > off_utc and projected_on_utc > cur_utc:
            next_on_utc = projected_on_utc

    # On a 23h DST spring-forward day with hours_on >= 23h, no dark interval exists before next_on;
    # re-anchor via resolve_local_cycle_anchors so fold=0 and pre-midnight gaps match photoperiod.py.
    if off_utc >= next_on_utc:
        tz = ref_local.tzinfo
        assert tz is not None
        _, _, following_on_utc, _ = resolve_local_cycle_anchors(
            next_on_utc.astimezone(tz),
            lights_on_time,
        )
        off_utc = next_on_utc + on_duration
        next_on_utc = following_on_utc
        if off_utc >= next_on_utc:
            return _unavailable_slot(pref)

    dark_duration = next_on_utc - off_utc
    slot_duration = (
        timedelta(minutes=window_minutes)
        if window_minutes * 60 < dark_duration.total_seconds()
        else dark_duration
    )
    slot_end = next_on_utc.replace(microsecond=0)
    raw_start = next_on_utc - slot_duration
    # Ceil fractional seconds so truncation never pulls the slot start into the lit period.
    slot_start = (
        raw_start.replace(microsecond=0) + timedelta(seconds=1)
        if raw_start.microsecond
        else raw_start
    )
    if slot_start >= slot_end:
        return _unavailable_slot(pref)

    if cur_utc < slot_start:
        return HarvestSlotWindow(
            preference=pref,
            is_available=True,
            is_open_now=False,
            window_start_utc=slot_start,
            window_end_utc=slot_end,
            minutes_until_open=round((slot_start - cur_utc).total_seconds() / 60.0, 1),
            minutes_until_close=round((slot_end - cur_utc).total_seconds() / 60.0, 1),
        )

    return HarvestSlotWindow(
        preference=pref,
        is_available=True,
        is_open_now=cur_utc < slot_end,
        window_start_utc=slot_start,
        window_end_utc=slot_end,
        minutes_until_open=0.0,
        minutes_until_close=round(max(0.0, (slot_end - cur_utc).total_seconds() / 60.0), 1),
    )


def evaluate_drying_readiness(
    *,
    has_lung_room: bool,
    room_temp_c: float | None,
    room_rh_pct: float | None,
) -> DryingReadinessAssessment:
    """Assess whether the coupled Lung Room climate is ready for 60/60 slow drying."""
    if not has_lung_room:
        return DryingReadinessAssessment(status="no_lung_room", temp_c=None, rh_pct=None)
    clean_t = (
        round(room_temp_c, 1) + 0.0
        if room_temp_c is not None
        and math.isfinite(room_temp_c)
        and MIN_VALID_TEMP_C <= room_temp_c <= MAX_VALID_TEMP_C
        else None
    )
    clean_rh = (
        round(room_rh_pct, 1) + 0.0
        if room_rh_pct is not None
        and math.isfinite(room_rh_pct)
        and MIN_VALID_RH_PCT <= room_rh_pct <= MAX_VALID_RH_PCT
        else None
    )
    if clean_t is None and clean_rh is None:
        return DryingReadinessAssessment(status="unavailable", temp_c=None, rh_pct=None)

    # Prioritize high humidity (mold risk) and excess heat (terpene loss) over minor dry/cool drift.
    if clean_rh is not None and clean_rh > DRYING_READY_RH_MAX_PCT:
        status: DryingReadinessStatus = "humid"
    elif clean_t is not None and clean_t > DRYING_READY_TEMP_MAX_C:
        status = "warm"
    elif clean_rh is not None and clean_rh < DRYING_READY_RH_MIN_PCT:
        status = "dry"
    elif clean_t is not None and clean_t < DRYING_READY_TEMP_MIN_C:
        status = "cold"
    elif clean_t is None or clean_rh is None:
        # Never report 60/60 readiness while either room sensor is missing.
        status = "unavailable"
    else:
        status = "ready"

    return DryingReadinessAssessment(status=status, temp_c=clean_t, rh_pct=clean_rh)


@dataclass(frozen=True, slots=True, kw_only=True)
class HarvestReadinessInputs:
    """All pure inputs required to evaluate advisory harvest readiness."""

    active_phase: GrowthPhase
    genetics: GeneticsType
    run_day: int
    flower_day: int
    now_utc: datetime
    lights_on_time: time
    hours_on: float
    expected_harvest_day: int | None = None
    harvest_slot_preference: str = HARVEST_SLOT_ANY_TIME
    harvest_ready_marked: bool = False
    trichome_samples: Sequence[TrichomeSample] = ()
    local_dt: datetime | None = None
    lock_light_off: bool = False
    has_lung_room: bool = False
    lung_room_temp_c: float | None = None
    lung_room_rh_pct: float | None = None
    next_light_transition_utc: datetime | None = None
    run_type: RunType = RunType.STANDARD


def evaluate_harvest_readiness(inputs: HarvestReadinessInputs) -> HarvestReadinessEvaluation:
    """Evaluate complete advisory harvest readiness for the active run."""
    effective_expected_day = (
        inputs.expected_harvest_day
        if inputs.expected_harvest_day is not None and inputs.expected_harvest_day > 0
        else None
    )
    basis, start_day, end_day = default_harvest_reference_window(
        inputs.genetics, expected_harvest_day=effective_expected_day
    )
    current_day = max(1, inputs.run_day) if basis == "total_day" else max(1, inputs.flower_day)
    if current_day < start_day:
        window_status: HarvestWindowStatus = "early"
    elif current_day <= end_day:
        window_status = "in_window"
    else:
        window_status = "past_window"

    target_ref = effective_expected_day if effective_expected_day is not None else end_day
    progress_pct = round(min(100.0, max(0.0, (current_day / max(1, target_ref)) * 100.0)), 1)

    trichome_trend = evaluate_trichome_trend(inputs.trichome_samples)
    slot_window = evaluate_harvest_slot_window(
        preference=inputs.harvest_slot_preference,
        now_utc=inputs.now_utc,
        local_dt=inputs.local_dt,
        lights_on_time=inputs.lights_on_time,
        hours_on=inputs.hours_on,
        lock_light_off=inputs.lock_light_off,
        next_lights_on_utc=inputs.next_light_transition_utc,
    )
    drying_readiness = evaluate_drying_readiness(
        has_lung_room=inputs.has_lung_room,
        room_temp_c=inputs.lung_room_temp_c,
        room_rh_pct=inputs.lung_room_rh_pct,
    )

    in_flower = inputs.active_phase in HARVEST_ADVISORY_PHASES
    if inputs.run_type is RunType.MOTHER:
        # Mother plants stay vegetative indefinitely and have no planned harvest window or slot.
        is_relevant = False
        slot_trigger_eligible = False
    else:
        is_relevant = in_flower or (
            inputs.active_phase not in _POST_HARVEST_PHASES
            and (inputs.harvest_ready_marked or trichome_trend.sample_count > 0)
        )
        slot_trigger_eligible = (
            in_flower
            and inputs.harvest_ready_marked
            and slot_window.is_available
            and slot_window.is_open_now
        )

    return HarvestReadinessEvaluation(
        is_relevant=is_relevant,
        reference_basis=basis,
        current_day=current_day,
        window_start_day=start_day,
        window_end_day=end_day,
        expected_harvest_day=effective_expected_day,
        window_status=window_status,
        progress_pct=progress_pct,
        trichome_trend=trichome_trend,
        slot_window=slot_window,
        drying_readiness=drying_readiness,
        harvest_ready_marked=inputs.harvest_ready_marked,
        slot_trigger_eligible=slot_trigger_eligible,
    )
