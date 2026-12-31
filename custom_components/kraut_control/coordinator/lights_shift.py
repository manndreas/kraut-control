"""Gradual daily lights-on schedule shift orchestration for KrautControlCoordinator."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import datetime, time
from typing import TYPE_CHECKING, Literal, Required, TypedDict

from homeassistant.exceptions import ServiceValidationError
from homeassistant.util import dt as dt_util

from ..coercion import dt_to_iso, ensure_utc, is_finite_number, is_strict_int
from ..const import (
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DOMAIN,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
)
from ..engine import (
    LightsOnShiftState,
    create_lights_on_shift,
)
from ..frontend import async_notify_frontend_update

if TYPE_CHECKING:
    from . import KrautControlCoordinator

__all__ = (
    "LightsOnShiftResult",
    "async_shift_lights_on_time",
)


class LightsOnShiftResult(TypedDict, total=False):
    """Structured response payload returned by ``async_shift_lights_on_time``."""

    active: Required[bool]
    current_time: Required[str]
    cancelled: bool
    start_time: str
    target_time: str
    max_minutes_per_day: int
    direction: Literal["later", "earlier"]
    completed_steps: int
    total_steps: int
    next_step_at_utc: str | None


def _clamp_shift_step_minutes(raw: object) -> int:
    """Coerce ``raw`` to a valid daily shift step in minutes."""
    if is_strict_int(raw):
        return max(
            MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
            min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, raw),
        )
    if is_finite_number(raw):
        return max(
            MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
            min(MAX_LIGHTS_ON_SHIFT_STEP_MINUTES, int(raw)),
        )
    return DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES


async def _async_persist_lights_on_shift(
    coord: KrautControlCoordinator,
    next_shift: LightsOnShiftState | None,
) -> None:
    """Persist ``next_shift`` onto ``coord.stored_state.counters`` with rollback on error."""
    prev_counters = coord.stored_state.counters
    coord.stored_state.counters = replace(prev_counters, lights_on_shift=next_shift)
    try:
        await coord.store.async_save(coord.stored_state)
    except BaseException:
        coord.stored_state.counters = prev_counters
        raise


def _build_active_shift_payload(shift: LightsOnShiftState) -> LightsOnShiftResult:
    """Build the response payload describing an active gradual lights-on shift."""
    return {
        "active": True,
        "start_time": shift.start_time.strftime("%H:%M"),
        "current_time": shift.current_time.strftime("%H:%M"),
        "target_time": shift.target_time.strftime("%H:%M"),
        "max_minutes_per_day": shift.max_minutes_per_day,
        "direction": "later" if shift.step_direction >= 0 else "earlier",
        "completed_steps": shift.completed_steps,
        "total_steps": shift.total_steps,
        "next_step_at_utc": dt_to_iso(shift.next_step_at_utc),
    }


async def _async_cancel_lights_on_shift(
    coord: KrautControlCoordinator,
    *,
    prev_shift: LightsOnShiftState | None,
    effective_current: time,
) -> LightsOnShiftResult:
    """Cancel an active gradual shift under ``tick_lock`` while preserving reached time."""
    if prev_shift is not None:
        await _async_persist_lights_on_shift(coord, None)
        # Persist reached lights_on_time after store save so cancelling never jumps backwards.
        coord._sync_active_entry_lights_on_time(prev_shift.current_time)
        coord.emit_lifecycle_activity(
            kind="lights_on_shift_cancelled",
            reason_key="lights_on_shift_cancelled",
            from_state=prev_shift.target_time.strftime("%H:%M"),
            to_state=prev_shift.current_time.strftime("%H:%M"),
        )
    return {
        "active": False,
        "cancelled": prev_shift is not None,
        "current_time": effective_current.strftime("%H:%M"),
    }


async def _async_start_lights_on_shift(
    coord: KrautControlCoordinator,
    *,
    effective_current: time,
    target_time: time | None,
    max_minutes_per_day: int,
    now_utc: datetime,
    local_dt: datetime,
    pre_dark_purge_minutes: float,
) -> LightsOnShiftResult:
    """Start or update a gradual shift under ``tick_lock``."""
    if target_time is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="shift_target_time_required",
        )
    targets = coord.build_effective_targets()
    step_cap = _clamp_shift_step_minutes(max_minutes_per_day)
    new_shift = create_lights_on_shift(
        current_time=effective_current,
        target_time=target_time,
        max_minutes_per_day=step_cap,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        now_utc=now_utc,
        local_dt=local_dt,
        pre_dark_purge_minutes=pre_dark_purge_minutes,
    )
    await _async_persist_lights_on_shift(coord, new_shift)
    if new_shift is None:
        target_hhmm = time(target_time.hour, target_time.minute)
        coord._sync_active_entry_lights_on_time(target_hhmm)
        formatted = target_hhmm.strftime("%H:%M")
        return {
            "active": False,
            "current_time": formatted,
            "target_time": formatted,
        }
    coord.emit_lifecycle_activity(
        kind="lights_on_shift_started",
        reason_key="lights_on_shift_started",
        from_state=new_shift.current_time.strftime("%H:%M"),
        to_state=new_shift.target_time.strftime("%H:%M"),
        detail=f"{new_shift.max_minutes_per_day} min/d",
    )
    return _build_active_shift_payload(new_shift)


async def async_shift_lights_on_time(
    coord: KrautControlCoordinator,
    *,
    target_time: time | None = None,
    max_minutes_per_day: int = DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    cancel: bool = False,
    notify_frontend: Callable[..., None] = async_notify_frontend_update,
) -> LightsOnShiftResult:
    """Start, update, or cancel a gradual daily shift of ``lights_on_time``."""
    async with coord.tick_lock:
        now_utc = ensure_utc(dt_util.utcnow())
        local_dt = dt_util.as_local(now_utc)
        prev_shift = coord.stored_state.counters.lights_on_shift
        cfg = coord.build_controller_config()
        effective_current = (
            prev_shift.current_time if prev_shift is not None else cfg.lights_on_time
        )
        if cancel:
            result_payload = await _async_cancel_lights_on_shift(
                coord,
                prev_shift=prev_shift,
                effective_current=effective_current,
            )
        else:
            result_payload = await _async_start_lights_on_shift(
                coord,
                effective_current=effective_current,
                target_time=target_time,
                max_minutes_per_day=max_minutes_per_day,
                now_utc=now_utc,
                local_dt=local_dt,
                pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
            )
    await coord.async_refresh()
    notify_frontend(coord.hass, entry_id=coord.entry.entry_id, topic="config")
    return result_payload
