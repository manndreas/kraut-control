"""24-hour light-cycle widget payload builder for ``kraut_control/light_cycle``."""

from __future__ import annotations

from datetime import datetime

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...adapters import HardwareAdapter
from ...advisors.capabilities import is_grow_light_dimmable
from ...const import CONF_GENETICS_TYPE, CONF_GROW_LIGHT
from ...engine import (
    LightsOnShiftState,
    advance_lights_on_shift,
    evaluate_effective_photoperiod,
    is_manual_inspection_light_active,
    time_to_minutes,
)
from ...engine.photoperiod import is_time_in_window
from ...entity_state import is_state_unavailable
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name
from ..schemas import (
    LightCycleMode,
    LightCyclePayload,
    LightsOnShiftPayload,
    TransitionAction,
)
from .common import (
    _build_entry_entity_map,
    _format_hhmm,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)


def _serialize_lights_on_shift(
    shift: LightsOnShiftState | None,
) -> LightsOnShiftPayload | None:
    if shift is None:
        return None
    return {
        "start_time": shift.start_time.strftime("%H:%M"),
        "current_time": shift.current_time.strftime("%H:%M"),
        "target_time": shift.target_time.strftime("%H:%M"),
        "max_minutes_per_day": shift.max_minutes_per_day,
        "direction": "later" if shift.step_direction >= 0 else "earlier",
        "completed_steps": shift.completed_steps,
        "total_steps": shift.total_steps,
        "next_step_at_utc": (
            shift.next_step_at_utc.isoformat() if shift.next_step_at_utc is not None else None
        ),
    }


def _is_light_entity_unavailable(
    hass: HomeAssistant,
    light_adapter: HardwareAdapter | None,
    grow_light_eid: str,
) -> bool:
    watched = light_adapter.watched_entity_ids if light_adapter is not None else (grow_light_eid,)
    for eid in watched:
        st = hass.states.get(eid)
        if is_state_unavailable(st):
            return True
    return False


def _read_light_telemetry(
    hass: HomeAssistant,
    adapters: dict[str, HardwareAdapter],
    grow_light_eid: str | None,
    now_utc: datetime,
) -> tuple[bool | None, bool, float | None, float | None, str | None]:
    if grow_light_eid is None:
        return None, False, None, None, None
    light_adapter = adapters.get(grow_light_eid)
    is_unavailable = _is_light_entity_unavailable(hass, light_adapter, grow_light_eid)
    if light_adapter is None:
        return None, is_unavailable, None, None, None
    light_snap = light_adapter.read_snapshot(now_utc=now_utc)
    current_light_power_w = round(light_snap.power_w, 1) if light_snap.power_w is not None else None
    if is_unavailable:
        return (
            None,
            True,
            None,
            current_light_power_w,
            light_adapter.power_sensor_entity_id,
        )
    if light_snap.is_on:
        current_light_pct = (
            round(light_snap.level_pct, 1) if light_snap.level_pct is not None else 100.0
        )
    else:
        current_light_pct = 0.0
    return (
        light_snap.is_on,
        False,
        current_light_pct,
        current_light_power_w,
        light_adapter.power_sensor_entity_id,
    )


def build_light_cycle_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> LightCyclePayload:
    """Build structured 24-hour light-cycle payload for ``kraut_control/light_cycle``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    lc_labels: dict[str, str] = t_section(resolved_lang, "light_cycle")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "labels": lc_labels,
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)

    data = coord.data
    targets = coord.effective_targets()
    cfg = coord.controller_config()
    raw_shift = (
        data.result.counters.lights_on_shift
        if data is not None
        else coord.stored_state.counters.lights_on_shift
    )
    active_shift, completed_on = advance_lights_on_shift(
        raw_shift,
        now_utc=now_utc,
        local_dt=local_dt,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
    )
    photo_win, next_transition_utc, effective_on, effective_hours_on = (
        evaluate_effective_photoperiod(
            local_time=local_dt.time(),
            base_lights_on_time=completed_on or cfg.lights_on_time,
            shift=active_shift,
            hours_on=targets.hours_on,
            lock_light_off=targets.lock_light_off,
            pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
            local_dt=local_dt,
            now_utc=now_utc,
        )
    )

    mode: LightCycleMode
    next_action: TransitionAction | None
    if targets.lock_light_off or targets.hours_on <= 0.0:
        mode = "continuous_dark"
        next_action = None
    elif targets.hours_on >= 24.0:
        mode = "continuous_light"
        next_action = None
    else:
        mode = "normal"
        next_action = "off" if photo_win.is_lights_on else "on"

    grow_light_eid_raw = entry.data.get(CONF_GROW_LIGHT)
    grow_light_eid = (
        grow_light_eid_raw.strip()
        if isinstance(grow_light_eid_raw, str) and grow_light_eid_raw.strip()
        else None
    )
    light_adapter = coord.adapters.get(grow_light_eid) if grow_light_eid is not None else None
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

    lights_on_min = round(time_to_minutes(effective_on), 2)
    lights_off_min = (
        round((lights_on_min + effective_hours_on * 60.0) % 1440.0, 2) if mode == "normal" else None
    )
    quiet_start_min = round(time_to_minutes(cfg.quiet_hours_start), 2)
    quiet_end_min = round(time_to_minutes(cfg.quiet_hours_end), 2)

    insp_until = coord.stored_state.inspection_light_until
    inspection_active = is_manual_inspection_light_active(
        inspection_until=insp_until,
        now_utc=now_utc,
        operating_mode=coord.stored_state.operating_mode,
        dark_period_guard=targets.dark_period_light_leak_guard,
        photo_is_lights_on=photo_win.is_lights_on,
        status=data.result.status if data is not None else None,
    )
    safety_codes = {ev.code for ev in data.result.safety_events} if data is not None else set()
    thermal_shutoff_latched = bool(
        data.result.counters.thermal_shutoff_latched
        if data is not None
        else coord.stored_state.counters.thermal_shutoff_latched
    )

    phase_val = coord.stored_state.active_phase.value
    phase_label = t_or(resolved_lang, f"phases.{phase_val}", phase_val)
    cur_meta = coord.stored_state.current_run_metadata
    genetics_type = str(cur_meta.genetics_type or entry.data.get(CONF_GENETICS_TYPE, "photoperiod"))

    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)
    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": entry_display_name(entry),
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "genetics_type": genetics_type,
        "has_grow_light": grow_light_eid is not None,
        "grow_light_entity_id": grow_light_eid,
        "is_dimmable": is_dimmable,
        "status_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "status", entity_map=entity_map
        ),
        "phase_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
        ),
        "next_transition_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "next_light_transition", entity_map=entity_map
        ),
        "quiet_hours_entity_id": _lookup_entity_id(
            entity_reg, entry.entry_id, "quiet_hours_enabled", entity_map=entity_map
        ),
        "mode": mode,
        "is_lights_on": photo_win.is_lights_on,
        "actual_light_is_on": actual_light_is_on,
        "actual_light_unavailable": actual_light_unavailable,
        "current_light_pct": current_light_pct,
        "current_light_power_w": current_light_power_w,
        "light_power_sensor_entity_id": light_power_sensor_entity_id,
        "lights_on_time": _format_hhmm(lights_on_min),
        "lights_off_time": _format_hhmm(lights_off_min) if lights_off_min is not None else None,
        "lights_on_minutes": lights_on_min,
        "lights_off_minutes": lights_off_min,
        "hours_on": round(targets.hours_on, 2),
        "hours_off": round(targets.hours_off, 2),
        "lock_light_off": targets.lock_light_off,
        "next_transition_utc": (
            next_transition_utc.isoformat() if next_transition_utc is not None else None
        ),
        "next_transition_local": (
            dt_util.as_local(next_transition_utc).strftime("%H:%M")
            if next_transition_utc is not None
            else None
        ),
        "next_transition_action": next_action,
        "minutes_until_transition": (
            round(photo_win.minutes_until_transition, 2) if mode == "normal" else None
        ),
        "sunrise_ramp_minutes": (
            round(cfg.sunrise_ramp_minutes, 1) if (is_dimmable and mode == "normal") else 0.0
        ),
        "sunset_ramp_minutes": (
            round(cfg.sunset_ramp_minutes, 1) if (is_dimmable and mode == "normal") else 0.0
        ),
        "pre_dark_purge_minutes": (
            round(cfg.pre_dark_purge_minutes, 1) if mode == "normal" else 0.0
        ),
        "in_pre_dark_purge": photo_win.in_pre_dark_purge,
        "quiet_hours_enabled": cfg.quiet_hours_enabled,
        "quiet_hours_active_now": bool(
            cfg.quiet_hours_enabled
            and is_time_in_window(local_dt.time(), cfg.quiet_hours_start, cfg.quiet_hours_end)
        ),
        "quiet_hours_start": _format_hhmm(quiet_start_min),
        "quiet_hours_end": _format_hhmm(quiet_end_min),
        "quiet_hours_start_minutes": quiet_start_min,
        "quiet_hours_end_minutes": quiet_end_min,
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "inspection_light_active": inspection_active,
        "thermal_dimming_active": "high_temperature_dimming" in safety_codes,
        "thermal_shutoff_active": (
            "critical_over_temperature" in safety_codes or thermal_shutoff_latched
        ),
        "lights_on_shift": _serialize_lights_on_shift(active_shift),
        "server_now_utc": now_utc.isoformat(),
        "server_local_minutes": round(time_to_minutes(local_dt.time()), 2),
        "labels": lc_labels,
    }
