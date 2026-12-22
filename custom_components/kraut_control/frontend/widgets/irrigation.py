"""Live irrigation & root-zone widget payload builder."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ...coercion import opt_float as _opt_float
from ...const import (
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_MAX_EC_MS_CM,
    DEFAULT_MAX_PH,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_MAX_WATER_TEMP_C,
    DEFAULT_MIN_EC_MS_CM,
    DEFAULT_MIN_PH,
    DEFAULT_MIN_WATER_TEMP_C,
    DEFAULT_PULSE_SECONDS,
)
from ...coordinator.irrigation import IrrigationZoneRuntime
from ...engine import (
    IrrigationMode,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    SubstrateType,
    has_custom_vwc_band,
    resolve_zone_vwc_band,
)
from ...engine.irrigation import effective_pulse_seconds, next_eligible_interval_utc
from ...i18n import normalize_language, t_or, t_section
from ...identifiers import entry_display_name
from ...telemetry import (
    is_binary_unavailable,
    read_binary,
)
from ...telemetry import opt_str as _opt_str
from ...telemetry import safe_enum as _safe_enum
from ..schemas import (
    IrrigationMetricReading,
    IrrigationMetricStatus,
    IrrigationOverviewPayload,
    IrrigationSeverity,
    IrrigationVwcStatus,
    IrrigationZonePayload,
)
from .common import (
    _build_entry_entity_map,
    _lookup_entity_id,
    _not_found_empty_message,
    _resolve_entry_for_widget,
)

_LOCKED_STATUSES = frozenset(
    {
        IrrigationZoneStatus.LOCKED_LEAK,
        IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
        IrrigationZoneStatus.LOCKED_DAILY_CAP,
        IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG,
        IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    }
)


def _status_severity(status: IrrigationZoneStatus) -> IrrigationSeverity:
    if status in _LOCKED_STATUSES:
        return "error"
    if status in (
        IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
        IrrigationZoneStatus.SENSOR_UNAVAILABLE,
    ):
        return "warning"
    if status in (IrrigationZoneStatus.PULSING, IrrigationZoneStatus.MANUAL_PULSE):
        return "active"
    if status in (IrrigationZoneStatus.SOAKING, IrrigationZoneStatus.DARK_WINDOW_BLOCKED):
        return "info"
    if status is IrrigationZoneStatus.STANDBY:
        return "info"
    return "ok"


def _build_metric_reading(
    *,
    configured_sensor: str | None,
    entity_id: str | None,
    value: float | None,
    min_val: float,
    max_val: float,
    unit: str,
    decimals: int,
) -> IrrigationMetricReading | None:
    """Serialize one optional reservoir metric when a sensor is configured."""
    if configured_sensor is None:
        return None
    rounded_min = round(min_val, decimals)
    rounded_max = round(max_val, decimals)
    status: IrrigationMetricStatus
    if value is None:
        status = "unavailable"
        rounded: float | None = None
    else:
        # Classify against the displayed rounded value so a chip never shows e.g. `24.0 ↑ (16.0–24.0)`.
        rounded = round(value, decimals)
        if rounded < rounded_min:
            status = "low"
        elif rounded > rounded_max:
            status = "high"
        else:
            status = "ok"
    return {
        "value": rounded,
        "min": rounded_min,
        "max": rounded_max,
        "unit": unit,
        "status": status,
        "entity_id": entity_id or configured_sensor,
    }


def _classify_vwc_status(
    *,
    has_vwc_sensor: bool,
    vwc_pct: float | None,
    low: float,
    high: float,
) -> IrrigationVwcStatus:
    if not has_vwc_sensor:
        return "none"
    if vwc_pct is None:
        return "unavailable"
    if vwc_pct < low:
        return "dry"
    if vwc_pct > high:
        return "wet"
    return "in_band"


def _format_advisor_recommendation(
    *,
    irr_labels: dict[str, str],
    reason_key: str | None,
    pulse_seconds: float | None,
    fallback: str | None,
) -> str | None:
    """Format an Advisor watering suggestion cleanly in the active UI language."""
    if reason_key and pulse_seconds is not None and pulse_seconds > 0.0:
        reason_label = irr_labels.get(f"advisor_reason_{reason_key}", reason_key)
        return irr_labels["advisor_action"].format(
            seconds=round(pulse_seconds),
            reason=reason_label,
        )
    return fallback


def _compute_next_interval_iso(
    *,
    now_utc: datetime,
    last_watered_utc: datetime,
    interval_hours: float,
    substrate: SubstrateType,
    coord_data: Any,
    coord: Any = None,
) -> str | None:
    """Return next eligible automatic interval timestamp (engine-owned window rule)."""
    if coord_data is None:
        return (last_watered_utc + timedelta(hours=interval_hours)).isoformat()
    targets = coord_data.snapshot.targets
    if coord is not None:
        resolved_photo = coord.resolve_effective_photoperiod(now_utc)
        lights_on_time = resolved_photo.effective_lights_on_time
        hours_on = resolved_photo.effective_hours_on
    else:
        lights_on_time = coord_data.snapshot.config.lights_on_time
        hours_on = targets.hours_on
    result = next_eligible_interval_utc(
        now_utc=now_utc,
        last_watered_utc=last_watered_utc,
        interval_hours=interval_hours,
        substrate=substrate,
        lights_on_time=lights_on_time,
        hours_on=hours_on,
        lock_light_off=targets.lock_light_off,
        to_local=dt_util.as_local,
    )
    return result.isoformat() if result is not None else None


def _serialize_zone(
    *,
    hass: HomeAssistant,
    coord: Any,
    now_utc: datetime,
    resolved_lang: str,
    irr_labels: dict[str, str],
    entity_reg: er.EntityRegistry,
    entry_id: str,
    entity_map: dict[str, str],
    sub: Any,
    rt: IrrigationZoneRuntime | None,
    stored_zone_state: IrrigationZonePersistentState,
    active_phase: Any,
    operating_mode: OperatingMode,
) -> IrrigationZonePayload:
    sid = sub.subentry_id
    d = sub.data

    zone_name = rt.config.name if rt is not None else str(d.get(CONF_ZONE_NAME, sub.title))
    substrate = (
        rt.config.substrate
        if rt is not None
        else _safe_enum(SubstrateType, d.get(CONF_SUBSTRATE_TYPE), SubstrateType.STANDARD_SOIL)
    )
    mode = (
        rt.config.mode
        if rt is not None
        else _safe_enum(IrrigationMode, d.get(CONF_IRRIGATION_MODE), IrrigationMode.INTERVAL)
    )
    pulse_seconds = (
        rt.config.pulse_seconds
        if rt is not None
        else float(d.get(CONF_PULSE_SECONDS, DEFAULT_PULSE_SECONDS))
    )
    max_watchdog_s = (
        rt.config.max_pulse_watchdog_seconds
        if rt is not None
        else float(d.get(CONF_MAX_PULSE_WATCHDOG_SECONDS, DEFAULT_MAX_PULSE_WATCHDOG_SECONDS))
    )
    interval_hours = (
        rt.config.interval_hours
        if rt is not None
        else float(d.get(CONF_INTERVAL_HOURS, DEFAULT_INTERVAL_HOURS))
    )
    daily_max_s = (
        rt.config.daily_max_seconds
        if rt is not None
        else float(d.get(CONF_DAILY_MAX_SECONDS, DEFAULT_DAILY_MAX_SECONDS))
    )
    actuator_id = (
        _opt_str(rt.config.actuator_id)
        if rt is not None
        else _opt_str(d.get(CONF_IRRIGATION_ACTUATOR))
    )
    act_state = hass.states.get(actuator_id) if actuator_id is not None else None
    actuator_unavailable = bool(
        actuator_id is not None
        and (act_state is None or act_state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE))
    )
    actuator_excluded = bool(
        actuator_id is not None and coord.override_tracker.is_excluded(actuator_id, now_utc=now_utc)
    )

    vwc_sensor_eid = _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR))
    ec_sensor_eid = _opt_str(d.get(CONF_EC_SENSOR))
    ph_sensor_eid = _opt_str(d.get(CONF_PH_SENSOR))
    water_temp_sensor_eid = _opt_str(d.get(CONF_WATER_TEMP_SENSOR))
    has_vwc_sensor = vwc_sensor_eid is not None
    custom_vwc_low = (
        rt.config.custom_vwc_low_pct
        if rt is not None
        else _opt_float(d.get(CONF_CUSTOM_VWC_LOW_PCT))
    )
    custom_vwc_high = (
        rt.config.custom_vwc_high_pct
        if rt is not None
        else _opt_float(d.get(CONF_CUSTOM_VWC_HIGH_PCT))
    )
    custom_vwc_override = has_custom_vwc_band(custom_vwc_low, custom_vwc_high)

    if rt is not None:
        status = rt.result.status
        z_state = rt.result.state
        vwc_band = rt.result.target_vwc_band
        vwc_pct = rt.telemetry.soil_moisture_vwc_pct
        nutrient_drift = rt.result.nutrient_drift_detected
        reservoir_empty = rt.telemetry.reservoir_empty
        leak_detected = rt.telemetry.leak_detected
        leak_sensor_unavailable = rt.telemetry.leak_sensor_unavailable
        advisor_rec = _format_advisor_recommendation(
            irr_labels=irr_labels,
            reason_key=rt.result.advisor_reason_key,
            pulse_seconds=rt.result.advisor_pulse_seconds,
            fallback=rt.result.advisor_recommendation,
        )
        next_trans = rt.result.next_transition_utc
        ec_val = rt.telemetry.ec_ms_cm
        ph_val = rt.telemetry.ph
        water_temp_val = rt.telemetry.water_temp_c
        min_ec, max_ec = rt.config.min_ec_ms_cm, rt.config.max_ec_ms_cm
        min_ph, max_ph = rt.config.min_ph, rt.config.max_ph
        min_wt, max_wt = rt.config.min_water_temp_c, rt.config.max_water_temp_c
    else:
        status = stored_zone_state.locked_status or (
            IrrigationZoneStatus.STANDBY
            if operating_mode is OperatingMode.STANDBY
            else IrrigationZoneStatus.IDLE
        )
        z_state = stored_zone_state
        vwc_band = resolve_zone_vwc_band(
            substrate,
            active_phase,
            custom_low_pct=custom_vwc_low,
            custom_high_pct=custom_vwc_high,
        )
        vwc_pct = None
        nutrient_drift = False
        reservoir_empty = read_binary(hass, _opt_str(d.get(CONF_RESERVOIR_EMPTY_SENSOR)))
        leak_eid = _opt_str(coord.entry.options.get(CONF_LEAK_SENSOR))
        leak_detected = read_binary(hass, leak_eid)
        leak_sensor_unavailable = is_binary_unavailable(hass, leak_eid)
        advisor_rec = None
        next_trans = None
        ec_val = None
        ph_val = None
        water_temp_val = None
        min_ec, max_ec = DEFAULT_MIN_EC_MS_CM, DEFAULT_MAX_EC_MS_CM
        min_ph, max_ph = DEFAULT_MIN_PH, DEFAULT_MAX_PH
        min_wt, max_wt = DEFAULT_MIN_WATER_TEMP_C, DEFAULT_MAX_WATER_TEMP_C

    is_locked = status in _LOCKED_STATUSES
    is_pulsing = status in (IrrigationZoneStatus.PULSING, IrrigationZoneStatus.MANUAL_PULSE)
    is_soaking = status is IrrigationZoneStatus.SOAKING
    lockout_condition_active = bool(
        (status is IrrigationZoneStatus.LOCKED_LEAK and leak_detected)
        or (status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR and reservoir_empty)
    )

    pulse_ends_at_iso: str | None = None
    if is_pulsing:
        if next_trans is not None:
            pulse_ends_at_iso = next_trans.isoformat()
        elif z_state.pulse_started_at is not None:
            dur = z_state.pulse_target_seconds or pulse_seconds
            pulse_ends_at_iso = (z_state.pulse_started_at + timedelta(seconds=dur)).isoformat()

    soak_until_iso: str | None = None
    if is_soaking:
        soak_dt = next_trans or z_state.soak_until
        if soak_dt is not None:
            soak_until_iso = soak_dt.isoformat()

    daily_runtime_s = round(max(0.0, z_state.daily_runtime_seconds), 1)
    safe_daily_max_s = round(max(0.0, daily_max_s), 1)
    daily_budget_pct = (
        round((daily_runtime_s / safe_daily_max_s) * 100.0, 1) if safe_daily_max_s > 0.0 else 0.0
    )
    # Match engine/irrigation.py: a 0 s daily max leaves 0 s remaining budget, never unlimited.
    remaining_budget_s = max(0.0, safe_daily_max_s - daily_runtime_s)
    effective_pulse_raw, pulse_cap_reason = effective_pulse_seconds(
        pulse_seconds, max_watchdog_s, remaining_budget_s
    )
    effective_pulse_s = round(effective_pulse_raw, 1)

    last_watered_iso = (
        z_state.last_completed_watering_at.isoformat()
        if z_state.last_completed_watering_at is not None
        else None
    )
    next_interval_at_iso = (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=z_state.last_completed_watering_at,
            interval_hours=interval_hours,
            substrate=substrate,
            coord_data=coord.data,
            coord=coord,
        )
        if (
            mode is IrrigationMode.INTERVAL
            and operating_mode is OperatingMode.AUTOPILOT
            and not is_locked
            and not is_pulsing
            and not is_soaking
            and not actuator_unavailable
            and not actuator_excluded
            and remaining_budget_s > 0.0
            and status
            not in (
                IrrigationZoneStatus.STANDBY,
                IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
                IrrigationZoneStatus.SENSOR_UNAVAILABLE,
            )
            and z_state.last_completed_watering_at is not None
        )
        else None
    )

    band_low = round(vwc_band.low, 1)
    band_high = round(vwc_band.high, 1)
    rounded_vwc = round(vwc_pct, 1) if vwc_pct is not None else None
    vwc_status = _classify_vwc_status(
        has_vwc_sensor=has_vwc_sensor,
        vwc_pct=rounded_vwc,
        low=band_low,
        high=band_high,
    )

    status_eid = _lookup_entity_id(
        entity_reg, entry_id, "irrigation_status", subentry_id=sid, entity_map=entity_map
    )
    moisture_eid = _lookup_entity_id(
        entity_reg, entry_id, "soil_moisture", subentry_id=sid, entity_map=entity_map
    )
    daily_eid = _lookup_entity_id(
        entity_reg, entry_id, "irrigation_daily_runtime", subentry_id=sid, entity_map=entity_map
    )
    lockout_eid = _lookup_entity_id(
        entity_reg, entry_id, "irrigation_lockout", subentry_id=sid, entity_map=entity_map
    )
    drift_eid = _lookup_entity_id(
        entity_reg, entry_id, "reservoir_nutrient_drift", subentry_id=sid, entity_map=entity_map
    )
    water_now_eid = _lookup_entity_id(
        entity_reg, entry_id, "water_now", subentry_id=sid, entity_map=entity_map
    )
    reset_lockout_eid = _lookup_entity_id(
        entity_reg, entry_id, "reset_irrigation_lockout", subentry_id=sid, entity_map=entity_map
    )
    ec_kc_eid = _lookup_entity_id(
        entity_reg, entry_id, "reservoir_ec", subentry_id=sid, entity_map=entity_map
    )
    ph_kc_eid = _lookup_entity_id(
        entity_reg, entry_id, "reservoir_ph", subentry_id=sid, entity_map=entity_map
    )
    water_temp_kc_eid = _lookup_entity_id(
        entity_reg,
        entry_id,
        "reservoir_water_temperature",
        subentry_id=sid,
        entity_map=entity_map,
    )

    substrate_label = t_or(
        resolved_lang,
        f"guide.substrates.{substrate.value}.name",
        substrate.value,
    )
    if float(interval_hours).is_integer():
        hours_str = str(int(interval_hours))
    else:
        raw_hours = f"{interval_hours:.1f}"
        hours_str = raw_hours.replace(".", ",") if resolved_lang == "de" else raw_hours
    mode_label = (
        irr_labels["mode_moisture_autopilot"]
        if mode is IrrigationMode.MOISTURE_AUTOPILOT
        else irr_labels["mode_interval"].format(hours=hours_str)
    )
    status_label = irr_labels.get(f"status_{status.value}", status.value)
    lockout_reason = (
        t_or(resolved_lang, f"repairs.lockout_reasons.{status.value}", status_label)
        if is_locked
        else None
    )

    severity = _status_severity(status)
    if severity != "error" and (actuator_unavailable or actuator_excluded):
        severity = "warning"

    can_water_now = bool(
        water_now_eid
        and operating_mode is not OperatingMode.ADVISOR
        and not is_locked
        and not is_pulsing
        and not leak_detected
        and not reservoir_empty
        and not actuator_unavailable
        and not actuator_excluded
        and effective_pulse_s > 0.0
        and safe_daily_max_s > 0.0
        and daily_runtime_s < safe_daily_max_s
    )
    can_reset_lockout = bool(is_locked and reset_lockout_eid and not lockout_condition_active)

    return {
        "zone_id": sid,
        "name": zone_name,
        "substrate": substrate.value,
        "substrate_label": substrate_label,
        "mode": mode.value,
        "mode_label": mode_label,
        "status": status.value,
        "status_label": status_label,
        "severity": severity,
        "is_locked": is_locked,
        "lockout_reason": lockout_reason,
        "lockout_condition_active": lockout_condition_active,
        "is_pulsing": is_pulsing,
        "is_soaking": is_soaking,
        "pulse_ends_at_iso": pulse_ends_at_iso,
        "soak_until_iso": soak_until_iso,
        "last_watered_iso": last_watered_iso,
        "next_interval_at_iso": next_interval_at_iso,
        "pulses_in_cycle": int(z_state.pulses_in_current_cycle),
        "advisor_recommendation": advisor_rec,
        "has_vwc_sensor": has_vwc_sensor,
        "vwc_pct": rounded_vwc,
        "vwc_unavailable": has_vwc_sensor and rounded_vwc is None,
        "target_vwc_band": (band_low, band_high),
        "custom_vwc_override": custom_vwc_override,
        "vwc_status": vwc_status,
        "daily_runtime_s": daily_runtime_s,
        "daily_max_s": safe_daily_max_s,
        "daily_budget_pct": daily_budget_pct,
        "pulse_seconds": round(pulse_seconds, 1),
        "effective_pulse_seconds": effective_pulse_s,
        "pulse_cap_reason": pulse_cap_reason,
        "interval_hours": round(interval_hours, 1),
        "nutrient_drift": nutrient_drift,
        "reservoir_empty": reservoir_empty,
        "leak_detected": leak_detected,
        "leak_sensor_unavailable": leak_sensor_unavailable,
        "actuator_unavailable": actuator_unavailable,
        "actuator_excluded": actuator_excluded,
        "ec": _build_metric_reading(
            configured_sensor=ec_sensor_eid,
            entity_id=ec_kc_eid,
            value=ec_val,
            min_val=min_ec,
            max_val=max_ec,
            unit="mS/cm",
            decimals=2,
        ),
        "ph": _build_metric_reading(
            configured_sensor=ph_sensor_eid,
            entity_id=ph_kc_eid,
            value=ph_val,
            min_val=min_ph,
            max_val=max_ph,
            unit="",
            decimals=2,
        ),
        "water_temp": _build_metric_reading(
            configured_sensor=water_temp_sensor_eid,
            entity_id=water_temp_kc_eid,
            value=water_temp_val,
            min_val=min_wt,
            max_val=max_wt,
            unit="°C",
            decimals=1,
        ),
        "entities": {
            "status": status_eid,
            "soil_moisture": moisture_eid or vwc_sensor_eid,
            "daily_runtime": daily_eid,
            "lockout": lockout_eid,
            "nutrient_drift": drift_eid,
            "water_now": water_now_eid,
            "reset_lockout": reset_lockout_eid,
            "actuator": actuator_id,
        },
        "can_water_now": can_water_now,
        "can_reset_lockout": can_reset_lockout,
    }


def build_irrigation_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> IrrigationOverviewPayload:
    """Build live multi-zone irrigation & root-zone overview payload."""
    resolved_lang = normalize_language(language or getattr(hass.config, "language", "en"))
    dash_labels: dict[str, str] = t_section(resolved_lang, "dashboard")
    irr_labels: dict[str, str] = t_section(resolved_lang, "irrigation_card")

    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    if entry is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": _not_found_empty_message(growbox, dash_labels),
            "labels": irr_labels,
            "zones": [],
        }

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    entity_map = _build_entry_entity_map(entity_reg, entry.entry_id)

    now_utc = dt_util.utcnow()
    active_phase = coord.stored_state.active_phase
    phase_val = active_phase.value
    phase_label = t_or(resolved_lang, f"phases.{phase_val}", phase_val)
    operating_mode = coord.stored_state.operating_mode
    runtimes = coord.data.irrigation_zones if coord.data is not None else {}

    zones = [
        _serialize_zone(
            hass=hass,
            coord=coord,
            now_utc=now_utc,
            resolved_lang=resolved_lang,
            irr_labels=irr_labels,
            entity_reg=entity_reg,
            entry_id=entry.entry_id,
            entity_map=entity_map,
            sub=sub,
            rt=runtimes.get(sub.subentry_id),
            stored_zone_state=coord.stored_state.irrigation_zones.get(
                sub.subentry_id,
                IrrigationZonePersistentState(),
            ),
            active_phase=active_phase,
            operating_mode=operating_mode,
        )
        for sub in coord.irrigation_zone_subentries
    ]
    operating_mode_eid = _lookup_entity_id(
        entity_reg, entry.entry_id, "operating_mode", entity_map=entity_map
    )
    phase_eid = _lookup_entity_id(entity_reg, entry.entry_id, "growth_phase", entity_map=entity_map)

    return {
        "found": True,
        "entry_id": entry.entry_id,
        "growbox": entry_display_name(entry),
        "language": resolved_lang,
        "phase": phase_val,
        "phase_label": phase_label,
        "operating_mode": operating_mode.value,
        "operating_mode_entity_id": operating_mode_eid,
        "phase_entity_id": phase_eid,
        "server_now_utc": now_utc.isoformat(),
        "zones": zones,
        "labels": irr_labels,
    }
