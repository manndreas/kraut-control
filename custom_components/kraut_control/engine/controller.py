"""Pure 5-tier priority climate, photoperiod, tending, drying, and curing controller."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Final

from ..const import (
    DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
    DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT,
    DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT,
    DEFAULT_EMPTY_TANK_MIN_WATTS,
    DEFAULT_FAN_FAULT_MIN_WATTS,
    DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT,
    DEFAULT_LIGHT_POWER_SETTLE_SECONDS,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
    DEFAULT_TICK_INTERVAL_SECONDS,
    RECOVERY_FROST_SHUTOFF_TEMP_C,
    RECOVERY_UNHEATED_CHILL_MARGIN_C,
)
from .arbiter import LungRoomArbitrationResult, SharedLungRoomTargets
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    CuringContainerSnapshot,
    GrowthPhase,
    LungRoomDemand,
    LungRoomStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
    PsychrometricMetrics,
    SafetyEvent,
    StabilityBreakdown,
    TickResult,
    TickSnapshot,
    UnmetDemandCounters,
    VentilationRecoveryType,
    ZoneEnvironment,
    ZoneKind,
)
from .photoperiod import (
    LightScheduleDecision,
    PhotoperiodWindow,
    compute_light_schedule_decision,
    compute_next_light_transition_utc,
    evaluate_light_and_dark_guards,
    evaluate_photoperiod_window,
    integrate_dli_step,
    is_time_in_window,
    time_to_minutes,
)
from .psychrometrics import (
    carbon_filter_wear_multiplier,
    compute_psychrometrics,
    effective_leaf_temperature_c,
    evaluate_ventilation_feasibility,
    would_dehumidifier_breach_temp_ceiling,
)

_KP_TEMP: Final = 16.0
_KP_VPD_LOW: Final = 90.0
_KI_EXHAUST: Final = 2.0
_MAX_PI_INTEGRAL: Final = 20.0
_SECONDS_PER_HOUR: Final = 3600.0


@dataclass(frozen=True, slots=True)
class _ClimatePlanResult:
    """Coordinated tent actuator plan, headline status, and lung-room demand."""

    commands: tuple[ActuatorCommand, ...]
    status: ControllerStatus
    headline_reason: str
    active_priority: PriorityTier
    pi_integral: float
    lung_demand: LungRoomDemand | None
    active_moisture_intervention: bool
    unmet_flags: tuple[bool, bool, bool, bool]


def evaluate_tick(snapshot: TickSnapshot, *, growbox_id: str = "growbox") -> TickResult:
    """Evaluate a complete deterministic controller tick without I/O or wall-clock calls."""
    cfg = snapshot.config
    targets = snapshot.targets
    now = snapshot.now_utc

    raw_dt_seconds = _compute_raw_dt_seconds(now, snapshot.counters.last_tick_utc)
    dt_seconds = min(600.0, raw_dt_seconds)
    next_wakeup = now + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS)

    photo_win = evaluate_photoperiod_window(
        snapshot.local_time,
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
        local_dt=snapshot.local_dt,
    )
    next_light_transition_utc = compute_next_light_transition_utc(
        now_utc=now,
        local_time=snapshot.local_time,
        lights_on_time=cfg.lights_on_time,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        local_dt=snapshot.local_dt,
    )

    if (
        not targets.lock_light_off
        and 0.0 < targets.hours_on < 24.0
        and snapshot.local_dt is not None
    ):
        elapsed_since_lights_on_s = (
            photo_win.minutes_into_period * 60.0
            if photo_win.is_lights_on
            else (targets.hours_on * 60.0 + photo_win.minutes_into_period) * 60.0
        )
    else:
        elapsed_since_lights_on_s = (
            (time_to_minutes(snapshot.local_time) - time_to_minutes(cfg.lights_on_time)) % 1440.0
        ) * 60.0
    crossed_lights_on = raw_dt_seconds > 0.0 and elapsed_since_lights_on_s < raw_dt_seconds
    elapsed_into_dark_s = (
        photo_win.minutes_into_period * 60.0
        if (
            not photo_win.is_lights_on
            and not targets.lock_light_off
            and 0.0 < targets.hours_on < 24.0
        )
        else None
    )

    grow_metrics = _zone_metrics(
        snapshot,
        is_lights_on=photo_win.is_lights_on,
        minutes_into_period=photo_win.minutes_into_period,
    )
    lung_metrics = (
        compute_psychrometrics(
            snapshot.lung_room.temperature_c,
            snapshot.lung_room.relative_humidity_pct,
            min_dew_point_spread_c=DEFAULT_MIN_DEW_POINT_SPREAD_C,
        )
        if snapshot.lung_room is not None
        and snapshot.lung_room.temperature_c is not None
        and snapshot.lung_room.relative_humidity_pct is not None
        else None
    )

    safety_events: list[SafetyEvent] = []
    burp_ids = _evaluate_curing_containers(snapshot.curing_containers, safety_events)

    debounced_lung_window_open, lung_win_wakeup = _debounced_contact_open(
        snapshot.lung_room,
        now_utc=now,
        delay_seconds=cfg.window_open_delay_seconds,
    )
    debounced_tent_door_open, tent_door_wakeup = _debounced_contact_open(
        snapshot.growbox,
        now_utc=now,
        delay_seconds=cfg.tent_door_open_delay_seconds if cfg.auto_tending_enabled else 0.0,
    )
    for pending_wakeup in (lung_win_wakeup, tent_door_wakeup):
        if pending_wakeup is not None and pending_wakeup < next_wakeup:
            next_wakeup = pending_wakeup

    # Track door auto-tending timestamp only once open-delay debounce is satisfied
    last_door_open = snapshot.counters.last_door_open_utc
    if debounced_tent_door_open:
        last_door_open = now

    manual_maint_active = (
        snapshot.maintenance_pause_until is not None and snapshot.maintenance_pause_until > now
    )
    auto_tending_active = (
        cfg.auto_tending_enabled
        and photo_win.is_lights_on
        and (
            debounced_tent_door_open
            or (
                last_door_open is not None
                and (now - last_door_open).total_seconds() <= cfg.auto_tending_linger_seconds
            )
        )
    )
    tending_active = manual_maint_active or auto_tending_active

    # Photoperiod flowering dark periods must never be interrupted by inspection light.
    inspection_dark_blocked = targets.dark_period_light_leak_guard and not photo_win.is_lights_on
    manual_inspection_active = (
        snapshot.inspection_light_until is not None
        and snapshot.inspection_light_until > now
        and not inspection_dark_blocked
    )
    inspection_just_expired = (
        snapshot.inspection_light_until is not None and snapshot.inspection_light_until <= now
    )
    if (
        manual_inspection_active
        and snapshot.inspection_light_until is not None
        and snapshot.inspection_light_until < next_wakeup
    ):
        next_wakeup = snapshot.inspection_light_until
    inspection_active = manual_inspection_active or (
        tending_active and photo_win.is_lights_on and cfg.inspection_dim_enabled
    )

    # P0 Emergency Flood / Leak Check (0s instant, never debounced)
    leak_detected = snapshot.growbox.leak_detected or (
        snapshot.lung_room is not None and snapshot.lung_room.leak_detected
    )
    if leak_detected:
        safety_events.append(
            SafetyEvent(
                code="water_leak_detected",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="emergency_water_leak_lockout",
            )
        )

    light_actuators = _by_role(snapshot.actuators, ActuatorRole.GROW_LIGHT)
    current_light_pct = (
        max((a.level_pct or 100.0) for a in light_actuators if a.is_on)
        if any(a.is_on for a in light_actuators)
        else None
    )

    # Photoperiod & P0/P1 thermal light decision
    light_decision = compute_light_schedule_decision(
        photo_win,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        canopy_temp_c=snapshot.growbox.temperature_c,
        min_dim_percent=cfg.min_dim_percent,
        max_dim_percent=cfg.max_light_intensity_pct,
        intensity_mode=cfg.light_intensity_mode,
        phase_default_pct=targets.default_light_intensity_pct,
        measured_ppfd_umol=snapshot.growbox.ppfd_umol,
        target_ppfd_band=targets.target_ppfd_umol,
        current_light_pct=current_light_pct,
        ppfd_target_dim_pct=snapshot.counters.ppfd_target_dim_pct,
        freeze_ppfd_loop=tending_active or snapshot.growbox.contact_open,
        sunrise_ramp_minutes=cfg.sunrise_ramp_minutes,
        sunset_ramp_minutes=cfg.sunset_ramp_minutes,
        thermal_dim_start_c=cfg.thermal_dim_start_c,
        thermal_critical_shutoff_c=cfg.thermal_critical_shutoff_c,
        thermal_shutoff_latched=snapshot.counters.thermal_shutoff_latched,
        thermal_shutoff_recovery_hysteresis_c=cfg.thermal_shutoff_recovery_hysteresis_c,
        inspection_dim_pct=(cfg.inspection_light_dim_pct if inspection_active else None),
    )
    if light_decision.thermal_shutoff_active:
        safety_events.append(
            SafetyEvent(
                code="critical_over_temperature",
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                message_key="emergency_thermal_light_shutoff",
            )
        )
    elif light_decision.thermal_dimming_active:
        safety_events.append(
            SafetyEvent(
                code="high_temperature_dimming",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="thermal_light_dimming_active",
            )
        )
    if light_decision.ppfd_occluded:
        safety_events.append(
            SafetyEvent(
                code="ppfd_sensor_occluded",
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                message_key="ppfd_sensor_zero_or_occluded_while_lit",
            )
        )

    maint_just_expired = (
        snapshot.maintenance_pause_until is not None and snapshot.maintenance_pause_until <= now
    )
    phase_just_changed = snapshot.counters.phase_started_at is not None and (
        snapshot.counters.last_tick_utc is None
        or snapshot.counters.last_tick_utc < snapshot.counters.phase_started_at
    )

    if snapshot.operating_mode is not OperatingMode.STANDBY:
        _append_light_power_and_dark_guards(
            snapshot=snapshot,
            photo_win=photo_win,
            light_actuators=light_actuators,
            light_decision=light_decision,
            manual_maint_active=manual_maint_active,
            inspection_just_expired=inspection_just_expired,
            maint_just_expired=maint_just_expired,
            phase_just_changed=phase_just_changed,
            safety_events=safety_events,
        )

    # Appliance empty-tank / fault detection (smart-plug wattage check)
    empty_tank_actuator_ids = _check_empty_tank_wattage(snapshot.actuators, now, safety_events)
    empty_tank_detected = bool(empty_tank_actuator_ids)

    # Standby / Curing mode: release actuators & track telemetry only (P0 leak still locks valves,
    # and explicit Inspection Light button still works safely with automatic turn-off on expiry)
    if snapshot.operating_mode is OperatingMode.STANDBY or targets.phase is GrowthPhase.CURING:
        return _evaluate_standby_tick(
            snapshot=snapshot,
            growbox_id=growbox_id,
            photo_win=photo_win,
            light_actuators=light_actuators,
            light_decision=light_decision,
            current_light_pct=current_light_pct,
            grow_metrics=grow_metrics,
            lung_metrics=lung_metrics,
            dt_seconds=dt_seconds,
            crossed_lights_on=crossed_lights_on,
            elapsed_since_lights_on_s=elapsed_since_lights_on_s,
            elapsed_into_dark_s=elapsed_into_dark_s,
            last_door_open=last_door_open,
            debounced_lung_window_open=debounced_lung_window_open,
            manual_inspection_active=manual_inspection_active,
            inspection_just_expired=inspection_just_expired,
            leak_detected=leak_detected,
            burp_ids=burp_ids,
            next_wakeup=next_wakeup,
            next_light_transition_utc=next_light_transition_utc,
            safety_events=safety_events,
        )

    # Compute coordinated actuator commands across tent + lung room demand
    plan = _compute_climate_and_fan_plan(
        snapshot,
        growbox_id=growbox_id,
        photo_win=photo_win,
        light_decision=light_decision,
        grow_metrics=grow_metrics,
        lung_metrics=lung_metrics,
        tending_active=tending_active,
        manual_maint_active=manual_maint_active,
        manual_inspection_active=manual_inspection_active,
        lung_window_open=debounced_lung_window_open,
        leak_detected=leak_detected,
        empty_tank_detected=empty_tank_detected,
        empty_tank_actuator_ids=empty_tank_actuator_ids,
        safety_events=safety_events,
    )
    if snapshot.operating_mode is not OperatingMode.ADVISOR:
        safety_events.extend(
            evaluate_actuator_power_faults(
                snapshot.actuators,
                plan.commands,
                now,
                zone=ZoneKind.GROWBOX,
            )
        )

    if snapshot.operating_mode is OperatingMode.ADVISOR:
        observed_light_on = (
            any(a.is_on for a in light_actuators) if light_actuators else light_decision.turn_on
        )
        observed_light_level = (
            max((a.level_pct or 100.0) for a in light_actuators if a.is_on)
            if (light_actuators and observed_light_on)
            else (0.0 if light_actuators else light_decision.level_pct)
        )
        exhaust_actuators = _by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
        observed_exhaust_on = any(a.is_on for a in exhaust_actuators)
    else:
        observed_light_on = light_decision.turn_on
        observed_light_level = light_decision.level_pct
        observed_exhaust_on = any(
            c.role is ActuatorRole.EXHAUST_FAN and c.turn_on and (c.level_pct or 0.0) > 0.0
            for c in plan.commands
        )

    updated_counters, stability_breakdown = _update_counters(
        snapshot,
        dt_seconds=dt_seconds,
        crossed_lights_on=crossed_lights_on,
        elapsed_since_lights_on_s=elapsed_since_lights_on_s,
        elapsed_into_dark_s=elapsed_into_dark_s,
        prev_light_level_pct=current_light_pct,
        is_lights_on=observed_light_on,
        photo_is_day=photo_win.is_lights_on,
        light_level_pct=observed_light_level,
        grow_metrics=grow_metrics,
        exhaust_on=observed_exhaust_on,
        new_pi_integral=plan.pi_integral,
        active_moisture_intervention=plan.active_moisture_intervention,
        tending_active=tending_active,
        last_door_open=last_door_open,
        ppfd_target_dim_pct=(
            snapshot.counters.ppfd_target_dim_pct
            if snapshot.operating_mode is OperatingMode.ADVISOR
            else light_decision.ppfd_target_dim_pct
        ),
        thermal_shutoff_latched=light_decision.thermal_shutoff_active,
        unmet_flags=plan.unmet_flags,
    )
    drying_eq = (
        targets.phase is GrowthPhase.DRYING
        and updated_counters.drying_equilibrium_hours >= DEFAULT_DRYING_EQUILIBRIUM_HOURS
    )

    if snapshot.operating_mode is OperatingMode.ADVISOR:
        recommendation = _format_advisor_summary(plan.status, plan.headline_reason, plan.commands)
        p0_cutoffs = tuple(
            c
            for c in plan.commands
            if c.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not c.turn_on
        )
        advisor_status = (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT
            if leak_detected
            else ControllerStatus.EMERGENCY_THERMAL_CUTOFF
            if light_decision.thermal_shutoff_active
            else ControllerStatus.ADVISOR_OBSERVING
        )
        return TickResult(
            status=advisor_status,
            reason_key=plan.headline_reason,
            active_priority=plan.active_priority,
            commands=p0_cutoffs,
            safety_events=tuple(safety_events),
            next_wakeup_utc=next_wakeup,
            counters=updated_counters,
            advisor_recommendation=recommendation,
            growbox_metrics=grow_metrics,
            lung_room_metrics=lung_metrics,
            lung_room_demand=plan.lung_demand,
            is_lights_on=photo_win.is_lights_on,
            next_light_transition_utc=next_light_transition_utc,
            planned_commands=plan.commands,
            drying_equilibrium_reached=drying_eq,
            curing_burp_container_ids=burp_ids,
            stability_breakdown=stability_breakdown,
        )

    return TickResult(
        status=plan.status,
        reason_key=plan.headline_reason,
        active_priority=plan.active_priority,
        commands=plan.commands,
        safety_events=tuple(safety_events),
        next_wakeup_utc=next_wakeup,
        counters=updated_counters,
        growbox_metrics=grow_metrics,
        lung_room_metrics=lung_metrics,
        lung_room_demand=plan.lung_demand,
        is_lights_on=photo_win.is_lights_on,
        next_light_transition_utc=next_light_transition_utc,
        planned_commands=plan.commands,
        drying_equilibrium_reached=drying_eq,
        curing_burp_container_ids=burp_ids,
        stability_breakdown=stability_breakdown,
    )


def _append_light_power_and_dark_guards(
    *,
    snapshot: TickSnapshot,
    photo_win: PhotoperiodWindow,
    light_actuators: tuple[ActuatorStateSnapshot, ...],
    light_decision: LightScheduleDecision,
    manual_maint_active: bool,
    inspection_just_expired: bool,
    maint_just_expired: bool,
    phase_just_changed: bool,
    safety_events: list[SafetyEvent],
) -> None:
    """Append grow-light wattage plausibility and flowering dark-period leak guards."""
    now = snapshot.now_utc
    observed_light_w: float | None = None
    light_power_shared = False
    if light_actuators:
        primary_light = light_actuators[0]
        light_power_shared = primary_light.power_sensor_shared
        light_held = primary_light.excluded or (
            primary_light.manual_hold_until is not None and primary_light.manual_hold_until > now
        )
        just_transitioned = primary_light.is_on != light_decision.turn_on and (
            photo_win.minutes_into_period < 2.0
            or light_decision.thermal_shutoff_active
            or inspection_just_expired
            or maint_just_expired
            or phase_just_changed
        )
        recently_switched = (
            primary_light.last_changed_at is not None
            and 0.0
            <= (now - primary_light.last_changed_at).total_seconds()
            < DEFAULT_LIGHT_POWER_SETTLE_SECONDS
        )
        if (
            not light_held
            and not just_transitioned
            and not recently_switched
            and light_decision.reason_key != "inspection_light_dim"
        ):
            observed_light_w = primary_light.power_w
    safety_events.extend(
        evaluate_light_and_dark_guards(
            scheduled_on=light_decision.turn_on,
            observed_power_w=observed_light_w,
            dark_period_light_leak_guard=snapshot.targets.dark_period_light_leak_guard,
            tent_door_open=snapshot.growbox.contact_open,
            maintenance_pause_active=manual_maint_active,
            target_level_pct=light_decision.level_pct,
            power_sensor_shared=light_power_shared,
        )
    )


def _evaluate_standby_tick(
    *,
    snapshot: TickSnapshot,
    growbox_id: str,
    photo_win: PhotoperiodWindow,
    light_actuators: tuple[ActuatorStateSnapshot, ...],
    light_decision: LightScheduleDecision,
    current_light_pct: float | None,
    grow_metrics: PsychrometricMetrics | None,
    lung_metrics: PsychrometricMetrics | None,
    dt_seconds: float,
    crossed_lights_on: bool,
    elapsed_since_lights_on_s: float,
    elapsed_into_dark_s: float | None,
    last_door_open: datetime | None,
    debounced_lung_window_open: bool,
    manual_inspection_active: bool,
    inspection_just_expired: bool,
    leak_detected: bool,
    burp_ids: tuple[str, ...],
    next_wakeup: datetime,
    next_light_transition_utc: datetime | None,
    safety_events: list[SafetyEvent],
) -> TickResult:
    """Evaluate a Standby or Curing tick (telemetry, P0 leak lockouts, and inspection light)."""
    targets = snapshot.targets
    cfg = snapshot.config
    standby_cmd_list: list[ActuatorCommand] = []
    if leak_detected:
        standby_cmd_list.extend(
            ActuatorCommand(
                actuator_id=valve.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_leak_lockout",
            )
            for valve in _by_role(snapshot.actuators, ActuatorRole.IRRIGATION_VALVE)
        )
    if light_actuators and (manual_inspection_active or inspection_just_expired):
        standby_cmd_list.extend(
            ActuatorCommand(
                actuator_id=light.actuator_id,
                role=ActuatorRole.GROW_LIGHT,
                turn_on=light_decision.turn_on if manual_inspection_active else False,
                level_pct=light_decision.level_pct if manual_inspection_active else 0.0,
                priority=(
                    light_decision.priority
                    if manual_inspection_active
                    else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
                ),
                reason_key=(
                    light_decision.reason_key
                    if manual_inspection_active
                    else "inspection_light_expired"
                ),
            )
            for light in light_actuators
        )
    standby_insp_on = manual_inspection_active and bool(light_actuators) and light_decision.turn_on
    standby_live_light_on = (
        standby_insp_on
        or any(a.is_on for a in light_actuators)
        or (
            photo_win.is_lights_on
            and snapshot.growbox.ppfd_umol is not None
            and snapshot.growbox.ppfd_umol > 0.0
        )
    )
    standby_light_pct = (
        light_decision.level_pct
        if standby_insp_on
        else (
            max((a.level_pct or 100.0) for a in light_actuators if a.is_on)
            if any(a.is_on for a in light_actuators)
            else 0.0
        )
    )
    standby_exhaust_on = any(
        a.is_on for a in _by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    )
    updated_counters, stability_breakdown = _update_counters(
        snapshot,
        dt_seconds=dt_seconds,
        crossed_lights_on=crossed_lights_on,
        elapsed_since_lights_on_s=elapsed_since_lights_on_s,
        elapsed_into_dark_s=elapsed_into_dark_s,
        prev_light_level_pct=current_light_pct,
        is_lights_on=standby_live_light_on,
        photo_is_day=standby_insp_on or photo_win.is_lights_on,
        light_level_pct=standby_light_pct,
        grow_metrics=grow_metrics,
        exhaust_on=standby_exhaust_on,
        new_pi_integral=0.0,
        active_moisture_intervention=False,
        tending_active=True,
        last_door_open=last_door_open,
        ppfd_target_dim_pct=snapshot.counters.ppfd_target_dim_pct,
        thermal_shutoff_latched=light_decision.thermal_shutoff_active,
    )
    standby_drying_eq = (
        targets.phase is GrowthPhase.DRYING
        and updated_counters.drying_equilibrium_hours >= DEFAULT_DRYING_EQUILIBRIUM_HOURS
    )
    standby_status = (
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT
        if leak_detected
        else ControllerStatus.EMERGENCY_THERMAL_CUTOFF
        if (manual_inspection_active and light_decision.thermal_shutoff_active)
        else ControllerStatus.INSPECTION_LIGHT
        if standby_insp_on
        else ControllerStatus.STANDBY
    )
    standby_reason = (
        "water_leak_detected"
        if leak_detected
        else "critical_over_temperature"
        if (manual_inspection_active and light_decision.thermal_shutoff_active)
        else "inspection_light_active"
        if standby_insp_on
        else "standby_monitoring"
    )
    standby_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (leak_detected or (manual_inspection_active and light_decision.thermal_shutoff_active))
        else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        if standby_insp_on
        else PriorityTier.P4_COMFORT_AND_EFFICIENCY
    )
    return TickResult(
        status=standby_status,
        reason_key=standby_reason,
        active_priority=standby_prio,
        commands=tuple(standby_cmd_list),
        safety_events=tuple(safety_events),
        next_wakeup_utc=next_wakeup,
        counters=updated_counters,
        growbox_metrics=grow_metrics,
        lung_room_metrics=lung_metrics,
        lung_room_demand=_standby_lung_demand(
            growbox_id,
            targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=debounced_lung_window_open,
        ),
        is_lights_on=standby_insp_on or photo_win.is_lights_on,
        next_light_transition_utc=next_light_transition_utc,
        planned_commands=tuple(standby_cmd_list),
        drying_equilibrium_reached=standby_drying_eq,
        curing_burp_container_ids=burp_ids,
        stability_breakdown=stability_breakdown,
    )


def _build_tending_plan(
    snapshot: TickSnapshot,
    *,
    growbox_id: str,
    base_commands: list[ActuatorCommand],
    min_exhaust: float,
    manual_maint_active: bool,
    lung_window_open: bool,
) -> _ClimatePlanResult:
    """Build gentle odor-safe exhaust/breeze and paused-appliance plan during tending."""
    cfg = snapshot.config
    now = snapshot.now_utc
    commands = list(base_commands)
    for exh in _by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN):
        commands.append(
            ActuatorCommand(
                actuator_id=exh.actuator_id,
                role=ActuatorRole.EXHAUST_FAN,
                turn_on=min_exhaust > 0.0,
                level_pct=min_exhaust,
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                reason_key="tending_gentle_exhaust",
            )
        )
    for circ in _by_role(snapshot.actuators, ActuatorRole.CIRCULATION_FAN):
        tending_circ = round(min(100.0, max(0.0, cfg.min_circulation_pct)), 1)
        commands.append(
            ActuatorCommand(
                actuator_id=circ.actuator_id,
                role=ActuatorRole.CIRCULATION_FAN,
                turn_on=tending_circ > 0.0,
                level_pct=tending_circ,
                priority=PriorityTier.P3_AGRONOMIC_TARGET,
                reason_key="tending_gentle_breeze",
            )
        )
    for role in (
        ActuatorRole.HUMIDIFIER,
        ActuatorRole.DEHUMIDIFIER,
        ActuatorRole.HEATER,
        ActuatorRole.COOLER,
    ):
        for act in _by_role(snapshot.actuators, role):
            commands.append(
                _guarded_binary_command(
                    act,
                    desired_on=False,
                    now_utc=now,
                    min_on_s=cfg.min_cycle_on_seconds,
                    min_off_s=cfg.min_cycle_off_seconds,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    reason_key="paused_tending",
                )
            )
    for co2 in _by_role(snapshot.actuators, ActuatorRole.CO2_VALVE):
        commands.append(
            ActuatorCommand(
                actuator_id=co2.actuator_id,
                role=ActuatorRole.CO2_VALVE,
                turn_on=False,
                priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                reason_key="paused_tending",
            )
        )
    pause_status = (
        ControllerStatus.PAUSED_MAINTENANCE
        if manual_maint_active
        else ControllerStatus.PAUSED_DOOR_OPEN
    )
    return _ClimatePlanResult(
        commands=tuple(commands),
        status=pause_status,
        headline_reason="maintenance_pause" if manual_maint_active else "door_open_auto_tending",
        active_priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        pi_integral=0.0,
        lung_demand=_standby_lung_demand(
            growbox_id,
            snapshot.targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=lung_window_open,
        ),
        active_moisture_intervention=False,
        unmet_flags=(False, False, False, False),
    )


def _compute_exhaust_plan(
    snapshot: TickSnapshot,
    *,
    photo_win: PhotoperiodWindow,
    light_decision: LightScheduleDecision,
    min_exhaust: float,
    max_exhaust: float,
    comfort_max_exhaust: float,
    temp_err: float,
    vpd_err: float,
    rh_tent: float | None,
    need_cooling: bool,
    need_heating: bool,
    need_drying: bool,
    need_humidifying: bool,
    mold_risk: bool,
    can_vent_cool: bool,
    can_vent_dry: bool,
) -> tuple[list[ActuatorCommand], float, float, float]:
    """Compute PI-modulated exhaust fan commands with asymptotic anti-windup freeze."""
    targets = snapshot.targets
    now = snapshot.now_utc
    pi_integral = snapshot.counters.pi_integral_error
    proportional = 0.0
    if need_cooling and can_vent_cool:
        proportional = max(proportional, temp_err * _KP_TEMP)
    if need_drying and can_vent_dry:
        vpd_deficit = abs(min(0.0, vpd_err))
        rh_excess = max(0.0, (rh_tent or 0.0) - targets.target_rh_pct.high)
        proportional = max(proportional, vpd_deficit * _KP_VPD_LOW, rh_excess * 4.0)

    authority_saturated = (need_cooling and not can_vent_cool) or (need_drying and not can_vent_dry)
    exhaust_held = any(
        a.manual_hold_until is not None and a.manual_hold_until > now
        for a in _by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    )
    if proportional > 0.0 and not authority_saturated and not exhaust_held:
        raw_err = max(temp_err if can_vent_cool else 0.0, abs(min(0.0, vpd_err)) * 3.0)
        pi_integral = min(_MAX_PI_INTEGRAL, pi_integral + raw_err * 0.25)
    elif not need_cooling and not need_drying:
        pi_integral = max(0.0, pi_integral * 0.6 - 0.5)

    is_safety_override = (
        light_decision.thermal_shutoff_active or light_decision.thermal_dimming_active or mold_risk
    )
    effective_fan_cap = max_exhaust if is_safety_override else comfort_max_exhaust
    proportional_exhaust = (
        min(
            effective_fan_cap,
            max(min_exhaust, min_exhaust + proportional + pi_integral * _KI_EXHAUST),
        )
        if proportional > 0.0
        else min_exhaust
    )

    if light_decision.thermal_shutoff_active:
        desired_exhaust = max_exhaust
        exhaust_prio = PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        exhaust_reason = "emergency_thermal_purge"
    elif mold_risk and can_vent_dry:
        desired_exhaust = max_exhaust
        exhaust_prio = PriorityTier.P1_CROP_AND_MOLD_GUARD
        exhaust_reason = "mold_guard_purge"
    elif light_decision.thermal_dimming_active and proportional > 0.0:
        desired_exhaust = proportional_exhaust
        exhaust_prio = PriorityTier.P1_CROP_AND_MOLD_GUARD
        exhaust_reason = "passive_exhaust_modulation"
    elif photo_win.in_pre_dark_purge and can_vent_dry:
        purge_floor = min(effective_fan_cap, max(min_exhaust, 70.0))
        desired_exhaust = max(purge_floor, proportional_exhaust)
        exhaust_prio = PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        exhaust_reason = "pre_dark_purge"
    elif (need_heating and not mold_risk) or (
        need_humidifying and not need_cooling and not need_drying
    ):
        desired_exhaust = min_exhaust
        exhaust_prio = PriorityTier.P3_AGRONOMIC_TARGET
        exhaust_reason = "retain_heat_or_moisture"
    elif proportional > 0.0:
        desired_exhaust = proportional_exhaust
        exhaust_prio = PriorityTier.P3_AGRONOMIC_TARGET
        exhaust_reason = "passive_exhaust_modulation"
    else:
        desired_exhaust = min_exhaust
        exhaust_prio = PriorityTier.P3_AGRONOMIC_TARGET
        exhaust_reason = "odor_baseline"

    desired_exhaust = round(desired_exhaust, 1)
    exhaust_cmds = [
        ActuatorCommand(
            actuator_id=exh.actuator_id,
            role=ActuatorRole.EXHAUST_FAN,
            turn_on=desired_exhaust > 0.0,
            level_pct=desired_exhaust,
            priority=exhaust_prio,
            reason_key=exhaust_reason,
        )
        for exh in _by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    ]
    return exhaust_cmds, desired_exhaust, effective_fan_cap, pi_integral


def _compute_circulation_commands(
    snapshot: TickSnapshot,
    *,
    rh_tent: float | None,
    mold_risk: bool,
    in_quiet: bool,
) -> list[ActuatorCommand]:
    """Compute canopy circulation breeze commands with Drying anti-case-hardening lock."""
    cfg = snapshot.config
    targets = snapshot.targets
    raw_min_circ = min(100.0, max(0.0, cfg.min_circulation_pct))
    raw_max_circ = min(100.0, max(raw_min_circ, cfg.max_circulation_pct))
    anti_stagnation_needed = mold_risk or (
        (targets.dark_period_light_leak_guard or not targets.allow_circulation_humidity_boost)
        and rh_tent is not None
        and rh_tent >= targets.target_rh_pct.high
    )
    effective_min_circ = (
        max(raw_min_circ, DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT)
        if anti_stagnation_needed
        else raw_min_circ
    )
    comfort_max_circ = (
        max(effective_min_circ, min(raw_max_circ, cfg.quiet_max_circulation_pct))
        if (in_quiet and not mold_risk)
        else max(effective_min_circ, raw_max_circ)
    )

    if targets.phase is GrowthPhase.DRYING or not targets.allow_circulation_humidity_boost:
        drying_cap = min(raw_max_circ, cfg.drying_circulation_pct)
        if in_quiet and not mold_risk:
            drying_cap = min(drying_cap, max(0.0, cfg.quiet_max_circulation_pct))
        circ_pct = round(
            max(DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT, drying_cap) if mold_risk else drying_cap,
            1,
        )
        circ_reason = "drying_gentle_anti_case_hardening"
    elif mold_risk:
        circ_pct = round(max(effective_min_circ, raw_max_circ), 1)
        circ_reason = "humidity_spike_canopy_boost"
    elif rh_tent is not None and rh_tent > targets.target_rh_pct.high + 3.0:
        circ_pct = round(comfort_max_circ, 1)
        circ_reason = "humidity_spike_canopy_boost"
    else:
        circ_pct = round(min(comfort_max_circ, effective_min_circ), 1)
        circ_reason = "canopy_baseline_breeze"

    circ_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if mold_risk and targets.allow_circulation_humidity_boost
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    return [
        ActuatorCommand(
            actuator_id=circ.actuator_id,
            role=ActuatorRole.CIRCULATION_FAN,
            turn_on=circ_pct > 0.0,
            level_pct=circ_pct,
            priority=circ_prio,
            reason_key=circ_reason,
        )
        for circ in _by_role(snapshot.actuators, ActuatorRole.CIRCULATION_FAN)
    ]


def _guarded_appliance_command(
    act: ActuatorStateSnapshot,
    *,
    desired_on: bool,
    now_utc: datetime,
    min_on_s: float,
    min_off_s: float,
    priority: PriorityTier,
    reason_key: str,
    target_level: float,
    empty_tank_ids: frozenset[str] = frozenset(),
    empty_tank_reason: str | None = None,
) -> ActuatorCommand:
    """Emit empty-tank shutoff or cycle-guarded binary command for a climate appliance."""
    if empty_tank_reason is not None and act.actuator_id in empty_tank_ids:
        return ActuatorCommand(
            actuator_id=act.actuator_id,
            role=act.role,
            turn_on=False,
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            reason_key=empty_tank_reason,
        )
    return _guarded_binary_command(
        act,
        desired_on=desired_on,
        now_utc=now_utc,
        min_on_s=min_on_s,
        min_off_s=min_off_s,
        priority=priority,
        reason_key=reason_key,
        target_level=target_level,
    )


def _compute_mutually_exclusive_pair(
    snapshot: TickSnapshot,
    *,
    primary_role: ActuatorRole,
    secondary_role: ActuatorRole,
    want_primary: bool,
    want_secondary: bool,
    primary_prio: PriorityTier,
    secondary_prio: PriorityTier,
    primary_active_reason: str,
    secondary_active_reason: str,
    target_level: float,
    empty_tank_ids: frozenset[str] = frozenset(),
    primary_empty_reason: str | None = None,
    secondary_empty_reason: str | None = None,
) -> tuple[list[ActuatorCommand], list[ActuatorCommand]]:
    """Evaluate two opposing actuator roles with cycle-guard mutual exclusion."""
    cfg = snapshot.config
    now = snapshot.now_utc
    primaries = _by_role(snapshot.actuators, primary_role)
    secondaries = _by_role(snapshot.actuators, secondary_role)

    if want_primary:
        secondary_cmds = [
            _guarded_appliance_command(
                act,
                desired_on=False,
                now_utc=now,
                min_on_s=cfg.min_cycle_on_seconds,
                min_off_s=cfg.min_cycle_off_seconds,
                priority=secondary_prio,
                reason_key="idle",
                target_level=target_level,
                empty_tank_ids=empty_tank_ids,
                empty_tank_reason=secondary_empty_reason,
            )
            for act in secondaries
        ]
        eff_primary = not any(c.turn_on for c in secondary_cmds)
        primary_cmds = [
            _guarded_appliance_command(
                act,
                desired_on=eff_primary,
                now_utc=now,
                min_on_s=cfg.min_cycle_on_seconds,
                min_off_s=cfg.min_cycle_off_seconds,
                priority=primary_prio,
                reason_key=primary_active_reason if eff_primary else "mutual_exclusion_guard",
                target_level=target_level,
                empty_tank_ids=empty_tank_ids,
                empty_tank_reason=primary_empty_reason,
            )
            for act in primaries
        ]
        return primary_cmds, secondary_cmds

    primary_cmds = [
        _guarded_appliance_command(
            act,
            desired_on=False,
            now_utc=now,
            min_on_s=cfg.min_cycle_on_seconds,
            min_off_s=cfg.min_cycle_off_seconds,
            priority=primary_prio,
            reason_key="idle",
            target_level=target_level,
            empty_tank_ids=empty_tank_ids,
            empty_tank_reason=primary_empty_reason,
        )
        for act in primaries
    ]
    eff_secondary = want_secondary and not any(c.turn_on for c in primary_cmds)
    secondary_cmds = [
        _guarded_appliance_command(
            act,
            desired_on=eff_secondary,
            now_utc=now,
            min_on_s=cfg.min_cycle_on_seconds,
            min_off_s=cfg.min_cycle_off_seconds,
            priority=secondary_prio,
            reason_key=(
                secondary_active_reason
                if eff_secondary
                else ("mutual_exclusion_guard" if want_secondary else "idle")
            ),
            target_level=target_level,
            empty_tank_ids=empty_tank_ids,
            empty_tank_reason=secondary_empty_reason,
        )
        for act in secondaries
    ]
    return primary_cmds, secondary_cmds


def _compute_climate_and_fan_plan(
    snapshot: TickSnapshot,
    *,
    growbox_id: str,
    photo_win: PhotoperiodWindow,
    light_decision: LightScheduleDecision,
    grow_metrics: PsychrometricMetrics | None,
    lung_metrics: PsychrometricMetrics | None,
    tending_active: bool,
    manual_maint_active: bool,
    manual_inspection_active: bool,
    lung_window_open: bool,
    leak_detected: bool,
    empty_tank_detected: bool,
    empty_tank_actuator_ids: frozenset[str],
    safety_events: list[SafetyEvent],
) -> _ClimatePlanResult:
    cfg = snapshot.config
    targets = snapshot.targets
    commands: list[ActuatorCommand] = [
        ActuatorCommand(
            actuator_id=light.actuator_id,
            role=ActuatorRole.GROW_LIGHT,
            turn_on=light_decision.turn_on,
            level_pct=light_decision.level_pct,
            priority=light_decision.priority,
            reason_key=light_decision.reason_key,
        )
        for light in _by_role(snapshot.actuators, ActuatorRole.GROW_LIGHT)
    ]

    # P0 Leak lockout immediately closes any irrigation valves
    if leak_detected:
        commands.extend(
            ActuatorCommand(
                actuator_id=valve.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_leak_lockout",
            )
            for valve in _by_role(snapshot.actuators, ActuatorRole.IRRIGATION_VALVE)
        )

    min_exhaust = cfg.min_exhaust_pct if targets.enforce_odor_negative_pressure else 0.0
    max_exhaust = max(min_exhaust, cfg.max_exhaust_pct)
    in_quiet = cfg.quiet_hours_enabled and is_time_in_window(
        snapshot.local_time,
        cfg.quiet_hours_start,
        cfg.quiet_hours_end,
    )
    comfort_max_exhaust = (
        max(min_exhaust, min(max_exhaust, cfg.quiet_max_fan_pct)) if in_quiet else max_exhaust
    )

    # Tending / Maintenance Pause mode: gentle odor-safe minimum, pause active appliances
    if tending_active and not light_decision.thermal_shutoff_active and not leak_detected:
        return _build_tending_plan(
            snapshot,
            growbox_id=growbox_id,
            base_commands=commands,
            min_exhaust=min_exhaust,
            manual_maint_active=manual_maint_active,
            lung_window_open=lung_window_open,
        )

    temp_band = targets.day_temp_c if photo_win.is_lights_on else targets.night_temp_c
    t_tent = snapshot.growbox.temperature_c
    rh_tent = snapshot.growbox.relative_humidity_pct

    # Evaluate Lung Room ventilation feasibility & PI authority
    feasibility = (
        evaluate_ventilation_feasibility(
            source_zone=ZoneKind.LUNG_ROOM,
            source_temp_c=lung_metrics.air_temp_c,
            source_rh_pct=lung_metrics.relative_humidity_pct,
            target_zone=ZoneKind.GROWBOX,
            target_temp_c=grow_metrics.air_temp_c,
            target_rh_pct=grow_metrics.relative_humidity_pct,
        )
        if grow_metrics is not None and lung_metrics is not None
        else None
    )

    # Check P1 Botrytis / Mold / AKF ceilings
    mold_risk = False
    akf_ceiling_hit = False
    if grow_metrics is not None:
        mold_risk = (
            grow_metrics.condensation_risk
            or grow_metrics.relative_humidity_pct > targets.effective_max_rh_pct
        )
        akf_ceiling_hit = (
            targets.akf_rh_cap_active
            and grow_metrics.relative_humidity_pct > targets.effective_max_rh_pct
        )
        if mold_risk and targets.phase in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING):
            safety_events.append(
                SafetyEvent(
                    code="botrytis_mold_ceiling",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="high_humidity_or_dew_point_mold_guard",
                )
            )

    temp_err = temp_band.signed_error(t_tent) if t_tent is not None else 0.0
    vpd_err = (
        targets.target_leaf_vpd_kpa.signed_error(grow_metrics.leaf_vpd_kpa)
        if (grow_metrics is not None and targets.target_leaf_vpd_kpa is not None)
        else 0.0
    )

    need_cooling = temp_err > 0.0
    need_heating = temp_err < 0.0
    need_drying = (
        mold_risk or vpd_err < 0.0 or (rh_tent is not None and rh_tent > targets.target_rh_pct.high)
    )
    need_humidifying = (
        not mold_risk
        and not akf_ceiling_hit
        and not photo_win.in_pre_dark_purge
        and not need_drying
        and (
            vpd_err > 0.0
            or (
                targets.target_leaf_vpd_kpa is None
                and rh_tent is not None
                and rh_tent < targets.target_rh_pct.low
            )
        )
    )

    can_vent_cool = (
        True
        if feasibility is None
        else (feasibility.can_cool_target and not feasibility.cooling_authority_exhausted)
    )
    can_vent_dry = (
        True
        if feasibility is None
        else (feasibility.can_dehumidify_target and not feasibility.drying_authority_exhausted)
    )
    cooling_saturated = need_cooling and not can_vent_cool
    drying_saturated = need_drying and not can_vent_dry

    exhaust_cmds, desired_exhaust, effective_fan_cap, pi_integral = _compute_exhaust_plan(
        snapshot,
        photo_win=photo_win,
        light_decision=light_decision,
        min_exhaust=min_exhaust,
        max_exhaust=max_exhaust,
        comfort_max_exhaust=comfort_max_exhaust,
        temp_err=temp_err,
        vpd_err=vpd_err,
        rh_tent=rh_tent,
        need_cooling=need_cooling,
        need_heating=need_heating,
        need_drying=need_drying,
        need_humidifying=need_humidifying,
        mold_risk=mold_risk,
        can_vent_cool=can_vent_cool,
        can_vent_dry=can_vent_dry,
    )
    commands.extend(exhaust_cmds)
    commands.extend(
        _compute_circulation_commands(
            snapshot,
            rh_tent=rh_tent,
            mold_risk=mold_risk,
            in_quiet=in_quiet,
        )
    )

    # Active appliance cascade + Mutual-Exclusion Interlocks + Dehumidifier Heat-Trap Check
    want_cooler = need_cooling and (
        not can_vent_cool or desired_exhaust >= effective_fan_cap * 0.85
    )
    want_heater = need_heating and not want_cooler
    dehum_heat_blocked = (
        t_tent is not None
        and not mold_risk
        and would_dehumidifier_breach_temp_ceiling(t_tent, temp_band.high + 0.8)
    )
    want_dehum = (
        need_drying
        and (mold_risk or not can_vent_dry or desired_exhaust >= effective_fan_cap * 0.75)
        and not dehum_heat_blocked
        and not light_decision.thermal_shutoff_active
    )
    want_hum = need_humidifying and not want_dehum and desired_exhaust <= (min_exhaust + 15.0)
    want_co2 = (
        light_decision.turn_on
        and not snapshot.growbox.contact_open
        and snapshot.growbox.co2_ppm is not None
        and snapshot.growbox.co2_ppm < 800.0
        and desired_exhaust <= (min_exhaust + 15.0)
    )

    hum_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (mold_risk and not want_hum)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    dehum_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (light_decision.thermal_shutoff_active and not want_dehum)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (mold_risk and want_dehum)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    hum_cmds, dehum_cmds = _compute_mutually_exclusive_pair(
        snapshot,
        primary_role=ActuatorRole.HUMIDIFIER,
        secondary_role=ActuatorRole.DEHUMIDIFIER,
        want_primary=want_hum,
        want_secondary=want_dehum,
        primary_prio=hum_prio,
        secondary_prio=dehum_prio,
        primary_active_reason="vpd_humidifying",
        secondary_active_reason="dehumidifying",
        target_level=targets.target_rh_pct.midpoint,
        empty_tank_ids=empty_tank_actuator_ids,
        primary_empty_reason="humidifier_tank_empty_or_idle",
        secondary_empty_reason="dehumidifier_tank_empty_or_idle",
    )
    commands.extend(hum_cmds)
    commands.extend(dehum_cmds)

    heater_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (light_decision.thermal_shutoff_active and not want_heater)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (light_decision.thermal_dimming_active and not want_heater)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    cooler_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (light_decision.thermal_shutoff_active and want_cooler)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (light_decision.thermal_dimming_active and want_cooler)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    heater_cmds, cooler_cmds = _compute_mutually_exclusive_pair(
        snapshot,
        primary_role=ActuatorRole.HEATER,
        secondary_role=ActuatorRole.COOLER,
        want_primary=want_heater,
        want_secondary=want_cooler,
        primary_prio=heater_prio,
        secondary_prio=cooler_prio,
        primary_active_reason="heating",
        secondary_active_reason="active_cooling",
        target_level=temp_band.midpoint,
    )
    commands.extend(heater_cmds)
    commands.extend(cooler_cmds)
    commands.extend(
        ActuatorCommand(
            actuator_id=co2.actuator_id,
            role=ActuatorRole.CO2_VALVE,
            turn_on=want_co2,
            priority=PriorityTier.P3_AGRONOMIC_TARGET,
            reason_key="co2_enrichment" if want_co2 else "co2_suspended_for_exhaust",
        )
        for co2 in _by_role(snapshot.actuators, ActuatorRole.CO2_VALVE)
    )

    lung_demand = _build_lung_room_demand(
        snapshot,
        growbox_id=growbox_id,
        is_lights_on=photo_win.is_lights_on,
        lung_metrics=lung_metrics,
        window_open=lung_window_open,
        need_cooling=need_cooling,
        need_heating=need_heating,
        need_drying=need_drying,
        need_humidifying=need_humidifying,
        mold_risk=mold_risk,
        dehum_heat_blocked=dehum_heat_blocked,
        cooling_saturated=cooling_saturated,
        drying_saturated=drying_saturated,
        safety_events=safety_events,
    )

    has_exhaust = bool(_by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN))
    has_cooler = bool(_by_role(snapshot.actuators, ActuatorRole.COOLER))
    has_heater = bool(_by_role(snapshot.actuators, ActuatorRole.HEATER))
    has_dehum = bool(_by_role(snapshot.actuators, ActuatorRole.DEHUMIDIFIER))
    has_hum = bool(_by_role(snapshot.actuators, ActuatorRole.HUMIDIFIER))

    actual_cooler_on = any(c.turn_on for c in cooler_cmds)
    actual_heater_on = any(c.turn_on for c in heater_cmds)
    actual_dehum_on = any(c.turn_on for c in dehum_cmds)
    actual_hum_on = any(c.turn_on for c in hum_cmds)

    status, reason, prio = _resolve_headline_status(
        snapshot=snapshot,
        light_thermal_shutoff=light_decision.thermal_shutoff_active,
        leak_detected=leak_detected,
        empty_tank_detected=empty_tank_detected,
        manual_inspection_active=manual_inspection_active,
        lung_window_open=lung_window_open,
        in_pre_dark_purge=photo_win.in_pre_dark_purge and can_vent_dry,
        want_cooler=has_cooler and (want_cooler or actual_cooler_on),
        need_cooling=need_cooling,
        can_vent_cool=can_vent_cool and has_exhaust,
        want_heater=has_heater and (want_heater or actual_heater_on),
        need_heating=need_heating,
        want_dehum=has_dehum and (want_dehum or actual_dehum_on),
        need_drying=need_drying,
        can_vent_dry=can_vent_dry and has_exhaust,
        mold_risk=mold_risk,
        want_hum=has_hum and (want_hum or actual_hum_on),
        need_humidifying=need_humidifying,
    )
    return _ClimatePlanResult(
        commands=tuple(commands),
        status=status,
        headline_reason=reason,
        active_priority=prio,
        pi_integral=round(pi_integral, 4),
        lung_demand=lung_demand,
        active_moisture_intervention=actual_hum_on or actual_dehum_on,
        unmet_flags=(
            drying_saturated or mold_risk,
            need_humidifying and not actual_hum_on,
            need_heating and not actual_heater_on,
            (
                cooling_saturated
                or light_decision.thermal_dimming_active
                or light_decision.thermal_shutoff_active
            ),
        ),
    )


def _build_lung_room_demand(
    snapshot: TickSnapshot,
    *,
    growbox_id: str,
    is_lights_on: bool,
    lung_metrics: PsychrometricMetrics | None,
    window_open: bool,
    need_cooling: bool,
    need_heating: bool,
    need_drying: bool,
    need_humidifying: bool,
    mold_risk: bool,
    dehum_heat_blocked: bool,
    cooling_saturated: bool,
    drying_saturated: bool,
    safety_events: list[SafetyEvent],
) -> LungRoomDemand | None:
    if snapshot.lung_room is None:
        return None

    cfg = snapshot.config
    targets = snapshot.targets

    room_mold_breach = lung_metrics is not None and (
        lung_metrics.relative_humidity_pct > cfg.lung_room_max_rh_pct
        or lung_metrics.condensation_risk
    )
    if room_mold_breach:
        safety_events.append(
            SafetyEvent(
                code="lung_room_mold_ceiling",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="lung_room_humidity_ceiling_exceeded",
                zone=ZoneKind.LUNG_ROOM,
            )
        )

    recovery_type = cfg.lung_room_ventilation_recovery_type
    outdoor_feas = (
        evaluate_ventilation_feasibility(
            source_zone=ZoneKind.OUTDOOR,
            source_temp_c=snapshot.outdoor.temperature_c,
            source_rh_pct=snapshot.outdoor.relative_humidity_pct,
            target_zone=ZoneKind.LUNG_ROOM,
            target_temp_c=lung_metrics.air_temp_c,
            target_rh_pct=lung_metrics.relative_humidity_pct,
            recovery_type=recovery_type,
        )
        if lung_metrics is not None
        and snapshot.outdoor is not None
        and snapshot.outdoor.temperature_c is not None
        and snapshot.outdoor.relative_humidity_pct is not None
        else None
    )

    req_dehum = (
        room_mold_breach
        or mold_risk
        or (
            need_drying
            and (
                drying_saturated
                or (
                    dehum_heat_blocked
                    and (
                        lung_metrics is None
                        or lung_metrics.relative_humidity_pct >= targets.target_rh_pct.low
                    )
                )
            )
        )
    )
    room_at_or_below_min_temp = (
        lung_metrics is not None and lung_metrics.air_temp_c <= cfg.lung_room_min_temp_c
    )
    room_at_or_above_max_temp = (
        lung_metrics is not None and lung_metrics.air_temp_c >= cfg.lung_room_max_temp_c
    )
    if recovery_type is VentilationRecoveryType.NONE:
        cold_outdoor_blocked = (
            room_at_or_below_min_temp and outdoor_feas is not None and outdoor_feas.can_cool_target
        )
    else:
        outdoor_temp_c = snapshot.outdoor.temperature_c if snapshot.outdoor is not None else None
        deep_frost = outdoor_temp_c is not None and outdoor_temp_c <= RECOVERY_FROST_SHUTOFF_TEMP_C
        unheated_chill = (
            not cfg.lung_room_has_heater
            and lung_metrics is not None
            and outdoor_temp_c is not None
            and outdoor_temp_c < lung_metrics.air_temp_c
            and lung_metrics.air_temp_c
            <= (cfg.lung_room_min_temp_c - RECOVERY_UNHEATED_CHILL_MARGIN_C)
        )
        cold_outdoor_blocked = room_at_or_below_min_temp and (deep_frost or unheated_chill)

    req_hum = need_humidifying and not room_mold_breach and not req_dehum
    req_cool = need_cooling and cooling_saturated and not room_at_or_below_min_temp
    req_heat = need_heating and not req_cool and not room_at_or_above_max_temp

    # Prevent exhausting expensive humidifier moisture outdoors when outdoor air is drier
    throttle_vent = req_hum and (outdoor_feas is None or outdoor_feas.can_dehumidify_target)
    min_vent = max(0.0, min(100.0, cfg.min_room_ventilation_pct))
    max_vent = max(min_vent, min(100.0, cfg.max_room_ventilation_pct))
    in_room_quiet = cfg.lung_room_quiet_hours_enabled and is_time_in_window(
        snapshot.local_time,
        cfg.lung_room_quiet_hours_start,
        cfg.lung_room_quiet_hours_end,
    )
    quiet_max_vent = max(
        min_vent,
        min(max_vent, max(0.0, min(100.0, cfg.lung_room_quiet_max_ventilation_pct))),
    )

    desired_vent_pct: float | None = None
    if room_mold_breach and (outdoor_feas is None or outdoor_feas.can_dehumidify_target):
        # P1 mold guard overrides comfort KWL ceiling up to 100%
        desired_vent_pct = 100.0
    elif throttle_vent:
        desired_vent_pct = min_vent
    elif (
        req_dehum
        and not cold_outdoor_blocked
        and outdoor_feas is not None
        and outdoor_feas.can_dehumidify_target
    ):
        desired_vent_pct = max_vent
    elif (
        req_cool
        and not cold_outdoor_blocked
        and outdoor_feas is not None
        and outdoor_feas.can_cool_target
    ):
        desired_vent_pct = max_vent

    close_shading = (
        req_cool
        and snapshot.outdoor is not None
        and snapshot.outdoor.temperature_c is not None
        and snapshot.outdoor.temperature_c >= 24.0
    )

    prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (
            room_mold_breach
            or mold_risk
            or (req_dehum and targets.phase in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING))
        )
        else PriorityTier.P3_AGRONOMIC_TARGET
    )

    temp_band = targets.day_temp_c if is_lights_on else targets.night_temp_c
    target_room_temp_c: float | None = None
    if req_cool:
        target_room_temp_c = round(max(cfg.lung_room_min_temp_c, temp_band.low - 1.5), 1)
    elif req_heat:
        target_room_temp_c = round(min(cfg.lung_room_max_temp_c, temp_band.midpoint), 1)

    target_room_rh_pct = (
        round(min(cfg.lung_room_max_rh_pct - 3.0, targets.target_rh_pct.midpoint), 1)
        if req_hum
        else None
    )

    return LungRoomDemand(
        growbox_id=growbox_id,
        operating_mode=snapshot.operating_mode,
        phase=targets.phase,
        priority=prio,
        window_open=window_open,
        request_dehumidify=req_dehum and not window_open,
        request_humidify=req_hum and not window_open,
        request_cool=req_cool and not window_open,
        request_heat=req_heat and not window_open,
        throttle_ventilation=throttle_vent,
        desired_ventilation_pct=desired_vent_pct,
        close_shading=close_shading,
        room_mold_breach=room_mold_breach,
        max_room_rh_pct=cfg.lung_room_max_rh_pct,
        min_room_temp_c=cfg.lung_room_min_temp_c,
        max_room_temp_c=cfg.lung_room_max_temp_c,
        min_room_ventilation_pct=min_vent,
        max_room_ventilation_pct=max_vent,
        quiet_hours_active=in_room_quiet,
        quiet_max_room_ventilation_pct=quiet_max_vent,
        quiet_pause_appliances=cfg.lung_room_quiet_pause_appliances,
        target_room_temp_c=target_room_temp_c,
        target_room_rh_pct=target_room_rh_pct,
        reason_key="window_open_pause" if window_open else "coupled_room_assist",
    )


def _standby_lung_demand(
    growbox_id: str,
    phase: GrowthPhase,
    max_room_rh_pct: float,
    *,
    window_open: bool = False,
) -> LungRoomDemand:
    return LungRoomDemand(
        growbox_id=growbox_id,
        operating_mode=OperatingMode.STANDBY,
        phase=phase,
        priority=PriorityTier.P4_COMFORT_AND_EFFICIENCY,
        window_open=window_open,
        max_room_rh_pct=max_room_rh_pct,
        reason_key="standby",
    )


def _debounced_contact_open(
    zone: ZoneEnvironment | None,
    *,
    now_utc: datetime,
    delay_seconds: float,
) -> tuple[bool, datetime | None]:
    """Return ``(is_sustained_open, wakeup_deadline_utc)`` for a door/window contact."""
    if zone is None or not zone.contact_open:
        return False, None
    if delay_seconds <= 0.0 or zone.contact_open_since_utc is None:
        return True, None
    deadline = zone.contact_open_since_utc + timedelta(seconds=delay_seconds)
    if now_utc >= deadline:
        return True, None
    return False, deadline


def _guarded_binary_command(
    actuator: ActuatorStateSnapshot,
    *,
    desired_on: bool,
    now_utc: datetime,
    min_on_s: float,
    min_off_s: float,
    priority: PriorityTier,
    reason_key: str,
    target_level: float | None = None,
) -> ActuatorCommand:
    """Enforce minimum on-time and off-time cycle guards to protect compressors and relays."""
    final_on = desired_on
    final_reason = reason_key

    if (
        not priority.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
        and actuator.last_changed_at is not None
        and desired_on != actuator.is_on
    ):
        elapsed = max(0.0, (now_utc - actuator.last_changed_at).total_seconds())
        if actuator.is_on and elapsed < min_on_s:
            final_on = True
            final_reason = "min_on_cycle_guard"
        elif not actuator.is_on and elapsed < min_off_s:
            final_on = False
            final_reason = "min_off_cycle_guard"

    return ActuatorCommand(
        actuator_id=actuator.actuator_id,
        role=actuator.role,
        turn_on=final_on,
        level_pct=round(target_level, 1) if (final_on and target_level is not None) else None,
        priority=priority,
        reason_key=final_reason,
    )


_ACTUATOR_POWER_FAULT_POLICIES: Final[
    dict[tuple[ZoneKind, ActuatorRole], tuple[float, float, str, str]]
] = {
    (ZoneKind.GROWBOX, ActuatorRole.EXHAUST_FAN): (
        DEFAULT_FAN_FAULT_MIN_WATTS,
        DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
        "exhaust_fan_failure",
        "exhaust_fan_zero_wattage_while_active",
    ),
    (ZoneKind.GROWBOX, ActuatorRole.CIRCULATION_FAN): (
        DEFAULT_FAN_FAULT_MIN_WATTS,
        DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
        "circulation_fan_failure",
        "circulation_fan_zero_wattage_while_active",
    ),
    (ZoneKind.GROWBOX, ActuatorRole.HEATER): (
        DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
        DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
        "heater_no_power",
        "heater_zero_wattage_while_active",
    ),
    (ZoneKind.GROWBOX, ActuatorRole.COOLER): (
        DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
        DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
        "cooler_no_power",
        "cooler_zero_wattage_while_active",
    ),
    (ZoneKind.LUNG_ROOM, ActuatorRole.ROOM_VENTILATION): (
        DEFAULT_FAN_FAULT_MIN_WATTS,
        DEFAULT_ACTUATOR_POWER_SETTLE_SECONDS,
        "lung_room_actuator_no_power",
        "lung_room_actuator_zero_wattage_while_active",
    ),
    (ZoneKind.LUNG_ROOM, ActuatorRole.DEHUMIDIFIER): (
        DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
        DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
        "lung_room_actuator_no_power",
        "lung_room_actuator_zero_wattage_while_active",
    ),
    (ZoneKind.LUNG_ROOM, ActuatorRole.HUMIDIFIER): (
        DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
        DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
        "lung_room_actuator_no_power",
        "lung_room_actuator_zero_wattage_while_active",
    ),
    (ZoneKind.LUNG_ROOM, ActuatorRole.COOLER): (
        DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
        DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
        "lung_room_actuator_no_power",
        "lung_room_actuator_zero_wattage_while_active",
    ),
    (ZoneKind.LUNG_ROOM, ActuatorRole.HEATER): (
        DEFAULT_THERMOSTAT_APPLIANCE_MIN_WATTS,
        DEFAULT_APPLIANCE_POWER_SETTLE_SECONDS,
        "lung_room_actuator_no_power",
        "lung_room_actuator_zero_wattage_while_active",
    ),
}


def evaluate_actuator_power_faults(
    actuators: Sequence[ActuatorStateSnapshot],
    commands: Sequence[ActuatorCommand],
    now_utc: datetime,
    *,
    zone: ZoneKind = ZoneKind.GROWBOX,
) -> tuple[SafetyEvent, ...]:
    """Check commanded-on actuators for near-zero wattage using role-safe thresholds."""
    cmd_by_id = {cmd.actuator_id: cmd for cmd in commands}
    events: list[SafetyEvent] = []
    for act in actuators:
        policy = _ACTUATOR_POWER_FAULT_POLICIES.get((zone, act.role))
        if policy is None:
            continue
        if not act.is_on or act.power_sensor_shared or act.power_w is None or act.excluded:
            continue
        if act.manual_hold_until is not None and act.manual_hold_until > now_utc:
            continue
        cmd = cmd_by_id.get(act.actuator_id)
        if cmd is None or not cmd.turn_on or (cmd.level_pct is not None and cmd.level_pct <= 0.0):
            continue
        min_watts, settle_seconds, code_base, message_key = policy
        if act.last_changed_at is not None and (
            (now_utc - act.last_changed_at).total_seconds() < settle_seconds
        ):
            continue
        if act.power_w < min_watts:
            events.append(
                SafetyEvent(
                    code=f"{code_base}:{act.actuator_id}",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key=message_key,
                    zone=zone,
                )
            )
    return tuple(events)


def _check_empty_tank_wattage(
    actuators: tuple[ActuatorStateSnapshot, ...],
    now_utc: datetime,
    safety_events: list[SafetyEvent],
) -> frozenset[str]:
    fault_ids: set[str] = set()
    for act in actuators:
        if (
            act.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER)
            and act.is_on
            and not act.power_sensor_shared
            and not act.excluded
            and not (act.manual_hold_until is not None and act.manual_hold_until > now_utc)
            and act.power_w is not None
            and act.power_w < DEFAULT_EMPTY_TANK_MIN_WATTS
            and (
                act.last_changed_at is None
                or (now_utc - act.last_changed_at).total_seconds() >= 60.0
            )
        ):
            fault_ids.add(act.actuator_id)
            safety_events.append(
                SafetyEvent(
                    code=f"{act.role.value}_tank_empty_or_idle",
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    message_key="appliance_low_wattage_check_tank",
                )
            )
    return frozenset(fault_ids)


def _evaluate_curing_containers(
    containers: tuple[CuringContainerSnapshot, ...],
    safety_events: list[SafetyEvent],
) -> tuple[str, ...]:
    burp: list[str] = []
    for jar in containers:
        if jar.humidity_pct is not None and jar.humidity_pct >= jar.burp_alert_rh_pct:
            burp.append(jar.container_id)
            safety_events.append(
                SafetyEvent(
                    code=f"curing_burp_needed:{jar.container_id}",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="curing_jar_humidity_high_burp_needed",
                )
            )
    return tuple(burp)


def _resolve_headline_status(
    *,
    snapshot: TickSnapshot,
    light_thermal_shutoff: bool,
    leak_detected: bool,
    empty_tank_detected: bool,
    manual_inspection_active: bool,
    lung_window_open: bool,
    in_pre_dark_purge: bool,
    want_cooler: bool,
    need_cooling: bool,
    can_vent_cool: bool,
    want_heater: bool,
    need_heating: bool,
    want_dehum: bool,
    need_drying: bool,
    can_vent_dry: bool,
    mold_risk: bool,
    want_hum: bool,
    need_humidifying: bool,
) -> tuple[ControllerStatus, str, PriorityTier]:
    if leak_detected:
        return (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            "water_leak_detected",
            PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        )
    if light_thermal_shutoff:
        return (
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
            "critical_over_temperature",
            PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
        )
    if any(
        a.manual_hold_until is not None and a.manual_hold_until > snapshot.now_utc
        for a in snapshot.actuators
    ):
        return (
            ControllerStatus.MANUAL_OVERRIDE,
            "manual_actuator_hold_active",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        )
    if empty_tank_detected:
        return (
            ControllerStatus.FAULT_EMPTY_TANK,
            "appliance_tank_likely_empty",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        )
    if mold_risk:
        return (
            ControllerStatus.DEHUMIDIFYING,
            "mold_ceiling_guard",
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
        )
    if manual_inspection_active:
        return (
            ControllerStatus.INSPECTION_LIGHT,
            "inspection_light_active",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        )
    if want_dehum:
        return (
            ControllerStatus.DEHUMIDIFYING,
            "vpd_dehumidifying",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if want_cooler:
        return (
            ControllerStatus.COOLING_ACTIVE,
            "active_cooling_engaged",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if need_cooling and can_vent_cool:
        return (
            ControllerStatus.COOLING_PASSIVE,
            "passive_exhaust_cooling",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if want_heater:
        return (
            ControllerStatus.HEATING,
            "active_heating_engaged",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if want_hum:
        return (
            ControllerStatus.HUMIDIFYING,
            "vpd_humidifying",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if need_drying and can_vent_dry:
        return (
            ControllerStatus.DEHUMIDIFYING,
            "passive_exhaust_dehumidifying",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if in_pre_dark_purge:
        return (
            ControllerStatus.PRE_DARK_PURGE,
            "pre_lights_off_moisture_purge",
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        )
    if lung_window_open:
        return (
            ControllerStatus.PAUSED_WINDOW_OPEN,
            "lung_room_window_open",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if need_drying:
        return (
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_humid",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if need_cooling:
        return (
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_warm",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if need_heating:
        return (
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_cold",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if need_humidifying:
        return (
            ControllerStatus.OUT_OF_RANGE,
            "out_of_range_too_dry",
            PriorityTier.P3_AGRONOMIC_TARGET,
        )
    return (
        ControllerStatus.OPTIMAL,
        "vpd_and_climate_in_target_band",
        PriorityTier.P3_AGRONOMIC_TARGET,
    )


def _zone_metrics(
    snapshot: TickSnapshot,
    *,
    is_lights_on: bool,
    minutes_into_period: float,
) -> PsychrometricMetrics | None:
    if snapshot.growbox.temperature_c is None or snapshot.growbox.relative_humidity_pct is None:
        return None
    leaf_t = (
        snapshot.growbox.leaf_temperature_c
        if snapshot.growbox.leaf_temperature_c is not None
        else effective_leaf_temperature_c(
            snapshot.growbox.temperature_c,
            is_lights_on=is_lights_on,
            minutes_since_light_transition=minutes_into_period,
        )
    )
    return compute_psychrometrics(
        snapshot.growbox.temperature_c,
        snapshot.growbox.relative_humidity_pct,
        leaf_temp_c=leaf_t,
        min_dew_point_spread_c=snapshot.targets.min_dew_point_spread_c,
    )


def _compute_stability_breakdown(
    snapshot: TickSnapshot,
    *,
    photo_is_day: bool,
    grow_metrics: PsychrometricMetrics | None,
) -> StabilityBreakdown:
    """Decompose the current tick's climate optimality into temperature, VPD/RH, and mold terms."""
    if grow_metrics is None:
        return StabilityBreakdown(
            instant_score=None,
            temp_penalty=0.0,
            vpd_penalty=0.0,
            mold_penalty=0.0,
            limiting_factor="sensor_unavailable",
        )

    temp_band = snapshot.targets.day_temp_c if photo_is_day else snapshot.targets.night_temp_c
    temp_penalty = abs(temp_band.signed_error(grow_metrics.air_temp_c)) * 18.0
    if snapshot.targets.target_leaf_vpd_kpa is not None:
        vpd_dev = abs(snapshot.targets.target_leaf_vpd_kpa.signed_error(grow_metrics.leaf_vpd_kpa))
        vpd_penalty = vpd_dev * 120.0
    else:
        rh_dev = abs(
            snapshot.targets.target_rh_pct.signed_error(grow_metrics.relative_humidity_pct)
        )
        vpd_penalty = rh_dev * 4.0

    rh_excess = max(0.0, grow_metrics.relative_humidity_pct - snapshot.targets.effective_max_rh_pct)
    mold_penalty = rh_excess * 5.0 + (35.0 if grow_metrics.condensation_risk else 0.0)

    penalties = sorted((temp_penalty, vpd_penalty, mold_penalty), reverse=True)
    combined_penalty = penalties[0] + 0.35 * penalties[1] + 0.25 * penalties[2]
    instant_score = round(max(0.0, 100.0 - combined_penalty), 2)

    if combined_penalty == 0.0:
        limiting_factor = "optimal"
    elif mold_penalty >= temp_penalty and mold_penalty >= vpd_penalty:
        limiting_factor = "mold_risk" if grow_metrics.condensation_risk else "humidity_ceiling"
    elif vpd_penalty >= temp_penalty:
        limiting_factor = "vpd" if snapshot.targets.target_leaf_vpd_kpa is not None else "humidity"
    else:
        limiting_factor = "temperature"

    return StabilityBreakdown(
        instant_score=instant_score,
        temp_penalty=round(temp_penalty, 2),
        vpd_penalty=round(vpd_penalty, 2),
        mold_penalty=round(mold_penalty, 2),
        limiting_factor=limiting_factor,
    )


def _update_counters(
    snapshot: TickSnapshot,
    *,
    dt_seconds: float,
    crossed_lights_on: bool,
    elapsed_since_lights_on_s: float,
    elapsed_into_dark_s: float | None,
    prev_light_level_pct: float | None,
    is_lights_on: bool,
    photo_is_day: bool,
    light_level_pct: float,
    grow_metrics: PsychrometricMetrics | None,
    exhaust_on: bool,
    new_pi_integral: float,
    active_moisture_intervention: bool,
    tending_active: bool,
    last_door_open: datetime | None,
    ppfd_target_dim_pct: float | None,
    thermal_shutoff_latched: bool,
    unmet_flags: tuple[bool, bool, bool, bool] = (False, False, False, False),
) -> tuple[PersistentCounters, StabilityBreakdown]:
    prev = snapshot.counters
    dt_hours = dt_seconds / _SECONDS_PER_HOUR

    # Reset daily DLI at lights-on transition when crossing into a new photoperiod day,
    # and clip the integrated interval to the portion of the tick inside the lit window.
    base_dli = (
        0.0
        if (
            crossed_lights_on or snapshot.targets.lock_light_off or snapshot.targets.hours_on <= 0.0
        )
        else prev.accumulated_dli_mol_m2_d
    )
    if is_lights_on:
        dli_dt_seconds = (
            min(dt_seconds, elapsed_since_lights_on_s) if crossed_lights_on else dt_seconds
        )
        dli_is_lit = True
        dli_level_pct = light_level_pct
    elif (
        not crossed_lights_on
        and elapsed_into_dark_s is not None
        and 0.0 < elapsed_into_dark_s < dt_seconds
    ):
        dli_dt_seconds = dt_seconds - elapsed_into_dark_s
        dli_is_lit = True
        dli_level_pct = (
            prev_light_level_pct
            if prev_light_level_pct is not None
            else snapshot.targets.default_light_intensity_pct
        )
    else:
        dli_dt_seconds = dt_seconds
        dli_is_lit = False
        dli_level_pct = light_level_pct

    dli = integrate_dli_step(
        base_dli,
        dt_seconds=dli_dt_seconds,
        is_lights_on=dli_is_lit,
        measured_ppfd_umol=snapshot.growbox.ppfd_umol,
        nominal_ppfd_umol=snapshot.config.nominal_ppfd_umol,
        dim_level_pct=dli_level_pct,
    )

    akf_wear = prev.carbon_filter_wear_hours
    if snapshot.config.carbon_filter_installed and exhaust_on and dt_hours > 0.0:
        rh = grow_metrics.relative_humidity_pct if grow_metrics is not None else 55.0
        akf_wear = round(akf_wear + dt_hours * carbon_filter_wear_multiplier(rh), 4)

    seen_power_sensors: set[str] = set()
    total_watts = 0.0
    for act in snapshot.actuators:
        if act.power_w is None:
            continue
        if act.power_sensor_id is not None:
            if act.power_sensor_id in seen_power_sensors:
                continue
            seen_power_sensors.add(act.power_sensor_id)
        total_watts += max(0.0, act.power_w)
    delta_kwh = (total_watts * dt_hours) / 1000.0
    energy_kwh = round(prev.energy_kwh_current_run + delta_kwh, 5)
    lifetime_kwh = round(prev.lifetime_energy_kwh + delta_kwh, 5)

    # Connoisseur 60/60 drying steady-state equilibrium tracker (preserve across sensor blips)
    eq_hours = prev.drying_equilibrium_hours
    if snapshot.targets.phase is GrowthPhase.DRYING:
        if grow_metrics is not None:
            in_jar_window = (
                DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT
                <= grow_metrics.relative_humidity_pct
                <= DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT
            )
            if in_jar_window and not active_moisture_intervention:
                eq_hours = round(eq_hours + dt_hours, 4)
            elif active_moisture_intervention or grow_metrics.relative_humidity_pct > (
                DEFAULT_DRYING_EQUILIBRIUM_MAX_RH_PCT + 2.0
            ):
                eq_hours = 0.0
    else:
        eq_hours = 0.0

    # Exponential moving stability score (0..100%) + cumulative time-weighted run stability
    breakdown = _compute_stability_breakdown(
        snapshot,
        photo_is_day=photo_is_day,
        grow_metrics=grow_metrics,
    )
    if breakdown.instant_score is None:
        stability = prev.stability_score_ema
    else:
        stability = round(prev.stability_score_ema * 0.9 + breakdown.instant_score * 0.1, 2)

    run_stab_sum = prev.run_stability_sum_hours
    run_stab_hours = prev.run_stability_hours
    unmet = prev.unmet_demand
    if not tending_active and dt_hours > 0.0 and breakdown.instant_score is not None:
        run_stab_sum = round(run_stab_sum + breakdown.instant_score * dt_hours, 4)
        run_stab_hours = round(run_stab_hours + dt_hours, 4)
        if snapshot.targets.phase is not GrowthPhase.CURING:
            u_dehum, u_hum, u_heat, u_cool = unmet_flags
            unmet = UnmetDemandCounters(
                observed_hours=round(unmet.observed_hours + dt_hours, 4),
                unmet_dehumidify_hours=round(
                    unmet.unmet_dehumidify_hours + (dt_hours if u_dehum else 0.0), 4
                ),
                unmet_humidify_hours=round(
                    unmet.unmet_humidify_hours + (dt_hours if u_hum else 0.0), 4
                ),
                unmet_heating_hours=round(
                    unmet.unmet_heating_hours + (dt_hours if u_heat else 0.0), 4
                ),
                unmet_cooling_hours=round(
                    unmet.unmet_cooling_hours + (dt_hours if u_cool else 0.0), 4
                ),
            )

    return (
        replace(
            prev,
            accumulated_dli_mol_m2_d=dli,
            carbon_filter_wear_hours=akf_wear,
            energy_kwh_current_run=energy_kwh,
            lifetime_energy_kwh=lifetime_kwh,
            pi_integral_error=new_pi_integral,
            drying_equilibrium_hours=eq_hours,
            last_door_open_utc=last_door_open,
            last_tick_utc=snapshot.now_utc,
            stability_score_ema=stability,
            run_stability_sum_hours=run_stab_sum,
            run_stability_hours=run_stab_hours,
            ppfd_target_dim_pct=ppfd_target_dim_pct,
            thermal_shutoff_latched=thermal_shutoff_latched,
            unmet_demand=unmet,
        ),
        breakdown,
    )


def _compute_raw_dt_seconds(now_utc: datetime, last_tick_utc: datetime | None) -> float:
    if last_tick_utc is None:
        return 0.0
    return max(0.0, (now_utc - last_tick_utc).total_seconds())


def _by_role(
    actuators: tuple[ActuatorStateSnapshot, ...],
    role: ActuatorRole,
) -> tuple[ActuatorStateSnapshot, ...]:
    return tuple(a for a in actuators if a.role is role)


def _format_advisor_summary(
    status: ControllerStatus,
    reason_key: str,
    commands: tuple[ActuatorCommand, ...],
) -> str:
    parts = [f"{status.value} ({reason_key})"]
    for cmd in commands:
        state_txt = (
            f"{cmd.level_pct:.0f}%"
            if (cmd.turn_on and cmd.level_pct is not None)
            else ("on" if cmd.turn_on else "off")
        )
        parts.append(f"{cmd.role.value}={state_txt}")
    return " · ".join(parts)


@dataclass(frozen=True, slots=True)
class LungRoomAssistContext:
    """Pure-engine snapshot of shared Lung-Room capabilities and runtime availability."""

    targets: SharedLungRoomTargets
    arbitration: LungRoomArbitrationResult
    paused_actuator_ids: frozenset[str] = frozenset()
    unavailable_actuator_ids: frozenset[str] = frozenset()


def reconcile_lung_room_assist(
    result: TickResult,
    *,
    snapshot: TickSnapshot,
    assist: LungRoomAssistContext,
) -> TickResult:
    """Reconcile growbox headline status & unmet demand against live Lung-Room arbitration.

    Pure, clock-free engine step executed after domain-level Lung-Room arbitration so that
    a growbox assisted by its linked Lung Room reports honest active status (e.g.
    ``HEATING`` / ``lung_room_heating_assist``) instead of ``OUT_OF_RANGE`` ("no active
    heater") and does not falsely accumulate ``unmet_demand`` hours.
    """
    if (
        snapshot.operating_mode is OperatingMode.STANDBY
        or snapshot.targets.phase is GrowthPhase.CURING
    ):
        return result

    arb = assist.arbitration
    blocked_ids = assist.paused_actuator_ids | assist.unavailable_actuator_ids
    active_roles: set[ActuatorRole] = set()
    if not arb.all_standby and not arb.window_open_paused:
        for cmd in arb.commands:
            if cmd.turn_on and cmd.actuator_id not in blocked_ids:
                active_roles.add(cmd.role)

    heat_assisted = ActuatorRole.HEATER in active_roles
    cool_assisted = ActuatorRole.COOLER in active_roles
    hum_assisted = ActuatorRole.HUMIDIFIER in active_roles
    dehum_assisted = ActuatorRole.DEHUMIDIFIER in active_roles

    # Roll back this tick's unmet-demand increment for any axis actively assisted by the Lung Room
    prev_unmet = snapshot.counters.unmet_demand
    cur_unmet = result.counters.unmet_demand
    new_unmet = UnmetDemandCounters(
        observed_hours=cur_unmet.observed_hours,
        unmet_dehumidify_hours=(
            prev_unmet.unmet_dehumidify_hours
            if dehum_assisted
            else cur_unmet.unmet_dehumidify_hours
        ),
        unmet_humidify_hours=(
            prev_unmet.unmet_humidify_hours if hum_assisted else cur_unmet.unmet_humidify_hours
        ),
        unmet_heating_hours=(
            prev_unmet.unmet_heating_hours if heat_assisted else cur_unmet.unmet_heating_hours
        ),
        unmet_cooling_hours=(
            prev_unmet.unmet_cooling_hours if cool_assisted else cur_unmet.unmet_cooling_hours
        ),
    )
    new_counters = (
        replace(result.counters, unmet_demand=new_unmet)
        if new_unmet != cur_unmet
        else result.counters
    )

    new_status = result.status
    new_reason = result.reason_key

    axis_map: dict[str, tuple[str | None, ControllerStatus, str, bool]] = {
        "out_of_range_too_cold": (
            assist.targets.heater_id,
            ControllerStatus.HEATING,
            "lung_room_heating_assist",
            heat_assisted,
        ),
        "out_of_range_too_warm": (
            assist.targets.cooler_id,
            ControllerStatus.COOLING_ACTIVE,
            "lung_room_cooling_assist",
            cool_assisted,
        ),
        "out_of_range_too_dry": (
            assist.targets.humidifier_id,
            ControllerStatus.HUMIDIFYING,
            "lung_room_humidifying_assist",
            hum_assisted,
        ),
        "out_of_range_too_humid": (
            assist.targets.dehumidifier_id,
            ControllerStatus.DEHUMIDIFYING,
            "lung_room_dehumidifying_assist",
            dehum_assisted,
        ),
    }

    if result.status is ControllerStatus.OUT_OF_RANGE and result.reason_key in axis_map:
        target_id, assist_status, assist_reason, is_assisted = axis_map[result.reason_key]
        if is_assisted:
            new_status = assist_status
            new_reason = assist_reason
        elif target_id is not None:
            new_reason = _resolve_lung_room_unassisted_reason(
                original_reason=result.reason_key,
                target_id=target_id,
                result=result,
                snapshot=snapshot,
                assist=assist,
            )

    if (
        new_status is result.status
        and new_reason == result.reason_key
        and new_counters == result.counters
    ):
        return result
    return replace(
        result,
        status=new_status,
        reason_key=new_reason,
        counters=new_counters,
    )


def _resolve_lung_room_unassisted_reason(
    *,
    original_reason: str,
    target_id: str,
    result: TickResult,
    snapshot: TickSnapshot,
    assist: LungRoomAssistContext,
) -> str:
    """Explain why a configured Lung-Room actuator is currently unable to assist the tent."""
    if target_id in assist.paused_actuator_ids:
        return "out_of_range_lung_room_actuator_paused"
    if target_id in assist.unavailable_actuator_ids:
        return "out_of_range_lung_room_actuator_unavailable"
    arb = assist.arbitration
    if arb.status is LungRoomStatus.MOLD_GUARD or (
        original_reason == "out_of_range_too_dry" and arb.status is LungRoomStatus.DEHUMIDIFYING
    ):
        return "out_of_range_lung_room_mold_guard"
    if any(
        c.actuator_id == target_id and c.reason_key == "arbiter_quiet_hours_paused"
        for c in arb.commands
    ):
        return "out_of_range_lung_room_quiet_hours"
    lm = result.lung_room_metrics
    cfg = snapshot.config
    if lm is not None:
        if (
            original_reason == "out_of_range_too_cold" and lm.air_temp_c >= cfg.lung_room_max_temp_c
        ) or (
            original_reason == "out_of_range_too_warm" and lm.air_temp_c <= cfg.lung_room_min_temp_c
        ):
            return "out_of_range_lung_room_temp_limit"
        if (
            original_reason == "out_of_range_too_dry"
            and lm.relative_humidity_pct >= cfg.lung_room_max_rh_pct
        ):
            return "out_of_range_lung_room_humidity_limit"
    return original_reason
