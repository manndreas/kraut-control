"""Reboot-safe wall-clock photoperiod scheduler, ramps, DLI, and light guards."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from datetime import UTC, datetime, time, timedelta
from typing import Final

from ..const import (
    DEFAULT_GHOST_POWER_MAX_WATTS,
    DEFAULT_LAMP_FAULT_MIN_WATTS,
    DEFAULT_LIGHT_SLEW_PCT_PER_TICK,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_LIMIT_MIN_DELTA_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_PPFD_OCCLUSION_FLOOR_UMOL,
    DEFAULT_PRE_DARK_PURGE_MINUTES,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DEFAULT_SUNSET_RAMP_MINUTES,
    DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C,
    DEFAULT_THERMAL_DIM_START_TEMP_C,
    DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
)
from .models import (
    ControllerStatus,
    LightIntensityMode,
    LightsOnShiftState,
    LimitInfo,
    OperatingMode,
    PriorityTier,
    RangeBand,
    SafetyEvent,
)

_MINUTES_PER_DAY: Final = 1440.0
_UMOL_PER_MOL: Final = 1_000_000.0
_DARK_LAMP_ON_GRACE_MINUTES: Final = 2.0
_EARLIER_SHIFT_FIRE_GRACE: Final = timedelta(minutes=2)
# Safety event codes meaning light reached the plants during a guarded flowering dark period.
LIGHT_LEAK_EVENT_CODES: Final = frozenset(
    {"flowering_dark_period_door_open", "flowering_dark_period_light_on"}
)


def is_manual_inspection_light_active(
    *,
    inspection_until: datetime | None,
    now_utc: datetime,
    operating_mode: OperatingMode,
    dark_period_guard: bool,
    photo_is_lights_on: bool,
    status: ControllerStatus | None,
) -> bool:
    """Return True while a manual inspection-light timer is effectively running.

    Single source for entities and UI. Mirrors the controller: Advisor is read-only, a guarded
    flowering dark period cancels the timer, and P0 emergencies override it. Standby stays
    allowed because curing tents are parked there but still need a look at the buds.
    """
    return (
        inspection_until is not None
        and inspection_until > now_utc
        and operating_mode is not OperatingMode.ADVISOR
        and not (dark_period_guard and not photo_is_lights_on)
        and status
        not in (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        )
    )


@dataclass(frozen=True, slots=True)
class PhotoperiodWindow:
    """Evaluated wall-clock position inside a 24-hour photoperiod cycle."""

    is_lights_on: bool
    minutes_into_period: float
    minutes_until_transition: float
    in_pre_dark_purge: bool
    cycle_start_date: str | None = None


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


def time_to_minutes(local_time: time) -> float:
    """Convert a wall-clock ``time`` into fractional minutes since midnight ``[0, 1440)``."""
    return (
        local_time.hour * 60.0
        + local_time.minute
        + (local_time.second + local_time.microsecond / 1_000_000.0) / 60.0
    )


def is_time_in_window(current: time, start: time, end: time) -> bool:
    """Return True if ``current`` falls inside ``[start, end)`` (handles overnight wrap)."""
    cur_m = time_to_minutes(current)
    start_m = time_to_minutes(start)
    end_m = time_to_minutes(end)
    # Equal start and end denotes an always-active 24h window rather than an empty one.
    if start_m == end_m:
        return True
    if start_m < end_m:
        return start_m <= cur_m < end_m
    return cur_m >= start_m or cur_m < end_m


def resolve_local_cycle_anchors(
    local_dt: datetime,
    lights_on_time: time,
) -> tuple[datetime, datetime, datetime, str]:
    """Return ``(now_utc, anchor_utc, next_on_utc, cycle_start_date)`` for a tz-aware ``local_dt``."""
    tz = local_dt.tzinfo
    now_utc = local_dt.astimezone(UTC)
    today_on_utc = datetime.combine(local_dt.date(), lights_on_time, tzinfo=tz).astimezone(UTC)
    if now_utc >= today_on_utc:
        anchor_utc = today_on_utc
        next_on_utc = datetime.combine(
            local_dt.date() + timedelta(days=1),
            lights_on_time,
            tzinfo=tz,
        ).astimezone(UTC)
    else:
        anchor_utc = datetime.combine(
            local_dt.date() - timedelta(days=1),
            lights_on_time,
            tzinfo=tz,
        ).astimezone(UTC)
        next_on_utc = today_on_utc
    cycle_start_date = anchor_utc.astimezone(tz).date().isoformat()
    return now_utc, anchor_utc, next_on_utc, cycle_start_date


def evaluate_photoperiod_window(
    local_time: time,
    *,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool = False,
    pre_dark_purge_minutes: float = DEFAULT_PRE_DARK_PURGE_MINUTES,
    local_dt: datetime | None = None,
) -> PhotoperiodWindow:
    """Reconcile photoperiod state (reboot-safe and DST-aware when ``local_dt`` is supplied)."""
    # Return full-day sentinel durations for 0/24 and 24/0 so ramps and purges never trigger.
    if lock_light_off or not math.isfinite(hours_on) or hours_on <= 0.0:
        return PhotoperiodWindow(
            is_lights_on=False,
            minutes_into_period=_MINUTES_PER_DAY,
            minutes_until_transition=_MINUTES_PER_DAY,
            in_pre_dark_purge=False,
        )

    if hours_on >= 24.0:
        return PhotoperiodWindow(
            is_lights_on=True,
            minutes_into_period=_MINUTES_PER_DAY,
            minutes_until_transition=_MINUTES_PER_DAY,
            in_pre_dark_purge=False,
        )

    on_duration_m = hours_on * 60.0
    dark_duration_m = _MINUTES_PER_DAY - on_duration_m

    if local_dt is not None and local_dt.tzinfo is not None and local_dt.utcoffset() is not None:
        now_utc, anchor_utc, next_on_utc, cycle_start_date = resolve_local_cycle_anchors(
            local_dt, lights_on_time
        )
        elapsed_since_on = max(0.0, (now_utc - anchor_utc).total_seconds() / 60.0)
        # Add on_duration in UTC from local anchor so DST transitions preserve exact light hours.
        off_utc = anchor_utc + timedelta(minutes=on_duration_m)
        if off_utc >= next_on_utc:
            # On a 23h DST spring-forward day with hours_on > 23h, lights stay on into the
            # next cycle without turning off at next_on_utc.
            effective_off_utc = next_on_utc + timedelta(minutes=on_duration_m)
            until_off = max(0.0, (effective_off_utc - now_utc).total_seconds() / 60.0)
            in_purge = pre_dark_purge_minutes > 0.0 and until_off <= pre_dark_purge_minutes
            return PhotoperiodWindow(
                is_lights_on=True,
                minutes_into_period=round(elapsed_since_on, 3),
                minutes_until_transition=round(until_off, 3),
                in_pre_dark_purge=in_purge,
                cycle_start_date=cycle_start_date,
            )
        if elapsed_since_on < on_duration_m:
            until_off = on_duration_m - elapsed_since_on
            in_purge = pre_dark_purge_minutes > 0.0 and until_off <= pre_dark_purge_minutes
            return PhotoperiodWindow(
                is_lights_on=True,
                minutes_into_period=round(elapsed_since_on, 3),
                minutes_until_transition=round(until_off, 3),
                in_pre_dark_purge=in_purge,
                cycle_start_date=cycle_start_date,
            )
        into_dark = elapsed_since_on - on_duration_m
        until_on = max(0.0, (next_on_utc - now_utc).total_seconds() / 60.0)
        return PhotoperiodWindow(
            is_lights_on=False,
            minutes_into_period=round(into_dark, 3),
            minutes_until_transition=round(until_on, 3),
            in_pre_dark_purge=False,
            cycle_start_date=cycle_start_date,
        )

    elapsed_since_on = (time_to_minutes(local_time) - time_to_minutes(lights_on_time)) % (
        _MINUTES_PER_DAY
    )

    if elapsed_since_on < on_duration_m:
        until_off = on_duration_m - elapsed_since_on
        in_purge = pre_dark_purge_minutes > 0.0 and until_off <= pre_dark_purge_minutes
        return PhotoperiodWindow(
            is_lights_on=True,
            minutes_into_period=round(elapsed_since_on, 3),
            minutes_until_transition=round(until_off, 3),
            in_pre_dark_purge=in_purge,
        )

    into_dark = elapsed_since_on - on_duration_m
    until_on = dark_duration_m - into_dark
    return PhotoperiodWindow(
        is_lights_on=False,
        minutes_into_period=round(into_dark, 3),
        minutes_until_transition=round(until_on, 3),
        in_pre_dark_purge=False,
    )


def compute_next_light_transition_utc(
    *,
    now_utc: datetime,
    local_time: time,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool = False,
    local_dt: datetime | None = None,
) -> datetime | None:
    """Return the exact, DST-safe UTC timestamp of the next light switch, or ``None`` for 0/24 & 24/0."""
    if lock_light_off or not math.isfinite(hours_on) or hours_on <= 0.0 or hours_on >= 24.0:
        return None

    on_duration_m = hours_on * 60.0
    if local_dt is not None and local_dt.tzinfo is not None and local_dt.utcoffset() is not None:
        cur_utc, anchor_utc, next_on_utc, _ = resolve_local_cycle_anchors(local_dt, lights_on_time)
        off_utc = anchor_utc + timedelta(minutes=on_duration_m)
        if off_utc >= next_on_utc:
            return next_on_utc + timedelta(minutes=on_duration_m)
        return off_utc if cur_utc < off_utc else next_on_utc

    window = evaluate_photoperiod_window(
        local_time,
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
    )
    return (now_utc + timedelta(minutes=window.minutes_until_transition)).replace(microsecond=0)


def _normalize_hhmm(value: time) -> time:
    """Truncate seconds/microseconds so schedule shifts operate on clean minute boundaries."""
    return time(value.hour, value.minute)


def signed_shortest_minutes_delta(from_time: time, to_time: time) -> int:
    """Return shortest signed 24h delta in minutes ``[-719, +720]`` (crossing midnight if shorter)."""
    from_m = from_time.hour * 60 + from_time.minute
    to_m = to_time.hour * 60 + to_time.minute
    raw = (to_m - from_m) % 1440
    # At exact 12h opposite (720 min) prefer +720 (later) so flowering darkness lengthens.
    return raw if raw <= 720 else raw - 1440


def add_minutes_to_time(base: time, delta_minutes: int) -> time:
    """Add signed ``delta_minutes`` to ``base`` modulo 24h."""
    total = (base.hour * 60 + base.minute + delta_minutes) % 1440
    return time(total // 60, total % 60)


def _to_local_tz(target_utc: datetime, local_dt: datetime | None) -> datetime | None:
    """Project a UTC timestamp into ``local_dt``'s timezone to avoid PEP-495 DST drift."""
    if local_dt is not None and local_dt.tzinfo is not None and local_dt.utcoffset() is not None:
        return target_utc.astimezone(local_dt.tzinfo)
    return None


def _effective_shift_step_minutes(
    *,
    remaining_abs_minutes: int,
    max_minutes_per_day: int,
    hours_on: float,
    step_direction: int,
    lock_light_off: bool,
) -> int:
    """Clamp one daily shift step so earlier shifts keep light positive without shrinking darkness."""
    capped = min(
        remaining_abs_minutes,
        max(
            MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
            min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(max_minutes_per_day)),
        ),
    )
    if (
        step_direction < 0
        and not lock_light_off
        and math.isfinite(hours_on)
        and 0.0 < hours_on < 24.0
    ):
        on_m = int(round(hours_on * 60.0))
        min_lit_m = 60 if on_m > 60 else on_m // 2
        capped = min(capped, max(1, on_m - min_lit_m))
    return max(1, capped)


def _cycle_anchors_for_shift(
    *,
    current_time: time,
    now_utc: datetime,
    local_dt: datetime | None,
) -> tuple[datetime, datetime, datetime]:
    """Return ``(cur_utc, anchor_utc, next_on_utc)`` using local tz when available, else UTC."""
    if local_dt is not None and local_dt.tzinfo is not None and local_dt.utcoffset() is not None:
        cur_utc, anchor_utc, next_on_utc, _ = resolve_local_cycle_anchors(local_dt, current_time)
        return cur_utc, anchor_utc, next_on_utc
    utc_ref = now_utc.astimezone(UTC) if now_utc.tzinfo is not None else now_utc.replace(tzinfo=UTC)
    cur_utc, anchor_utc, next_on_utc, _ = resolve_local_cycle_anchors(utc_ref, current_time)
    return cur_utc, anchor_utc, next_on_utc


def compute_next_shift_step_at_utc(
    *,
    current_time: time,
    step_direction: int,
    step_minutes: int,
    hours_on: float,
    lock_light_off: bool,
    now_utc: datetime,
    local_dt: datetime | None = None,
    pre_dark_purge_minutes: float = DEFAULT_PRE_DARK_PURGE_MINUTES,
) -> datetime:
    """Return UTC timestamp when the next gradual shift step fires without shrinking darkness."""
    cur_utc, anchor_utc, next_on_utc = _cycle_anchors_for_shift(
        current_time=current_time,
        now_utc=now_utc,
        local_dt=local_dt,
    )
    if (
        lock_light_off
        or not math.isfinite(hours_on)
        or hours_on <= 0.0
        or hours_on >= 24.0
        or step_direction >= 0
    ):
        # Later shifts step at the upcoming lights-on boundary, extending darkness by step_minutes.
        return next_on_utc.replace(microsecond=0)

    # Earlier shifts shorten the light phase by step_minutes so the ensuing dark period keeps
    # its full (24 - hours_on) duration. Wait for the next cycle if the shortened lights-off
    # would leave less than pre_dark_purge_minutes for a clean ramp/purge.
    on_m = hours_on * 60.0
    min_lit_m = 60.0 if on_m > 60.0 else max(0.0, on_m / 2.0)
    short_on_m = max(min_lit_m, on_m - float(step_minutes))
    guard_margin = timedelta(minutes=max(1.0, pre_dark_purge_minutes))
    curr_short_off_utc = anchor_utc + timedelta(minutes=short_on_m)
    if curr_short_off_utc > cur_utc + guard_margin:
        return curr_short_off_utc.replace(microsecond=0)
    return (next_on_utc + timedelta(minutes=short_on_m)).replace(microsecond=0)


def create_lights_on_shift(
    *,
    current_time: time,
    target_time: time,
    max_minutes_per_day: int = DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    hours_on: float = 12.0,
    lock_light_off: bool = False,
    now_utc: datetime,
    local_dt: datetime | None = None,
    pre_dark_purge_minutes: float = DEFAULT_PRE_DARK_PURGE_MINUTES,
) -> LightsOnShiftState | None:
    """Create a gradual ``lights_on_time`` shift plan, or ``None`` if already at target."""
    cur = _normalize_hhmm(current_time)
    tgt = _normalize_hhmm(target_time)
    delta = signed_shortest_minutes_delta(cur, tgt)
    if delta == 0:
        return None
    step_cap = max(
        MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
        min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(max_minutes_per_day)),
    )
    direction = 1 if delta > 0 else -1
    first_step = _effective_shift_step_minutes(
        remaining_abs_minutes=abs(delta),
        max_minutes_per_day=step_cap,
        hours_on=hours_on,
        step_direction=direction,
        lock_light_off=lock_light_off,
    )
    total_steps = max(1, math.ceil(abs(delta) / first_step))
    next_step_at = compute_next_shift_step_at_utc(
        current_time=cur,
        step_direction=direction,
        step_minutes=first_step,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        now_utc=now_utc,
        local_dt=local_dt,
        pre_dark_purge_minutes=pre_dark_purge_minutes,
    )
    return LightsOnShiftState(
        start_time=cur,
        current_time=cur,
        target_time=tgt,
        max_minutes_per_day=step_cap,
        step_direction=direction,
        next_step_at_utc=next_step_at,
        total_steps=total_steps,
        completed_steps=0,
    )


def advance_lights_on_shift(
    shift: LightsOnShiftState | None,
    *,
    now_utc: datetime,
    local_dt: datetime | None = None,
    hours_on: float = 12.0,
    lock_light_off: bool = False,
    pre_dark_purge_minutes: float = DEFAULT_PRE_DARK_PURGE_MINUTES,
) -> tuple[LightsOnShiftState | None, time | None]:
    """Advance ``shift`` by at most one daily step; return ``(next_shift, completed_time)``."""
    if shift is None:
        return None, None
    remaining = signed_shortest_minutes_delta(shift.current_time, shift.target_time)
    if remaining == 0:
        return None, shift.target_time
    direction = 1 if shift.step_direction >= 0 else -1
    step_mag = _effective_shift_step_minutes(
        remaining_abs_minutes=abs(remaining),
        max_minutes_per_day=shift.max_minutes_per_day,
        hours_on=hours_on,
        step_direction=direction,
        lock_light_off=lock_light_off,
    )
    if shift.next_step_at_utc is None:
        next_at = compute_next_shift_step_at_utc(
            current_time=shift.current_time,
            step_direction=direction,
            step_minutes=step_mag,
            hours_on=hours_on,
            lock_light_off=lock_light_off,
            now_utc=now_utc,
            local_dt=local_dt,
            pre_dark_purge_minutes=pre_dark_purge_minutes,
        )
        return replace(shift, next_step_at_utc=next_at), None
    if now_utc < shift.next_step_at_utc:
        return shift, None

    if direction < 0 and not lock_light_off and math.isfinite(hours_on) and 0.0 < hours_on < 24.0:
        cur_utc, cur_anchor_utc, _ = _cycle_anchors_for_shift(
            current_time=shift.current_time,
            now_utc=now_utc,
            local_dt=local_dt,
        )
        cur_off_utc = cur_anchor_utc + timedelta(minutes=hours_on * 60.0)
        # Never apply a missed earlier-shift step during darkness or past the shortened-off
        # grace window; defer to the next shortened lights-off so darkness never shrinks.
        if cur_utc >= cur_off_utc or cur_utc > shift.next_step_at_utc + _EARLIER_SHIFT_FIRE_GRACE:
            deferred_at = compute_next_shift_step_at_utc(
                current_time=shift.current_time,
                step_direction=direction,
                step_minutes=step_mag,
                hours_on=hours_on,
                lock_light_off=lock_light_off,
                now_utc=now_utc,
                local_dt=local_dt,
                pre_dark_purge_minutes=pre_dark_purge_minutes,
            )
            return replace(shift, next_step_at_utc=deferred_at), None

    # Apply at most one step per tick even after multi-day outages so schedules never jump.
    new_current = add_minutes_to_time(shift.current_time, direction * step_mag)
    new_completed = shift.completed_steps + 1
    rem_after = signed_shortest_minutes_delta(new_current, shift.target_time)
    if rem_after == 0 or (rem_after * direction) <= 0:
        return None, shift.target_time

    next_step_mag = _effective_shift_step_minutes(
        remaining_abs_minutes=abs(rem_after),
        max_minutes_per_day=shift.max_minutes_per_day,
        hours_on=hours_on,
        step_direction=direction,
        lock_light_off=lock_light_off,
    )
    # For later shifts, probe past the just-extended lights-on time so today's new lights-on
    # boundary does not fire a second step minutes later on the same morning; guard < 12h for
    # multi-day outages landing right before today's new_current. Project from UTC so DST
    # transitions never suffer PEP-495 wall-clock drift.
    probe_offset = timedelta(minutes=step_mag, seconds=1) if direction > 0 else timedelta(seconds=1)
    probe_now = now_utc + probe_offset
    probe_local = _to_local_tz(probe_now, local_dt)
    next_at = compute_next_shift_step_at_utc(
        current_time=new_current,
        step_direction=direction,
        step_minutes=next_step_mag,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        now_utc=probe_now,
        local_dt=probe_local,
        pre_dark_purge_minutes=pre_dark_purge_minutes,
    )
    if direction > 0 and (next_at - now_utc) < timedelta(hours=12):
        skip_now = next_at + timedelta(seconds=1)
        next_at = compute_next_shift_step_at_utc(
            current_time=new_current,
            step_direction=direction,
            step_minutes=next_step_mag,
            hours_on=hours_on,
            lock_light_off=lock_light_off,
            now_utc=skip_now,
            local_dt=_to_local_tz(skip_now, local_dt),
            pre_dark_purge_minutes=pre_dark_purge_minutes,
        )
    rem_steps = max(1, math.ceil(abs(rem_after) / next_step_mag))
    return (
        replace(
            shift,
            current_time=new_current,
            completed_steps=new_completed,
            total_steps=max(shift.total_steps, new_completed + rem_steps),
            next_step_at_utc=next_at,
        ),
        None,
    )


def evaluate_effective_photoperiod(
    *,
    local_time: time,
    base_lights_on_time: time,
    shift: LightsOnShiftState | None,
    hours_on: float,
    lock_light_off: bool = False,
    pre_dark_purge_minutes: float = DEFAULT_PRE_DARK_PURGE_MINUTES,
    local_dt: datetime | None = None,
    now_utc: datetime | None = None,
) -> tuple[PhotoperiodWindow, datetime | None, time, float]:
    """Evaluate photoperiod window & next transition accounting for an active gradual shift.

    Returns ``(window, next_transition_utc, effective_lights_on_time, effective_hours_on)``.
    """
    effective_on = shift.current_time if shift is not None else base_lights_on_time
    effective_hours_on = hours_on

    if (
        shift is not None
        and shift.step_direction < 0
        and shift.next_step_at_utc is not None
        and not lock_light_off
        and 0.0 < hours_on < 24.0
        and now_utc is not None
    ):
        _, anchor_utc, _ = _cycle_anchors_for_shift(
            current_time=effective_on,
            now_utc=now_utc,
            local_dt=local_dt,
        )
        normal_off_utc = anchor_utc + timedelta(hours=hours_on)
        # When this cycle owns the upcoming earlier-shift lights-off, shorten hours_on so
        # sunset ramp and P2 pre-dark purge automatically align to the earlier cutoff.
        if anchor_utc < shift.next_step_at_utc <= normal_off_utc:
            effective_hours_on = max(
                0.5,
                (shift.next_step_at_utc - anchor_utc).total_seconds() / 3600.0,
            )

    window = evaluate_photoperiod_window(
        local_time,
        lights_on_time=effective_on,
        hours_on=effective_hours_on,
        lock_light_off=lock_light_off,
        pre_dark_purge_minutes=pre_dark_purge_minutes,
        local_dt=local_dt,
    )
    next_transition = (
        compute_next_light_transition_utc(
            now_utc=now_utc,
            local_time=local_time,
            lights_on_time=effective_on,
            hours_on=effective_hours_on,
            lock_light_off=lock_light_off,
            local_dt=local_dt,
        )
        if now_utc is not None
        else None
    )

    # During dark ahead of a later shift step, project the extended lights-on time directly
    # so countdowns and next_light_transition do not jump at the old boundary.
    if (
        shift is not None
        and shift.step_direction > 0
        and shift.next_step_at_utc is not None
        and not window.is_lights_on
        and next_transition is not None
        and abs((next_transition - shift.next_step_at_utc).total_seconds()) <= 60.0
    ):
        rem = abs(signed_shortest_minutes_delta(shift.current_time, shift.target_time))
        extra_m = _effective_shift_step_minutes(
            remaining_abs_minutes=rem,
            max_minutes_per_day=shift.max_minutes_per_day,
            hours_on=hours_on,
            step_direction=1,
            lock_light_off=lock_light_off,
        )
        next_transition = next_transition + timedelta(minutes=extra_m)
        window = replace(
            window,
            minutes_until_transition=round(window.minutes_until_transition + extra_m, 3),
        )

    return window, next_transition, effective_on, effective_hours_on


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


def evaluate_light_schedule(
    window: PhotoperiodWindow,
    params: LightScheduleParams,
) -> LightScheduleDecision:
    """Compute dead-zone-aware grow-light state, ramps, and P0/P1 thermal protection."""
    return compute_light_schedule_decision(
        window,
        hours_on=params.hours_on,
        lock_light_off=params.lock_light_off,
        canopy_temp_c=params.canopy_temp_c,
        min_dim_percent=params.min_dim_percent,
        max_dim_percent=params.max_dim_percent,
        intensity_mode=params.intensity_mode,
        phase_default_pct=params.phase_default_pct,
        measured_ppfd_umol=params.measured_ppfd_umol,
        target_ppfd_band=params.target_ppfd_band,
        current_light_pct=params.current_light_pct,
        ppfd_target_dim_pct=params.ppfd_target_dim_pct,
        freeze_ppfd_loop=params.freeze_ppfd_loop,
        sunrise_ramp_minutes=params.sunrise_ramp_minutes,
        sunset_ramp_minutes=params.sunset_ramp_minutes,
        thermal_dim_start_c=params.thermal_dim_start_c,
        thermal_critical_shutoff_c=params.thermal_critical_shutoff_c,
        thermal_shutoff_latched=params.thermal_shutoff_latched,
        thermal_shutoff_recovery_hysteresis_c=params.thermal_shutoff_recovery_hysteresis_c,
        missing_temp_light_cap_pct=params.missing_temp_light_cap_pct,
        inspection_dim_pct=params.inspection_dim_pct,
        dark_period_light_leak_guard=params.dark_period_light_leak_guard,
    )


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
    """Return ``(LimitInfo | None, ppfd_out_of_band)`` for user light max/min-dim bounds (#25)."""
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
    if intensity_mode is LightIntensityMode.PPFD_TARGET:
        if (
            ppfd_err < 0.0
            and rounded_level >= hard_ceiling - 0.1
            and 100.0 - rounded_level >= DEFAULT_LIMIT_MIN_DELTA_PCT
        ):
            return LimitInfo("light_max", 100.0, rounded_level), True
        if (
            ppfd_err > 0.0
            and rounded_level <= floor + 0.1
            and rounded_level >= DEFAULT_LIMIT_MIN_DELTA_PCT
        ):
            return LimitInfo("light_min_dim", 0.0, rounded_level), True
        return None, False
    if intensity_mode is LightIntensityMode.PHASE_PRESET:
        if phase_default_pct - rounded_level >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return (
                LimitInfo("light_max", round(phase_default_pct, 1), rounded_level),
                ppfd_err < 0.0,
            )
        return None, False
    if (
        ppfd_err < 0.0
        and rounded_level >= hard_ceiling - 0.1
        and 100.0 - rounded_level >= DEFAULT_LIMIT_MIN_DELTA_PCT
    ):
        return LimitInfo("light_max", 100.0, rounded_level), True
    return None, False


def _finite_or_default(value: float, default: float) -> float:
    return value if math.isfinite(value) else default


def _finite_or_none(value: float | None) -> float | None:
    return value if (value is not None and math.isfinite(value)) else None


def compute_light_schedule_decision(
    window: PhotoperiodWindow,
    *,
    hours_on: float,
    lock_light_off: bool = False,
    canopy_temp_c: float | None = None,
    min_dim_percent: float = DEFAULT_MIN_DIM_PERCENT,
    max_dim_percent: float = DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    intensity_mode: LightIntensityMode = LightIntensityMode.MANUAL_PERCENT,
    phase_default_pct: float = 100.0,
    measured_ppfd_umol: float | None = None,
    target_ppfd_band: RangeBand | None = None,
    current_light_pct: float | None = None,
    ppfd_target_dim_pct: float | None = None,
    freeze_ppfd_loop: bool = False,
    sunrise_ramp_minutes: float = DEFAULT_SUNRISE_RAMP_MINUTES,
    sunset_ramp_minutes: float = DEFAULT_SUNSET_RAMP_MINUTES,
    thermal_dim_start_c: float = DEFAULT_THERMAL_DIM_START_TEMP_C,
    thermal_critical_shutoff_c: float = DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C,
    thermal_shutoff_latched: bool = False,
    thermal_shutoff_recovery_hysteresis_c: float = DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C,
    missing_temp_light_cap_pct: float | None = None,
    inspection_dim_pct: float | None = None,
    dark_period_light_leak_guard: bool = False,
) -> LightScheduleDecision:
    """Compute dead-zone-aware grow-light state, ramps, and P0/P1 thermal protection."""
    # Sanitize non-finite inputs so NaN/Inf can never unlatch P0 thermal shutoff or bypass P1 derating.
    canopy_temp_c = _finite_or_none(canopy_temp_c)
    hours_on = _finite_or_default(hours_on, 0.0)
    thermal_dim_start_c = _finite_or_default(thermal_dim_start_c, DEFAULT_THERMAL_DIM_START_TEMP_C)
    thermal_critical_shutoff_c = _finite_or_default(
        thermal_critical_shutoff_c, DEFAULT_THERMAL_CRITICAL_SHUTOFF_TEMP_C
    )
    thermal_shutoff_recovery_hysteresis_c = _finite_or_default(
        thermal_shutoff_recovery_hysteresis_c, DEFAULT_THERMAL_SHUTOFF_RECOVERY_HYSTERESIS_C
    )
    missing_temp_light_cap_pct = _finite_or_none(missing_temp_light_cap_pct)
    inspection_dim_pct = _finite_or_none(inspection_dim_pct)

    preserved_ppfd_target = (
        ppfd_target_dim_pct if intensity_mode is LightIntensityMode.PPFD_TARGET else None
    )

    # P0 thermal cutoff overrides all modes; once latched, require a confirmed safe reading
    # below hysteresis to clear — never unlatch while canopy temp is missing (sensor may have failed).
    shutoff_threshold_c = (
        thermal_critical_shutoff_c - max(0.0, thermal_shutoff_recovery_hysteresis_c)
        if thermal_shutoff_latched
        else thermal_critical_shutoff_c
    )
    if (thermal_shutoff_latched and canopy_temp_c is None) or (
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

    # Defense-in-depth (Invariant #4): refuse inspection light during guarded flowering dark
    # periods even if a caller passes a non-zero inspection_dim_pct.
    inspection_dark_blocked = dark_period_light_leak_guard and not window.is_lights_on
    if inspection_dim_pct is not None and inspection_dim_pct > 0.0 and not inspection_dark_blocked:
        level = min(hard_ceiling, max(floor, inspection_dim_pct))
        return LightScheduleDecision(
            turn_on=True,
            level_pct=round(level, 1),
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            reason_key="inspection_light_dim",
            ppfd_target_dim_pct=preserved_ppfd_target,
        )

    if lock_light_off or not window.is_lights_on or hours_on <= 0.0:
        # Clear learned PPFD target on drying/curing lock, but preserve it across normal nights.
        return LightScheduleDecision(
            turn_on=False,
            level_pct=0.0,
            priority=(
                PriorityTier.P1_CROP_AND_MOLD_GUARD
                if lock_light_off
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            reason_key="drying_light_locked" if lock_light_off else "dark_period",
            ppfd_target_dim_pct=None if lock_light_off else preserved_ppfd_target,
        )

    phase_target = max(floor, min(hard_ceiling, phase_default_pct))
    in_ramp = hours_on < 24.0 and (
        (sunrise_ramp_minutes > 0.0 and window.minutes_into_period < sunrise_ramp_minutes)
        or (sunset_ramp_minutes > 0.0 and window.minutes_until_transition < sunset_ramp_minutes)
    )
    thermal_dim_active = (
        canopy_temp_c is not None
        and canopy_temp_c > thermal_dim_start_c
        and thermal_critical_shutoff_c > thermal_dim_start_c
    )
    missing_temp_active = canopy_temp_c is None and missing_temp_light_cap_pct is not None

    next_ppfd_target: float | None = None
    ppfd_occluded = False
    reason = "photoperiod_day"
    if intensity_mode is LightIntensityMode.PHASE_PRESET:
        ceiling = phase_target
        reason = "phase_light_preset"
    elif intensity_mode is LightIntensityMode.PPFD_TARGET:
        ceiling, ppfd_occluded = _compute_ppfd_closed_loop_ceiling(
            floor=floor,
            hard_ceiling=hard_ceiling,
            phase_target=phase_target,
            in_ramp=in_ramp,
            thermal_dim_active=thermal_dim_active,
            # Freeze PPFD loop during temp sensor outage so it never ramps into blind derating.
            freeze_ppfd_loop=freeze_ppfd_loop or missing_temp_active,
            measured_ppfd_umol=measured_ppfd_umol,
            target_ppfd_band=target_ppfd_band,
            current_light_pct=current_light_pct,
            ppfd_target_dim_pct=ppfd_target_dim_pct,
        )
        next_ppfd_target = ceiling
        reason = "ppfd_closed_loop"
    else:
        ceiling = hard_ceiling

    # Ramps start at driver dead-zone floor; overlapping short-day ramps take the lower curve.
    level = ceiling
    unconstrained_ramp_level: float | None = None
    if hours_on < 24.0:
        in_sunrise = (
            sunrise_ramp_minutes > 0.0 and window.minutes_into_period < sunrise_ramp_minutes
        )
        in_sunset = (
            sunset_ramp_minutes > 0.0 and window.minutes_until_transition < sunset_ramp_minutes
        )
        sunrise_frac = (
            max(0.0, window.minutes_into_period) / sunrise_ramp_minutes if in_sunrise else 1.0
        )
        sunset_frac = (
            max(0.0, window.minutes_until_transition) / sunset_ramp_minutes if in_sunset else 1.0
        )
        sunrise_lvl = floor + (ceiling - floor) * sunrise_frac if in_sunrise else ceiling
        sunset_lvl = floor + (ceiling - floor) * sunset_frac if in_sunset else ceiling
        if in_sunrise and (not in_sunset or sunrise_lvl <= sunset_lvl):
            level = sunrise_lvl
            unconstrained_ramp_level = ceiling * sunrise_frac
            reason = "sunrise_ramp"
        elif in_sunset:
            level = sunset_lvl
            unconstrained_ramp_level = ceiling * sunset_frac
            reason = "sunset_ramp"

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
        intensity_mode=intensity_mode,
        phase_default_pct=phase_default_pct,
        unconstrained_ramp_level=unconstrained_ramp_level,
        measured_ppfd_umol=measured_ppfd_umol,
        target_ppfd_band=target_ppfd_band,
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


def integrate_dli_step(
    accumulated_dli_mol_m2_d: float,
    *,
    dt_seconds: float,
    is_lights_on: bool,
    measured_ppfd_umol: float | None,
    nominal_ppfd_umol: float | None,
    dim_level_pct: float | None,
) -> float:
    """Integrate Daily Light Integral (``mol/m²/d``) over ``dt_seconds``."""
    safe_acc = (
        max(0.0, accumulated_dli_mol_m2_d) if math.isfinite(accumulated_dli_mol_m2_d) else 0.0
    )
    if not math.isfinite(dt_seconds) or dt_seconds <= 0.0 or not is_lights_on:
        return round(safe_acc, 4)

    if (
        measured_ppfd_umol is not None
        and math.isfinite(measured_ppfd_umol)
        and measured_ppfd_umol >= 0.0
    ):
        effective_ppfd = measured_ppfd_umol
    elif (
        nominal_ppfd_umol is not None
        and math.isfinite(nominal_ppfd_umol)
        and nominal_ppfd_umol > 0.0
    ):
        # None means a non-dimmable relay at 100% nominal output; non-finite input fails to 0.
        if dim_level_pct is None or not math.isfinite(dim_level_pct):
            scale = 1.0 if dim_level_pct is None else 0.0
        else:
            scale = min(1.0, max(0.0, dim_level_pct / 100.0))
        effective_ppfd = nominal_ppfd_umol * scale
    else:
        return round(safe_acc, 4)

    delta_mol = (effective_ppfd * dt_seconds) / _UMOL_PER_MOL
    return round(safe_acc + delta_mol, 4)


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
    events: list[SafetyEvent] = []

    if observed_power_w is not None and math.isfinite(observed_power_w):
        # Scale fault wattage floor when dimmed (down to 1.5 W) to prevent false ramp alarms.
        effective_min_watts = (
            min(
                lamp_fault_min_watts,
                max(1.5, lamp_fault_min_watts * (max(1.0, target_level_pct) / 100.0)),
            )
            if (target_level_pct is not None and target_level_pct < 100.0)
            else lamp_fault_min_watts
        )
        if scheduled_on and observed_power_w < effective_min_watts:
            events.append(
                SafetyEvent(
                    code="grow_light_no_power",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key="grow_light_zero_wattage_while_scheduled_on",
                )
            )
        # Shared power sensors carry other loads at night and cannot isolate a stuck lamp relay.
        elif (
            not scheduled_on
            and not power_sensor_shared
            and observed_power_w > ghost_power_max_watts
        ):
            events.append(
                SafetyEvent(
                    code="grow_light_stuck_on",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="grow_light_drawing_power_during_dark_period",
                )
            )

    # Prefer explicit in_dark_period so daytime thermal cutoffs do not trigger dark-leak alerts.
    is_dark = (not scheduled_on) if in_dark_period is None else in_dark_period
    if is_dark and dark_period_light_leak_guard and not maintenance_pause_active:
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
        if observed_light_on and (
            minutes_into_period is None or minutes_into_period >= _DARK_LAMP_ON_GRACE_MINUTES
        ):
            events.append(
                SafetyEvent(
                    code="flowering_dark_period_light_on",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="grow_light_on_during_flowering_dark_period",
                )
            )

    return tuple(events)
