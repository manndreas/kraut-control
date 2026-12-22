"""Capability-driven sensor entities (including ENUM status & TIMESTAMP timers)."""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from homeassistant.components.sensor import (
    RestoreSensor,
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    MATCH_ALL,
    PERCENTAGE,
    EntityCategory,
    UnitOfConductivity,
    UnitOfEnergy,
    UnitOfPressure,
    UnitOfRatio,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .activity_log import priority_code
from .advisors.capabilities import has_configured_power_telemetry as _has_power_telemetry
from .bindings import has_role_binding
from .coercion import days_since as _days_since
from .coercion import safe_float as _safe_float
from .const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_EC_SENSOR,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_PH_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DEFAULT_AUTOFLOWER_HOURS_ON,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
)
from .coordinator import (
    GrowboxCoordinatorData,
    IrrigationZoneRuntime,
    KrautControlCoordinator,
)
from .coordinator.read_models import (
    RunEnergyProjection,
    compute_run_energy_projection,
    entry_genetics,
    resolve_stability_summary,
)
from .engine import (
    PLAN_PHASES,
    ActuatorRole,
    ControllerStatus,
    IrrigationZoneStatus,
    LightsOnShiftState,
    LungRoomStatus,
    ZoneKind,
    evaluate_effective_photoperiod,
    evaluate_ventilation_feasibility,
    is_manual_inspection_light_active,
    is_phase_plan_due,
    resolve_phase_plan_days,
)
from .entity import KrautControlEntity
from .i18n import format_action_hint, format_number, normalize_language, t_or
from .identifiers import friendly_entity_name, strip_actuator_role_prefix
from .models import KrautControlConfigEntry
from .runs.repository import runs_of

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class KrautControlSensorDescription(SensorEntityDescription):
    """Declarative capability-gated sensor description."""

    value_fn: Callable[[GrowboxCoordinatorData], float | int | str | datetime | None]
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True
    extra_attrs_fn: Callable[[GrowboxCoordinatorData], Mapping[str, Any]] | None = None
    coord_attrs_fn: Callable[[KrautControlCoordinator], Mapping[str, Any] | None] | None = None
    last_reset_fn: Callable[[GrowboxCoordinatorData], datetime | None] | None = None


def _active_maintenance_pause_until(data: GrowboxCoordinatorData) -> datetime | None:
    """Return active maintenance-pause end timestamp or ``None`` once expired."""
    until = data.snapshot.maintenance_pause_until
    return until if until is not None and until > data.snapshot.now_utc else None


def _manual_hold_max_until(data: GrowboxCoordinatorData) -> datetime | None:
    now = data.snapshot.now_utc
    holds = [
        a.manual_hold_until
        for a in data.snapshot.actuators
        if a.manual_hold_until is not None and a.manual_hold_until > now
    ]
    holds.extend(until for until in data.room_manual_holds.values() if until > now)
    return max(holds) if holds else None


def _calibrated_nominal_ppfd(coord: KrautControlCoordinator) -> float | None:
    raw = coord.entry.options.get(CONF_NOMINAL_PPFD_UMOL)
    if (
        isinstance(raw, (int, float))
        and not isinstance(raw, bool)
        and math.isfinite(float(raw))
        and float(raw) > 0.0
    ):
        return float(raw)
    return None


def _has_grow_light(coord: KrautControlCoordinator) -> bool:
    return has_role_binding(coord.entry.data, ActuatorRole.GROW_LIGHT)


def _format_lights_on_shift_attr(shift: LightsOnShiftState | None) -> dict[str, Any] | None:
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


def _next_light_transition_attributes(data: GrowboxCoordinatorData) -> Mapping[str, Any]:
    targets = data.snapshot.targets
    shift = data.result.counters.lights_on_shift
    if targets.lock_light_off or targets.hours_on <= 0.0:
        next_state = "continuous_dark"
    elif targets.hours_on >= 24.0:
        next_state = "continuous_light"
    else:
        # Evaluate the scheduled photoperiod window (not result.is_lights_on, which is True
        # during dark-period standby inspection light) while honoring any active shift.
        photo_win, _, _, _ = evaluate_effective_photoperiod(
            local_time=data.snapshot.local_time,
            base_lights_on_time=(
                data.result.completed_lights_on_time or data.snapshot.config.lights_on_time
            ),
            shift=shift,
            hours_on=targets.hours_on,
            lock_light_off=targets.lock_light_off,
            pre_dark_purge_minutes=data.snapshot.config.pre_dark_purge_minutes,
            local_dt=data.snapshot.local_dt,
            now_utc=data.snapshot.now_utc,
        )
        next_state = "off" if photo_win.is_lights_on else "on"
    return {
        "next_state": next_state,
        "hours_on": targets.hours_on,
        "hours_off": targets.hours_off,
        "dark_period_light_leak_guard": targets.dark_period_light_leak_guard,
        "lights_on_shift": _format_lights_on_shift_attr(shift),
    }


def _has_dli_source(coord: KrautControlCoordinator) -> bool:
    if coord.entry.options.get(CONF_PPFD_SENSOR):
        return True
    return (
        has_role_binding(coord.entry.data, ActuatorRole.GROW_LIGHT)
        and _calibrated_nominal_ppfd(coord) is not None
    )


def _dli_extra_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    if coord.entry.options.get(CONF_PPFD_SENSOR):
        return {"source": "measured"}
    return {
        "source": "estimated",
        "nominal_ppfd_umol": _calibrated_nominal_ppfd(coord),
    }


def _has_akf(coord: KrautControlCoordinator) -> bool:
    return has_role_binding(coord.entry.data, ActuatorRole.EXHAUST_FAN) and bool(
        coord.entry.data.get(CONF_CARBON_FILTER_INSTALLED, DEFAULT_CARBON_FILTER_INSTALLED)
    )


def _status_extra_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    data = coord.data
    now = data.snapshot.now_utc
    maint_until = coord.stored_state.maintenance_pause_until
    maint_active = maint_until is not None and maint_until > now
    insp_until = coord.stored_state.inspection_light_until
    insp_active = is_manual_inspection_light_active(
        inspection_until=insp_until,
        now_utc=now,
        operating_mode=data.snapshot.operating_mode,
        dark_period_guard=data.snapshot.targets.dark_period_light_leak_guard,
        photo_is_lights_on=coord.is_currently_lights_on(),
        status=data.result.status,
    )
    held_actuators: list[str] = []
    for a in data.snapshot.actuators:
        if a.manual_hold_until is not None and a.manual_hold_until > now:
            eid = strip_actuator_role_prefix(a.actuator_id)
            if eid not in held_actuators:
                held_actuators.append(eid)
    for room_act_id, room_until in sorted(data.room_manual_holds.items()):
        if room_until > now and room_act_id not in held_actuators:
            held_actuators.append(room_act_id)
    excluded_actuators: list[str] = []
    for a in data.snapshot.actuators:
        if a.excluded:
            eid = strip_actuator_role_prefix(a.actuator_id)
            if eid not in excluded_actuators:
                excluded_actuators.append(eid)
    for room_act_id in sorted(data.room_exclusions):
        if room_act_id not in excluded_actuators:
            excluded_actuators.append(room_act_id)
    lang = normalize_language(getattr(coord.hass.config, "language", "en"))
    reason_key = data.result.reason_key
    conflict = data.result.climate_conflict
    limited_actuators = [
        {
            "actuator_id": strip_actuator_role_prefix(item.actuator_id),
            "role": item.role.value,
            "role_label": t_or(lang, f"logbook.roles.{item.role.value}", item.role.value),
            "kind": item.kind,
            "unconstrained_pct": round(item.unconstrained_pct, 1),
            "applied_pct": round(item.applied_pct, 1),
            "relevant": item.relevant,
            "safety_purge_capped": item.safety_purge_capped,
            "priority": priority_code(item.priority),
        }
        for item in data.result.limited_actuators
    ]
    state = coord.stored_state
    phase_day = _days_since(data.result.counters.phase_started_at, now)
    genetics = entry_genetics(
        state.current_run_metadata.genetics_type or coord.entry.data.get(CONF_GENETICS_TYPE)
    )
    phase_due, planned_days = is_phase_plan_due(
        active_phase=state.active_phase,
        phase_day=phase_day,
        genetics=genetics,
        custom_plan=state.current_run_phase_plan,
    )
    resolved_plan = resolve_phase_plan_days(genetics, state.current_run_phase_plan)
    return {
        "reason_key": reason_key,
        "status_reason": t_or(lang, f"logbook.reasons.{reason_key}", reason_key),
        "active_priority": data.result.active_priority.name,
        "climate_conflict": conflict,
        "climate_conflict_label": (
            t_or(lang, f"status_card.conflict_{conflict}", conflict) if conflict else None
        ),
        "climate_conflict_detail": (
            t_or(lang, f"status_card.conflict_{conflict}_detail", "") if conflict else None
        ),
        "limited_actuators": limited_actuators,
        "capacity_diagnostics": dict(data.result.capacity_states),
        "action_hints": [format_action_hint(hint, lang=lang) for hint in data.result.action_hints],
        "lights_on_shift": _format_lights_on_shift_attr(data.result.counters.lights_on_shift),
        "phase_plan_due": phase_due,
        "phase_plan_target_days": planned_days,
        "phase_plan_days": {p.value: resolved_plan[p] for p in PLAN_PHASES},
        "operating_mode": data.snapshot.operating_mode.value,
        "is_lights_on": data.result.is_lights_on,
        "advisor_recommendation": data.result.advisor_recommendation,
        "maintenance_pause_active": maint_active,
        "inspection_light_active": insp_active,
        "inspection_light_ends_at": (
            insp_until.isoformat() if (insp_active and insp_until is not None) else None
        ),
        "manual_override_active": bool(held_actuators),
        "manual_override_actuators": held_actuators,
        "manual_override_names": [friendly_entity_name(coord.hass, eid) for eid in held_actuators],
        "excluded_actuators_count": len(excluded_actuators),
        "excluded_actuators": excluded_actuators,
        "excluded_actuator_names": [
            friendly_entity_name(coord.hass, eid) for eid in excluded_actuators
        ],
        "safety_events": [ev.code for ev in data.result.safety_events],
    }


def _format_pre_cooling_detail(
    *,
    lang: str,
    room_temp_c: float | None,
    base_temp_c: float | None,
    target_temp_c: float | None,
) -> str | None:
    """Format a calm localized Lung-Room pre-cooling status subtitle (#39 S2)."""
    if target_temp_c is None:
        return None
    target_str = format_number(target_temp_c, lang, decimals=1)
    from_temp = (
        room_temp_c
        if (room_temp_c is not None and room_temp_c > target_temp_c + 0.05)
        else (
            base_temp_c
            if (base_temp_c is not None and base_temp_c > target_temp_c + 0.05)
            else None
        )
    )
    if from_temp is not None:
        from_str = format_number(from_temp, lang, decimals=1)
        template = t_or(
            lang,
            "status_card.lung_room_pre_cooling_detail",
            "Pre-cooling Lung Room ({from_temp} → {target_temp} °C) to assist tent",
        )
        return template.format(from_temp=from_str, target_temp=target_str)
    template = t_or(
        lang,
        "status_card.lung_room_pre_cooling_target",
        "Pre-cooling Lung Room ({target_temp} °C) to assist tent",
    )
    return template.format(target_temp=target_str)


def _lung_room_status_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    data = coord.data
    arb = data.room_arbitration
    grow_env = data.snapshot.growbox
    lung_env = data.snapshot.lung_room
    feas = (
        evaluate_ventilation_feasibility(
            source_zone=ZoneKind.LUNG_ROOM,
            source_temp_c=lung_env.temperature_c,
            source_rh_pct=lung_env.relative_humidity_pct,
            target_zone=ZoneKind.GROWBOX,
            target_temp_c=grow_env.temperature_c,
            target_rh_pct=grow_env.relative_humidity_pct,
        )
        if grow_env.temperature_c is not None
        and lung_env is not None
        and lung_env.temperature_c is not None
        else None
    )
    lang = normalize_language(getattr(coord.hass.config, "language", "en"))
    pre_cool_active = bool(arb and arb.pre_cooling_active)
    pre_cool_target = arb.pre_cooling_target_temp_c if pre_cool_active and arb is not None else None
    pre_cool_detail = (
        _format_pre_cooling_detail(
            lang=lang,
            room_temp_c=lung_env.temperature_c if lung_env is not None else None,
            base_temp_c=arb.pre_cooling_base_temp_c if arb is not None else None,
            target_temp_c=pre_cool_target,
        )
        if pre_cool_active
        else None
    )
    attrs: dict[str, Any] = {
        "winning_growbox_id": arb.winning_growbox_id if arb is not None else None,
        "active_priority": arb.winning_priority.name if arb is not None else None,
        "effective_max_room_rh_pct": (
            arb.effective_max_room_rh_pct
            if arb is not None
            else data.snapshot.config.lung_room_max_rh_pct
        ),
        "window_open_paused": bool(arb and arb.window_open_paused),
        "ventilation_throttled": bool(arb and arb.transient_ventilation_throttled),
        "quiet_hours_active": bool(arb and arb.quiet_hours_active),
        "cooling_feasible": (
            feas.can_cool_target if (feas is not None and feas.temp_axis_known) else None
        ),
        "drying_feasible": (
            feas.can_dehumidify_target if (feas is not None and feas.humidity_axis_known) else None
        ),
        "pre_cooling_active": pre_cool_active,
        "pre_cooling_offset_c": arb.pre_cooling_offset_c if (pre_cool_active and arb) else 0.0,
        "pre_cooling_target_temp_c": pre_cool_target,
        "pre_cooling_detail": pre_cool_detail,
        "room_to_tent_gain": round(data.result.counters.climate_loop.room_to_tent_gain, 3),
    }
    if pre_cool_detail is not None:
        attrs["status_reason"] = pre_cool_detail
    return attrs


def _run_day_extra_attributes(coord: KrautControlCoordinator) -> Mapping[str, Any]:
    state = coord.stored_state
    attrs: dict[str, Any] = {
        "run_id": state.current_run_id,
        "run_number": max(1, state.run_counter),
        "run_name": state.current_run_metadata.run_name,
        "run_started_at": (
            state.counters.run_started_at.isoformat()
            if state.counters.run_started_at is not None
            else None
        ),
        "phase_history_count": len(state.current_run_phase_history),
        "archived_runs_count": runs_of(state).archived_count,
    }
    summary = runs_of(state).latest_archived
    if summary is not None:
        attrs.update(
            {
                "last_run_id": summary.run_id,
                "last_run_name": summary.metadata.run_name,
                "last_run_finished_at": summary.finished_at.isoformat(),
                "last_run_total_days": summary.total_days,
                "last_run_flower_days": summary.flower_days,
                "last_run_drying_days": summary.drying_days,
                "last_run_energy_kwh": summary.total_energy_kwh,
                "last_run_stability_score": summary.average_stability_score,
                "last_run_export_path": summary.export_path,
            }
        )
    return attrs


def _stability_score_attributes(data: GrowboxCoordinatorData) -> Mapping[str, Any]:
    stability = resolve_stability_summary(data.result, data.result.counters)
    breakdown = data.result.stability_breakdown
    return {
        "instant_score": stability.instant_score,
        "run_average_score": stability.run_avg_score,
        "temp_penalty": breakdown.temp_penalty if breakdown is not None else 0.0,
        "vpd_penalty": breakdown.vpd_penalty if breakdown is not None else 0.0,
        "mold_penalty": breakdown.mold_penalty if breakdown is not None else 0.0,
        "limiting_factor": stability.limiting_factor or "optimal",
    }


def _lung_room_moisture_delta(data: GrowboxCoordinatorData) -> float | None:
    grow_m = data.result.growbox_metrics
    lung_m = data.result.lung_room_metrics
    if grow_m is None or lung_m is None:
        return None
    return round(grow_m.absolute_humidity_g_m3 - lung_m.absolute_humidity_g_m3, 2)


GROWBOX_SENSOR_DESCRIPTIONS: tuple[KrautControlSensorDescription, ...] = (
    # Primary ENUM status (discrete state transitions avoid Recorder churn).
    KrautControlSensorDescription(
        key="status",
        translation_key="status",
        device_class=SensorDeviceClass.ENUM,
        options=[s.value for s in ControllerStatus],
        value_fn=lambda d: d.result.status.value,
        coord_attrs_fn=_status_extra_attributes,
    ),
    KrautControlSensorDescription(
        key="leaf_vpd",
        translation_key="leaf_vpd",
        device_class=SensorDeviceClass.PRESSURE,
        native_unit_of_measurement=UnitOfPressure.KPA,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=lambda d: (
            d.result.growbox_metrics.leaf_vpd_kpa if d.result.growbox_metrics is not None else None
        ),
    ),
    KrautControlSensorDescription(
        key="canopy_temperature",
        translation_key="canopy_temperature",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: d.snapshot.growbox.temperature_c,
    ),
    KrautControlSensorDescription(
        key="canopy_humidity",
        translation_key="canopy_humidity",
        device_class=SensorDeviceClass.HUMIDITY,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: d.snapshot.growbox.relative_humidity_pct,
    ),
    KrautControlSensorDescription(
        key="canopy_co2",
        translation_key="canopy_co2",
        device_class=SensorDeviceClass.CO2,
        native_unit_of_measurement=UnitOfRatio.PARTS_PER_MILLION,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=0,
        capability_fn=lambda c: bool(c.entry.options.get(CONF_CO2_SENSOR)),
        value_fn=lambda d: d.snapshot.growbox.co2_ppm,
    ),
    # Recorder-clean TIMESTAMP countdowns (zero per-minute DB writes)
    KrautControlSensorDescription(
        key="maintenance_pause_ends_at",
        translation_key="maintenance_pause_ends_at",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=_active_maintenance_pause_until,
    ),
    KrautControlSensorDescription(
        key="manual_hold_ends_at",
        translation_key="manual_hold_ends_at",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=_manual_hold_max_until,
    ),
    KrautControlSensorDescription(
        key="next_light_transition",
        translation_key="next_light_transition",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        capability_fn=_has_grow_light,
        value_fn=lambda d: d.result.next_light_transition_utc,
        extra_attrs_fn=_next_light_transition_attributes,
    ),
    KrautControlSensorDescription(
        key="phase_day",
        translation_key="phase_day",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: _days_since(d.result.counters.phase_started_at, d.snapshot.now_utc),
    ),
    KrautControlSensorDescription(
        key="run_day",
        translation_key="run_day",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: _days_since(d.result.counters.run_started_at, d.snapshot.now_utc),
        coord_attrs_fn=_run_day_extra_attributes,
    ),
    KrautControlSensorDescription(
        key="dew_point",
        translation_key="dew_point",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=lambda d: (
            d.result.growbox_metrics.dew_point_c if d.result.growbox_metrics is not None else None
        ),
    ),
    KrautControlSensorDescription(
        key="absolute_humidity",
        translation_key="absolute_humidity",
        device_class=SensorDeviceClass.ABSOLUTE_HUMIDITY,
        native_unit_of_measurement="g/m³",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        suggested_display_precision=2,
        value_fn=lambda d: (
            d.result.growbox_metrics.absolute_humidity_g_m3
            if d.result.growbox_metrics is not None
            else None
        ),
    ),
    KrautControlSensorDescription(
        key="dew_point_spread",
        translation_key="dew_point_spread",
        device_class=SensorDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=lambda d: (
            d.result.growbox_metrics.leaf_dew_point_spread_c
            if d.result.growbox_metrics is not None
            else None
        ),
    ),
    KrautControlSensorDescription(
        key="stability_score",
        translation_key="stability_score",
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=lambda d: resolve_stability_summary(d.result, d.result.counters).current_pct,
        extra_attrs_fn=_stability_score_attributes,
    ),
    KrautControlSensorDescription(
        key="daily_light_integral",
        translation_key="daily_light_integral",
        native_unit_of_measurement="mol/m²/d",
        state_class=SensorStateClass.TOTAL_INCREASING,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        capability_fn=_has_dli_source,
        value_fn=lambda d: d.result.counters.accumulated_dli_mol_m2_d,
        coord_attrs_fn=_dli_extra_attributes,
    ),
    KrautControlSensorDescription(
        key="carbon_filter_wear_hours",
        translation_key="carbon_filter_wear_hours",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.HOURS,
        state_class=SensorStateClass.TOTAL_INCREASING,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        suggested_display_precision=1,
        capability_fn=_has_akf,
        value_fn=lambda d: d.result.counters.carbon_filter_wear_hours,
    ),
    KrautControlSensorDescription(
        key="run_energy",
        translation_key="run_energy",
        device_class=SensorDeviceClass.ENERGY,
        native_unit_of_measurement=UnitOfEnergy.KILO_WATT_HOUR,
        state_class=SensorStateClass.TOTAL,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        capability_fn=_has_power_telemetry,
        value_fn=lambda d: d.result.counters.energy.energy_kwh_current_run,
        last_reset_fn=lambda d: d.result.counters.run_started_at,
    ),
)

LUNG_ROOM_ABSOLUTE_HUMIDITY_DESCRIPTION = KrautControlSensorDescription(
    key="lung_room_absolute_humidity",
    translation_key="lung_room_absolute_humidity",
    device_class=SensorDeviceClass.ABSOLUTE_HUMIDITY,
    native_unit_of_measurement="g/m³",
    state_class=SensorStateClass.MEASUREMENT,
    entity_category=EntityCategory.DIAGNOSTIC,
    suggested_display_precision=2,
    value_fn=lambda d: (
        d.result.lung_room_metrics.absolute_humidity_g_m3
        if d.result.lung_room_metrics is not None
        else None
    ),
)

LUNG_ROOM_SENSOR_DESCRIPTIONS: tuple[KrautControlSensorDescription, ...] = (
    KrautControlSensorDescription(
        key="lung_room_status",
        translation_key="lung_room_status",
        device_class=SensorDeviceClass.ENUM,
        options=[s.value for s in LungRoomStatus],
        value_fn=lambda d: (
            d.room_arbitration.status.value
            if d.room_arbitration is not None
            else LungRoomStatus.STANDBY.value
        ),
        coord_attrs_fn=_lung_room_status_attributes,
    ),
    KrautControlSensorDescription(
        key="lung_room_temperature",
        translation_key="lung_room_temperature",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: (
            d.snapshot.lung_room.temperature_c if d.snapshot.lung_room is not None else None
        ),
    ),
    KrautControlSensorDescription(
        key="lung_room_humidity",
        translation_key="lung_room_humidity",
        device_class=SensorDeviceClass.HUMIDITY,
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda d: (
            d.snapshot.lung_room.relative_humidity_pct if d.snapshot.lung_room is not None else None
        ),
    ),
    KrautControlSensorDescription(
        key="lung_room_vpd",
        translation_key="lung_room_vpd",
        device_class=SensorDeviceClass.PRESSURE,
        native_unit_of_measurement=UnitOfPressure.KPA,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        value_fn=lambda d: (
            d.result.lung_room_metrics.air_vpd_kpa
            if d.result.lung_room_metrics is not None
            else None
        ),
    ),
    KrautControlSensorDescription(
        key="lung_room_dew_point",
        translation_key="lung_room_dew_point",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=1,
        value_fn=lambda d: (
            d.result.lung_room_metrics.dew_point_c
            if d.result.lung_room_metrics is not None
            else None
        ),
    ),
    LUNG_ROOM_ABSOLUTE_HUMIDITY_DESCRIPTION,
    KrautControlSensorDescription(
        key="lung_room_moisture_delta",
        translation_key="lung_room_moisture_delta",
        native_unit_of_measurement="g/m³",
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_display_precision=2,
        value_fn=_lung_room_moisture_delta,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up capability-gated KrautControl sensors for growbox and subentries."""
    del hass
    coordinator = entry.runtime_data.coordinator

    tent_entities: list[SensorEntity] = [
        KrautControlSensor(coordinator, desc)
        for desc in GROWBOX_SENSOR_DESCRIPTIONS
        if desc.capability_fn(coordinator)
    ]
    if _has_power_telemetry(coordinator):
        tent_entities.extend(
            [
                KrautControlLifetimeEnergySensor(coordinator),
                KrautControlRunCostSensor(coordinator),
                KrautControlProjectedRunCostSensor(coordinator),
            ]
        )
    async_add_entities(tent_entities)

    if (lung_sub := coordinator.lung_room_subentry) is not None:
        async_add_entities(
            [
                KrautControlSensor(
                    coordinator,
                    desc,
                    subentry=lung_sub,
                    subentry_model="Coupled Lung Room",
                )
                for desc in LUNG_ROOM_SENSOR_DESCRIPTIONS
            ],
            config_subentry_id=lung_sub.subentry_id,
        )

    for jar_sub in coordinator.curing_container_subentries:
        jar_sensors: list[SensorEntity] = [
            KrautControlCuringJarHumiditySensor(coordinator, jar_sub)
        ]
        if jar_sub.data.get(CONF_CONTAINER_TEMP_SENSOR):
            jar_sensors.append(KrautControlCuringJarTemperatureSensor(coordinator, jar_sub))
        async_add_entities(jar_sensors, config_subentry_id=jar_sub.subentry_id)

    for irr_sub in coordinator.irrigation_zone_subentries:
        zone_sensors: list[SensorEntity] = [
            KrautControlIrrigationZoneSensor(coordinator, irr_sub, IRRIGATION_STATUS_DESCRIPTION),
            KrautControlIrrigationZoneSensor(
                coordinator,
                irr_sub,
                IRRIGATION_DAILY_RUNTIME_DESCRIPTION,
            ),
        ]
        if irr_sub.data.get(CONF_SOIL_MOISTURE_SENSOR):
            zone_sensors.append(
                KrautControlIrrigationZoneSensor(
                    coordinator,
                    irr_sub,
                    IRRIGATION_SOIL_MOISTURE_DESCRIPTION,
                )
            )
        if irr_sub.data.get(CONF_EC_SENSOR):
            zone_sensors.append(
                KrautControlIrrigationZoneSensor(coordinator, irr_sub, IRRIGATION_EC_DESCRIPTION)
            )
        if irr_sub.data.get(CONF_PH_SENSOR):
            zone_sensors.append(
                KrautControlIrrigationZoneSensor(coordinator, irr_sub, IRRIGATION_PH_DESCRIPTION)
            )
        if irr_sub.data.get(CONF_WATER_TEMP_SENSOR):
            zone_sensors.append(
                KrautControlIrrigationZoneSensor(
                    coordinator,
                    irr_sub,
                    IRRIGATION_WATER_TEMP_DESCRIPTION,
                )
            )
        async_add_entities(zone_sensors, config_subentry_id=irr_sub.subentry_id)


class KrautControlSensor(KrautControlEntity, SensorEntity):
    """Standard declarative sensor backed by ``KrautControlCoordinator``."""

    entity_description: KrautControlSensorDescription
    # Keep volatile/localized status attributes out of HA Recorder DB writes.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSensorDescription,
        *,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = "KrautControl Module",
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=subentry_model,
        )
        self.entity_description = description

    @property
    def native_value(self) -> float | int | str | datetime | None:
        """Return the current sensor measurement."""
        return self.entity_description.value_fn(self.coordinator.data)

    @property
    def last_reset(self) -> datetime | None:
        """Return cycle start timestamp for resetting ``SensorStateClass.TOTAL`` sensors."""
        if self.entity_description.last_reset_fn is None:
            return None
        return self.entity_description.last_reset_fn(self.coordinator.data)

    @property
    def extra_state_attributes(self) -> Mapping[str, Any] | None:
        """Return optional structured status attributes."""
        if self.entity_description.coord_attrs_fn is not None:
            return self.entity_description.coord_attrs_fn(self.coordinator)
        if self.entity_description.extra_attrs_fn is None:
            return None
        return self.entity_description.extra_attrs_fn(self.coordinator.data)


class KrautControlLifetimeEnergySensor(KrautControlEntity, RestoreSensor):
    """Monotonic lifetime ``kWh`` ``RestoreSensor`` for the HA Energy Dashboard."""

    _attr_translation_key = "lifetime_energy"
    _attr_device_class = SensorDeviceClass.ENERGY
    _attr_native_unit_of_measurement = UnitOfEnergy.KILO_WATT_HOUR
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_suggested_display_precision = 2

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "lifetime_energy")
        energy = coordinator.data.result.counters.energy
        self._restored_total_kwh = max(
            energy.lifetime_energy_kwh,
            energy.energy_kwh_current_run,
        )
        self._last_seen_run_kwh = energy.energy_kwh_current_run

    def _sync_accumulated_kwh(self) -> None:
        energy = self.coordinator.data.result.counters.energy
        current_run = energy.energy_kwh_current_run
        # Roll new-run resets (current_run < _last_seen_run_kwh) into the monotonic total so
        # HA Energy Dashboard TOTAL_INCREASING statistics never dip on run archival.
        if current_run >= self._last_seen_run_kwh:
            self._restored_total_kwh += current_run - self._last_seen_run_kwh
        elif current_run > 0.0:
            self._restored_total_kwh += current_run
        self._restored_total_kwh = max(self._restored_total_kwh, energy.lifetime_energy_kwh)
        self._last_seen_run_kwh = current_run

    async def async_added_to_hass(self) -> None:
        """Restore cumulative lifetime kWh across Home Assistant restarts and run resets."""
        await super().async_added_to_hass()
        last_data = await self.async_get_last_sensor_data()
        energy = self.coordinator.data.result.counters.energy
        current_run = energy.energy_kwh_current_run
        base_total = max(energy.lifetime_energy_kwh, current_run)
        if (
            last_data is not None
            and isinstance(last_data.native_value, (int, float))
            and not isinstance(last_data.native_value, bool)
            and math.isfinite(float(last_data.native_value))
            and float(last_data.native_value) >= 0.0
        ):
            self._restored_total_kwh = max(float(last_data.native_value), base_total)
        else:
            self._restored_total_kwh = base_total
        self._last_seen_run_kwh = current_run

    @callback
    def _handle_coordinator_update(self) -> None:
        """Advance monotonic lifetime kWh on coordinator updates before writing state."""
        self._sync_accumulated_kwh()
        super()._handle_coordinator_update()

    @property
    def native_value(self) -> float:
        """Return monotonically increasing lifetime energy in ``kWh``."""
        return round(
            max(
                self._restored_total_kwh,
                self.coordinator.data.result.counters.energy.lifetime_energy_kwh,
            ),
            4,
        )


class KrautControlRunCostSensor(KrautControlEntity, SensorEntity):
    """Electricity cost of the active grow run plus archived previous-run summary."""

    _attr_translation_key = "run_electricity_cost"
    _attr_device_class = SensorDeviceClass.MONETARY
    _attr_state_class = SensorStateClass.TOTAL
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_suggested_display_precision = 2
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "run_electricity_cost")

    @property
    def native_unit_of_measurement(self) -> str:
        """Use the Home Assistant instance's configured currency (e.g. EUR or USD)."""
        return self.hass.config.currency

    @property
    def last_reset(self) -> datetime | None:
        """Return current run start timestamp so HA LTS detects run resets cleanly."""
        return self.coordinator.data.result.counters.run_started_at

    @property
    def native_value(self) -> float:
        """Return current-run electricity cost."""
        price = _safe_float(
            self.coordinator.entry.options.get(
                CONF_ELECTRICITY_PRICE_PER_KWH,
                DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            ),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        )
        kwh = self.coordinator.data.result.counters.energy.energy_kwh_current_run
        return round(kwh * max(0.0, price), 2)

    @property
    def extra_state_attributes(self) -> Mapping[str, Any] | None:
        """Expose archived previous-run summary when available."""
        state = self.coordinator.stored_state
        summary = runs_of(state).latest_archived
        if summary is None:
            return None
        price = _safe_float(
            self.coordinator.entry.options.get(
                CONF_ELECTRICITY_PRICE_PER_KWH,
                DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            ),
            DEFAULT_ELECTRICITY_PRICE_PER_KWH,
        )
        archived_cost = (
            summary.estimated_cost
            if summary.estimated_cost is not None
            else round(summary.total_energy_kwh * max(0.0, price), 2)
        )
        return {
            "last_run_id": summary.run_id,
            "last_run_name": summary.metadata.run_name,
            "last_run_finished_at": summary.finished_at.isoformat(),
            "last_run_total_days": summary.total_days,
            "last_run_flower_days": summary.flower_days,
            "last_run_drying_days": summary.drying_days,
            "last_run_energy_kwh": summary.total_energy_kwh,
            "last_run_cost": archived_cost,
            "last_run_stability_score": summary.average_stability_score,
            "archived_runs_count": runs_of(state).archived_count,
        }


class KrautControlProjectedRunCostSensor(KrautControlEntity, SensorEntity):
    """Projected total electricity cost for the active grow run."""

    _attr_translation_key = "projected_run_electricity_cost"
    _attr_device_class = SensorDeviceClass.MONETARY
    # HA restricts MONETARY state_class to TOTAL or None; fluctuating forecasts cannot be TOTAL.
    _attr_state_class = None
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_suggested_display_precision = 2
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "projected_run_electricity_cost")
        self._cached_key: tuple[Any, ...] | None = None
        self._cached_forecast: RunEnergyProjection | None = None

    def _compute_projection(self) -> RunEnergyProjection:
        data = self.coordinator.data
        price = max(
            0.0,
            _safe_float(
                self.coordinator.entry.options.get(
                    CONF_ELECTRICITY_PRICE_PER_KWH, DEFAULT_ELECTRICITY_PRICE_PER_KWH
                ),
                DEFAULT_ELECTRICITY_PRICE_PER_KWH,
            ),
        )
        autoflower_h = _safe_float(
            self.coordinator.entry.options.get(
                CONF_AUTOFLOWER_HOURS_ON, DEFAULT_AUTOFLOWER_HOURS_ON
            ),
            DEFAULT_AUTOFLOWER_HOURS_ON,
        )
        stored = self.coordinator.stored_state
        active_phase = stored.active_phase
        meta = getattr(stored, "current_run_metadata", None)
        genetics = entry_genetics(
            (meta.genetics_type if meta is not None else None)
            or self.coordinator.entry.data.get(CONF_GENETICS_TYPE)
        )
        counters = data.result.counters
        phase_plan = getattr(stored, "current_run_phase_plan", None) or {}
        phase_history = getattr(stored, "current_run_phase_history", None) or ()
        run_history = getattr(stored, "run_history", None) or ()
        targets = getattr(data.snapshot, "targets", None)
        active_hours_on = getattr(targets, "hours_on", None)
        active_light_pct = getattr(targets, "default_light_intensity_pct", None)
        plan_key = tuple(sorted(phase_plan.items()))
        # Key on immutable forecast inputs instead of id(data), which CPython can recycle after GC.
        cache_key = (
            data.snapshot.now_utc,
            counters.energy.energy_kwh_current_run,
            counters.energy.phase_energy_kwh,
            counters.energy.phase_energy_hours,
            counters.energy.role_energy_kwh,
            counters.energy.light_dim_curve,
            counters.run_started_at,
            counters.phase_started_at,
            active_phase.value,
            price,
            genetics.value,
            autoflower_h,
            active_hours_on,
            active_light_pct,
            plan_key,
            len(phase_history),
            len(run_history),
        )
        if self._cached_key == cache_key and self._cached_forecast is not None:
            return self._cached_forecast
        forecast = compute_run_energy_projection(
            counters=counters,
            now_utc=data.snapshot.now_utc,
            active_phase=active_phase,
            genetics=genetics,
            price_per_kwh=price,
            phase_plan=phase_plan,
            autoflower_hours_on=autoflower_h,
            active_hours_on=active_hours_on,
            active_light_intensity_pct=active_light_pct,
            phase_history=phase_history,
            run_history=run_history,
        )
        self._cached_key = cache_key
        self._cached_forecast = forecast
        return forecast

    @property
    def native_unit_of_measurement(self) -> str:
        """Use the Home Assistant instance's configured currency."""
        return self.hass.config.currency

    @property
    def native_value(self) -> float | None:
        """Return projected total electricity cost once >= 24 h elapsed (or in Curing)."""
        projection = self._compute_projection().projection
        return projection.projected_total_cost if projection is not None else None

    @property
    def extra_state_attributes(self) -> Mapping[str, Any]:
        """Expose transparent phase-aware forecast assumptions, range, and role energy split."""
        stored = self.coordinator.stored_state
        phase = stored.active_phase
        forecast = self._compute_projection()
        meta = getattr(stored, "current_run_metadata", None)
        genetics = entry_genetics(
            (meta.genetics_type if meta is not None else None)
            or self.coordinator.entry.data.get(CONF_GENETICS_TYPE)
        )
        counters = self.coordinator.data.result.counters
        role_energy = {
            role: round(kwh, 4) for role, kwh in counters.energy.role_energy_kwh if kwh > 0.0
        }
        projection = forecast.projection
        if projection is None:
            return {
                "warmup_complete": False,
                "elapsed_hours": round(forecast.elapsed_hours, 1),
                "assumed_remaining_days": forecast.assumed_remaining_days,
                "phase": phase.value,
                "genetics": genetics.value,
                "role_energy_kwh": role_energy,
            }
        return {
            "warmup_complete": True,
            "avg_daily_kwh": projection.avg_daily_kwh,
            "avg_daily_cost": projection.avg_daily_cost,
            "projected_total_kwh": projection.projected_total_kwh,
            "projected_total_cost_low": projection.projected_total_cost_low,
            "projected_total_cost_high": projection.projected_total_cost_high,
            "forecast_method": projection.forecast_method,
            "phase_breakdown": [
                {
                    "phase": seg.phase,
                    "remaining_days": seg.remaining_days,
                    "projected_daily_kwh": seg.projected_daily_kwh,
                    "projected_kwh": seg.projected_kwh,
                    "projected_cost": seg.projected_cost,
                    "source": seg.source,
                }
                for seg in projection.phase_breakdown
            ],
            "role_energy_kwh": role_energy,
            "assumed_remaining_days": projection.assumed_remaining_days,
            "elapsed_days": projection.elapsed_days,
            "phase": phase.value,
            "genetics": genetics.value,
        }


class KrautControlCuringJarHumiditySensor(KrautControlEntity, SensorEntity):
    """Live relative-humidity telemetry for a BLE curing jar / Grove Bag subentry."""

    _attr_translation_key = "curing_jar_humidity"
    _attr_device_class = SensorDeviceClass.HUMIDITY
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_suggested_display_precision = 1

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "curing_jar_humidity",
            subentry=subentry,
            subentry_model="Curing Container Monitor",
        )
        self._subentry_id = subentry.subentry_id

    @property
    def native_value(self) -> float | None:
        """Return the observed curing container humidity."""
        for jar in self.coordinator.data.snapshot.curing_containers:
            if jar.container_id == self._subentry_id:
                return jar.humidity_pct
        return None


class KrautControlCuringJarTemperatureSensor(KrautControlEntity, SensorEntity):
    """Live temperature telemetry for a curing jar / Grove Bag subentry."""

    _attr_translation_key = "curing_jar_temperature"
    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_suggested_display_precision = 1

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "curing_jar_temperature",
            subentry=subentry,
            subentry_model="Curing Container Monitor",
        )
        self._subentry_id = subentry.subentry_id

    @property
    def native_value(self) -> float | None:
        """Return the observed curing container temperature in degrees Celsius."""
        for jar in self.coordinator.data.snapshot.curing_containers:
            if jar.container_id == self._subentry_id:
                return jar.temperature_c
        return None


@dataclass(frozen=True, kw_only=True)
class KrautControlIrrigationSensorDescription(SensorEntityDescription):
    """Declarative sensor description scoped to an ``IrrigationZoneRuntime``."""

    value_fn: Callable[[IrrigationZoneRuntime], float | int | str | None]


IRRIGATION_STATUS_DESCRIPTION = KrautControlIrrigationSensorDescription(
    key="irrigation_status",
    translation_key="irrigation_status",
    device_class=SensorDeviceClass.ENUM,
    options=[s.value for s in IrrigationZoneStatus],
    value_fn=lambda rt: rt.result.status.value,
)

IRRIGATION_DAILY_RUNTIME_DESCRIPTION = KrautControlIrrigationSensorDescription(
    key="irrigation_daily_runtime",
    translation_key="irrigation_daily_runtime",
    device_class=SensorDeviceClass.DURATION,
    native_unit_of_measurement=UnitOfTime.SECONDS,
    state_class=SensorStateClass.TOTAL_INCREASING,
    entity_category=EntityCategory.DIAGNOSTIC,
    suggested_display_precision=0,
    value_fn=lambda rt: rt.result.state.daily_runtime_seconds,
)

IRRIGATION_SOIL_MOISTURE_DESCRIPTION = KrautControlIrrigationSensorDescription(
    key="soil_moisture",
    translation_key="soil_moisture",
    device_class=SensorDeviceClass.MOISTURE,
    native_unit_of_measurement=PERCENTAGE,
    state_class=SensorStateClass.MEASUREMENT,
    suggested_display_precision=1,
    value_fn=lambda rt: rt.telemetry.soil_moisture_vwc_pct,
)

IRRIGATION_EC_DESCRIPTION = KrautControlIrrigationSensorDescription(
    key="reservoir_ec",
    translation_key="reservoir_ec",
    device_class=SensorDeviceClass.CONDUCTIVITY,
    native_unit_of_measurement=UnitOfConductivity.MILLISIEMENS_PER_CM,
    state_class=SensorStateClass.MEASUREMENT,
    suggested_display_precision=2,
    value_fn=lambda rt: rt.telemetry.ec_ms_cm,
)

IRRIGATION_PH_DESCRIPTION = KrautControlIrrigationSensorDescription(
    key="reservoir_ph",
    translation_key="reservoir_ph",
    device_class=SensorDeviceClass.PH,
    state_class=SensorStateClass.MEASUREMENT,
    suggested_display_precision=2,
    value_fn=lambda rt: rt.telemetry.ph,
)

IRRIGATION_WATER_TEMP_DESCRIPTION = KrautControlIrrigationSensorDescription(
    key="reservoir_water_temperature",
    translation_key="reservoir_water_temperature",
    device_class=SensorDeviceClass.TEMPERATURE,
    native_unit_of_measurement=UnitOfTemperature.CELSIUS,
    state_class=SensorStateClass.MEASUREMENT,
    suggested_display_precision=1,
    value_fn=lambda rt: rt.telemetry.water_temp_c,
)

IRRIGATION_SENSOR_DESCRIPTIONS: tuple[KrautControlIrrigationSensorDescription, ...] = (
    IRRIGATION_STATUS_DESCRIPTION,
    IRRIGATION_DAILY_RUNTIME_DESCRIPTION,
    IRRIGATION_SOIL_MOISTURE_DESCRIPTION,
    IRRIGATION_EC_DESCRIPTION,
    IRRIGATION_PH_DESCRIPTION,
    IRRIGATION_WATER_TEMP_DESCRIPTION,
)


class KrautControlIrrigationZoneSensor(KrautControlEntity, SensorEntity):
    """Per-zone irrigation status and substrate/reservoir telemetry sensor."""

    entity_description: KrautControlIrrigationSensorDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        subentry: ConfigSubentry,
        description: KrautControlIrrigationSensorDescription,
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model="Modular Irrigation Zone",
        )
        self.entity_description = description
        self._subentry_id = subentry.subentry_id

    @property
    def native_value(self) -> float | int | str | None:
        """Return the evaluated zone value."""
        rt = self.coordinator.data.irrigation_zones.get(self._subentry_id)
        if rt is None:
            return None
        return self.entity_description.value_fn(rt)
