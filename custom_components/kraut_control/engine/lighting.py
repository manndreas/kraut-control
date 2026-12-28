"""Grow-light dimming, ramps, PPFD closed-loop control, thermal protection, and dark guards."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Final

from ..coercion import ensure_utc
from ..const import (
    DEFAULT_GHOST_POWER_MAX_WATTS,
    DEFAULT_LAMP_FAULT_MIN_WATTS,
    DEFAULT_LIGHT_POWER_SETTLE_SECONDS,
    DEFAULT_LIGHT_SLEW_PCT_PER_TICK,
    DEFAULT_LIMIT_MIN_DELTA_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_MISSING_TEMP_LIGHT_CAP_PCT,
    DEFAULT_PPFD_OCCLUSION_FLOOR_UMOL,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_SUNSET_RAMP_MINUTES,
    DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C,
    DEFAULT_THERMAL_DIM_START_TEMP_C,
    DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C,
)
from .models import (
    ActuatorStateSnapshot,
    LightIntensityMode,
    LimitInfo,
    PriorityTier,
    RangeBand,
    SafetyEvent,
    TickSnapshot,
)
from .photoperiod import PhotoperiodWindow

_DARK_LAMP_ON_GRACE_MINUTES: Final = 2.0

# Safety event codes meaning light reached the plants during a guarded flowering dark period.
LIGHT_LEAK_EVENT_CODES: Final = frozenset(
    {"flowering_dark_period_door_open", "flowering_dark_period_light_on"}
)


@dataclass(frozen=True, slots=True)
class LightScheduleDecision:
    """Desired grow-light command parameters and safety state for the current instant."""

    turn_on: bool
    level_pct: float
    priority: PriorityTier
    reason_key: str
    thermal_shutoff_active: bool = False
    thermal_dimming_active: bool = False
    missing_temp_derating_active: bool = False
    ppfd_target_dim_pct: float | None = None
    ppfd_occluded: bool = False
    limit: LimitInfo | None = None
    ppfd_out_of_band: bool = False


@dataclass(frozen=True, slots=True)
class LightScheduleParams:
    """Grouped parameters for :func:`evaluate_light_schedule`."""

    hours_on: float
    lock_light_off: bool = False
    canopy_temp_c: float | None = None
    min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT
    max_dim_percent: float = DEFAULT_MAX_LIGHT_INTENSITY_PCT
    intensity_mode: LightIntensityMode = LightIntensityMode.MANUAL_PERCENT
    phase_default_pct: float = 100.0
    measured_ppfd_umol: float | None = None
    target_ppfd_band: RangeBand | None = None
    current_light_pct: float | None = None
    ppfd_target_dim_pct: float | None = None
    freeze_ppfd_loop: bool = False
    sunrise_ramp_minutes: float = DEFAULT_SUNRISE_RAMP_MINUTES
    sunset_ramp_minutes: float = DEFAULT_SUNSET_RAMP_MINUTES
    thermal_dim_start_c: float = DEFAULT_THERMAL_DIM_START_TEMP_C
    thermal_critical_shutoff_c: float = DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C
    thermal_shutoff_latched: bool = False
    thermal_shutoff_recovery_hysteresis_c: float = DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C
    missing_temp_light_cap_pct: float | None = None
    inspection_dim_pct: float | None = None
    dark_period_light_leak_guard: bool = False


def _finite_or_default(value: float, default: float) -> float:
    return value if math.isfinite(value) else default


def _finite_or_none(value: float | None) -> float | None:
    return value if (value is not None and math.isfinite(value)) else None


def _compute_ppfd_closed_loop_ceiling(
    *,
    floor: float,
    hard_ceiling: float,
    phase_target: float,
    in_ramp: bool,
    thermal_dim_active: bool,
    freeze_ppfd_loop: bool,
    measured_ppfd_umol: float | None,
    target_ppfd_band: RangeBand | None,
    current_light_pct: float | None,
    ppfd_target_dim_pct: float | None,
) -> tuple[float, bool]:
    # Prefer persisted target over live level; never seed from live level mid-ramp.
    if ppfd_target_dim_pct is not None:
        seed = ppfd_target_dim_pct
    elif not in_ramp and current_light_pct is not None and current_light_pct > 0.0:
        seed = current_light_pct
    else:
        seed = phase_target
    base = max(floor, min(hard_ceiling, seed))
    already_lit = (current_light_pct is not None and current_light_pct >= floor) or (
        ppfd_target_dim_pct is not None and ppfd_target_dim_pct >= floor
    )
    # Near-zero PPFD while already lit at steady state indicates sensor occlusion (leaf/hand);
    # hold ceiling instead of ramping to 100% and bleaching the canopy.
    if (
        not freeze_ppfd_loop
        and not in_ramp
        and not thermal_dim_active
        and already_lit
        and measured_ppfd_umol is not None
        and 0.0 <= measured_ppfd_umol <= DEFAULT_PPFD_OCCLUSION_FLOOR_UMOL
    ):
        return round(base, 2), True
    # Freeze loop during ramps, thermal dimming, or tending so transient dips don't wind up base.
    if (
        freeze_ppfd_loop
        or in_ramp
        or thermal_dim_active
        or measured_ppfd_umol is None
        or not math.isfinite(measured_ppfd_umol)
        or measured_ppfd_umol < 0.0
        or target_ppfd_band is None
    ):
        return round(base, 2), False
    err_ppfd = target_ppfd_band.signed_error(measured_ppfd_umol)
    if err_ppfd == 0.0:
        return round(base, 2), False
    # Proportional slew clamped to [0.5%, max_slew]: avoids stalling near edge or overshooting.
    step_mag = min(
        DEFAULT_LIGHT_SLEW_PCT_PER_TICK,
        max(0.5, (abs(err_ppfd) / max(20.0, target_ppfd_band.midpoint)) * 10.0),
    )
    delta = step_mag if err_ppfd < 0.0 else -step_mag
    return round(max(floor, min(hard_ceiling, base + delta)), 2), False


def _compute_light_limit(
    *,
    rounded_level: float,
    floor: float,
    hard_ceiling: float,
    intensity_mode: LightIntensityMode,
    phase_default_pct: float,
    unconstrained_ramp_level: float | None,
    measured_ppfd_umol: float | None,
    target_ppfd_band: RangeBand | None,
    ppfd_occluded: bool,
) -> tuple[LimitInfo | None, bool]:
    """Return ``(LimitInfo | None, ppfd_out_of_band)`` for user light max/min-dim bounds."""
    ppfd_err = (
        target_ppfd_band.signed_error(measured_ppfd_umol)
        if (
            measured_ppfd_umol is not None
            and math.isfinite(measured_ppfd_umol)
            and measured_ppfd_umol >= 0.0
            and target_ppfd_band is not None
            and not ppfd_occluded
        )
        else 0.0
    )
    if unconstrained_ramp_level is not None:
        if rounded_level - unconstrained_ramp_level >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return (
                LimitInfo(
                    kind="light_min_dim",
                    unconstrained_pct=round(unconstrained_ramp_level, 1),
                    applied_pct=rounded_level,
                ),
                False,
            )
        return None, False
    if intensity_mode is LightIntensityMode.PHASE_PRESET:
        if phase_default_pct - rounded_level >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return (
                LimitInfo("light_max", round(phase_default_pct, 1), rounded_level),
                ppfd_err < 0.0,
            )
        if rounded_level - phase_default_pct >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return (
                LimitInfo("light_min_dim", round(phase_default_pct, 1), rounded_level),
                ppfd_err > 0.0,
            )
        return None, False
    if (
        ppfd_err < 0.0
        and rounded_level >= hard_ceiling - 0.1
        and 100.0 - rounded_level >= DEFAULT_LIMIT_MIN_DELTA_PCT
    ):
        return LimitInfo("light_max", 100.0, rounded_level), True
    if (
        intensity_mode is LightIntensityMode.PPFD_TARGET
        and ppfd_err > 0.0
        and rounded_level <= floor + 0.1
        and rounded_level >= DEFAULT_LIMIT_MIN_DELTA_PCT
    ):
        return LimitInfo("light_min_dim", 0.0, rounded_level), True
    return None, False


def _apply_sunrise_sunset_ramp(
    *,
    window: PhotoperiodWindow,
    floor: float,
    ceiling: float,
    sunrise_ramp_minutes: float,
    sunset_ramp_minutes: float,
    in_sunrise: bool,
    in_sunset: bool,
    default_reason: str,
) -> tuple[float, float | None, str]:
    """Apply dead-zone-aware sunrise/sunset ramp, taking the lower curve on overlap."""
    if not (in_sunrise or in_sunset):
        return ceiling, None, default_reason
    sunrise_frac = (
        min(1.0, max(0.0, window.minutes_into_period) / sunrise_ramp_minutes) if in_sunrise else 1.0
    )
    sunset_frac = (
        min(1.0, max(0.0, window.minutes_until_transition) / sunset_ramp_minutes)
        if in_sunset
        else 1.0
    )
    # Compare fractions rather than levels so floor == ceiling still picks the closer edge.
    if in_sunrise and (not in_sunset or sunrise_frac <= sunset_frac):
        return floor + (ceiling - floor) * sunrise_frac, ceiling * sunrise_frac, "sunrise_ramp"
    return floor + (ceiling - floor) * sunset_frac, ceiling * sunset_frac, "sunset_ramp"


def evaluate_light_schedule(
    window: PhotoperiodWindow,
    params: LightScheduleParams,
) -> LightScheduleDecision:
    """Compute dead-zone-aware grow-light state, ramps, and P0/P1 thermal protection."""
    # Sanitize non-finite inputs so NaN/Inf can never unlatch P0 thermal shutoff, bypass P1
    # derating, pin ramps to 0%, or jump PPFD closed-loop output to 100%.
    canopy_temp_c = _finite_or_none(params.canopy_temp_c)
    hours_on = _finite_or_default(params.hours_on, 0.0)
    min_dim_percent = _finite_or_default(params.min_dim_percent, DEFAULT_MIN_DIM_PERCENT)
    max_dim_percent = _finite_or_default(params.max_dim_percent, DEFAULT_MAX_LIGHT_INTENSITY_PCT)
    phase_default_pct = min(100.0, max(0.0, _finite_or_default(params.phase_default_pct, 100.0)))
    current_light_pct = _finite_or_none(params.current_light_pct)
    ppfd_target_dim_pct = _finite_or_none(params.ppfd_target_dim_pct)
    sunrise_ramp_minutes = max(
        0.0, _finite_or_default(params.sunrise_ramp_minutes, DEFAULT_SUNRISE_RAMP_MINUTES)
    )
    sunset_ramp_minutes = max(
        0.0, _finite_or_default(params.sunset_ramp_minutes, DEFAULT_SUNSET_RAMP_MINUTES)
    )
    thermal_dim_start_c = _finite_or_default(
        params.thermal_dim_start_c, DEFAULT_THERMAL_DIM_START_TEMP_C
    )
    thermal_critical_shutoff_c = _finite_or_default(
        params.thermal_critical_shutoff_c, DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C
    )
    thermal_shutoff_recovery_hysteresis_c = _finite_or_default(
        params.thermal_shutoff_recovery_hysteresis_c, DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C
    )
    missing_temp_light_cap_pct = (
        _finite_or_default(params.missing_temp_light_cap_pct, DEFAULT_MISSING_TEMP_LIGHT_CAP_PCT)
        if params.missing_temp_light_cap_pct is not None
        else None
    )
    inspection_dim_pct = _finite_or_none(params.inspection_dim_pct)

    preserved_ppfd_target = (
        ppfd_target_dim_pct if params.intensity_mode is LightIntensityMode.PPFD_TARGET else None
    )

    # P0 thermal cutoff overrides all modes; once latched, require a confirmed safe reading
    # below hysteresis to clear — never unlatch while canopy temp is missing (sensor may have failed).
    shutoff_threshold_c = (
        thermal_critical_shutoff_c - max(0.0, thermal_shutoff_recovery_hysteresis_c)
        if params.thermal_shutoff_latched
        else thermal_critical_shutoff_c
    )
    if (params.thermal_shutoff_latched and canopy_temp_c is None) or (
        canopy_temp_c is not None and canopy_temp_c >= shutoff_threshold_c
    ):
        return LightScheduleDecision(
            turn_on=False,
            level_pct=0.0,
            priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_thermal_cutoff",
            thermal_shutoff_active=True,
            ppfd_target_dim_pct=preserved_ppfd_target,
        )

    floor = min(100.0, max(1.0, min_dim_percent))
    hard_ceiling = min(100.0, max(floor, max_dim_percent))

    is_dark_period = params.lock_light_off or not window.is_lights_on or hours_on <= 0.0
    # Defense-in-depth (Invariant #4): refuse inspection light during guarded flowering dark
    # periods even if a caller passes a non-zero inspection_dim_pct.
    inspection_dark_blocked = params.dark_period_light_leak_guard and is_dark_period
    if inspection_dim_pct is not None and inspection_dim_pct > 0.0 and not inspection_dark_blocked:
        level = min(hard_ceiling, max(floor, inspection_dim_pct))
        return LightScheduleDecision(
            turn_on=True,
            level_pct=round(level, 1),
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            reason_key="inspection_light_dim",
            ppfd_target_dim_pct=preserved_ppfd_target,
        )

    if is_dark_period:
        # Clear learned PPFD target on drying/curing lock, but preserve it across normal nights.
        return LightScheduleDecision(
            turn_on=False,
            level_pct=0.0,
            priority=(
                PriorityTier.P1_CROP_AND_MOLD_GUARD
                if params.lock_light_off
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            reason_key="drying_light_locked" if params.lock_light_off else "dark_period",
            ppfd_target_dim_pct=None if params.lock_light_off else preserved_ppfd_target,
        )

    phase_target = max(floor, min(hard_ceiling, phase_default_pct))
    in_sunrise = (
        hours_on < 24.0
        and sunrise_ramp_minutes > 0.0
        and math.isfinite(window.minutes_into_period)
        and window.minutes_into_period < sunrise_ramp_minutes
    )
    in_sunset = (
        hours_on < 24.0
        and sunset_ramp_minutes > 0.0
        and math.isfinite(window.minutes_until_transition)
        and window.minutes_until_transition < sunset_ramp_minutes
    )
    in_ramp = in_sunrise or in_sunset
    thermal_dim_active = (
        canopy_temp_c is not None
        and canopy_temp_c > thermal_dim_start_c
        and thermal_critical_shutoff_c > thermal_dim_start_c
    )
    missing_temp_active = canopy_temp_c is None and missing_temp_light_cap_pct is not None

    next_ppfd_target: float | None = None
    ppfd_occluded = False
    reason = "photoperiod_day"
    if params.intensity_mode is LightIntensityMode.PHASE_PRESET:
        ceiling = phase_target
        reason = "phase_light_preset"
    elif params.intensity_mode is LightIntensityMode.PPFD_TARGET:
        ceiling, ppfd_occluded = _compute_ppfd_closed_loop_ceiling(
            floor=floor,
            hard_ceiling=hard_ceiling,
            phase_target=phase_target,
            in_ramp=in_ramp,
            thermal_dim_active=thermal_dim_active,
            # Freeze PPFD loop during temp sensor outage so it never ramps into blind derating.
            freeze_ppfd_loop=params.freeze_ppfd_loop or missing_temp_active,
            measured_ppfd_umol=params.measured_ppfd_umol,
            target_ppfd_band=params.target_ppfd_band,
            current_light_pct=current_light_pct,
            ppfd_target_dim_pct=ppfd_target_dim_pct,
        )
        next_ppfd_target = ceiling
        reason = "ppfd_closed_loop"
    else:
        ceiling = hard_ceiling

    level, unconstrained_ramp_level, reason = _apply_sunrise_sunset_ramp(
        window=window,
        floor=floor,
        ceiling=ceiling,
        sunrise_ramp_minutes=sunrise_ramp_minutes,
        sunset_ramp_minutes=sunset_ramp_minutes,
        in_sunrise=in_sunrise,
        in_sunset=in_sunset,
        default_reason=reason,
    )

    # P1 thermal derating linearly caps toward floor and never raises light above an active ramp.
    if thermal_dim_active and canopy_temp_c is not None:
        span = thermal_critical_shutoff_c - thermal_dim_start_c
        over = min(span, canopy_temp_c - thermal_dim_start_c)
        thermal_cap = ceiling - (ceiling - floor) * (over / span)
        if thermal_cap < level:
            return LightScheduleDecision(
                turn_on=True,
                level_pct=round(max(floor, thermal_cap), 1),
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="thermal_light_dimming",
                thermal_dimming_active=True,
                ppfd_target_dim_pct=next_ppfd_target,
                ppfd_occluded=ppfd_occluded,
            )

    # P1 fail-safe derating when canopy temperature is lost during lights-on: cap dimmable
    # output (default 70%) without hard-cutting non-dimmable relays so photoperiod stays intact.
    if missing_temp_active and missing_temp_light_cap_pct is not None:
        safe_cap = max(floor, min(hard_ceiling, missing_temp_light_cap_pct))
        if safe_cap < level:
            return LightScheduleDecision(
                turn_on=True,
                level_pct=round(safe_cap, 1),
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                reason_key="missing_temp_light_derating",
                missing_temp_derating_active=True,
                ppfd_target_dim_pct=next_ppfd_target,
                ppfd_occluded=ppfd_occluded,
            )
        return LightScheduleDecision(
            turn_on=True,
            level_pct=round(level, 1),
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key=reason,
            missing_temp_derating_active=True,
            ppfd_target_dim_pct=next_ppfd_target,
            ppfd_occluded=ppfd_occluded,
        )

    rounded_level = round(level, 1)
    light_limit, ppfd_out_of_band = _compute_light_limit(
        rounded_level=rounded_level,
        floor=floor,
        hard_ceiling=hard_ceiling,
        intensity_mode=params.intensity_mode,
        phase_default_pct=phase_default_pct,
        unconstrained_ramp_level=unconstrained_ramp_level,
        measured_ppfd_umol=params.measured_ppfd_umol,
        target_ppfd_band=params.target_ppfd_band,
        ppfd_occluded=ppfd_occluded,
    )

    return LightScheduleDecision(
        turn_on=True,
        level_pct=rounded_level,
        priority=PriorityTier.P3_AGRONOMIC_TARGET,
        reason_key=reason,
        ppfd_target_dim_pct=next_ppfd_target,
        ppfd_occluded=ppfd_occluded,
        limit=light_limit,
        ppfd_out_of_band=ppfd_out_of_band,
    )


def _evaluate_light_power_fault(
    *,
    scheduled_on: bool,
    observed_power_w: float | None,
    target_level_pct: float | None = None,
    power_sensor_shared: bool = False,
    lamp_fault_min_watts: float = DEFAULT_LAMP_FAULT_MIN_WATTS,
    ghost_power_max_watts: float = DEFAULT_GHOST_POWER_MAX_WATTS,
) -> tuple[SafetyEvent, ...]:
    """Check smart-plug wattage plausibility for burnt lamp or stuck relay faults."""
    if observed_power_w is None or not math.isfinite(observed_power_w):
        return ()
    min_watts = max(0.0, _finite_or_default(lamp_fault_min_watts, DEFAULT_LAMP_FAULT_MIN_WATTS))
    ghost_max_watts = max(
        0.0, _finite_or_default(ghost_power_max_watts, DEFAULT_GHOST_POWER_MAX_WATTS)
    )
    safe_target_pct = _finite_or_none(target_level_pct)
    # Scale fault wattage floor when dimmed (down to 1.5 W) to prevent false ramp alarms.
    effective_min_watts = (
        min(
            min_watts,
            max(1.5, min_watts * (max(1.0, safe_target_pct) / 100.0)),
        )
        if (safe_target_pct is not None and safe_target_pct < 100.0)
        else min_watts
    )
    if scheduled_on and observed_power_w < effective_min_watts:
        return (
            SafetyEvent(
                code="grow_light_no_power",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="grow_light_zero_wattage_while_scheduled_on",
            ),
        )
    # Shared power sensors carry other loads at night and cannot isolate a stuck lamp relay.
    if not scheduled_on and not power_sensor_shared and observed_power_w > ghost_max_watts:
        return (
            SafetyEvent(
                code="grow_light_stuck_on",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="grow_light_drawing_power_during_dark_period",
            ),
        )
    return ()


def _evaluate_dark_period_guards(
    *,
    is_dark: bool,
    dark_period_light_leak_guard: bool,
    tent_door_open: bool,
    maintenance_pause_active: bool = False,
    observed_light_on: bool = False,
    minutes_into_period: float | None = None,
) -> tuple[SafetyEvent, ...]:
    """Check flowering dark-period light-leak guards (open tent door or observed lamp ON)."""
    if not is_dark or not dark_period_light_leak_guard or maintenance_pause_active:
        return ()
    events: list[SafetyEvent] = []
    if tent_door_open:
        events.append(
            SafetyEvent(
                code="flowering_dark_period_door_open",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="tent_door_opened_during_flowering_dark_period",
            )
        )
    # Observed lamp state (not wattage) covers relays without a power sensor; the 2 min
    # grace avoids a false alarm on the tick that still sees the lamp on at lights-off.
    # Non-finite or negative elapsed times fail closed so NaN can never suppress leak alerts.
    in_grace = (
        minutes_into_period is not None
        and math.isfinite(minutes_into_period)
        and 0.0 <= minutes_into_period < _DARK_LAMP_ON_GRACE_MINUTES
    )
    if observed_light_on and not in_grace:
        events.append(
            SafetyEvent(
                code="flowering_dark_period_light_on",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="grow_light_on_during_flowering_dark_period",
            )
        )
    return tuple(events)


def evaluate_light_and_dark_guards(
    *,
    scheduled_on: bool,
    observed_power_w: float | None,
    dark_period_light_leak_guard: bool,
    tent_door_open: bool,
    maintenance_pause_active: bool = False,
    in_dark_period: bool | None = None,
    target_level_pct: float | None = None,
    power_sensor_shared: bool = False,
    lamp_fault_min_watts: float = DEFAULT_LAMP_FAULT_MIN_WATTS,
    ghost_power_max_watts: float = DEFAULT_GHOST_POWER_MAX_WATTS,
    observed_light_on: bool = False,
    minutes_into_period: float | None = None,
) -> tuple[SafetyEvent, ...]:
    """Check wattage plausibility (lamp failure / stuck relay) and flowering light leaks."""
    # Prefer explicit in_dark_period so daytime thermal cutoffs do not trigger dark-leak alerts.
    is_dark = (not scheduled_on) if in_dark_period is None else in_dark_period
    return (
        *_evaluate_light_power_fault(
            scheduled_on=scheduled_on,
            observed_power_w=observed_power_w,
            target_level_pct=target_level_pct,
            power_sensor_shared=power_sensor_shared,
            lamp_fault_min_watts=lamp_fault_min_watts,
            ghost_power_max_watts=ghost_power_max_watts,
        ),
        *_evaluate_dark_period_guards(
            is_dark=is_dark,
            dark_period_light_leak_guard=dark_period_light_leak_guard,
            tent_door_open=tent_door_open,
            maintenance_pause_active=maintenance_pause_active,
            observed_light_on=observed_light_on,
            minutes_into_period=minutes_into_period,
        ),
    )


def append_light_power_and_dark_guards(
    *,
    snapshot: TickSnapshot,
    photo_win: PhotoperiodWindow,
    light_actuators: tuple[ActuatorStateSnapshot, ...],
    light_decision: LightScheduleDecision,
    manual_maint_active: bool,
    inspection_just_expired: bool,
    maint_just_expired: bool,
    phase_just_changed: bool,
    safety_events: list[SafetyEvent],
) -> None:
    """Append grow-light wattage plausibility and flowering dark-period leak guards."""
    now = snapshot.now_utc
    observed_any_light_on = any(light.is_on for light in light_actuators)
    emitted_codes: set[str] = set()
    # Evaluate dark-period guards once (door open + any observed light on).
    for ev in _evaluate_dark_period_guards(
        is_dark=not photo_win.is_lights_on,
        dark_period_light_leak_guard=snapshot.targets.dark_period_light_leak_guard,
        tent_door_open=snapshot.growbox.contact_open,
        maintenance_pause_active=manual_maint_active,
        observed_light_on=observed_any_light_on,
        minutes_into_period=photo_win.minutes_into_period,
    ):
        emitted_codes.add(ev.code)
        safety_events.append(ev)

    # Check wattage plausibility across every bound grow-light actuator so a burnt second lamp
    # or stuck secondary relay is never masked by light_actuators[0]. Omit wattage during holds,
    # transitions, settle delay, or inspection dim to prevent false smart-plug lag faults.
    if light_decision.reason_key == "inspection_light_dim":
        return
    now_utc = ensure_utc(now)
    # Only suppress wattage mismatch on the tick thermal shutoff trips or recovers, so a welded
    # relay that stays energized across subsequent latched ticks is still caught as stuck-on.
    thermal_shutoff_transition = (
        light_decision.thermal_shutoff_active != snapshot.counters.thermal_shutoff_latched
    )
    in_boundary_grace = (
        math.isfinite(photo_win.minutes_into_period)
        and 0.0 <= photo_win.minutes_into_period < _DARK_LAMP_ON_GRACE_MINUTES
    )
    for light in light_actuators:
        if light.power_w is None:
            continue
        just_transitioned = light.is_on != light_decision.turn_on and (
            in_boundary_grace
            or thermal_shutoff_transition
            or inspection_just_expired
            or maint_just_expired
            or phase_just_changed
        )
        recently_switched = (
            light.last_changed_at is not None
            and 0.0
            <= (now_utc - ensure_utc(light.last_changed_at)).total_seconds()
            < DEFAULT_LIGHT_POWER_SETTLE_SECONDS
        )
        if light.is_held_or_excluded(now) or just_transitioned or recently_switched:
            continue
        for ev in _evaluate_light_power_fault(
            scheduled_on=light_decision.turn_on,
            observed_power_w=light.power_w,
            target_level_pct=light_decision.level_pct,
            power_sensor_shared=light.power_sensor_shared,
        ):
            if ev.code not in emitted_codes:
                emitted_codes.add(ev.code)
                safety_events.append(ev)
