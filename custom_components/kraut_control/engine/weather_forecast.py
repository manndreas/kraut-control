"""Pure, clock-free outdoor heat-wave advisory evaluation for KrautControl."""

from __future__ import annotations

from datetime import date, time, timedelta
from typing import Final

from ..coercion import ensure_utc, is_finite_number, opt_str
from .models import (
    ActuatorRole,
    GrowthPhase,
    HeatWaveAdvisory,
    HeatWaveRecommendationCode,
    HeatWaveSeverity,
    OperatingMode,
    RunType,
    TickResult,
    TickSnapshot,
)
from .photoperiod import time_to_minutes

__all__ = ["evaluate_heat_wave_advisory"]

_LOOKAHEAD_DAYS: Final = 5
_MIN_PLAUSIBLE_FORECAST_TEMP_C: Final = -60.0
_MAX_PLAUSIBLE_FORECAST_TEMP_C: Final = 70.0
_FALLBACK_TARGET_HIGH_C: Final = 26.0
_EXTREME_EXCESS_C: Final = 3.0
_MIN_MULTI_DAY_HOT_DAYS: Final = 2
_EARLY_WARNING_MAX_DAYS_UNTIL: Final = 2

_AFTERNOON_START_MIN: Final = 12 * 60
_AFTERNOON_END_MIN: Final = 18 * 60
_AFTERNOON_PEAK_CENTER_MIN: Final = 15 * 60
_MIN_AFTERNOON_OVERLAP_MIN: Final = 60.0
_MIN_DARK_SHIFT_MIN: Final = 240.0
_MIN_SHIFT_OVERLAP_GAIN_MIN: Final = 30.0
_MINUTES_PER_DAY: Final = 1440
_SHIFT_SNAP_MINUTES: Final = 30

_THERMAL_DIMMING_STRAIN_HOURS: Final = 0.25
_SATURATION_MIN_HOURS: Final = 1.0
_SATURATION_MIN_RATIO: Final = 0.25
_UNMET_MIN_OBSERVED_HOURS: Final = 4.0
_UNMET_MIN_COOLING_HOURS: Final = 1.0
_UNMET_MIN_RATIO: Final = 0.15

_COOLING_CAPACITY_ROLES: Final[tuple[str, ...]] = (
    ActuatorRole.COOLER.value,
    f"lung_room:{ActuatorRole.COOLER.value}",
    ActuatorRole.EXHAUST_FAN.value,
)
_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)
_TIMING_SENSITIVE_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.LATE_VEG, GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING}
)
_WARNING_SENSITIVE_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING}
)


def _interval_overlap_minutes(
    a_start: float,
    a_end: float,
    b_start: float,
    b_end: float,
) -> float:
    """Return overlap length in minutes between ``[a_start, a_end)`` and ``[b_start, b_end)``."""
    return max(0.0, min(a_end, b_end) - max(a_start, b_start))


def _afternoon_overlap_minutes(on_time: time, hours_on: float) -> float:
    """Return how many minutes of the lit photoperiod overlap 12:00-18:00 local time."""
    on_min = time_to_minutes(on_time)
    lit_min = hours_on * 60.0
    end_min = on_min + lit_min
    overlap = _interval_overlap_minutes(
        on_min,
        min(float(_MINUTES_PER_DAY), end_min),
        float(_AFTERNOON_START_MIN),
        float(_AFTERNOON_END_MIN),
    )
    if end_min > _MINUTES_PER_DAY:
        overlap += _interval_overlap_minutes(
            0.0,
            end_min - _MINUTES_PER_DAY,
            float(_AFTERNOON_START_MIN),
            float(_AFTERNOON_END_MIN),
        )
    return overlap


def _suggested_night_lights_on_time(hours_on: float) -> time:
    """Center the dark period on 15:00 local time and snap to the nearest 30-min boundary."""
    dark_hours = 24.0 - hours_on
    raw_min = (_AFTERNOON_PEAK_CENTER_MIN + round(dark_hours * 30.0)) % _MINUTES_PER_DAY
    snapped_min = ((raw_min + (_SHIFT_SNAP_MINUTES // 2)) // _SHIFT_SNAP_MINUTES) * (
        _SHIFT_SNAP_MINUTES
    )
    snapped_min %= _MINUTES_PER_DAY
    return time(snapped_min // 60, snapped_min % 60)


def _is_cooling_limited(snapshot: TickSnapshot, result: TickResult) -> bool:
    """Return True when active cooling is absent or run diagnostics show cooling strain."""
    now_u = ensure_utc(snapshot.now_utc)
    has_tent_cooler = any(
        act.role is ActuatorRole.COOLER
        and not (
            act.excluded and (act.excluded_until is None or ensure_utc(act.excluded_until) > now_u)
        )
        for act in snapshot.actuators
    )
    if not (has_tent_cooler or snapshot.lung_room_has_cooler):
        return True

    capacity_map = dict(result.capacity_states)
    if any(capacity_map.get(role) == "at_capacity" for role in _COOLING_CAPACITY_ROLES):
        return True

    role_load_map = dict(result.counters.role_load)
    light_load = role_load_map.get(ActuatorRole.GROW_LIGHT.value)
    if (
        light_load is not None
        and is_finite_number(light_load.thermal_dimming_hours)
        and light_load.thermal_dimming_hours >= _THERMAL_DIMMING_STRAIN_HOURS
    ):
        return True

    for role in _COOLING_CAPACITY_ROLES:
        rl = role_load_map.get(role)
        if (
            rl is not None
            and is_finite_number(rl.saturated_hours)
            and is_finite_number(rl.demand_hours)
            and rl.saturated_hours >= _SATURATION_MIN_HOURS
            and rl.demand_hours > 0.0
            and (rl.saturated_hours / rl.demand_hours) >= _SATURATION_MIN_RATIO
        ):
            return True

    unmet = result.counters.unmet_demand
    return (
        is_finite_number(unmet.observed_hours)
        and is_finite_number(unmet.unmet_cooling_hours)
        and unmet.observed_hours >= _UNMET_MIN_OBSERVED_HOURS
        and unmet.unmet_cooling_hours >= _UNMET_MIN_COOLING_HOURS
        and (unmet.unmet_cooling_hours / unmet.observed_hours) >= _UNMET_MIN_RATIO
    )


def _is_dark_only_targets(snapshot: TickSnapshot) -> bool:
    """Return True when the active phase or custom recipe keeps grow lights permanently off."""
    targets = snapshot.targets
    return bool(
        targets.lock_light_off or not is_finite_number(targets.hours_on) or targets.hours_on <= 0.0
    )


def _compute_threshold_c(
    snapshot: TickSnapshot,
    *,
    cooling_limited: bool,
) -> float:
    """Compute conservative phase- and capability-aware outdoor heat-wave threshold in °C."""
    targets = snapshot.targets
    raw_target_high = (
        targets.night_temp_c.high if _is_dark_only_targets(snapshot) else targets.day_temp_c.high
    )
    target_high = (
        float(raw_target_high) if is_finite_number(raw_target_high) else _FALLBACK_TARGET_HIGH_C
    )
    if targets.phase is GrowthPhase.DRYING:
        raw_threshold = (
            max(26.0, target_high + 5.0) if cooling_limited else max(30.0, target_high + 9.0)
        )
    elif targets.phase is GrowthPhase.CURING:
        raw_threshold = (
            max(28.0, target_high + 4.0) if cooling_limited else max(32.0, target_high + 8.0)
        )
    else:
        raw_threshold = (
            max(28.0, target_high + 2.0) if cooling_limited else max(32.0, target_high + 5.0)
        )
    return round(raw_threshold, 1) + 0.0


def _build_recommendations(
    snapshot: TickSnapshot,
    result: TickResult,
) -> tuple[tuple[HeatWaveRecommendationCode, ...], time | None]:
    """Return deterministic tailored recommendations and optional suggested lights-on time."""
    targets = snapshot.targets
    dark_only = _is_dark_only_targets(snapshot)
    recs: list[HeatWaveRecommendationCode] = []
    suggested_lights_on_time: time | None = None

    if not dark_only and targets.hours_on < 24.0 and targets.phase not in _POST_HARVEST_PHASES:
        shift = result.counters.lights_on_shift
        planned_on_time = (
            shift.target_time
            if shift is not None
            else (result.completed_lights_on_time or snapshot.config.lights_on_time)
        )
        dark_min = (24.0 - targets.hours_on) * 60.0
        overlap_min = _afternoon_overlap_minutes(planned_on_time, targets.hours_on)
        candidate_time = _suggested_night_lights_on_time(targets.hours_on)
        candidate_overlap = _afternoon_overlap_minutes(candidate_time, targets.hours_on)
        if (
            overlap_min > _MIN_AFTERNOON_OVERLAP_MIN
            and dark_min >= _MIN_DARK_SHIFT_MIN
            and overlap_min > candidate_overlap + _MIN_SHIFT_OVERLAP_GAIN_MIN
        ):
            recs.append("shift_lights_to_night")
            suggested_lights_on_time = candidate_time

    if snapshot.lung_room is not None or snapshot.lung_room_has_cooler:
        recs.append("pre_cool_lung_room")

    if (
        not dark_only
        and targets.phase not in _POST_HARVEST_PHASES
        and any(act.role is ActuatorRole.GROW_LIGHT for act in snapshot.actuators)
    ):
        recs.append("dim_grow_light")

    if targets.phase in _TIMING_SENSITIVE_PHASES and snapshot.run_type is not RunType.MOTHER:
        recs.append("plan_phase_or_harvest_timing")

    return tuple(recs), suggested_lights_on_time


def evaluate_heat_wave_advisory(
    snapshot: TickSnapshot,
    result: TickResult,
) -> HeatWaveAdvisory | None:
    """Evaluate a pure, advisory-only outdoor heat-wave warning from forecast days."""
    if snapshot.operating_mode is OperatingMode.STANDBY:
        return None
    forecast = snapshot.outdoor_forecast
    if forecast is None or not forecast.days:
        return None

    today = (
        snapshot.local_dt.date()
        if snapshot.local_dt is not None
        else ensure_utc(snapshot.now_utc).date()
    )
    max_date = today + timedelta(days=_LOOKAHEAD_DAYS)

    by_date: dict[date, float] = {}
    for day in forecast.days:
        if not (today <= day.forecast_date <= max_date):
            continue
        if not is_finite_number(day.high_temp_c):
            continue
        temp_c = float(day.high_temp_c) + 0.0
        if not (_MIN_PLAUSIBLE_FORECAST_TEMP_C <= temp_c <= _MAX_PLAUSIBLE_FORECAST_TEMP_C):
            continue
        prev = by_date.get(day.forecast_date)
        if prev is None or temp_c > prev:
            by_date[day.forecast_date] = temp_c

    if not by_date:
        return None

    cooling_limited = _is_cooling_limited(snapshot, result)
    threshold_c = _compute_threshold_c(snapshot, cooling_limited=cooling_limited)
    hot_days = [(d, by_date[d]) for d in sorted(by_date) if by_date[d] >= threshold_c]
    if not hot_days:
        return None

    # Partition hot days into contiguous calendar-date streaks so isolated mild warm days
    # separated by cool days never merge into a false multi-day heat wave.
    streaks: list[list[tuple[date, float]]] = [[hot_days[0]]]
    for entry in hot_days[1:]:
        if (entry[0] - streaks[-1][-1][0]).days == 1:
            streaks[-1].append(entry)
        else:
            streaks.append([entry])

    candidates: list[tuple[int, date, HeatWaveSeverity, date, date, float, float, int, int]] = []
    for streak in streaks:
        # Tie-break equal peak temperatures toward the earliest calendar date for determinism.
        peak_date, raw_peak_temp = max(streak, key=lambda item: (item[1], -item[0].toordinal()))
        peak_temp_c = round(raw_peak_temp, 1) + 0.0
        excess_c = round(peak_temp_c - threshold_c, 1) + 0.0
        hot_days_count = len(streak)
        if hot_days_count < _MIN_MULTI_DAY_HOT_DAYS and excess_c < _EXTREME_EXCESS_C:
            continue

        start_date = streak[0][0]
        end_date = streak[-1][0]
        days_until_start = (start_date - today).days
        is_warning = (
            excess_c >= _EXTREME_EXCESS_C
            or (
                hot_days_count >= _MIN_MULTI_DAY_HOT_DAYS
                and days_until_start <= _EARLY_WARNING_MAX_DAYS_UNTIL
                and cooling_limited
            )
            or (
                snapshot.targets.phase in _WARNING_SENSITIVE_PHASES
                and hot_days_count >= _MIN_MULTI_DAY_HOT_DAYS
            )
        )
        severity: HeatWaveSeverity = "warning" if is_warning else "info"
        candidates.append(
            (
                0 if severity == "warning" else 1,
                start_date,
                severity,
                end_date,
                peak_date,
                peak_temp_c,
                excess_c,
                hot_days_count,
                days_until_start,
            )
        )

    if not candidates:
        return None

    (
        _rank,
        start_date,
        severity,
        end_date,
        peak_date,
        peak_temp_c,
        excess_c,
        hot_days_count,
        days_until_start,
    ) = min(candidates, key=lambda item: (item[0], item[1]))
    recommendations, suggested_lights_on_time = _build_recommendations(snapshot, result)

    return HeatWaveAdvisory(
        severity=severity,
        start_date=start_date,
        end_date=end_date,
        peak_date=peak_date,
        peak_temp_c=peak_temp_c,
        threshold_c=threshold_c,
        excess_c=excess_c,
        hot_days_count=hot_days_count,
        days_until_start=days_until_start,
        cooling_limited=cooling_limited,
        recommendations=recommendations,
        suggested_lights_on_time=suggested_lights_on_time,
        source_entity_id=opt_str(forecast.entity_id),
    )
