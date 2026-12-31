"""Section builders for the read-only Daily Grow Digest."""

from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Final, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util.json import JsonObjectType, JsonValueType

from ..bindings import has_role_binding
from ..calibration import (
    SensorCalibrationMetric,
    is_calibration_due,
    resolve_sensor_calibration,
)
from ..cameras import resolve_configured_cameras
from ..coercion import (
    ensure_utc,
    is_finite_number,
    iter_entity_ids,
    opt_str,
    round_finite,
    strict_finite_float,
)
from ..const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_TEMP_SENSORS,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
)
from ..coordinator.formatting import format_heat_wave_summary
from ..coordinator.read_models.alerts import (
    GrowboxAlertSnapshot,
    classify_stability_level,
    collect_override_summary,
    compute_carbon_filter_wear,
    resolve_stability_summary,
)
from ..coordinator.read_models.harvest import (
    evaluate_coordinator_harvest_readiness,
    evaluate_phase_plan_status,
    resolve_drying_equilibrium_display,
)
from ..engine import (
    ActuatorRole,
    ControllerConfig,
    ControllerStatus,
    EffectivePhaseTargets,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    RunType,
    is_time_in_window,
)
from ..i18n import format_number, format_percent, t, t_or
from ..identifiers import entity_unique_id, friendly_entity_name
from ..persistence import RunJournalEntry, sort_dedup_journal
from .recorder_queries import async_query_statistics_during_period, extract_stat_rows
from .repository import runs_of

if TYPE_CHECKING:
    from ..coordinator import GrowboxCoordinatorData, KrautControlCoordinator

__all__ = [
    "DEFAULT_DIGEST_STALE_JOURNAL_DAYS",
    "DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS",
    "active_run_all_journal_entries",
    "async_build_climate_stability_section",
    "build_events_limits_section",
    "build_todos_section",
    "format_climate_line",
    "is_manual_grower_note",
]

DEFAULT_DIGEST_STALE_JOURNAL_DAYS: Final = 3
DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS: Final = 3

_HARVEST_SOON_DAYS: Final = 7
_STABILITY_WINDOW_HOURS: Final = 24
_AKF_CAP_NEAR_MARGIN_PCT: Final = 2.0
_AT_CAPACITY_STATE: Final = "at_capacity"
_SAFETY_THERMAL_DIMMING: Final = "high_temperature_dimming"
_SAFETY_THERMAL_SHUTOFF: Final = "critical_over_temperature"
_SAFETY_WATER_LEAK: Final = "water_leak_detected"
_SAFETY_FIRE_SHUTDOWN: Final = "emergency_fire_shutdown"
_LIGHT_ON_LEAK: Final = "flowering_dark_period_light_on"
_DOOR_OPEN_LEAK: Final = "flowering_dark_period_door_open"
_POST_HARVEST_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.DRYING, GrowthPhase.CURING}
)

type _StabilitySource = Literal["recorder_24h", "ema", "unavailable"]


def _finite_mean(values: Sequence[float]) -> float:
    """Return an overflow-free arithmetic mean for a non-empty sequence of finite floats."""
    lo = min(values)
    hi = max(values)
    if lo == hi:
        return lo
    half_denom = 2.0 * len(values)
    est = 2.0 * math.fsum(val / half_denom for val in values)
    return min(hi, max(lo, est))


def _find_stability_entity_id(hass: HomeAssistant, entry_id: str) -> str | None:
    """Locate the growbox's ``stability_score`` entity ID in the HA entity registry."""
    entity_reg = er.async_get(hass)
    target_uid = entity_unique_id(entry_id, "stability_score")
    for item in er.async_entries_for_config_entry(entity_reg, entry_id):
        if item.unique_id == target_uid:
            return item.entity_id
    return None


async def _async_query_24h_stability_mean(
    hass: HomeAssistant,
    entry_id: str,
    *,
    now_utc: datetime,
    run_started_at: datetime | None = None,
) -> float | None:
    """Query HA Recorder hourly LTS over the last 24 h (clamped to ``run_started_at``)."""
    start_utc = now_utc - timedelta(hours=_STABILITY_WINDOW_HOURS)
    if run_started_at is not None:
        start_utc = max(start_utc, ensure_utc(run_started_at))
        if start_utc >= now_utc:
            return None

    entity_id = _find_stability_entity_id(hass, entry_id)
    if entity_id is None:
        return None

    raw_stats = await async_query_statistics_during_period(
        hass,
        start_utc=start_utc,
        end_utc=now_utc,
        statistic_ids={entity_id},
        period="hour",
        types={"mean"},
        context="daily digest 24h stability",
    )
    if raw_stats is None:
        return None

    means = [
        val
        for row in extract_stat_rows(raw_stats, entity_id)
        if (val := strict_finite_float(row.get("mean"))) is not None
    ]
    if not means:
        return None
    clamped = min(100.0, max(0.0, _finite_mean(means)))
    return round(clamped, 1) + 0.0


def format_climate_line(
    *,
    lang: str,
    temperature_c: float | None,
    relative_humidity_pct: float | None,
    leaf_vpd_kpa: float | None,
    is_lights_on: bool | None,
) -> str:
    """Format a compact localized live-climate summary line."""
    parts: list[str] = []
    if temperature_c is not None:
        parts.append(
            t(
                lang,
                "daily_digest.metric_temp",
                value=format_number(temperature_c, lang, decimals=1),
            )
        )
    if relative_humidity_pct is not None:
        parts.append(
            t(
                lang,
                "daily_digest.metric_rh",
                value=format_percent(relative_humidity_pct, lang, decimals=1),
            )
        )
    if leaf_vpd_kpa is not None:
        parts.append(
            t(
                lang,
                "daily_digest.metric_vpd",
                value=format_number(leaf_vpd_kpa, lang, decimals=2),
            )
        )
    if not parts:
        return t(lang, "daily_digest.climate_sensors_unavailable")
    metrics_str = " · ".join(parts)
    if is_lights_on is True:
        light_state = t(lang, "daily_digest.climate_lights_on")
        return t(
            lang, "daily_digest.climate_line_with_light", metrics=metrics_str, light=light_state
        )
    if is_lights_on is False:
        light_state = t(lang, "daily_digest.climate_lights_off")
        return t(
            lang, "daily_digest.climate_line_with_light", metrics=metrics_str, light=light_state
        )
    return t(lang, "daily_digest.climate_line", metrics=metrics_str)


def _format_stability_line(
    *,
    lang: str,
    stability_source: _StabilitySource,
    stability_24h_pct: float | None,
    stability_ema_pct: float | None,
    stability_run_avg_pct: float | None,
    stability_level: str,
    limiting_factor: str | None,
) -> str:
    """Format a compact localized stability summary line."""
    level_label = t_or(lang, f"daily_digest.stability_levels.{stability_level}", stability_level)
    if stability_source == "recorder_24h" and stability_24h_pct is not None:
        line = t(
            lang,
            "daily_digest.stability_24h",
            score=format_percent(stability_24h_pct, lang, decimals=1),
            level=level_label,
        )
    elif stability_source == "ema" and stability_ema_pct is not None:
        line = t(
            lang,
            "daily_digest.stability_ema",
            score=format_percent(stability_ema_pct, lang, decimals=1),
            level=level_label,
        )
    else:
        return t(lang, "daily_digest.stability_unavailable")

    if stability_run_avg_pct is not None:
        line += t(
            lang,
            "daily_digest.stability_run_avg_suffix",
            score=format_percent(stability_run_avg_pct, lang, decimals=1),
        )
    if (
        limiting_factor
        and limiting_factor != "optimal"
        and (stability_level != "good" or limiting_factor == "sensor_unavailable")
    ):
        factor_label = t_or(
            lang,
            f"daily_digest.limiting_factors.{limiting_factor}",
            limiting_factor,
        )
        line += t(lang, "daily_digest.stability_limiting_suffix", factor=factor_label)
    return line


async def async_build_climate_stability_section(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    data: GrowboxCoordinatorData | None,
    counters: PersistentCounters,
    now_utc: datetime,
    is_passive_climate: bool,
    lang: str,
) -> tuple[JsonObjectType, bool, list[str]]:
    """Build the ``climate_stability`` section payload, attention flag, and lines."""
    if data is not None and data.result.growbox_metrics is not None:
        metrics = data.result.growbox_metrics
        temp_c = round_finite(metrics.air_temp_c, 1)
        rh_pct = round_finite(metrics.relative_humidity_pct, 1)
        vpd_kpa = round_finite(metrics.leaf_vpd_kpa, 2)
    elif data is not None:
        gb = data.snapshot.growbox
        temp_c = round_finite(gb.temperature_c, 1)
        rh_pct = round_finite(gb.relative_humidity_pct, 1)
        vpd_kpa = None
    else:
        temp_c = None
        rh_pct = None
        vpd_kpa = None

    is_lights_on: bool | None = bool(data.result.is_lights_on) if data is not None else None

    climate_unavail = temp_c is None and rh_pct is None
    summary = resolve_stability_summary(
        data.result if data is not None else None,
        counters,
        climate_sensors_unavailable=climate_unavail if data is not None else False,
    )
    stability_24h = await _async_query_24h_stability_mean(
        hass,
        coord.entry.entry_id,
        now_utc=now_utc,
        run_started_at=counters.run_started_at,
    )

    if stability_24h is not None:
        source: _StabilitySource = "recorder_24h"
        level: str = classify_stability_level(stability_24h)
    elif summary.current_pct is not None:
        source = "ema"
        level = summary.level
    else:
        source = "unavailable"
        level = summary.level

    attention = not is_passive_climate and (
        climate_unavail or summary.unavailable or level == "poor" or source == "unavailable"
    )

    lines = [
        format_climate_line(
            lang=lang,
            temperature_c=temp_c,
            relative_humidity_pct=rh_pct,
            leaf_vpd_kpa=vpd_kpa,
            is_lights_on=is_lights_on,
        ),
        _format_stability_line(
            lang=lang,
            stability_source=source,
            stability_24h_pct=stability_24h,
            stability_ema_pct=summary.current_pct,
            stability_run_avg_pct=summary.run_avg_pct,
            stability_level=level,
            limiting_factor=summary.limiting_factor,
        ),
    ]

    payload: JsonObjectType = {
        "temperature_c": temp_c,
        "relative_humidity_pct": rh_pct,
        "leaf_vpd_kpa": vpd_kpa,
        "is_lights_on": is_lights_on,
        "stability_source": source,
        "stability_24h_pct": stability_24h,
        "stability_ema_pct": summary.current_pct,
        "stability_run_avg_pct": summary.run_avg_pct,
        "stability_level": level,
        "limiting_factor": summary.limiting_factor,
    }
    return payload, attention, lines


def _collect_critical_alert_codes(
    *,
    alerts: GrowboxAlertSnapshot,
    data: GrowboxCoordinatorData | None,
    counters: PersistentCounters,
    safety_codes: frozenset[str],
) -> list[str]:
    """Return ordered active P0/P1 critical condition codes."""
    codes: list[str] = []
    status = data.result.status if data is not None else None
    if (
        alerts.fire_shutdown_active
        or status is ControllerStatus.EMERGENCY_FIRE_SHUTDOWN
        or _SAFETY_FIRE_SHUTDOWN in safety_codes
    ):
        codes.append("emergency_fire_shutdown")
    if (
        status is ControllerStatus.EMERGENCY_THERMAL_CUTOFF
        or _SAFETY_THERMAL_SHUTOFF in safety_codes
        or bool(counters.thermal_shutoff_latched)
    ):
        codes.append("critical_over_temperature")
    if status is ControllerStatus.EMERGENCY_LEAK_LOCKOUT or _SAFETY_WATER_LEAK in safety_codes:
        codes.append("water_leak_detected")
    if alerts.growbox_mold is not None:
        codes.append("condensation_risk")
    if alerts.lung_room_mold is not None:
        codes.append("lung_room_condensation_risk")
    if _LIGHT_ON_LEAK in alerts.light_leak_codes:
        codes.append(_LIGHT_ON_LEAK)
    if _DOOR_OPEN_LEAK in alerts.light_leak_codes:
        codes.append(_DOOR_OPEN_LEAK)
    return codes


def _live_tent_rh_pct(data: GrowboxCoordinatorData | None) -> float | None:
    """Return finite live tent RH percentage from coordinator data, or ``None``."""
    if data is None:
        return None
    if data.result.growbox_metrics is not None:
        return strict_finite_float(data.result.growbox_metrics.relative_humidity_pct)
    return strict_finite_float(data.snapshot.growbox.relative_humidity_pct)


def _collect_active_limits(
    *,
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
    cfg: ControllerConfig,
    targets: EffectivePhaseTargets,
    counters: PersistentCounters,
    safety_codes: frozenset[str],
    now_utc: datetime,
    local_dt: datetime,
    is_passive_climate: bool,
) -> tuple[list[str], bool]:
    """Return ordered active operational limit codes and whether any require attention."""
    limits: list[str] = []
    has_attention_limit = False

    quiet_relevant = data is not None and any(
        lim.kind == "quiet_hours" and lim.relevant for lim in data.result.limited_actuators
    )
    quiet_active = (
        not is_passive_climate
        and cfg.quiet_hours_enabled
        and is_time_in_window(local_dt.time(), cfg.quiet_hours_start, cfg.quiet_hours_end)
    ) or (
        data is not None and any(lim.kind == "quiet_hours" for lim in data.result.limited_actuators)
    )
    if quiet_active:
        limits.append("quiet_hours")
        if quiet_relevant:
            has_attention_limit = True

    heat_cut = strict_finite_float(counters.climate_loop.heat_limited_light_cut_pct)
    thermal_dimming = _SAFETY_THERMAL_DIMMING in safety_codes or (
        heat_cut is not None and heat_cut > 0.0
    )
    if thermal_dimming:
        limits.append("thermal_dimming")
        has_attention_limit = True

    live_rh = _live_tent_rh_pct(data)
    max_rh = strict_finite_float(targets.effective_max_rh_pct)
    if (
        not is_passive_climate
        and bool(targets.akf_rh_cap_active)
        and has_role_binding(coord.entry.data, ActuatorRole.EXHAUST_FAN)
        and live_rh is not None
        and max_rh is not None
        and live_rh >= max_rh - _AKF_CAP_NEAR_MARGIN_PCT
    ):
        limits.append("akf_rh_cap")

    maint_until = coord.stored_state.maintenance_pause_until
    maint_active = (maint_until is not None and ensure_utc(maint_until) > now_utc) or (
        data is not None and data.result.status is ControllerStatus.PAUSED_MAINTENANCE
    )
    if maint_active:
        limits.append("maintenance_pause")
        has_attention_limit = True

    if data is not None and any(
        state == _AT_CAPACITY_STATE for _, state in data.result.capacity_states
    ):
        limits.append("device_at_capacity")
        has_attention_limit = True

    if counters.lights_on_shift is not None:
        limits.append("lights_on_shift_active")

    return limits, has_attention_limit


def _collect_plausibility_faults(
    hass: HomeAssistant,
    data: GrowboxCoordinatorData | None,
) -> list[JsonObjectType]:
    """Return friendly plausibility fault summaries outside startup grace."""
    raw_plausibility = (
        data.sensor_plausibility_faults if (data is not None and not data.in_startup_grace) else ()
    )
    return [
        {
            "sensor": friendly_entity_name(hass, fault.sensor_id),
            "zone": fault.zone.value,
            "metric": fault.metric,
            "kind": fault.kind,
        }
        for fault in raw_plausibility
    ]


def _collect_override_names(
    hass: HomeAssistant,
    data: GrowboxCoordinatorData | None,
    now_utc: datetime,
) -> tuple[list[str], list[str]]:
    """Return ``(manual_overrides, excluded_actuators)`` friendly names."""
    if data is None:
        return [], []
    overrides = collect_override_summary(data, now_utc)
    manual_overrides = [friendly_entity_name(hass, eid) for eid in overrides.held_entity_ids]
    excluded_actuators = [friendly_entity_name(hass, eid) for eid in overrides.excluded_entity_ids]
    return manual_overrides, excluded_actuators


def _format_events_limits_items(
    *,
    lang: str,
    critical_codes: Sequence[str],
    device_fault_count: int,
    sensor_degraded: bool,
    plausibility_faults: Sequence[JsonObjectType],
    manual_overrides: Sequence[str],
    excluded_actuators: Sequence[str],
    active_limits: Sequence[str],
) -> list[str]:
    """Format localized bullet items for the ``events_limits`` section."""
    items: list[str] = []
    if critical_codes:
        alert_labels = ", ".join(
            t_or(lang, f"daily_digest.critical_alerts.{code}", code) for code in critical_codes
        )
        items.append(t(lang, "daily_digest.critical_alert_banner", alerts=alert_labels))
    if device_fault_count > 0:
        items.append(t(lang, "daily_digest.event_device_faults", count=device_fault_count))
    if sensor_degraded:
        items.append(t(lang, "daily_digest.event_sensor_degraded"))
    if plausibility_faults:
        fault_labels = ", ".join(
            t(
                lang,
                "daily_digest.plausibility_fault_item",
                sensor=str(fault["sensor"]),
                kind=t_or(
                    lang,
                    f"daily_digest.plausibility_kinds.{fault['kind']}",
                    str(fault["kind"]),
                ),
            )
            for fault in plausibility_faults
        )
        items.append(t(lang, "daily_digest.event_plausibility_faults", faults=fault_labels))
    if manual_overrides:
        items.append(
            t(
                lang,
                "daily_digest.event_manual_overrides",
                count=len(manual_overrides),
                devices=", ".join(manual_overrides),
            )
        )
    if excluded_actuators:
        items.append(
            t(
                lang,
                "daily_digest.event_excluded_actuators",
                count=len(excluded_actuators),
                devices=", ".join(excluded_actuators),
            )
        )
    if active_limits:
        limit_labels = ", ".join(
            t_or(lang, f"daily_digest.limits.{code}", code) for code in active_limits
        )
        items.append(t(lang, "daily_digest.event_active_limits", limits=limit_labels))
    return items


def build_events_limits_section(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    data: GrowboxCoordinatorData | None,
    alerts: GrowboxAlertSnapshot,
    cfg: ControllerConfig,
    targets: EffectivePhaseTargets,
    counters: PersistentCounters,
    now_utc: datetime,
    local_dt: datetime,
    is_passive_climate: bool,
    lang: str,
) -> tuple[JsonObjectType, bool, list[str]]:
    """Build the ``events_limits`` section payload, attention flag, and bullet items."""
    safety_codes = (
        frozenset(ev.code for ev in data.result.safety_events) if data is not None else frozenset()
    )
    critical_codes = _collect_critical_alert_codes(
        alerts=alerts,
        data=data,
        counters=counters,
        safety_codes=safety_codes,
    )
    active_limits, has_attention_limit = _collect_active_limits(
        coord=coord,
        data=data,
        cfg=cfg,
        targets=targets,
        counters=counters,
        safety_codes=safety_codes,
        now_utc=now_utc,
        local_dt=local_dt,
        is_passive_climate=is_passive_climate,
    )
    device_fault_reasons = list(alerts.device_fault_reasons)
    device_fault_count = (
        len(alerts.device_fault_items) if alerts.device_fault_items else len(device_fault_reasons)
    )
    sensor_degraded = bool(alerts.sensor_degraded)
    plausibility_faults = _collect_plausibility_faults(hass, data)
    manual_overrides, excluded_actuators = _collect_override_names(hass, data, now_utc)
    items = _format_events_limits_items(
        lang=lang,
        critical_codes=critical_codes,
        device_fault_count=device_fault_count,
        sensor_degraded=sensor_degraded,
        plausibility_faults=plausibility_faults,
        manual_overrides=manual_overrides,
        excluded_actuators=excluded_actuators,
        active_limits=active_limits,
    )

    payload: JsonObjectType = {
        "controller_status": data.result.status.value if data is not None else None,
        "reason_key": data.result.reason_key if data is not None else None,
        "active_priority": f"P{int(data.result.active_priority)}" if data is not None else None,
        "critical_alert_active": bool(critical_codes),
        "critical_alert_codes": cast(list[JsonValueType], critical_codes),
        "device_fault_count": device_fault_count,
        "device_fault_reasons": cast(list[JsonValueType], device_fault_reasons),
        "sensor_degraded": sensor_degraded,
        "sensor_plausibility_faults": cast(list[JsonValueType], plausibility_faults),
        "manual_override_count": len(manual_overrides),
        "manual_overrides": cast(list[JsonValueType], manual_overrides),
        "excluded_actuator_count": len(excluded_actuators),
        "excluded_actuators": cast(list[JsonValueType], excluded_actuators),
        "active_limits": cast(list[JsonValueType], active_limits),
        "items": cast(list[JsonValueType], items),
    }
    events_attention = bool(
        critical_codes
        or device_fault_count > 0
        or sensor_degraded
        or plausibility_faults
        or manual_overrides
        or excluded_actuators
        or has_attention_limit
    )
    return payload, events_attention, items


def _collect_watering_due_zones(
    coord: KrautControlCoordinator,
    *,
    data: GrowboxCoordinatorData | None,
    operating_mode: OperatingMode,
    is_passive_climate: bool,
) -> list[str]:
    """Return zone names needing manual watering (excluding already locked-out zones)."""
    if data is None or is_passive_climate:
        return []
    zones: list[str] = []
    for sub in coord.irrigation_zone_subentries:
        rt = data.irrigation_zones.get(sub.subentry_id)
        if rt is None or rt.result.state.locked_status is not None:
            continue
        vwc = strict_finite_float(rt.telemetry.soil_moisture_vwc_pct)
        band_low = strict_finite_float(rt.result.target_vwc_band.low)
        no_auto = operating_mode is OperatingMode.ADVISOR or not rt.config.actuator_id.strip()
        if vwc is not None and band_low is not None and vwc < band_low and no_auto:
            zones.append(rt.config.name or sub.title or sub.subentry_id)
    return zones


def _collect_calibration_due_sensors(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    local_today: date,
) -> list[str]:
    """Return friendly names of bound climate sensors whose calibration is overdue."""
    raw_cals = coord.entry.options.get(CONF_SENSOR_CALIBRATIONS)
    if not raw_cals:
        return []
    entry = coord.entry
    raw_pairs: list[tuple[str, SensorCalibrationMetric]] = [
        *((eid, "temp") for eid in iter_entity_ids(entry.data.get(CONF_TEMP_SENSORS))),
        *((eid, "rh") for eid in iter_entity_ids(entry.data.get(CONF_HUMIDITY_SENSORS))),
    ]
    if (ir_eid := opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR))) is not None:
        raw_pairs.append((ir_eid, "temp"))
    if (lung_sub := coord.lung_room_subentry) is not None:
        raw_pairs.extend(
            (eid, "temp") for eid in iter_entity_ids(lung_sub.data.get(CONF_ROOM_TEMP_SENSORS))
        )
        raw_pairs.extend(
            (eid, "rh") for eid in iter_entity_ids(lung_sub.data.get(CONF_ROOM_HUMIDITY_SENSORS))
        )
    for jar_sub in coord.curing_container_subentries:
        if (t_eid := opt_str(jar_sub.data.get(CONF_CONTAINER_TEMP_SENSOR))) is not None:
            raw_pairs.append((t_eid, "temp"))
        if (rh_eid := opt_str(jar_sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))) is not None:
            raw_pairs.append((rh_eid, "rh"))

    seen: set[str] = set()
    due_names: list[str] = []
    for eid, metric in raw_pairs:
        norm = eid.lower()
        if norm in seen:
            continue
        seen.add(norm)
        cal = resolve_sensor_calibration(raw_cals, eid, metric=metric)
        if cal is not None and is_calibration_due(cal.calibrated_at, today=local_today):
            due_names.append(friendly_entity_name(hass, eid))
    return due_names


def active_run_all_journal_entries(coord: KrautControlCoordinator) -> list[RunJournalEntry]:
    """Return all deduplicated journal entries for the active run (including post-harvest archive)."""
    state = coord.stored_state
    entries = list(state.current_run_journal)
    repo = runs_of(state)
    if state.active_phase in _POST_HARVEST_PHASES and repo.current_already_archived:
        latest = repo.require_latest_archived()
        if latest.journal:
            entries = [*latest.journal, *entries]
    return sort_dedup_journal(entries)


def is_manual_grower_note(entry: RunJournalEntry) -> bool:
    """Return True for manual grower notes, excluding AI checks and auto snapshot/phase entries."""
    if entry.ai_metadata is not None:
        return False
    has_title = opt_str(entry.title) is not None
    has_content = bool(entry.content.strip())
    has_trichomes = entry.trichome_reading is not None
    has_cuttings = entry.cuttings_count is not None
    if (
        entry.tags == (JOURNAL_TAG_PHASE_CHANGE,)
        and not has_title
        and not has_trichomes
        and not has_cuttings
    ):
        return False
    if (
        entry.tags == (JOURNAL_TAG_SNAPSHOT,)
        and not has_title
        and not has_content
        and not has_trichomes
        and not has_cuttings
    ):
        return False
    return has_title or has_content or has_trichomes or has_cuttings


def _latest_entry_age_days(
    entries: Sequence[RunJournalEntry],
    now_utc: datetime,
) -> int | None:
    """Return whole days elapsed since the newest entry in ``entries``, or ``None`` if empty."""
    if not entries:
        return None
    latest_ts = max(ensure_utc(item.timestamp_utc) for item in entries)
    delta_s = (now_utc - latest_ts).total_seconds()
    return max(0, int(delta_s // 86400.0))


def _append_todo(
    todos: list[JsonObjectType],
    *,
    code: str,
    severity: Literal["critical", "warning", "info"],
    text: str,
) -> None:
    todos.append({"code": code, "severity": severity, "text": text})


def _append_irrigation_and_curing_todos(
    todos: list[JsonObjectType],
    *,
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
    alerts: GrowboxAlertSnapshot,
    operating_mode: OperatingMode,
    is_passive_climate: bool,
    lang: str,
) -> None:
    """Append irrigation lockout, manual watering, reservoir drift, and curing burp to-dos."""
    if alerts.irrigation_lockouts:
        zones = ", ".join(z.zone_name or z.subentry_id for z in alerts.irrigation_lockouts)
        _append_todo(
            todos,
            code="irrigation_lockout",
            severity="critical",
            text=t(lang, "daily_digest.todos.irrigation_lockout", zones=zones),
        )

    watering_zones = _collect_watering_due_zones(
        coord,
        data=data,
        operating_mode=operating_mode,
        is_passive_climate=is_passive_climate,
    )
    if watering_zones:
        _append_todo(
            todos,
            code="watering_due",
            severity="warning",
            text=t(lang, "daily_digest.todos.watering_due", zones=", ".join(watering_zones)),
        )

    if alerts.reservoir_drift_zones:
        zones = ", ".join(z.zone_name or z.subentry_id for z in alerts.reservoir_drift_zones)
        _append_todo(
            todos,
            code="reservoir_drift",
            severity="warning",
            text=t(lang, "daily_digest.todos.reservoir_drift", zones=zones),
        )

    if alerts.curing_burp_jars:
        jars = ", ".join(j.jar_name or j.subentry_id for j in alerts.curing_burp_jars)
        _append_todo(
            todos,
            code="curing_burp_needed",
            severity="warning",
            text=t(lang, "daily_digest.todos.curing_burp_needed", jars=jars),
        )


def _append_phase_and_weather_todos(
    todos: list[JsonObjectType],
    *,
    coord: KrautControlCoordinator,
    data: GrowboxCoordinatorData | None,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    phase_label: str,
    is_standby: bool,
    lang: str,
) -> None:
    """Append drying equilibrium, heat-wave forecast, and phase-plan to-dos."""
    if active_phase is GrowthPhase.DRYING:
        eq = resolve_drying_equilibrium_display(
            raw_hours=counters.drying_equilibrium_hours,
            reached=data.result.drying_equilibrium_reached if data is not None else None,
        )
        if eq.ready:
            _append_todo(
                todos,
                code="drying_equilibrium_ready",
                severity="info",
                text=t(lang, "daily_digest.todos.drying_equilibrium_ready"),
            )

    if (
        not is_standby
        and data is not None
        and (heat_wave := getattr(data.result, "heat_wave_advisory", None)) is not None
    ):
        _append_todo(
            todos,
            code="heat_wave_forecast",
            severity="warning" if heat_wave.severity == "warning" else "info",
            text=t(
                lang,
                "daily_digest.todos.heat_wave_forecast",
                summary=format_heat_wave_summary(heat_wave, lang=lang),
            ),
        )

    if not is_standby:
        plan_status = evaluate_phase_plan_status(coord)
        if plan_status.due and plan_status.planned_days is not None:
            _append_todo(
                todos,
                code="phase_plan_due",
                severity="info",
                text=t(
                    lang,
                    "daily_digest.todos.phase_plan_due",
                    phase=phase_label,
                    day=plan_status.phase_day,
                    planned=plan_status.planned_days,
                ),
            )


def _append_harvest_todo(
    todos: list[JsonObjectType],
    *,
    coord: KrautControlCoordinator,
    active_phase: GrowthPhase,
    run_type: RunType,
    is_standby: bool,
    now_utc: datetime,
    local_dt: datetime,
    lang: str,
) -> None:
    """Append advisory harvest readiness or upcoming harvest-window todo if applicable."""
    if is_standby or run_type is RunType.MOTHER or active_phase in _POST_HARVEST_PHASES:
        return
    ev = evaluate_coordinator_harvest_readiness(coord, now_utc=now_utc, local_dt=local_dt)
    if ev.harvest_ready_marked:
        _append_todo(
            todos,
            code="harvest_ready_marked",
            severity="info",
            text=t(lang, "daily_digest.todos.harvest_ready_marked"),
        )
        return
    target_day = (
        ev.expected_harvest_day if ev.expected_harvest_day is not None else ev.window_start_day
    )
    days_until = target_day - ev.current_day
    if days_until > _HARVEST_SOON_DAYS:
        return
    if days_until <= 0:
        severity: Literal["warning", "info"] = (
            "warning" if ev.window_status == "past_window" else "info"
        )
        _append_todo(
            todos,
            code="harvest_window_soon",
            severity=severity,
            text=t(
                lang,
                "daily_digest.todos.harvest_window_due",
                start=ev.window_start_day,
                end=ev.window_end_day,
            ),
        )
    else:
        _append_todo(
            todos,
            code="harvest_window_soon",
            severity="info",
            text=t(lang, "daily_digest.todos.harvest_window_soon", days=days_until),
        )


def _append_carbon_filter_todo(
    todos: list[JsonObjectType],
    *,
    coord: KrautControlCoordinator,
    counters: PersistentCounters,
    lang: str,
) -> None:
    """Append carbon-filter wear warning or replacement todo when thresholds are met."""
    wear = compute_carbon_filter_wear(coord.entry, counters)
    if wear is None or wear.status == "ok":
        return
    pct_str = format_percent(wear.display_pct, lang, decimals=0)
    if wear.status == "replace":
        severity: Literal["critical", "warning"] = (
            "critical" if wear.alert_severity == "error" else "warning"
        )
        _append_todo(
            todos,
            code="carbon_filter_replace",
            severity=severity,
            text=t(lang, "daily_digest.todos.carbon_filter_replace", pct=pct_str),
        )
    else:
        _append_todo(
            todos,
            code="carbon_filter_warning",
            severity="info",
            text=t(lang, "daily_digest.todos.carbon_filter_warning", pct=pct_str),
        )


def _append_journal_and_snapshot_todos(
    todos: list[JsonObjectType],
    *,
    coord: KrautControlCoordinator,
    active_phase: GrowthPhase,
    targets: EffectivePhaseTargets,
    run_day: int,
    is_standby: bool,
    now_utc: datetime,
    lang: str,
) -> None:
    """Append stale grower-journal and tent-snapshot reminders without leaking note text."""
    if is_standby:
        return
    journal_entries = active_run_all_journal_entries(coord)

    if run_day >= DEFAULT_DIGEST_STALE_JOURNAL_DAYS:
        manual_notes = [item for item in journal_entries if is_manual_grower_note(item)]
        age_days = _latest_entry_age_days(manual_notes, now_utc)
        if age_days is None:
            _append_todo(
                todos,
                code="journal_entry_due",
                severity="info",
                text=t(lang, "daily_digest.todos.journal_entry_due_never", run_day=run_day),
            )
        elif age_days >= DEFAULT_DIGEST_STALE_JOURNAL_DAYS:
            _append_todo(
                todos,
                code="journal_entry_due",
                severity="info",
                text=t(lang, "daily_digest.todos.journal_entry_due_days", days=age_days),
            )

    cameras = resolve_configured_cameras(coord.entry.options)
    if (
        cameras
        and active_phase not in _POST_HARVEST_PHASES
        and not targets.lock_light_off
        and is_finite_number(targets.hours_on)
        and targets.hours_on > 0.0
        and run_day >= DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS
    ):
        media_entries = [item for item in journal_entries if item.media]
        snap_age = _latest_entry_age_days(media_entries, now_utc)
        if snap_age is None:
            _append_todo(
                todos,
                code="snapshot_due",
                severity="info",
                text=t(lang, "daily_digest.todos.snapshot_due_never", run_day=run_day),
            )
        elif snap_age >= DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS:
            _append_todo(
                todos,
                code="snapshot_due",
                severity="info",
                text=t(lang, "daily_digest.todos.snapshot_due_days", days=snap_age),
            )


def build_todos_section(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    data: GrowboxCoordinatorData | None,
    alerts: GrowboxAlertSnapshot,
    targets: EffectivePhaseTargets,
    counters: PersistentCounters,
    active_phase: GrowthPhase,
    phase_label: str,
    operating_mode: OperatingMode,
    run_type: RunType,
    run_day: int,
    is_standby: bool,
    is_passive_climate: bool,
    now_utc: datetime,
    local_dt: datetime,
    lang: str,
) -> tuple[list[JsonObjectType], bool, list[str]]:
    """Build ordered actionable to-dos for the growbox."""
    todos: list[JsonObjectType] = []

    _append_irrigation_and_curing_todos(
        todos,
        coord=coord,
        data=data,
        alerts=alerts,
        operating_mode=operating_mode,
        is_passive_climate=is_passive_climate,
        lang=lang,
    )
    _append_phase_and_weather_todos(
        todos,
        coord=coord,
        data=data,
        counters=counters,
        active_phase=active_phase,
        phase_label=phase_label,
        is_standby=is_standby,
        lang=lang,
    )
    _append_harvest_todo(
        todos,
        coord=coord,
        active_phase=active_phase,
        run_type=run_type,
        is_standby=is_standby,
        now_utc=now_utc,
        local_dt=local_dt,
        lang=lang,
    )
    _append_carbon_filter_todo(todos, coord=coord, counters=counters, lang=lang)

    cal_due_sensors = _collect_calibration_due_sensors(hass, coord, local_today=local_dt.date())
    if cal_due_sensors:
        _append_todo(
            todos,
            code="sensor_calibration_due",
            severity="info",
            text=t(
                lang,
                "daily_digest.todos.sensor_calibration_due",
                sensors=", ".join(cal_due_sensors),
            ),
        )

    _append_journal_and_snapshot_todos(
        todos,
        coord=coord,
        active_phase=active_phase,
        targets=targets,
        run_day=run_day,
        is_standby=is_standby,
        now_utc=now_utc,
        lang=lang,
    )

    bullet_texts = [str(item["text"]) for item in todos]
    return todos, bool(todos), bullet_texts
