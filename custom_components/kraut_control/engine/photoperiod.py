"""Reboot-safe wall-clock photoperiod scheduler, DST anchors, shifts, and DLI."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from typing import Final, TypeIs

from ..coercion import ensure_utc
from ..const import (
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DEFAULT_PRE_DARK_PURGE_MINUTES,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
)
from .models import (
    ControllerStatus,
    LightsOnShiftState,
    OperatingMode,
)

_MINUTES_PER_DAY: Final = 1440.0
_UMOL_PER_MOL: Final = 1_000_000.0
_EARLIER_SHIFT_FIRE_GRACE: Final = timedelta(minutes=2)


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
        and ensure_utc(inspection_until) > ensure_utc(now_utc)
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


def _is_tz_aware(dt: datetime | None) -> TypeIs[datetime]:
    """Return True when ``dt`` is timezone-aware with a valid UTC offset."""
    return dt is not None and dt.tzinfo is not None and dt.utcoffset() is not None


def _local_wall_to_utc(local_date: date, wall_time: time, tz: tzinfo) -> datetime:
    """Resolve a local wall date/time in ``tz`` to UTC with PEP-495 ``fold=0``."""
    clean_time = (
        wall_time.replace(tzinfo=None, fold=0)
        if wall_time.fold or wall_time.tzinfo is not None
        else wall_time
    )
    return datetime.combine(local_date, clean_time, tzinfo=tz).astimezone(UTC)


def resolve_local_cycle_anchors(
    local_dt: datetime,
    lights_on_time: time,
) -> tuple[datetime, datetime, datetime, str]:
    """Return ``(now_utc, anchor_utc, next_on_utc, cycle_start_date)`` bracketing ``local_dt``.

    Always satisfies ``anchor_utc <= now_utc < next_on_utc`` (including pre-midnight DST
    spring-forward gaps) and treats naive ``local_dt`` deterministically as UTC.
    """
    ref_local = local_dt if _is_tz_aware(local_dt) else ensure_utc(local_dt)
    tz = ref_local.tzinfo
    assert tz is not None
    now_utc = ref_local.astimezone(UTC)
    today = ref_local.date()
    today_on_utc = _local_wall_to_utc(today, lights_on_time, tz)
    if now_utc >= today_on_utc:
        anchor_utc = today_on_utc
        next_on_utc = _local_wall_to_utc(today + timedelta(days=1), lights_on_time, tz)
    else:
        prev_on_utc = _local_wall_to_utc(today - timedelta(days=1), lights_on_time, tz)
        if now_utc >= prev_on_utc:
            anchor_utc = prev_on_utc
            next_on_utc = today_on_utc
        else:
            # A pre-midnight DST spring-forward gap (e.g. America/Nuuk 23:00->00:00) can
            # push yesterday's nonexistent wall time past now_utc into today.
            anchor_utc = _local_wall_to_utc(today - timedelta(days=2), lights_on_time, tz)
            next_on_utc = prev_on_utc
    cycle_start_date = anchor_utc.astimezone(tz).date().isoformat()
    return now_utc, anchor_utc, next_on_utc, cycle_start_date


def _sanitize_purge_minutes(pre_dark_purge_minutes: float) -> float:
    """Clamp ``pre_dark_purge_minutes`` to finite ``[0, 1440]`` so NaN/Inf cannot poison timers."""
    if not math.isfinite(pre_dark_purge_minutes) or pre_dark_purge_minutes <= 0.0:
        return 0.0
    return min(pre_dark_purge_minutes, _MINUTES_PER_DAY)


def _min_lit_minutes(on_minutes: float) -> float:
    """Return minimum lit duration (minutes) preserved when shifting lights-on earlier."""
    return 60.0 if on_minutes > 60.0 else max(0.0, on_minutes / 2.0)


def _evaluate_photoperiod_with_transition(
    local_time: time,
    *,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool = False,
    pre_dark_purge_minutes: float = DEFAULT_PRE_DARK_PURGE_MINUTES,
    local_dt: datetime | None = None,
    now_utc: datetime | None = None,
) -> tuple[PhotoperiodWindow, datetime | None]:
    """Evaluate photoperiod window and optional next transition from a single anchor lookup."""
    # Return full-day sentinel durations for 0/24 and 24/0 so ramps and purges never trigger.
    if lock_light_off or not math.isfinite(hours_on) or hours_on <= 0.0:
        return (
            PhotoperiodWindow(
                is_lights_on=False,
                minutes_into_period=_MINUTES_PER_DAY,
                minutes_until_transition=_MINUTES_PER_DAY,
                in_pre_dark_purge=False,
            ),
            None,
        )

    if hours_on >= 24.0:
        return (
            PhotoperiodWindow(
                is_lights_on=True,
                minutes_into_period=_MINUTES_PER_DAY,
                minutes_until_transition=_MINUTES_PER_DAY,
                in_pre_dark_purge=False,
            ),
            None,
        )

    on_duration_m = hours_on * 60.0
    dark_duration_m = _MINUTES_PER_DAY - on_duration_m
    safe_purge_m = _sanitize_purge_minutes(pre_dark_purge_minutes)

    if _is_tz_aware(local_dt):
        cur_utc, anchor_utc, next_on_utc, cycle_start_date = resolve_local_cycle_anchors(
            local_dt, lights_on_time
        )
        elapsed_since_on = max(0.0, (cur_utc - anchor_utc).total_seconds() / 60.0)
        # Add on_duration in UTC from local anchor so DST transitions preserve exact light hours.
        off_utc = anchor_utc + timedelta(minutes=on_duration_m)
        if off_utc >= next_on_utc or elapsed_since_on < on_duration_m:
            # On a 23h DST spring-forward day with hours_on >= 23h, lights stay on into the
            # next cycle without turning off at next_on_utc.
            target_off_utc = (
                next_on_utc + timedelta(minutes=on_duration_m)
                if off_utc >= next_on_utc
                else off_utc
            )
            until_off = max(0.0, (target_off_utc - cur_utc).total_seconds() / 60.0)
            in_purge = safe_purge_m > 0.0 and until_off <= safe_purge_m
            return (
                PhotoperiodWindow(
                    is_lights_on=True,
                    minutes_into_period=round(elapsed_since_on, 3),
                    minutes_until_transition=round(until_off, 3),
                    in_pre_dark_purge=in_purge,
                    cycle_start_date=cycle_start_date,
                ),
                target_off_utc if now_utc is not None else None,
            )
        into_dark = elapsed_since_on - on_duration_m
        until_on = max(0.0, (next_on_utc - cur_utc).total_seconds() / 60.0)
        return (
            PhotoperiodWindow(
                is_lights_on=False,
                minutes_into_period=round(into_dark, 3),
                minutes_until_transition=round(until_on, 3),
                in_pre_dark_purge=False,
                cycle_start_date=cycle_start_date,
            ),
            next_on_utc if now_utc is not None else None,
        )

    elapsed_since_on = (time_to_minutes(local_time) - time_to_minutes(lights_on_time)) % (
        _MINUTES_PER_DAY
    )
    if elapsed_since_on < on_duration_m:
        until_transition = on_duration_m - elapsed_since_on
        in_purge = safe_purge_m > 0.0 and until_transition <= safe_purge_m
        window = PhotoperiodWindow(
            is_lights_on=True,
            minutes_into_period=round(elapsed_since_on, 3),
            minutes_until_transition=round(until_transition, 3),
            in_pre_dark_purge=in_purge,
        )
    else:
        into_dark = elapsed_since_on - on_duration_m
        until_transition = dark_duration_m - into_dark
        window = PhotoperiodWindow(
            is_lights_on=False,
            minutes_into_period=round(into_dark, 3),
            minutes_until_transition=round(until_transition, 3),
            in_pre_dark_purge=False,
        )
    # Add unrounded until_transition so rounding minutes to 3 decimals cannot truncate 1s early.
    next_transition = (
        (ensure_utc(now_utc) + timedelta(minutes=until_transition)).replace(microsecond=0)
        if now_utc is not None
        else None
    )
    return window, next_transition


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
    window, _ = _evaluate_photoperiod_with_transition(
        local_time,
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        pre_dark_purge_minutes=pre_dark_purge_minutes,
        local_dt=local_dt,
    )
    return window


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
    _, next_transition = _evaluate_photoperiod_with_transition(
        local_time,
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=lock_light_off,
        pre_dark_purge_minutes=0.0,
        local_dt=local_dt,
        now_utc=now_utc,
    )
    return next_transition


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
    return target_utc.astimezone(local_dt.tzinfo) if _is_tz_aware(local_dt) else None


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
        min_lit_m = int(_min_lit_minutes(on_m))
        capped = min(capped, max(1, on_m - min_lit_m))
    return max(1, capped)


def _cycle_anchors_for_shift(
    *,
    current_time: time,
    now_utc: datetime,
    local_dt: datetime | None,
) -> tuple[datetime, datetime, datetime]:
    """Return ``(cur_utc, anchor_utc, next_on_utc)`` using local tz when available, else UTC."""
    ref_dt = local_dt if _is_tz_aware(local_dt) else ensure_utc(now_utc)
    cur_utc, anchor_utc, next_on_utc, _ = resolve_local_cycle_anchors(ref_dt, current_time)
    return cur_utc, anchor_utc, next_on_utc


def _compute_next_shift_step_at_utc(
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
    short_on_m = max(_min_lit_minutes(on_m), on_m - float(step_minutes))
    guard_margin = timedelta(minutes=max(1.0, _sanitize_purge_minutes(pre_dark_purge_minutes)))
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
    next_step_at = _compute_next_shift_step_at_utc(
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
    safe_now_utc = ensure_utc(now_utc)
    direction = 1 if shift.step_direction >= 0 else -1
    step_mag = _effective_shift_step_minutes(
        remaining_abs_minutes=abs(remaining),
        max_minutes_per_day=shift.max_minutes_per_day,
        hours_on=hours_on,
        step_direction=direction,
        lock_light_off=lock_light_off,
    )

    def _next_step_at(
        cur_time: time,
        step_m: int,
        *,
        ref_utc: datetime = safe_now_utc,
        ref_local: datetime | None = local_dt,
    ) -> datetime:
        return _compute_next_shift_step_at_utc(
            current_time=cur_time,
            step_direction=direction,
            step_minutes=step_m,
            hours_on=hours_on,
            lock_light_off=lock_light_off,
            now_utc=ref_utc,
            local_dt=ref_local,
            pre_dark_purge_minutes=pre_dark_purge_minutes,
        )

    if shift.next_step_at_utc is None:
        return replace(shift, next_step_at_utc=_next_step_at(shift.current_time, step_mag)), None
    next_step_utc = ensure_utc(shift.next_step_at_utc)
    if safe_now_utc < next_step_utc:
        return shift, None

    if direction < 0 and not lock_light_off and math.isfinite(hours_on) and 0.0 < hours_on < 24.0:
        cur_utc, cur_anchor_utc, _ = _cycle_anchors_for_shift(
            current_time=shift.current_time,
            now_utc=safe_now_utc,
            local_dt=local_dt,
        )
        cur_off_utc = cur_anchor_utc + timedelta(minutes=hours_on * 60.0)
        # Never apply a missed earlier-shift step during darkness or past the shortened-off
        # grace window; defer to the next shortened lights-off so darkness never shrinks.
        if cur_utc >= cur_off_utc or cur_utc > next_step_utc + _EARLIER_SHIFT_FIRE_GRACE:
            return (
                replace(shift, next_step_at_utc=_next_step_at(shift.current_time, step_mag)),
                None,
            )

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
    probe_now = safe_now_utc + probe_offset
    next_at = _next_step_at(
        new_current,
        next_step_mag,
        ref_utc=probe_now,
        ref_local=_to_local_tz(probe_now, local_dt),
    )
    if direction > 0 and (next_at - safe_now_utc) < timedelta(hours=12):
        skip_now = next_at + timedelta(seconds=1)
        next_at = _next_step_at(
            new_current,
            next_step_mag,
            ref_utc=skip_now,
            ref_local=_to_local_tz(skip_now, local_dt),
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


def _project_later_shift_transition_utc(
    next_transition: datetime,
    *,
    current_time: time,
    extra_minutes: int,
    local_dt: datetime | None,
) -> datetime:
    """Project a later-shifted lights-on UTC instant, honoring DST when ``local_dt`` is aware."""
    if not _is_tz_aware(local_dt):
        return next_transition + timedelta(minutes=extra_minutes)
    stepped_time = add_minutes_to_time(current_time, extra_minutes)
    t_utc, _, stepped_next_on_utc, _ = resolve_local_cycle_anchors(
        next_transition.astimezone(local_dt.tzinfo),
        stepped_time,
    )
    # If the unshifted wall time sprang forward to or past the stepped wall time, lights turn on
    # at next_transition rather than waiting ~24h for tomorrow's cycle.
    if (stepped_next_on_utc - t_utc) > timedelta(hours=12):
        return next_transition
    return stepped_next_on_utc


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
    shift_step_utc = (
        ensure_utc(shift.next_step_at_utc)
        if shift is not None and shift.next_step_at_utc is not None
        else None
    )

    if (
        shift is not None
        and shift.step_direction < 0
        and shift_step_utc is not None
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
        if anchor_utc < shift_step_utc <= normal_off_utc:
            min_hours_on = _min_lit_minutes(hours_on * 60.0) / 60.0
            effective_hours_on = max(
                min_hours_on,
                (shift_step_utc - anchor_utc).total_seconds() / 3600.0,
            )

    window, next_transition = _evaluate_photoperiod_with_transition(
        local_time,
        lights_on_time=effective_on,
        hours_on=effective_hours_on,
        lock_light_off=lock_light_off,
        pre_dark_purge_minutes=pre_dark_purge_minutes,
        local_dt=local_dt,
        now_utc=now_utc,
    )

    # During dark ahead of a later shift step, project the extended lights-on time directly
    # so countdowns and next_light_transition do not jump at the old boundary.
    if (
        shift is not None
        and shift.step_direction > 0
        and shift_step_utc is not None
        and not window.is_lights_on
        and next_transition is not None
        and abs((next_transition - shift_step_utc).total_seconds()) <= 60.0
    ):
        rem = abs(signed_shortest_minutes_delta(shift.current_time, shift.target_time))
        if rem > 0:
            extra_m = _effective_shift_step_minutes(
                remaining_abs_minutes=rem,
                max_minutes_per_day=shift.max_minutes_per_day,
                hours_on=hours_on,
                step_direction=1,
                lock_light_off=lock_light_off,
            )
            projected_transition = _project_later_shift_transition_utc(
                next_transition,
                current_time=shift.current_time,
                extra_minutes=extra_m,
                local_dt=local_dt,
            )
            added_m = max(0.0, (projected_transition - next_transition).total_seconds() / 60.0)
            next_transition = projected_transition
            window = replace(
                window,
                minutes_until_transition=round(window.minutes_until_transition + added_m, 3),
            )

    return window, next_transition, effective_on, effective_hours_on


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
        if dim_level_pct is None:
            scale = 1.0
        elif not math.isfinite(dim_level_pct):
            scale = 0.0
        else:
            scale = min(1.0, max(0.0, dim_level_pct / 100.0))
        effective_ppfd = nominal_ppfd_umol * scale
    else:
        return round(safe_acc, 4)

    delta_mol = (effective_ppfd / _UMOL_PER_MOL) * dt_seconds
    total = safe_acc + delta_mol
    return round(total, 4) if math.isfinite(total) else round(safe_acc, 4)
