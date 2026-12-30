"""Read-only Daily Grow Digest builder (structured JSON + localized push text)."""

from __future__ import annotations

import logging
import math
from collections.abc import Iterable, Mapping, Sequence
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Final, Literal, cast

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util.json import JsonObjectType, JsonValueType

from ..bindings import has_role_binding
from ..calibration import (
    SensorCalibrationMetric,
    is_calibration_due,
    resolve_sensor_calibration,
)
from ..cameras import resolve_configured_cameras
from ..coercion import (
    days_since,
    ensure_utc,
    is_finite_number,
    opt_str,
    safe_enum,
    strict_finite_float,
)
from ..const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_GENETICS_TYPE,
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
    evaluate_growbox_alerts,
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
    GeneticsType,
    GrowthPhase,
    OperatingMode,
    PersistentCounters,
    RunType,
    is_time_in_window,
    normalize_run_type,
)
from ..engine.models import is_standby_tick
from ..i18n import format_number, format_percent, normalize_language, t, t_or
from ..identifiers import entity_unique_id, entry_display_name, friendly_entity_name
from ..persistence import RunJournalEntry, sort_dedup_journal, sum_journal_cuttings
from .metrics import compute_run_summary_view, resolve_run_display_name
from .repository import runs_of

if TYPE_CHECKING:
    from ..coordinator import GrowboxCoordinatorData, KrautControlCoordinator

__all__ = [
    "ALL_DIGEST_SECTIONS",
    "DEFAULT_DIGEST_STALE_JOURNAL_DAYS",
    "DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS",
    "DIGEST_SECTION_CLIMATE_STABILITY",
    "DIGEST_SECTION_EVENTS_LIMITS",
    "DIGEST_SECTION_TODOS",
    "async_build_daily_digest",
    "combine_daily_digests",
]

_LOGGER: Final = logging.getLogger(__name__)

DIGEST_SECTION_CLIMATE_STABILITY: Final = "climate_stability"
DIGEST_SECTION_EVENTS_LIMITS: Final = "events_limits"
DIGEST_SECTION_TODOS: Final = "todos"
ALL_DIGEST_SECTIONS: Final[tuple[str, ...]] = (
    DIGEST_SECTION_CLIMATE_STABILITY,
    DIGEST_SECTION_EVENTS_LIMITS,
    DIGEST_SECTION_TODOS,
)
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


def _resolve_sections(include_sections: Sequence[str] | None) -> list[str]:
    """Resolve requested digest sections in canonical order."""
    if include_sections is None:
        return list(ALL_DIGEST_SECTIONS)
    raw_items: Sequence[object] = (
        (include_sections,) if isinstance(include_sections, str) else include_sections
    )
    requested = {
        token for item in raw_items if isinstance(item, str) and (token := item.strip().lower())
    }
    return [sec for sec in ALL_DIGEST_SECTIONS if sec in requested]


def _round_finite(value: object, decimals: int) -> float | None:
    """Return finite float rounded to ``decimals`` with ``-0.0`` normalized to ``0.0``."""
    parsed = strict_finite_float(value)
    if parsed is None:
        return None
    return round(parsed, decimals) + 0.0


def _finite_mean(values: Sequence[float]) -> float:
    """Return an overflow-free arithmetic mean for a non-empty sequence of finite floats."""
    lo = min(values)
    hi = max(values)
    if lo == hi:
        return lo
    half_denom = 2.0 * len(values)
    est = 2.0 * math.fsum(val / half_denom for val in values)
    return min(hi, max(lo, est))


def _iter_entity_ids(raw: object) -> tuple[str, ...]:
    """Normalize a bare string or iterable of entity IDs into stripped non-empty strings."""
    if isinstance(raw, str):
        return (cleaned,) if (cleaned := opt_str(raw)) is not None else ()
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, bytearray, Mapping)):
        return ()
    return tuple(cleaned for item in raw if (cleaned := opt_str(item)) is not None)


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

    try:
        from homeassistant.components.recorder import get_instance
        from homeassistant.components.recorder.statistics import statistics_during_period

        recorder = get_instance(hass)
    except Exception as err:  # noqa: BLE001 - Recorder integration may be disabled or absent
        _LOGGER.debug("Recorder unavailable for daily digest stability query: %s", err)
        return None
    if recorder is None:
        return None

    try:
        raw_stats = await recorder.async_add_executor_job(
            statistics_during_period,
            hass,
            start_utc,
            now_utc,
            {entity_id},
            "hour",
            None,
            {"mean"},
        )
    except Exception as err:  # noqa: BLE001 - Recorder DB errors degrade cleanly to EMA
        _LOGGER.debug("Recorder 24 h stability statistics query failed: %s", err)
        return None

    if not isinstance(raw_stats, Mapping):
        return None
    rows = raw_stats.get(entity_id)
    if not isinstance(rows, Sequence) or isinstance(rows, (str, bytes)):
        return None

    means = [
        val
        for row in rows
        if isinstance(row, Mapping) and (val := strict_finite_float(row.get("mean"))) is not None
    ]
    if not means:
        return None
    clamped = min(100.0, max(0.0, _finite_mean(means)))
    return round(clamped, 1) + 0.0


def _format_climate_line(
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


async def _build_climate_stability_section(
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
        temp_c = _round_finite(metrics.air_temp_c, 1)
        rh_pct = _round_finite(metrics.relative_humidity_pct, 1)
        vpd_kpa = _round_finite(metrics.leaf_vpd_kpa, 2)
    elif data is not None:
        gb = data.snapshot.growbox
        temp_c = _round_finite(gb.temperature_c, 1)
        rh_pct = _round_finite(gb.relative_humidity_pct, 1)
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
        _format_climate_line(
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


def _build_events_limits_section(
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

    raw_plausibility = (
        data.sensor_plausibility_faults if (data is not None and not data.in_startup_grace) else ()
    )
    plausibility_faults: list[JsonObjectType] = [
        {
            "sensor": friendly_entity_name(hass, fault.sensor_id),
            "zone": fault.zone.value,
            "metric": fault.metric,
            "kind": fault.kind,
        }
        for fault in raw_plausibility
    ]

    if data is not None:
        overrides = collect_override_summary(data, now_utc)
        manual_overrides = [friendly_entity_name(hass, eid) for eid in overrides.held_entity_ids]
        excluded_actuators = [
            friendly_entity_name(hass, eid) for eid in overrides.excluded_entity_ids
        ]
    else:
        manual_overrides = []
        excluded_actuators = []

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
        *((eid, "temp") for eid in _iter_entity_ids(entry.data.get(CONF_TEMP_SENSORS))),
        *((eid, "rh") for eid in _iter_entity_ids(entry.data.get(CONF_HUMIDITY_SENSORS))),
    ]
    if (ir_eid := opt_str(entry.options.get(CONF_IR_LEAF_TEMP_SENSOR))) is not None:
        raw_pairs.append((ir_eid, "temp"))
    if (lung_sub := coord.lung_room_subentry) is not None:
        raw_pairs.extend(
            (eid, "temp") for eid in _iter_entity_ids(lung_sub.data.get(CONF_ROOM_TEMP_SENSORS))
        )
        raw_pairs.extend(
            (eid, "rh") for eid in _iter_entity_ids(lung_sub.data.get(CONF_ROOM_HUMIDITY_SENSORS))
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


def _active_run_all_journal_entries(coord: KrautControlCoordinator) -> list[RunJournalEntry]:
    """Return all deduplicated journal entries for the active run (including post-harvest archive)."""
    state = coord.stored_state
    entries = list(state.current_run_journal)
    repo = runs_of(state)
    if state.active_phase in _POST_HARVEST_PHASES and repo.current_already_archived:
        latest = repo.require_latest_archived()
        if latest.journal:
            entries = [*latest.journal, *entries]
    return sort_dedup_journal(entries)


def _is_manual_grower_note(entry: RunJournalEntry) -> bool:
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
    journal_entries = _active_run_all_journal_entries(coord)

    if run_day >= DEFAULT_DIGEST_STALE_JOURNAL_DAYS:
        manual_notes = [item for item in journal_entries if _is_manual_grower_note(item)]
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


def _build_todos_section(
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


def _format_header_line(
    *,
    lang: str,
    cultivar: str | None,
    phase_label: str,
    run_day: int,
    phase_day: int,
    flower_day: int,
    operating_mode: OperatingMode,
    is_standby: bool,
    run_type: RunType = RunType.STANDARD,
    total_cuttings: int = 0,
) -> str:
    """Format the concise single-line digest header."""
    if is_standby:
        base = t(lang, "daily_digest.header_standby", phase=phase_label, run_day=run_day)
    elif flower_day > 0:
        base = t(
            lang,
            "daily_digest.header_flower",
            phase=phase_label,
            run_day=run_day,
            flower_day=flower_day,
        )
    elif phase_day != run_day:
        base = t(
            lang,
            "daily_digest.header_phase_day",
            phase=phase_label,
            run_day=run_day,
            phase_day=phase_day,
        )
    else:
        base = t(lang, "daily_digest.header_run_day", phase=phase_label, run_day=run_day)

    if run_type is RunType.MOTHER:
        base = f"{base} · {t(lang, 'daily_digest.mother_tag')}"
    if total_cuttings > 0:
        cuttings_text = (
            t(lang, "daily_digest.cuttings_count_one")
            if total_cuttings == 1
            else t(lang, "daily_digest.cuttings_count", count=total_cuttings)
        )
        base = f"{base} · {cuttings_text}"

    if not is_standby and operating_mode is not OperatingMode.AUTOPILOT:
        mode_label = t_or(
            lang,
            f"daily_digest.modes.{operating_mode.value}",
            operating_mode.value,
        )
        base = f"{base} · {mode_label}"

    if cultivar:
        return f"{cultivar} — {base}"
    return base


def _format_digest_message(
    *,
    lang: str,
    header_line: str,
    selected_sections: Sequence[str],
    climate_lines: Sequence[str],
    event_items: Sequence[str],
    todo_items: Sequence[str],
    has_attention_items: bool,
    is_standby: bool,
) -> str:
    """Assemble the concise, mobile-push-friendly localized digest message."""
    blocks: list[str] = [header_line]

    if climate_lines:
        blocks.append("\n".join(climate_lines))

    if event_items:
        heading = t(lang, "daily_digest.section_events_limits")
        bullets = "\n".join(f"• {item}" for item in event_items)
        blocks.append(f"{heading}:\n{bullets}")

    if todo_items:
        heading = t(lang, "daily_digest.section_todos")
        bullets = "\n".join(f"• {item}" for item in todo_items)
        blocks.append(f"{heading}:\n{bullets}")

    if not has_attention_items:
        if is_standby:
            blocks.append(t(lang, "daily_digest.standby_nominal"))
        elif (
            DIGEST_SECTION_EVENTS_LIMITS in selected_sections
            or DIGEST_SECTION_TODOS in selected_sections
        ):
            blocks.append(t(lang, "daily_digest.all_nominal"))

    return "\n\n".join(blocks)


async def async_build_daily_digest(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    *,
    include_sections: Sequence[str] | None = None,
    language: str | None = None,
) -> JsonObjectType:
    """Build a read-only structured and localized daily digest for one growbox."""
    explicit_lang = opt_str(language)
    resolved_lang = normalize_language(
        explicit_lang if explicit_lang is not None else getattr(hass.config, "language", None)
    )
    selected_sections = _resolve_sections(include_sections)

    now_utc = ensure_utc(dt_util.utcnow())
    local_dt = dt_util.as_local(now_utc)
    data = coord.data
    stored = coord.stored_state
    counters = data.result.counters if data is not None else stored.counters
    active_phase = stored.active_phase
    operating_mode = stored.operating_mode
    # Keep Standby mode distinct from passive Curing climate so active Curing still delivers
    # morning burp, phase-plan, and journal digests while skipping tent climate/watering noise.
    is_standby = operating_mode is OperatingMode.STANDBY
    is_passive_climate = is_standby_tick(operating_mode, active_phase)

    meta = stored.current_run_metadata
    run_type = normalize_run_type(meta.run_type)
    total_cuttings = sum_journal_cuttings(_active_run_all_journal_entries(coord))
    cultivar = opt_str(meta.cultivar)
    genetics = safe_enum(
        GeneticsType,
        opt_str(meta.genetics_type) or coord.entry.data.get(CONF_GENETICS_TYPE),
        GeneticsType.PHOTOPERIOD,
    )
    run_view = compute_run_summary_view(
        now=now_utc,
        counters=counters,
        active_phase=active_phase,
        flower_started_at=stored.flower_started_at,
        completed_flower_days=stored.completed_flower_days,
    )
    phase_day = days_since(counters.phase_started_at, now_utc)
    phase_label = t_or(resolved_lang, f"phases.{active_phase.value}", active_phase.value)
    run_name = resolve_run_display_name(
        run_name=meta.run_name,
        cultivar=cultivar,
        started_at=counters.run_started_at,
        run_number=stored.run_counter,
        run_id=stored.current_run_id,
        lang=resolved_lang,
    )
    growbox_name = entry_display_name(coord.entry)

    run_summary: JsonObjectType = {
        "run_name": run_name,
        "cultivar": cultivar,
        "phase": active_phase.value,
        "phase_label": phase_label,
        "phase_day": phase_day,
        "run_day": run_view.total_days,
        "flower_day": run_view.flower_days,
        "genetics_type": genetics.value,
        "operating_mode": operating_mode.value,
        "is_standby": is_standby,
    }
    if run_type is RunType.MOTHER:
        run_summary["run_type"] = RunType.MOTHER.value
    if total_cuttings > 0:
        run_summary["total_cuttings_taken"] = total_cuttings

    has_attention = False
    climate_lines: list[str] = []
    event_items: list[str] = []
    todo_items: list[str] = []

    result: JsonObjectType = {
        "growbox": growbox_name,
        "entry_id": coord.entry.entry_id,
        "generated_at": now_utc.isoformat(),
        "language": resolved_lang,
        "included_sections": cast(list[JsonValueType], selected_sections),
        "is_standby": is_standby,
        "run": run_summary,
    }

    if DIGEST_SECTION_CLIMATE_STABILITY in selected_sections:
        climate_payload, climate_attention, climate_lines = await _build_climate_stability_section(
            hass,
            coord,
            data=data,
            counters=counters,
            now_utc=now_utc,
            is_passive_climate=is_passive_climate,
            lang=resolved_lang,
        )
        result[DIGEST_SECTION_CLIMATE_STABILITY] = climate_payload
        has_attention = has_attention or climate_attention

    need_alerts = (
        DIGEST_SECTION_EVENTS_LIMITS in selected_sections
        or DIGEST_SECTION_TODOS in selected_sections
    )
    alerts = evaluate_growbox_alerts(coord, data) if need_alerts else GrowboxAlertSnapshot()
    resolved_targets = (
        (data.snapshot.targets if data is not None else coord.effective_targets())
        if need_alerts
        else None
    )

    if DIGEST_SECTION_EVENTS_LIMITS in selected_sections:
        assert resolved_targets is not None
        cfg = data.snapshot.config if data is not None else coord.controller_config()
        events_payload, events_attention, event_items = _build_events_limits_section(
            hass,
            coord,
            data=data,
            alerts=alerts,
            cfg=cfg,
            targets=resolved_targets,
            counters=counters,
            now_utc=now_utc,
            local_dt=local_dt,
            is_passive_climate=is_passive_climate,
            lang=resolved_lang,
        )
        result[DIGEST_SECTION_EVENTS_LIMITS] = events_payload
        has_attention = has_attention or events_attention

    if DIGEST_SECTION_TODOS in selected_sections:
        assert resolved_targets is not None
        todos_payload, todos_attention, todo_items = _build_todos_section(
            hass,
            coord,
            data=data,
            alerts=alerts,
            targets=resolved_targets,
            counters=counters,
            active_phase=active_phase,
            phase_label=phase_label,
            operating_mode=operating_mode,
            run_type=run_type,
            run_day=run_view.total_days,
            is_standby=is_standby,
            is_passive_climate=is_passive_climate,
            now_utc=now_utc,
            local_dt=local_dt,
            lang=resolved_lang,
        )
        result[DIGEST_SECTION_TODOS] = cast(list[JsonValueType], todos_payload)
        has_attention = has_attention or todos_attention

    header_line = _format_header_line(
        lang=resolved_lang,
        cultivar=cultivar,
        phase_label=phase_label,
        run_day=run_view.total_days,
        phase_day=phase_day,
        flower_day=run_view.flower_days,
        operating_mode=operating_mode,
        is_standby=is_standby,
        run_type=run_type,
        total_cuttings=total_cuttings,
    )
    title = t(resolved_lang, "daily_digest.title", growbox=growbox_name)
    message = _format_digest_message(
        lang=resolved_lang,
        header_line=header_line,
        selected_sections=selected_sections,
        climate_lines=climate_lines,
        event_items=event_items,
        todo_items=todo_items,
        has_attention_items=has_attention,
        is_standby=is_standby,
    )

    result["has_attention_items"] = has_attention
    result["title"] = title
    result["message"] = message
    return result


def combine_daily_digests(
    digests: Sequence[JsonObjectType],
    *,
    language: str,
) -> JsonObjectType:
    """Combine multiple per-growbox daily digests into one multi-growbox response envelope."""
    resolved_lang = normalize_language(language)
    title = t(resolved_lang, "daily_digest.multi_title", count=len(digests))
    sections = [f"[{digest['growbox']}]\n{digest['message']}" for digest in digests]
    return {
        "digests": cast(list[JsonValueType], list(digests)),
        "title": title,
        "message": "\n\n".join(sections),
        "has_attention_items": any(bool(d.get("has_attention_items")) for d in digests),
        "is_standby": bool(digests) and all(bool(d.get("is_standby")) for d in digests),
        "language": resolved_lang,
    }
