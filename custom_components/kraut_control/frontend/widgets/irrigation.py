"""Live irrigation & root-zone widget payload builder."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from ...coercion import opt_str as _opt_str
from ...const import (
    CONF_EC_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_PH_SENSOR,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_WATER_TEMP_SENSOR,
)
from ...coordinator.irrigation import (
    IrrigationZoneRuntime,
    irrigation_zone_config_from_subentry,
)
from ...engine import (
    GrowthPhase,
    IrrigationMode,
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    SubstrateType,
    has_custom_vwc_band,
    resolve_zone_vwc_band,
)
from ...engine.irrigation import effective_pulse_seconds, next_eligible_interval_utc
from ...entity_state import is_missing_or_unavailable, is_state_unavailable
from ...i18n import format_number, t_or, t_section
from ...telemetry import read_binary
from ..schemas import (
    IrrigationMetricReading,
    IrrigationOverviewPayload,
    IrrigationSeverity,
    IrrigationZonePayload,
)
from .common import WidgetContext, classify_band_value, resolve_widget_context

if TYPE_CHECKING:
    from ...coordinator import GrowboxCoordinatorData, KrautControlCoordinator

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
    if status in (
        IrrigationZoneStatus.SOAKING,
        IrrigationZoneStatus.DARK_WINDOW_BLOCKED,
        IrrigationZoneStatus.STANDBY,
    ):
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
    rounded, rounded_min, rounded_max, status = classify_band_value(
        value, low=min_val, high=max_val, decimals=decimals
    )
    return {
        "value": rounded,
        "min": rounded_min,
        "max": rounded_max,
        "unit": unit,
        "status": status,
        "entity_id": entity_id or configured_sensor,
    }


def _format_advisor_recommendation(
    *,
    irr_labels: Mapping[str, str],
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
    coord_data: GrowboxCoordinatorData | None,
    coord: KrautControlCoordinator | None = None,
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


def _is_actuator_unavailable(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    actuator_id: str | None,
) -> bool:
    if actuator_id is None:
        return False
    adapter = coord.adapters.get(actuator_id)
    watched_ids = adapter.watched_entity_ids if adapter is not None else (actuator_id,)
    return any(is_state_unavailable(hass.states.get(eid)) for eid in watched_ids)


def _resolve_zone_timing_isos(
    *,
    cfg: IrrigationZoneConfig,
    status: IrrigationZoneStatus,
    z_state: IrrigationZonePersistentState,
    next_trans: datetime | None,
    coord: KrautControlCoordinator,
    now_utc: datetime,
    operating_mode: OperatingMode,
    can_schedule_next_interval: bool,
) -> tuple[str | None, str | None, str | None, str | None]:
    """Compute ``(pulse_ends_at, soak_until, last_watered, next_interval_at)`` ISO timestamps."""
    pulse_ends_at_iso: str | None = None
    if status in (IrrigationZoneStatus.PULSING, IrrigationZoneStatus.MANUAL_PULSE):
        if next_trans is not None:
            pulse_ends_at_iso = next_trans.isoformat()
        elif z_state.pulse_started_at is not None:
            dur = z_state.pulse_target_seconds or cfg.pulse_seconds
            pulse_ends_at_iso = (z_state.pulse_started_at + timedelta(seconds=dur)).isoformat()

    soak_until_iso: str | None = None
    if status is IrrigationZoneStatus.SOAKING:
        soak_dt = next_trans or z_state.soak_until
        if soak_dt is not None:
            soak_until_iso = soak_dt.isoformat()

    last_watered_iso = (
        z_state.last_completed_watering_at.isoformat()
        if z_state.last_completed_watering_at is not None
        else None
    )
    next_interval_at_iso = (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=z_state.last_completed_watering_at,
            interval_hours=cfg.interval_hours,
            substrate=cfg.substrate,
            coord_data=coord.data,
            coord=coord,
        )
        if (
            can_schedule_next_interval
            and cfg.mode is IrrigationMode.INTERVAL
            and operating_mode.is_active_control
            and z_state.last_completed_watering_at is not None
        )
        else None
    )
    return pulse_ends_at_iso, soak_until_iso, last_watered_iso, next_interval_at_iso


def _serialize_zone(
    ctx: WidgetContext,
    *,
    now_utc: datetime,
    irr_labels: Mapping[str, str],
    sub: ConfigSubentry,
    rt: IrrigationZoneRuntime | None,
    stored_zone_state: IrrigationZonePersistentState,
    active_phase: GrowthPhase,
    operating_mode: OperatingMode,
) -> IrrigationZonePayload:
    hass = ctx.hass
    coord = ctx.coordinator
    resolved_lang = ctx.language
    sid = sub.subentry_id
    d = sub.data
    cfg = rt.config if rt is not None else irrigation_zone_config_from_subentry(sub)

    actuator_id = _opt_str(cfg.actuator_id)
    actuator_unavailable = _is_actuator_unavailable(hass, coord, actuator_id)
    actuator_excluded = bool(
        actuator_id is not None and coord.override_tracker.is_excluded(actuator_id, now_utc=now_utc)
    )
    vwc_sensor_eid = _opt_str(d.get(CONF_SOIL_MOISTURE_SENSOR))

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
    else:
        leak_eid = _opt_str(ctx.entry.options.get(CONF_LEAK_SENSOR))
        status = stored_zone_state.locked_status or (
            IrrigationZoneStatus.STANDBY
            if operating_mode is OperatingMode.STANDBY
            or active_phase in (GrowthPhase.DRYING, GrowthPhase.CURING)
            else IrrigationZoneStatus.IDLE
        )
        z_state = stored_zone_state
        vwc_band = resolve_zone_vwc_band(
            cfg.substrate,
            active_phase,
            custom_low_pct=cfg.custom_vwc_low_pct,
            custom_high_pct=cfg.custom_vwc_high_pct,
        )
        vwc_pct = ec_val = ph_val = water_temp_val = None
        advisor_rec = None
        next_trans = None
        nutrient_drift = False
        reservoir_empty = read_binary(hass, _opt_str(d.get(CONF_RESERVOIR_EMPTY_SENSOR)))
        leak_detected = read_binary(hass, leak_eid)
        leak_sensor_unavailable = leak_eid is not None and is_missing_or_unavailable(hass, leak_eid)

    is_locked = status in _LOCKED_STATUSES
    is_pulsing = status in (IrrigationZoneStatus.PULSING, IrrigationZoneStatus.MANUAL_PULSE)
    is_soaking = status is IrrigationZoneStatus.SOAKING
    lockout_condition_active = bool(
        (status is IrrigationZoneStatus.LOCKED_LEAK and leak_detected)
        or (status is IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR and reservoir_empty)
    )

    daily_runtime_s = round(max(0.0, z_state.daily_runtime_seconds), 1)
    safe_daily_max_s = round(max(0.0, cfg.daily_max_seconds), 1)
    daily_budget_pct = (
        round((daily_runtime_s / safe_daily_max_s) * 100.0, 1) if safe_daily_max_s > 0.0 else 0.0
    )
    # Match engine/irrigation.py: a 0 s daily max leaves 0 s remaining budget, never unlimited.
    remaining_budget_s = max(0.0, safe_daily_max_s - daily_runtime_s)
    effective_pulse_raw, pulse_cap_reason = effective_pulse_seconds(
        cfg.pulse_seconds, cfg.max_pulse_watchdog_seconds, remaining_budget_s
    )
    effective_pulse_s = round(effective_pulse_raw, 1)

    can_schedule_next = bool(
        not is_locked
        and not is_pulsing
        and not is_soaking
        and not leak_detected
        and not leak_sensor_unavailable
        and not reservoir_empty
        and not actuator_unavailable
        and not actuator_excluded
        and remaining_budget_s > 0.0
        and status
        not in (
            IrrigationZoneStatus.STANDBY,
            IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE,
            IrrigationZoneStatus.SENSOR_UNAVAILABLE,
        )
    )
    (
        pulse_ends_at_iso,
        soak_until_iso,
        last_watered_iso,
        next_interval_at_iso,
    ) = _resolve_zone_timing_isos(
        cfg=cfg,
        status=status,
        z_state=z_state,
        next_trans=next_trans,
        coord=coord,
        now_utc=now_utc,
        operating_mode=operating_mode,
        can_schedule_next_interval=can_schedule_next,
    )

    water_now_eid = ctx.entity_id("water_now", subentry_id=sid)
    reset_lockout_eid = ctx.entity_id("reset_irrigation_lockout", subentry_id=sid)

    hours_str = (
        str(int(cfg.interval_hours))
        if float(cfg.interval_hours).is_integer()
        else format_number(cfg.interval_hours, resolved_lang, decimals=1)
    )
    mode_label = (
        irr_labels["mode_moisture_autopilot"]
        if cfg.mode is IrrigationMode.MOISTURE_AUTOPILOT
        else irr_labels["mode_interval"].format(hours=hours_str)
    )
    status_label = irr_labels.get(f"status_{status.value}", status.value)
    severity = _status_severity(status)
    if severity != "error" and (actuator_unavailable or actuator_excluded):
        severity = "warning"

    can_water_now = bool(
        water_now_eid
        and operating_mode is not OperatingMode.ADVISOR
        and not is_locked
        and not is_pulsing
        and not leak_detected
        and not leak_sensor_unavailable
        and not reservoir_empty
        and not actuator_unavailable
        and not actuator_excluded
        and effective_pulse_s > 0.0
        and safe_daily_max_s > 0.0
        and daily_runtime_s < safe_daily_max_s
    )
    rounded_vwc = round(vwc_pct, 1) if vwc_pct is not None else None

    return {
        "zone_id": sid,
        "name": cfg.name,
        "substrate": cfg.substrate.value,
        "substrate_label": t_or(
            resolved_lang,
            f"guide.substrates.{cfg.substrate.value}.name",
            cfg.substrate.value,
        ),
        "mode": cfg.mode.value,
        "mode_label": mode_label,
        "status": status.value,
        "status_label": status_label,
        "severity": severity,
        "is_locked": is_locked,
        "lockout_reason": (
            t_or(resolved_lang, f"repairs.lockout_reasons.{status.value}", status_label)
            if is_locked
            else None
        ),
        "lockout_condition_active": lockout_condition_active,
        "is_pulsing": is_pulsing,
        "is_soaking": is_soaking,
        "pulse_ends_at_iso": pulse_ends_at_iso,
        "soak_until_iso": soak_until_iso,
        "last_watered_iso": last_watered_iso,
        "next_interval_at_iso": next_interval_at_iso,
        "pulses_in_cycle": int(z_state.pulses_in_current_cycle),
        "advisor_recommendation": advisor_rec,
        "has_vwc_sensor": vwc_sensor_eid is not None,
        "vwc_pct": rounded_vwc,
        "vwc_unavailable": vwc_sensor_eid is not None and rounded_vwc is None,
        "target_vwc_band": (round(vwc_band.low, 1), round(vwc_band.high, 1)),
        "custom_vwc_override": has_custom_vwc_band(cfg.custom_vwc_low_pct, cfg.custom_vwc_high_pct),
        "daily_runtime_s": daily_runtime_s,
        "daily_max_s": safe_daily_max_s,
        "daily_budget_pct": daily_budget_pct,
        "pulse_seconds": round(cfg.pulse_seconds, 1),
        "effective_pulse_seconds": effective_pulse_s,
        "pulse_cap_reason": pulse_cap_reason,
        "nutrient_drift": nutrient_drift,
        "reservoir_empty": reservoir_empty,
        "leak_detected": leak_detected,
        "leak_sensor_unavailable": leak_sensor_unavailable,
        "actuator_unavailable": actuator_unavailable,
        "actuator_excluded": actuator_excluded,
        "ec": _build_metric_reading(
            configured_sensor=_opt_str(d.get(CONF_EC_SENSOR)),
            entity_id=ctx.entity_id("reservoir_ec", subentry_id=sid),
            value=ec_val,
            min_val=cfg.min_ec_ms_cm,
            max_val=cfg.max_ec_ms_cm,
            unit="mS/cm",
            decimals=2,
        ),
        "ph": _build_metric_reading(
            configured_sensor=_opt_str(d.get(CONF_PH_SENSOR)),
            entity_id=ctx.entity_id("reservoir_ph", subentry_id=sid),
            value=ph_val,
            min_val=cfg.min_ph,
            max_val=cfg.max_ph,
            unit="",
            decimals=2,
        ),
        "water_temp": _build_metric_reading(
            configured_sensor=_opt_str(d.get(CONF_WATER_TEMP_SENSOR)),
            entity_id=ctx.entity_id("reservoir_water_temperature", subentry_id=sid),
            value=water_temp_val,
            min_val=cfg.min_water_temp_c,
            max_val=cfg.max_water_temp_c,
            unit="°C",
            decimals=1,
        ),
        "entities": {
            "status": ctx.entity_id("irrigation_status", subentry_id=sid),
            "soil_moisture": ctx.entity_id("soil_moisture", subentry_id=sid) or vwc_sensor_eid,
            "daily_runtime": ctx.entity_id("irrigation_daily_runtime", subentry_id=sid),
            "lockout": ctx.entity_id("irrigation_lockout", subentry_id=sid),
            "nutrient_drift": ctx.entity_id("reservoir_nutrient_drift", subentry_id=sid),
            "water_now": water_now_eid,
            "reset_lockout": reset_lockout_eid,
            "actuator": actuator_id,
        },
        "can_water_now": can_water_now,
        "can_reset_lockout": bool(is_locked and reset_lockout_eid and not lockout_condition_active),
    }


def build_irrigation_overview_response(
    hass: HomeAssistant,
    *,
    language: str | None = None,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> IrrigationOverviewPayload:
    """Build live multi-zone irrigation & root-zone overview payload."""
    ctx, resolved_lang, empty_msg = resolve_widget_context(
        hass, language=language, growbox=growbox, entity_id=entity_id
    )
    if ctx is None:
        return {
            "found": False,
            "language": resolved_lang,
            "empty_message": empty_msg,
            "zones": [],
        }

    irr_labels = t_section(resolved_lang, "backend_widgets.irrigation")
    coord = ctx.coordinator
    now_utc = dt_util.utcnow()
    active_phase = coord.stored_state.active_phase
    phase_val = active_phase.value
    operating_mode = coord.stored_state.operating_mode
    runtimes = coord.data.irrigation_zones if coord.data is not None else {}

    zones = [
        _serialize_zone(
            ctx,
            now_utc=now_utc,
            irr_labels=irr_labels,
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

    return {
        "found": True,
        "language": resolved_lang,
        "entry_id": ctx.entry.entry_id,
        "growbox": ctx.growbox,
        "phase": phase_val,
        "phase_label": t_or(resolved_lang, f"phases.{phase_val}", phase_val),
        "operating_mode": operating_mode.value,
        "operating_mode_entity_id": ctx.entity_id("operating_mode"),
        "phase_entity_id": ctx.entity_id("growth_phase"),
        "server_now_utc": now_utc.isoformat(),
        "zones": zones,
    }
