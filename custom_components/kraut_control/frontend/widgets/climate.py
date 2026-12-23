"""Climate target-band and photoperiod shading widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime, time, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...const import (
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
    SensorSample,
    ZoneEnvironment,
    fuse_sensor_samples,
    time_to_minutes,
)
from ...entity_state import is_present_but_unavailable
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name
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
    read_tent_climate_probes,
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


def _resolve_vertical_tier_values(
    samples: tuple[SensorSample, ...],
    *,
    min_valid: float,
    max_valid: float,
) -> tuple[float | None, float | None]:
    """Return average ``(top_value, bottom_value)`` across valid vertical probe tiers."""
    by_tier: dict[SensorPlacement, list[float]] = {}
    for sample in samples:
        if (
            sample.placement is SensorPlacement.MONITOR_ONLY
            or not sample.is_available
            or sample.is_stale
            or sample.value is None
            or not (min_valid <= sample.value <= max_valid)
        ):
            continue
        by_tier.setdefault(sample.placement, []).append(sample.value)
    upper = by_tier.get(SensorPlacement.UPPER)
    canopy = by_tier.get(SensorPlacement.CANOPY)
    lower = by_tier.get(SensorPlacement.LOWER)
    if upper and lower:
        return round(sum(upper) / len(upper), 3), round(sum(lower) / len(lower), 3)
    if upper and canopy:
        return round(sum(upper) / len(upper), 3), round(sum(canopy) / len(canopy), 3)
    if canopy and lower:
        return round(sum(canopy) / len(canopy), 3), round(sum(lower) / len(lower), 3)
    return None, None


def _resolve_channel_stratification(
    samples: tuple[SensorSample, ...],
    *,
    snapshot_delta: float | None,
    min_valid: float,
    max_valid: float,
    max_outlier_deviation: float,
) -> tuple[float | None, float | None, float | None]:
    """Return ``(delta, top_val, bottom_val)``, reusing snapshot delta when live probes match."""
    top_val, bottom_val = _resolve_vertical_tier_values(
        samples, min_valid=min_valid, max_valid=max_valid
    )
    if top_val is None or bottom_val is None:
        return None, None, None
    live_delta = round(top_val - bottom_val, 3)
    if snapshot_delta is not None and abs(live_delta - snapshot_delta) <= 1e-3:
        return snapshot_delta, top_val, bottom_val
    res = fuse_sensor_samples(
        samples,
        min_valid=min_valid,
        max_valid=max_valid,
        max_outlier_deviation=max_outlier_deviation,
    )
    return res.stratification_delta, res.top_value, res.bottom_value


def _build_probes_and_stratification(
    hass: HomeAssistant,
    *,
    entry_data: Mapping[str, Any],
    entry_options: Mapping[str, Any],
    now_utc: datetime,
    lang: str,
    growbox_env: ZoneEnvironment | None = None,
) -> tuple[list[ClimateProbeInfo], ClimateStratificationInfo | None]:
    """Collect configured temp/RH probe metadata and live vertical stratification."""
    temp_samples, rh_samples = read_tent_climate_probes(
        hass,
        entry_data=entry_data,
        entry_options=entry_options,
        now_utc=now_utc,
    )

    probes: list[ClimateProbeInfo] = []
    metric_batches: tuple[tuple[ClimateProbeMetric, tuple[SensorSample, ...]], ...] = (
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

    t_delta, t_top, t_bottom = _resolve_channel_stratification(
        temp_samples,
        snapshot_delta=(
            growbox_env.stratification_temp_delta_c if growbox_env is not None else None
        ),
        min_valid=MIN_VALID_TEMP_C,
        max_valid=MAX_VALID_TEMP_C,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_TEMP_C,
    )
    rh_delta, rh_top, rh_bottom = _resolve_channel_stratification(
        rh_samples,
        snapshot_delta=(
            growbox_env.stratification_rh_delta_pct if growbox_env is not None else None
        ),
        min_valid=MIN_VALID_RH_PCT,
        max_valid=MAX_VALID_RH_PCT,
        max_outlier_deviation=DEFAULT_OUTLIER_MAX_DEV_RH_PCT,
    )
    if t_delta is None and rh_delta is None:
        return probes, None

    is_stratified = (
        t_delta is not None and abs(t_delta) > DEFAULT_STRATIFICATION_TEMP_DELTA_C
    ) or (rh_delta is not None and abs(rh_delta) > DEFAULT_STRATIFICATION_RH_DELTA_PCT)
    strat: ClimateStratificationInfo = {
        "temp_delta_c": round(t_delta, 1) if t_delta is not None else None,
        "rh_delta_pct": round(rh_delta, 1) if rh_delta is not None else None,
        "temp_top_c": round(t_top, 1) if t_top is not None else None,
        "temp_bottom_c": round(t_bottom, 1) if t_bottom is not None else None,
        "rh_top_pct": round(rh_top, 1) if rh_top is not None else None,
        "rh_bottom_pct": round(rh_bottom, 1) if rh_bottom is not None else None,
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
    dash_labels = t_section(resolved_lang, "dashboard")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)

    now_utc = dt_util.utcnow()
    local_dt = dt_util.as_local(now_utc)
    targets = coord.effective_targets()
    cfg = coord.controller_config()

    resolved_photo = coord.resolve_effective_photoperiod(
        now_utc,
        local_dt,
        cfg=cfg,
        targets=targets,
    )
    photo_win = resolved_photo.window
    effective_on = resolved_photo.effective_lights_on_time
    effective_hours_on = resolved_photo.effective_hours_on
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
        lights_on_time=effective_on,
        hours_on=effective_hours_on,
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
    day_temp_band: NumberBand | None = (
        (round(targets.day_temp_c.low, 1), round(targets.day_temp_c.high, 1))
        if targets.control_temperature
        else None
    )
    night_temp_band: NumberBand | None = (
        (round(targets.night_temp_c.low, 1), round(targets.night_temp_c.high, 1))
        if targets.control_temperature
        else None
    )
    rh_band: NumberBand | None = (
        (round(targets.target_rh_pct.low, 1), round(targets.target_rh_pct.high, 1))
        if targets.control_rh
        else None
    )

    probes, stratification = _build_probes_and_stratification(
        hass,
        entry_data=entry.data,
        entry_options=entry.options,
        now_utc=now_utc,
        lang=resolved_lang,
        growbox_env=coord.data.snapshot.growbox if coord.data is not None else None,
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
            "day_temp_c": day_temp_band,
            "night_temp_c": night_temp_band,
            "rh_pct": rh_band,
            "hard_max_rh_pct": round(targets.effective_max_rh_pct, 1),
            "akf_cap_active": bool(targets.akf_rh_cap_active),
        },
        "photoperiod": {
            "mode": mode,
            "is_lights_on": photo_win.is_lights_on,
            "lights_on_minutes": round(time_to_minutes(effective_on), 2),
            "hours_on": round(effective_hours_on, 2),
            "tz_offset_minutes": tz_offset_minutes,
        },
        "dark_intervals": dark_intervals,
        "server_now_utc": now_utc.isoformat(),
    }
    if probes:
        payload["probes"] = probes
    if stratification is not None:
        payload["stratification"] = stratification
    return payload
