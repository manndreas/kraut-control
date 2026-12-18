"""Climate target-band and photoperiod shading widget payload builder."""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Any

from homeassistant.const import CONF_NAME, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...const import DEFAULT_NAME
from ...engine import evaluate_photoperiod_window, time_to_minutes
from ...i18n import normalize_language, t_or, t_section
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_payload,
    _resolve_entry_for_widget,
)


def _compute_dark_intervals_utc(
    *,
    now_utc: datetime,
    local_dt: datetime,
    lights_on_time: time,
    hours_on: float,
    lock_light_off: bool,
    lookback_days: int = 8,
) -> list[list[str]]:
    """Compute DST-exact UTC ``[start, end]`` dark-period intervals for the lookback window."""
    window_start = now_utc - timedelta(days=lookback_days)
    if lock_light_off or hours_on <= 0.0:
        return [[window_start.isoformat(), now_utc.isoformat()]]
    if hours_on >= 24.0:
        return []

    tz = local_dt.tzinfo or UTC
    base_date = local_dt.date()
    intervals: list[list[str]] = []
    # Pad by 1 day on each end to catch dark spans crossing local/UTC midnight boundaries.
    for day_offset in range(-lookback_days - 1, 2):
        day = base_date + timedelta(days=day_offset)
        on_utc = datetime.combine(day, lights_on_time, tzinfo=tz).astimezone(UTC)
        off_utc = on_utc + timedelta(hours=hours_on)
        next_on_utc = datetime.combine(
            day + timedelta(days=1), lights_on_time, tzinfo=tz
        ).astimezone(UTC)
        # On a 23h spring-forward DST day, elapsed hours_on can meet or pass next lights-on.
        if next_on_utc <= off_utc:
            continue
        clipped_start = max(off_utc, window_start)
        clipped_end = min(next_on_utc, now_utc)
        if clipped_end > clipped_start:
            intervals.append([clipped_start.isoformat(), clipped_end.isoformat()])
    return intervals


def _is_entity_unavailable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return True when a discovered entity exists in HA state machine as unavailable/unknown."""
    if not entity_id:
        return False
    state_obj = hass.states.get(entity_id)
    return state_obj is not None and state_obj.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)


def build_climate_targets_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> dict[str, Any]:
    """Build target bands, entity IDs, and photoperiod shading for ``climate-chart-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    chart_labels: dict[str, str] = t_section(resolved_lang, "climate_chart")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return _not_found_payload(
            resolved_lang=resolved_lang,
            growbox=growbox,
            dash_labels=dash_labels,
            widget_labels=chart_labels,
        )

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)

    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    targets = coord.effective_targets()
    cfg = coord.controller_config()

    photo_win = evaluate_photoperiod_window(
        local_dt.time(),
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=local_dt,
    )
    if targets.lock_light_off or targets.hours_on <= 0.0:
        mode = "continuous_dark"
    elif targets.hours_on >= 24.0:
        mode = "continuous_light"
    else:
        mode = "normal"

    dark_intervals = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=local_dt,
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
    )
    utc_offset = local_dt.utcoffset()
    tz_offset_minutes = int(utc_offset.total_seconds() // 60) if utc_offset is not None else 0

    phase_val = coord.stored_state.active_phase.value
    phase_label = t_or(resolved_lang, f"phases.{phase_val}", phase_val)

    vpd_eid = _lookup_entity_id(entity_reg, entry.entry_id, "leaf_vpd", entity_map=entity_map)
    temp_eid = _lookup_entity_id(
        entity_reg, entry.entry_id, "canopy_temperature", entity_map=entity_map
    )
    rh_eid = _lookup_entity_id(entity_reg, entry.entry_id, "canopy_humidity", entity_map=entity_map)
    unavailable: dict[str, bool] = {
        "vpd": _is_entity_unavailable(hass, vpd_eid),
        "temp": _is_entity_unavailable(hass, temp_eid),
        "rh": _is_entity_unavailable(hass, rh_eid),
    }

    live: dict[str, float | None] = {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    if coord.data is not None:
        gb = coord.data.snapshot.growbox
        metrics = coord.data.result.growbox_metrics
        if metrics is not None and not unavailable["vpd"]:
            live["vpd_kpa"] = round(metrics.leaf_vpd_kpa, 2)
        if gb.temperature_c is not None and not unavailable["temp"]:
            live["temp_c"] = round(gb.temperature_c, 1)
        if gb.relative_humidity_pct is not None and not unavailable["rh"]:
            live["rh_pct"] = round(gb.relative_humidity_pct, 1)

    vpd_band = (
        [round(targets.target_leaf_vpd_kpa.low, 2), round(targets.target_leaf_vpd_kpa.high, 2)]
        if targets.target_leaf_vpd_kpa is not None
        else None
    )

    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "entities": {
            "vpd": vpd_eid,
            "temp": temp_eid,
            "rh": rh_eid,
            "status": _lookup_entity_id(
                entity_reg, entry.entry_id, "status", entity_map=entity_map
            ),
            "phase": _lookup_entity_id(
                entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map
            ),
        },
        "live": live,
        "unavailable": unavailable,
        "targets": {
            "vpd_kpa": vpd_band,
            "day_temp_c": [round(targets.day_temp_c.low, 1), round(targets.day_temp_c.high, 1)],
            "night_temp_c": [
                round(targets.night_temp_c.low, 1),
                round(targets.night_temp_c.high, 1),
            ],
            "rh_pct": [round(targets.target_rh_pct.low, 1), round(targets.target_rh_pct.high, 1)],
            "hard_max_rh_pct": round(targets.effective_max_rh_pct, 1),
            "akf_cap_active": bool(targets.akf_rh_cap_active),
        },
        "photoperiod": {
            "mode": mode,
            "is_lights_on": photo_win.is_lights_on,
            "lights_on_minutes": round(time_to_minutes(cfg.lights_on_time), 2),
            "hours_on": round(targets.hours_on, 2),
            "tz_offset_minutes": tz_offset_minutes,
        },
        "dark_intervals": dark_intervals,
        "server_now_utc": now_utc.isoformat(),
        "labels": chart_labels,
    }
