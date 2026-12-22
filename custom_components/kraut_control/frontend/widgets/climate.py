"""Climate target-band and photoperiod shading widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime, time, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...const import (
    CONF_HUMIDITY_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
    DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
    DEFAULT_STRATIFICATION_RH_DELTA_PCT,
    DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
)
from ...engine import (
    SensorPlacement,
    evaluate_photoperiod_window,
    fuse_sensor_samples,
    time_to_minutes,
)
from ...entity_state import is_present_but_unavailable
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name
from ...telemetry import read_sensor_list
from ..schemas import (
    ClimateProbeInfo,
    ClimateProbeMetric,
    ClimateStratificationInfo,
    ClimateTargetsLive,
    ClimateTargetsPayload,
    ClimateTargetsUnavailable,
    LightCycleMode,
    NumberBand,
    SensorPlacementKind,
)
from .common import (
    _build_entry_entity_map,
    _friendly_name,
    _lookup_entity_id,
    _not_found_empty_message,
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
) -> list[tuple[str, str]]:
    """Compute DST-exact UTC ``(start, end)`` dark-period intervals for the lookback window."""
    window_start = now_utc - timedelta(days=lookback_days)
    if lock_light_off or hours_on <= 0.0:
        return [(window_start.isoformat(), now_utc.isoformat())]
    if hours_on >= 24.0:
        return []

    tz = local_dt.tzinfo or UTC
    base_date = local_dt.date()
    intervals: list[tuple[str, str]] = []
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
            intervals.append((clipped_start.isoformat(), clipped_end.isoformat()))
    return intervals


def _build_probes_and_stratification(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, Any],
    entry_options: Mapping[str, Any],
    now_utc: datetime,
    lang: str,
) -> tuple[list[ClimateProbeInfo], ClimateStratificationInfo | None]:
    """Collect configured temp/RH probe metadata and live vertical stratification (#23)."""
    raw_placements = entry_options.get(CONF_SENSOR_PLACEMENTS)
    placements: Mapping[str, Any] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    temp_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
        sensor_placements=placements,
    )
    rh_samples = read_sensor_list(
        hass,
        entry_data.get(CONF_HUMIDITY_SENSORS, ()),
        now_utc=now_utc,
        sensor_placements=placements,
    )

    probes: list[ClimateProbeInfo] = []
    metric_batches: tuple[tuple[ClimateProbeMetric, tuple[Any, ...]], ...] = (
        ("temp", temp_samples),
        ("rh", rh_samples),
    )
    for metric, samples in metric_batches:
        for sample in samples:
            p_val: SensorPlacementKind = sample.placement.value
            probes.append(
                {
                    "entity_id": sample.sensor_id,
                    "name": _friendly_name(hass, sample.sensor_id),
                    "metric": metric,
                    "placement": p_val,
                    "placement_label": t_or(lang, f"sensor_placements.{p_val}", p_val),
                    "is_control": sample.placement is not SensorPlacement.MONITOR_ONLY,
                    "value": round(sample.value, 1) if sample.value is not None else None,
                    "unavailable": not sample.is_available,
                    "stale": sample.is_stale,
                }
            )

    temp_res = fuse_sensor_samples(
        temp_samples,
        min_valid=MIN_VALID_TEMP_C,
        max_valid=MAX_VALID_TEMP_C,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
    )
    rh_res = fuse_sensor_samples(
        rh_samples,
        min_valid=MIN_VALID_RH_PCT,
        max_valid=MAX_VALID_RH_PCT,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
    )
    t_delta = temp_res.stratification_delta
    rh_delta = rh_res.stratification_delta
    if t_delta is None and rh_delta is None:
        return probes, None

    is_stratified = (
        t_delta is not None and abs(t_delta) > DEFAULT_STRATIFICATION_TEMP_DELTA_C
    ) or (rh_delta is not None and abs(rh_delta) > DEFAULT_STRATIFICATION_RH_DELTA_PCT)
    strat: ClimateStratificationInfo = {
        "temp_delta_c": round(t_delta, 1) if t_delta is not None else None,
        "rh_delta_pct": round(rh_delta, 1) if rh_delta is not None else None,
        "temp_top_c": round(temp_res.top_value, 1) if temp_res.top_value is not None else None,
        "temp_bottom_c": (
            round(temp_res.bottom_value, 1) if temp_res.bottom_value is not None else None
        ),
        "rh_top_pct": round(rh_res.top_value, 1) if rh_res.top_value is not None else None,
        "rh_bottom_pct": (
            round(rh_res.bottom_value, 1) if rh_res.bottom_value is not None else None
        ),
        "is_stratified": is_stratified,
    }
    return probes, strat


def build_climate_targets_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> ClimateTargetsPayload:
    """Build target bands, entity IDs, and photoperiod shading for ``climate-chart-card``."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    chart_labels: dict[str, str] = t_section(resolved_lang, "climate_chart")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "labels": chart_labels,
        }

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
    mode: LightCycleMode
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
    unavailable: ClimateTargetsUnavailable = {
        "vpd": is_present_but_unavailable(hass, vpd_eid),
        "temp": is_present_but_unavailable(hass, temp_eid),
        "rh": is_present_but_unavailable(hass, rh_eid),
    }

    live: ClimateTargetsLive = {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    if coord.data is not None:
        gb = coord.data.snapshot.growbox
        metrics = coord.data.result.growbox_metrics
        if metrics is not None and not unavailable["vpd"]:
            live["vpd_kpa"] = round(metrics.leaf_vpd_kpa, 2)
        if gb.temperature_c is not None and not unavailable["temp"]:
            live["temp_c"] = round(gb.temperature_c, 1)
        if gb.relative_humidity_pct is not None and not unavailable["rh"]:
            live["rh_pct"] = round(gb.relative_humidity_pct, 1)

    vpd_band: NumberBand | None = (
        (round(targets.target_leaf_vpd_kpa.low, 2), round(targets.target_leaf_vpd_kpa.high, 2))
        if targets.target_leaf_vpd_kpa is not None
        else None
    )

    probes, stratification = _build_probes_and_stratification(
        hass,
        entry_data=entry.data,
        entry_options=entry.options,
        now_utc=now_utc,
        lang=resolved_lang,
    )

    payload: ClimateTargetsPayload = {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": entry_display_name(entry),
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
            "day_temp_c": (round(targets.day_temp_c.low, 1), round(targets.day_temp_c.high, 1)),
            "night_temp_c": (
                round(targets.night_temp_c.low, 1),
                round(targets.night_temp_c.high, 1),
            ),
            "rh_pct": (round(targets.target_rh_pct.low, 1), round(targets.target_rh_pct.high, 1)),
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
    if probes:
        payload["probes"] = probes
    if stratification is not None:
        payload["stratification"] = stratification
    return payload
