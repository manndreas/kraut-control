"""24-hour light-cycle widget payload builder for ``kraut_control/light_cycle``."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...adapters import HardwareAdapter
from ...advisors.capabilities import is_grow_light_dimmable
from ...bindings import get_role_control
from ...coercion import (
    clamp_finite_float,
    ensure_utc,
    opt_str,
    safe_int,
    strict_finite_float,
)
from ...const import (
    CONF_GENETICS_TYPE,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
)
from ...engine import (
    ActuatorRole,
    GeneticsType,
    LightsOnShiftState,
    is_manual_inspection_light_active,
    time_to_minutes,
)
from ...engine.photoperiod import is_time_in_window
from ...entity_state import is_missing_or_unavailable
from ...i18n import t_or
from ..schemas import (
    LightCycleMode,
    LightCyclePayload,
    LightsOnShiftPayload,
    TransitionAction,
)
from .common import _format_hhmm, resolve_widget_context

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData
    from ...persistence import StoredGrowboxState

_HOURS_PER_DAY: Final = 24.0
_MINUTES_PER_DAY: Final = 1440.0
_SAFETY_THERMAL_DIMMING: Final = "high_temperature_dimming"
_SAFETY_THERMAL_SHUTOFF: Final = "critical_over_temperature"


@dataclass(frozen=True, slots=True)
class _CycleSchedule:
    """Sanitized photoperiod mode and bounded day/night hour totals."""

    mode: LightCycleMode
    next_action: TransitionAction | None
    hours_on: float
    effective_hours_on: float
    exact_effective_hours_on: float
    hours_off: float


def _clamp_minutes(value: float, *, decimals: int = 1) -> float:
    """Clamp a minute duration to finite ``[0, 1440]`` without ``-0.0``."""
    return round(clamp_finite_float(value, minimum=0.0, maximum=_MINUTES_PER_DAY), decimals) + 0.0


def _serialize_lights_on_shift(
    shift: LightsOnShiftState | None,
) -> LightsOnShiftPayload | None:
    """Serialize an active gradual ``lights_on_time`` shift with bounded step counters."""
    if shift is None:
        return None
    total_steps = max(1, safe_int(shift.total_steps, 1))
    completed_steps = min(total_steps, max(0, safe_int(shift.completed_steps, 0)))
    max_minutes_per_day = max(
        1,
        safe_int(shift.max_minutes_per_day, DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES),
    )
    return {
        "start_time": shift.start_time.strftime("%H:%M"),
        "current_time": shift.current_time.strftime("%H:%M"),
        "target_time": shift.target_time.strftime("%H:%M"),
        "max_minutes_per_day": max_minutes_per_day,
        "direction": "later" if shift.step_direction >= 0 else "earlier",
        "completed_steps": completed_steps,
        "total_steps": total_steps,
    }


def _resolve_light_adapter(
    adapters: Mapping[str, HardwareAdapter],
    grow_light_eid: str,
) -> HardwareAdapter | None:
    """Look up the grow-light adapter across role-prefixed, exact, and lowercase keys."""
    lowered = grow_light_eid.lower()
    if (prefixed := adapters.get(f"{ActuatorRole.GROW_LIGHT.value}:{lowered}")) is not None:
        return prefixed
    return adapters.get(grow_light_eid) or adapters.get(lowered)


def _is_light_entity_unavailable(
    hass: HomeAssistant,
    light_adapter: HardwareAdapter | None,
    grow_light_eid: str,
) -> bool:
    """Return True when any watched entity of the grow light is missing or unavailable."""
    watched = (
        light_adapter.watched_entity_ids
        if light_adapter is not None and light_adapter.watched_entity_ids
        else (grow_light_eid,)
    )
    return any(is_missing_or_unavailable(hass, eid) for eid in watched)


def _read_light_telemetry(
    hass: HomeAssistant,
    adapters: Mapping[str, HardwareAdapter],
    grow_light_eid: str | None,
    now_utc: datetime,
) -> tuple[bool | None, bool, float | None, float | None, str | None]:
    """Read live grow-light state, availability, dimming percent, and power draw."""
    clean_eid = opt_str(grow_light_eid)
    if clean_eid is None:
        return None, False, None, None, None
    light_adapter = _resolve_light_adapter(adapters, clean_eid)
    is_unavailable = _is_light_entity_unavailable(hass, light_adapter, clean_eid)
    if light_adapter is None:
        return None, is_unavailable, None, None, None
    light_snap = light_adapter.read_snapshot(now_utc=ensure_utc(now_utc))
    raw_power = strict_finite_float(light_snap.power_w)
    current_light_power_w = (
        round(raw_power, 1) + 0.0 if raw_power is not None and raw_power >= 0.0 else None
    )
    power_sensor_eid = opt_str(light_adapter.power_sensor_entity_id)
    if is_unavailable:
        return None, True, None, current_light_power_w, power_sensor_eid
    is_on = bool(light_snap.is_on)
    if is_on:
        raw_level = strict_finite_float(light_snap.level_pct)
        current_light_pct = (
            round(min(100.0, max(0.0, raw_level)), 1) + 0.0 if raw_level is not None else 100.0
        )
    else:
        current_light_pct = 0.0
    return is_on, False, current_light_pct, current_light_power_w, power_sensor_eid


def _resolve_cycle_schedule(
    *,
    raw_hours_on: float,
    raw_hours_off: float,
    raw_effective_hours_on: float,
    lock_light_off: bool,
    is_lights_on: bool,
) -> _CycleSchedule:
    """Resolve photoperiod mode and finite, bounded day/night hour totals."""
    # Non-finite hours_on fails closed to 0.0 (continuous_dark), matching photoperiod.py.
    safe_hours_on = clamp_finite_float(raw_hours_on, minimum=0.0, maximum=_HOURS_PER_DAY)
    raw_off = strict_finite_float(raw_hours_off)
    safe_hours_off = (
        clamp_finite_float(raw_off, minimum=0.0, maximum=_HOURS_PER_DAY)
        if raw_off is not None
        else _HOURS_PER_DAY - safe_hours_on
    )
    hours_on = round(safe_hours_on, 2) + 0.0
    hours_off = round(safe_hours_off, 2) + 0.0

    if lock_light_off or safe_hours_on <= 0.0:
        return _CycleSchedule(
            mode="continuous_dark",
            next_action=None,
            hours_on=hours_on,
            effective_hours_on=0.0,
            exact_effective_hours_on=0.0,
            hours_off=hours_off,
        )
    if safe_hours_on >= _HOURS_PER_DAY:
        return _CycleSchedule(
            mode="continuous_light",
            next_action=None,
            hours_on=hours_on,
            effective_hours_on=_HOURS_PER_DAY,
            exact_effective_hours_on=_HOURS_PER_DAY,
            hours_off=hours_off,
        )

    raw_eff = strict_finite_float(raw_effective_hours_on)
    exact_eff = (
        clamp_finite_float(raw_eff, minimum=0.0, maximum=_HOURS_PER_DAY)
        if raw_eff is not None
        else safe_hours_on
    )
    next_action: TransitionAction = "off" if is_lights_on else "on"
    return _CycleSchedule(
        mode="normal",
        next_action=next_action,
        hours_on=hours_on,
        effective_hours_on=round(exact_eff, 2) + 0.0,
        exact_effective_hours_on=exact_eff,
        hours_off=hours_off,
    )


def _resolve_safety_flags(
    *,
    coord_data: GrowboxCoordinatorData | None,
    stored_state: StoredGrowboxState,
    now_utc: datetime,
    dark_period_guard: bool,
    photo_is_lights_on: bool,
) -> tuple[bool, bool, bool]:
    """Return ``(inspection_active, thermal_dimming_active, thermal_shutoff_active)``."""
    safety_codes = (
        {ev.code for ev in coord_data.result.safety_events} if coord_data is not None else set()
    )
    thermal_shutoff_latched = bool(
        coord_data.result.counters.thermal_shutoff_latched
        if coord_data is not None
        else stored_state.counters.thermal_shutoff_latched
    )
    thermal_dimming_active = _SAFETY_THERMAL_DIMMING in safety_codes
    thermal_shutoff_active = _SAFETY_THERMAL_SHUTOFF in safety_codes or thermal_shutoff_latched
    # P0 thermal shutoff (including a persisted cold-boot latch) always suppresses inspection light.
    inspection_active = not thermal_shutoff_active and is_manual_inspection_light_active(
        inspection_until=stored_state.inspection_light_until,
        now_utc=now_utc,
        operating_mode=stored_state.operating_mode,
        dark_period_guard=dark_period_guard,
        photo_is_lights_on=photo_is_lights_on,
        status=coord_data.result.status if coord_data is not None else None,
    )
    return inspection_active, thermal_dimming_active, thermal_shutoff_active


def _resolve_transition_display(
    *,
    is_normal: bool,
    next_transition_utc: datetime | None,
    raw_minutes_until: float,
) -> tuple[str | None, str | None, float | None]:
    """Format DST-safe UTC/local next transition timestamps and remaining minutes."""
    if not is_normal:
        return None, None, None
    next_iso: str | None = None
    next_local: str | None = None
    if next_transition_utc is not None:
        safe_transition_utc = ensure_utc(next_transition_utc)
        next_iso = safe_transition_utc.isoformat()
        next_local = dt_util.as_local(safe_transition_utc).strftime("%H:%M")
    finite_remaining = strict_finite_float(raw_minutes_until)
    minutes_until = (
        round(max(0.0, finite_remaining), 2) + 0.0 if finite_remaining is not None else None
    )
    return next_iso, next_local, minutes_until


def build_light_cycle_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> LightCyclePayload:
    """Build structured 24-hour light-cycle payload for ``kraut_control/light_cycle``."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
        }

    entry = ctx.entry
    coord = ctx.coordinator
    now_utc = ensure_utc(dt_util.utcnow())
    local_dt = dt_util.as_local(now_utc)

    data = coord.data
    targets = coord.effective_targets()
    cfg = coord.controller_config()
    resolved_photo = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
    )
    photo_win = resolved_photo.window
    schedule = _resolve_cycle_schedule(
        raw_hours_on=targets.hours_on,
        raw_hours_off=targets.hours_off,
        raw_effective_hours_on=resolved_photo.effective_hours_on,
        lock_light_off=targets.lock_light_off,
        is_lights_on=photo_win.is_lights_on,
    )
    is_normal = schedule.mode == "normal"

    grow_light_eid = opt_str(get_role_control(entry.data, ActuatorRole.GROW_LIGHT))
    light_adapter = (
        _resolve_light_adapter(coord.adapters, grow_light_eid)
        if grow_light_eid is not None
        else None
    )
    is_dimmable = (
        light_adapter.ui_capability_kind() == "variable"
        if light_adapter is not None
        else is_grow_light_dimmable(hass, grow_light_eid)
    )
    (
        actual_light_is_on,
        actual_light_unavailable,
        current_light_pct,
        current_light_power_w,
        light_power_sensor_entity_id,
    ) = _read_light_telemetry(hass, coord.adapters, grow_light_eid, now_utc)

    lights_on_raw_min = time_to_minutes(resolved_photo.effective_lights_on_time)
    lights_on_min = round(lights_on_raw_min, 2) + 0.0
    lights_off_time = (
        _format_hhmm(
            (lights_on_raw_min + schedule.exact_effective_hours_on * 60.0) % _MINUTES_PER_DAY
        )
        if is_normal
        else None
    )
    quiet_start_min = round(time_to_minutes(cfg.quiet_hours_start), 2) + 0.0
    quiet_end_min = round(time_to_minutes(cfg.quiet_hours_end), 2) + 0.0
    next_transition_iso, next_transition_local, minutes_until_transition = (
        _resolve_transition_display(
            is_normal=is_normal,
            next_transition_utc=resolved_photo.next_transition_utc,
            raw_minutes_until=photo_win.minutes_until_transition,
        )
    )
    inspection_active, thermal_dimming_active, thermal_shutoff_active = _resolve_safety_flags(
        coord_data=data,
        stored_state=coord.stored_state,
        now_utc=now_utc,
        dark_period_guard=targets.dark_period_light_leak_guard,
        photo_is_lights_on=photo_win.is_lights_on,
    )

    phase_val = coord.stored_state.active_phase.value
    phase_label = t_or(resolved_lang, f"phases.{phase_val}", phase_val)
    cur_meta = coord.stored_state.current_run_metadata
    genetics_type = (
        opt_str(cur_meta.genetics_type)
        or opt_str(entry.data.get(CONF_GENETICS_TYPE))
        or GeneticsType.PHOTOPERIOD.value
    )
    show_ramps = is_normal and is_dimmable

    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": ctx.growbox,
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "genetics_type": genetics_type,
        "has_grow_light": grow_light_eid is not None,
        "grow_light_entity_id": grow_light_eid,
        "is_dimmable": is_dimmable,
        "status_entity_id": ctx.entity_id("status"),
        "phase_entity_id": ctx.entity_id("growth_phase"),
        "next_transition_entity_id": ctx.entity_id("next_light_transition"),
        "quiet_hours_entity_id": ctx.entity_id("quiet_hours_enabled"),
        "mode": schedule.mode,
        "is_lights_on": bool(photo_win.is_lights_on),
        "actual_light_is_on": actual_light_is_on,
        "actual_light_unavailable": actual_light_unavailable,
        "current_light_pct": current_light_pct,
        "current_light_power_w": current_light_power_w,
        "light_power_sensor_entity_id": light_power_sensor_entity_id,
        "lights_on_time": _format_hhmm(lights_on_min),
        "lights_off_time": lights_off_time,
        "lights_on_minutes": lights_on_min,
        "hours_on": schedule.hours_on,
        "effective_hours_on": schedule.effective_hours_on,
        "hours_off": schedule.hours_off,
        "next_transition_utc": next_transition_iso,
        "next_transition_local": next_transition_local,
        "next_transition_action": schedule.next_action,
        "minutes_until_transition": minutes_until_transition,
        "sunrise_ramp_minutes": _clamp_minutes(cfg.sunrise_ramp_minutes) if show_ramps else 0.0,
        "sunset_ramp_minutes": _clamp_minutes(cfg.sunset_ramp_minutes) if show_ramps else 0.0,
        "pre_dark_purge_minutes": _clamp_minutes(cfg.pre_dark_purge_minutes) if is_normal else 0.0,
        "in_pre_dark_purge": bool(is_normal and photo_win.in_pre_dark_purge),
        "quiet_hours_enabled": bool(cfg.quiet_hours_enabled),
        "quiet_hours_active_now": bool(
            cfg.quiet_hours_enabled
            and is_time_in_window(local_dt.time(), cfg.quiet_hours_start, cfg.quiet_hours_end)
        ),
        "quiet_hours_start": _format_hhmm(quiet_start_min),
        "quiet_hours_end": _format_hhmm(quiet_end_min),
        "quiet_hours_start_minutes": quiet_start_min,
        "quiet_hours_end_minutes": quiet_end_min,
        "dark_period_light_leak_guard": bool(targets.dark_period_light_leak_guard),
        "inspection_light_active": inspection_active,
        "thermal_dimming_active": thermal_dimming_active,
        "thermal_shutoff_active": thermal_shutoff_active,
        "lights_on_shift": _serialize_lights_on_shift(resolved_photo.active_shift),
        "server_now_utc": now_utc.isoformat(),
        "server_local_minutes": round(time_to_minutes(local_dt.time()), 2) + 0.0,
    }
