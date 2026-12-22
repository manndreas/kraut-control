"""Pure, clock-free Harvest Readiness Assistant physics & scheduling helpers (#29).

Strictly advisory: computes reference harvest windows, trichome maturity trends,
DST-safe pre-lights-on harvest slots, and Lung Room 60/60 drying readiness without
ever controlling grow lights or triggering automatic phase transitions.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from typing import Literal

from ..const import (
    AUTOFLOWER_HARVEST_TOTAL_DAY_WINDOW,
    DEFAULT_HARVEST_SLOT_WINDOW_MINUTES,
    DRYING_READY_RH_MAX_PCT,
    DRYING_READY_RH_MIN_PCT,
    DRYING_READY_TEMP_MAX_C,
    DRYING_READY_TEMP_MIN_C,
    HARVEST_SLOT_ANY_TIME,
    HARVEST_SLOT_END_OF_DARK,
    HARVEST_SLOT_PREFERENCES,
    PHOTOPERIOD_HARVEST_FLOWER_DAY_WINDOW,
)
from .models import GeneticsType, GrowthPhase
from .photoperiod import resolve_local_cycle_anchors

type HarvestReferenceBasis = Literal["flower_day", "total_day"]
type HarvestWindowStatus = Literal["early", "in_window", "past_window"]
type TrichomeStage = Literal["none", "immature", "approaching", "peak_window", "late_amber"]
type DryingReadinessStatus = Literal[
    "ready",
    "warm",
    "humid",
    "dry",
    "cold",
    "no_lung_room",
    "unavailable",
]

HARVEST_ADVISORY_PHASES = frozenset({GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER})

_TARGET_MATURE_PCT = 80.0
_TARGET_AMBER_PCT = 15.0
_MIN_TREND_SPAN_DAYS = 0.5
_MAX_ESTIMATED_DAYS = 30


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

    preference: str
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
    target_temp_band: tuple[float, float] = (DRYING_READY_TEMP_MIN_C, DRYING_READY_TEMP_MAX_C)
    target_rh_band: tuple[float, float] = (DRYING_READY_RH_MIN_PCT, DRYING_READY_RH_MAX_PCT)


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


def normalize_harvest_slot_preference(raw: str | None) -> str:
    """Return a validated harvest slot preference, defaulting to ``any_time``."""
    if isinstance(raw, str):
        cleaned = raw.strip().lower()
        if cleaned in HARVEST_SLOT_PREFERENCES:
            return cleaned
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
        start_day = max(1, expected_harvest_day - 5)
        end_day = max(start_day, expected_harvest_day + 5)
        return basis, start_day, end_day

    return basis, default_start, default_end


def classify_trichome_stage(clear_pct: int, cloudy_pct: int, amber_pct: int) -> TrichomeStage:
    """Classify one trichome percentage split into an advisory maturity stage."""
    mature_pct = cloudy_pct + amber_pct
    if amber_pct > 40:
        return "late_amber"
    if clear_pct >= 40 or mature_pct < 60:
        return "immature"
    if mature_pct >= 80 and clear_pct <= 20:
        return "peak_window"
    return "approaching"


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

    ordered = sorted(samples, key=lambda item: item.timestamp_utc)
    latest = ordered[-1]
    stage = classify_trichome_stage(latest.clear_pct, latest.cloudy_pct, latest.amber_pct)

    amber_rate: float | None = None
    # Single-sample peak/late readings are already in-window (0 days left) without needing a slope.
    est_days: int | None = 0 if stage in ("peak_window", "late_amber") else None
    if len(ordered) >= 2:
        # Use up to the last 4 samples so earlier immature weeks do not skew late-flower velocity.
        window = ordered[-4:]
        first = window[0]
        span_days = (latest.timestamp_utc - first.timestamp_utc).total_seconds() / 86400.0
        if span_days >= _MIN_TREND_SPAN_DAYS:
            raw_amber_rate = (latest.amber_pct - first.amber_pct) / span_days
            amber_rate = round(raw_amber_rate, 2)
            mature_first = first.cloudy_pct + first.amber_pct
            mature_latest = latest.cloudy_pct + latest.amber_pct
            mature_rate = (mature_latest - mature_first) / span_days

            if est_days is None:
                if mature_latest < _TARGET_MATURE_PCT and mature_rate > 0.5:
                    est_days = max(
                        1,
                        min(
                            _MAX_ESTIMATED_DAYS,
                            math.ceil((_TARGET_MATURE_PCT - mature_latest) / mature_rate),
                        ),
                    )
                elif (
                    stage != "immature"
                    and latest.amber_pct < _TARGET_AMBER_PCT
                    and raw_amber_rate > 0.2
                ):
                    est_days = max(
                        1,
                        min(
                            _MAX_ESTIMATED_DAYS,
                            math.ceil((_TARGET_AMBER_PCT - latest.amber_pct) / raw_amber_rate),
                        ),
                    )

    return TrichomeTrend(
        sample_count=len(ordered),
        latest_clear_pct=latest.clear_pct,
        latest_cloudy_pct=latest.cloudy_pct,
        latest_amber_pct=latest.amber_pct,
        latest_timestamp_utc=latest.timestamp_utc,
        latest_run_day=latest.run_day,
        stage=stage,
        amber_rate_pct_per_day=amber_rate,
        estimated_days_to_target=est_days,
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
        return HarvestSlotWindow(
            preference=pref,
            is_available=False,
            is_open_now=False,
            window_start_utc=None,
            window_end_utc=None,
            minutes_until_open=None,
            minutes_until_close=None,
        )

    ref_local = (
        local_dt
        if (
            local_dt is not None
            and local_dt.tzinfo is not None
            and local_dt.utcoffset() is not None
        )
        else (
            now_utc.astimezone(UTC) if now_utc.tzinfo is not None else now_utc.replace(tzinfo=UTC)
        )
    )
    cur_utc, anchor_utc, next_on_utc, _ = resolve_local_cycle_anchors(ref_local, lights_on_time)
    on_duration = timedelta(minutes=hours_on * 60.0)
    off_utc = anchor_utc + on_duration

    if next_lights_on_utc is not None:
        projected_on_utc = (
            next_lights_on_utc.astimezone(UTC)
            if next_lights_on_utc.tzinfo is not None
            else next_lights_on_utc.replace(tzinfo=UTC)
        )
        # Only adopt a projected lights-on boundary while currently dark (never mistake a
        # daytime lights-off transition for lights-on).
        if cur_utc >= off_utc and projected_on_utc > off_utc and projected_on_utc > cur_utc:
            next_on_utc = projected_on_utc

    # On a 23h DST spring-forward day with hours_on >= 23h, no dark interval exists before next_on.
    if off_utc >= next_on_utc:
        tz = ref_local.tzinfo
        following_on_utc = datetime.combine(
            next_on_utc.astimezone(tz).date() + timedelta(days=1),
            lights_on_time,
            tzinfo=tz,
        ).astimezone(UTC)
        off_utc = next_on_utc + on_duration
        next_on_utc = following_on_utc
        if off_utc >= next_on_utc:
            return HarvestSlotWindow(
                preference=pref,
                is_available=False,
                is_open_now=False,
                window_start_utc=None,
                window_end_utc=None,
                minutes_until_open=None,
                minutes_until_close=None,
            )

    dark_duration = next_on_utc - off_utc
    slot_duration = min(timedelta(minutes=window_minutes), dark_duration)
    slot_end = next_on_utc.replace(microsecond=0)
    slot_start = (next_on_utc - slot_duration).replace(microsecond=0)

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
    temp_ok = room_temp_c is not None and math.isfinite(room_temp_c)
    rh_ok = room_rh_pct is not None and math.isfinite(room_rh_pct)
    if not temp_ok and not rh_ok:
        return DryingReadinessAssessment(status="unavailable", temp_c=None, rh_pct=None)

    clean_t = round(room_temp_c, 1) if temp_ok and room_temp_c is not None else None
    clean_rh = round(room_rh_pct, 1) if rh_ok and room_rh_pct is not None else None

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


def evaluate_harvest_readiness(
    *,
    active_phase: GrowthPhase,
    genetics: GeneticsType,
    run_day: int,
    flower_day: int,
    expected_harvest_day: int | None,
    harvest_slot_preference: str,
    harvest_ready_marked: bool,
    trichome_samples: Sequence[TrichomeSample],
    now_utc: datetime,
    local_dt: datetime | None,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool,
    has_lung_room: bool,
    lung_room_temp_c: float | None,
    lung_room_rh_pct: float | None,
    next_light_transition_utc: datetime | None = None,
) -> HarvestReadinessEvaluation:
    """Evaluate complete advisory harvest readiness for the active run."""
    effective_expected_day = (
        expected_harvest_day
        if expected_harvest_day is not None and expected_harvest_day > 0
        else None
    )
    basis, start_day, end_day = default_harvest_reference_window(
        genetics, expected_harvest_day=effective_expected_day
    )
    current_day = max(1, run_day) if basis == "total_day" else max(1, flower_day)
    if current_day < start_day:
        window_status: HarvestWindowStatus = "early"
    elif current_day <= end_day:
        window_status = "in_window"
    else:
        window_status = "past_window"

    target_ref = effective_expected_day if effective_expected_day is not None else end_day
    progress_pct = round(min(100.0, max(0.0, (current_day / max(1, target_ref)) * 100.0)), 1)

    trichome_trend = evaluate_trichome_trend(trichome_samples)
    slot_window = evaluate_harvest_slot_window(
        preference=harvest_slot_preference,
        now_utc=now_utc,
        local_dt=local_dt,
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        next_lights_on_utc=next_light_transition_utc,
    )
    drying_readiness = evaluate_drying_readiness(
        has_lung_room=has_lung_room,
        room_temp_c=lung_room_temp_c,
        room_rh_pct=lung_room_rh_pct,
    )

    in_flower = active_phase in HARVEST_ADVISORY_PHASES
    is_relevant = in_flower or (
        active_phase not in (GrowthPhase.DRYING, GrowthPhase.CURING)
        and (harvest_ready_marked or trichome_trend.sample_count > 0)
    )
    slot_trigger_eligible = (
        in_flower and harvest_ready_marked and slot_window.is_available and slot_window.is_open_now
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
        harvest_ready_marked=harvest_ready_marked,
        slot_trigger_eligible=slot_trigger_eligible,
    )
