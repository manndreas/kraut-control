"""Pure 5-tier priority climate, photoperiod, tending, drying, and curing controller."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta

from ..const import (
    DEFAULT_DRYING_EQUILIBRIUM_HOURS,
    DEFAULT_MIN_DEW_POINT_SPREAD_C,
    DEFAULT_TICK_INTERVAL_SECONDS,
)
from .action_hints import compute_action_hints
from .climate_plan import (
    ClimatePlanResult,
    append_light_power_and_dark_guards,
    compute_climate_and_fan_plan,
)
from .lung_demand import (
    LungRoomAssistContext,
    reconcile_lung_room_assist,
    standby_lung_demand,
)
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    GrowthPhase,
    OperatingMode,
    PriorityTier,
    SafetyEvent,
    TickResult,
    TickSnapshot,
    ZoneKind,
)
from .photoperiod import (
    LightScheduleParams,
    advance_lights_on_shift,
    evaluate_effective_photoperiod,
    evaluate_light_schedule,
    time_to_minutes,
)
from .psychrometrics import compute_psychrometrics
from .tick_status import (
    CounterUpdateInput,
    TickContext,
    by_role,
    check_empty_tank_wattage,
    compute_raw_dt_seconds,
    debounced_contact_open,
    evaluate_actuator_power_faults,
    evaluate_curing_containers,
    format_advisor_summary,
    update_counters,
    zone_metrics,
)

__all__ = [
    "LungRoomAssistContext",
    "evaluate_actuator_power_faults",
    "evaluate_tick",
    "reconcile_lung_room_assist",
]


def _observed_light_level_pct(
    light_actuators: tuple[ActuatorStateSnapshot, ...],
) -> float | None:
    """Return the highest reported dim level among currently ON grow lights, preserving 0.0%."""
    lit_levels = [100.0 if a.level_pct is None else a.level_pct for a in light_actuators if a.is_on]
    return max(lit_levels) if lit_levels else None


def _build_tick_context(snapshot: TickSnapshot, *, growbox_id: str) -> TickContext:
    """Derive all immutable per-tick signals, photoperiod timings, and safety events."""
    cfg = snapshot.config
    targets = snapshot.targets
    now = snapshot.now_utc

    raw_dt_seconds = compute_raw_dt_seconds(now, snapshot.counters.last_tick_utc)
    # Cap integration dt at 10 min so long restarts do not spike counters; keep raw_dt for
    # detecting photoperiod boundary crossings across outages.
    dt_seconds = min(600.0, raw_dt_seconds)
    next_wakeup = now + timedelta(seconds=DEFAULT_TICK_INTERVAL_SECONDS)

    updated_shift, completed_lights_on_time = advance_lights_on_shift(
        snapshot.counters.lights_on_shift,
        now_utc=now,
        local_dt=snapshot.local_dt,
        hours_on=targets.hours_on,
        lock_light_off=targets.lock_light_off,
        pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
    )
    base_lights_on = completed_lights_on_time or cfg.lights_on_time
    photo_win, next_light_transition_utc, effective_lights_on_time, effective_hours_on = (
        evaluate_effective_photoperiod(
            local_time=snapshot.local_time,
            base_lights_on_time=base_lights_on,
            shift=updated_shift,
            hours_on=targets.hours_on,
            lock_light_off=targets.lock_light_off,
            pre_dark_purge_minutes=cfg.pre_dark_purge_minutes,
            local_dt=snapshot.local_dt,
            now_utc=now,
        )
    )
    if (
        updated_shift is not None
        and updated_shift.next_step_at_utc is not None
        and now < updated_shift.next_step_at_utc < next_wakeup
    ):
        next_wakeup = updated_shift.next_step_at_utc

    # Prefer DST-aware minutes_into_period when a split day/night schedule has local_dt;
    # fall back to wall-clock modulo for 0h/24h/locked schedules.
    if (
        not targets.lock_light_off
        and 0.0 < effective_hours_on < 24.0
        and snapshot.local_dt is not None
    ):
        elapsed_since_lights_on_s = (
            photo_win.minutes_into_period * 60.0
            if photo_win.is_lights_on
            else (effective_hours_on * 60.0 + photo_win.minutes_into_period) * 60.0
        )
    else:
        elapsed_since_lights_on_s = (
            (time_to_minutes(snapshot.local_time) - time_to_minutes(effective_lights_on_time))
            % 1440.0
        ) * 60.0
    crossed_lights_on = raw_dt_seconds > 0.0 and elapsed_since_lights_on_s < raw_dt_seconds
    elapsed_into_dark_s = (
        photo_win.minutes_into_period * 60.0
        if (
            not photo_win.is_lights_on
            and not targets.lock_light_off
            and 0.0 < effective_hours_on < 24.0
        )
        else None
    )

    grow_metrics = zone_metrics(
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
    burp_ids = evaluate_curing_containers(snapshot.curing_containers, safety_events)

    debounced_lung_window_open, lung_win_wakeup = debounced_contact_open(
        snapshot.lung_room,
        now_utc=now,
        delay_seconds=cfg.window_open_delay_seconds,
    )
    debounced_tent_door_open, tent_door_wakeup = debounced_contact_open(
        snapshot.growbox,
        now_utc=now,
        delay_seconds=cfg.tent_door_open_delay_seconds if cfg.auto_tending_enabled else 0.0,
    )
    for pending_wakeup in (lung_win_wakeup, tent_door_wakeup):
        if pending_wakeup is not None and pending_wakeup < next_wakeup:
            next_wakeup = pending_wakeup

    last_door_open = snapshot.counters.last_door_open_utc
    if debounced_tent_door_open:
        last_door_open = now

    manual_maint_active = (
        snapshot.maintenance_pause_until is not None and snapshot.maintenance_pause_until > now
    )
    # Restrict auto-tending to lights-on; dark openings still require explicit maintenance pause.
    auto_tending_active = (
        cfg.auto_tending_enabled
        and photo_win.is_lights_on
        and (
            debounced_tent_door_open
            or (
                last_door_open is not None
                and 0.0 <= (now - last_door_open).total_seconds() <= cfg.auto_tending_linger_seconds
            )
        )
    )
    tending_active = manual_maint_active or auto_tending_active

    # Photoperiod flowering dark periods must never be interrupted by inspection light.
    inspection_dark_blocked = targets.dark_period_light_leak_guard and not photo_win.is_lights_on
    inspection_dark_cancelled = (
        snapshot.inspection_light_until is not None
        and snapshot.inspection_light_until > now
        and inspection_dark_blocked
    )
    manual_inspection_active = (
        snapshot.inspection_light_until is not None
        and snapshot.inspection_light_until > now
        and not inspection_dark_blocked
    )
    inspection_just_expired = (
        snapshot.inspection_light_until is not None and snapshot.inspection_light_until <= now
    )
    if manual_inspection_active:
        if (
            snapshot.inspection_light_until is not None
            and snapshot.inspection_light_until < next_wakeup
        ):
            next_wakeup = snapshot.inspection_light_until
        # Wake at the lights-off boundary so inspection light is cut before dark starts.
        if (
            targets.dark_period_light_leak_guard
            and next_light_transition_utc is not None
            and now < next_light_transition_utc < next_wakeup
        ):
            next_wakeup = next_light_transition_utc
    inspection_active = manual_inspection_active or (
        tending_active and photo_win.is_lights_on and cfg.inspection_dim_enabled
    )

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

    light_actuators = by_role(snapshot.actuators, ActuatorRole.GROW_LIGHT)
    current_light_pct = _observed_light_level_pct(light_actuators)
    # P1/P0 thermal protection uses the canopy-first thermal channel (fallback upper -> lower).
    thermal_temp_c = (
        snapshot.growbox.thermal_temperature_c
        if snapshot.growbox.thermal_temperature_c is not None
        else snapshot.growbox.temperature_c
    )

    light_decision = evaluate_light_schedule(
        photo_win,
        LightScheduleParams(
            hours_on=effective_hours_on,
            lock_light_off=targets.lock_light_off,
            canopy_temp_c=thermal_temp_c,
            min_dim_percent=cfg.min_dim_percent,
            max_dim_percent=cfg.max_light_intensity_pct,
            intensity_mode=cfg.light_intensity_mode,
            phase_default_pct=targets.default_light_intensity_pct,
            measured_ppfd_umol=snapshot.growbox.ppfd_umol,
            target_ppfd_band=targets.target_ppfd_umol,
            current_light_pct=current_light_pct,
            ppfd_target_dim_pct=snapshot.counters.ppfd_target_dim_pct,
            # Freeze closed-loop PPFD on door contact or active P3 heat-limited light dimming (CG-15).
            freeze_ppfd_loop=(
                tending_active
                or snapshot.growbox.contact_open
                or (
                    cfg.heat_limited_light_max_cut_pct > 0.0
                    and snapshot.counters.heat_limited_light_cut_pct > 0.0
                )
            ),
            sunrise_ramp_minutes=cfg.sunrise_ramp_minutes,
            sunset_ramp_minutes=cfg.sunset_ramp_minutes,
            thermal_dim_start_c=cfg.thermal_dim_start_c,
            thermal_critical_shutoff_c=cfg.thermal_critical_shutoff_c,
            thermal_shutoff_latched=snapshot.counters.thermal_shutoff_latched,
            thermal_shutoff_recovery_hysteresis_c=cfg.thermal_shutoff_recovery_hysteresis_c,
            missing_temp_light_cap_pct=cfg.missing_temp_light_cap_pct,
            inspection_dim_pct=(cfg.inspection_light_dim_pct if inspection_active else None),
            dark_period_light_leak_guard=targets.dark_period_light_leak_guard,
        ),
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
    elif (
        light_decision.missing_temp_derating_active
        and snapshot.operating_mode is not OperatingMode.STANDBY
        and targets.phase is not GrowthPhase.CURING
    ):
        safety_events.append(
            SafetyEvent(
                code="canopy_temp_sensor_missing",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="canopy_temp_sensor_missing_derating",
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
        append_light_power_and_dark_guards(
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

    empty_tank_actuator_ids = (
        check_empty_tank_wattage(snapshot.actuators, now, safety_events)
        if snapshot.operating_mode is not OperatingMode.STANDBY
        and targets.phase is not GrowthPhase.CURING
        else frozenset()
    )
    return TickContext(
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
        tending_active=tending_active,
        manual_maint_active=manual_maint_active,
        manual_inspection_active=manual_inspection_active,
        inspection_just_expired=inspection_just_expired,
        inspection_dark_cancelled=inspection_dark_cancelled,
        leak_detected=leak_detected,
        empty_tank_detected=bool(empty_tank_actuator_ids),
        empty_tank_actuator_ids=empty_tank_actuator_ids,
        burp_ids=burp_ids,
        next_wakeup=next_wakeup,
        next_light_transition_utc=next_light_transition_utc,
        safety_events=tuple(safety_events),
        updated_lights_on_shift=updated_shift,
        completed_lights_on_time=completed_lights_on_time,
    )


def _evaluate_standby_tick(ctx: TickContext) -> TickResult:
    """Evaluate a Standby or Curing tick (telemetry, P0 leak lockouts, and inspection light)."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    cfg = snapshot.config
    standby_cmd_list: list[ActuatorCommand] = []
    if ctx.leak_detected:
        standby_cmd_list.extend(
            ActuatorCommand(
                actuator_id=valve.actuator_id,
                role=ActuatorRole.IRRIGATION_VALVE,
                turn_on=False,
                level_pct=0.0,
                priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                reason_key="emergency_leak_lockout",
            )
            for valve in by_role(snapshot.actuators, ActuatorRole.IRRIGATION_VALVE)
        )
    standby_insp_allowed = ctx.manual_inspection_active and not ctx.leak_detected
    standby_insp_leak_cancel = ctx.manual_inspection_active and ctx.leak_detected
    if ctx.light_actuators and (
        standby_insp_allowed
        or standby_insp_leak_cancel
        or ctx.inspection_just_expired
        or ctx.inspection_dark_cancelled
    ):
        standby_cmd_list.extend(
            ActuatorCommand(
                actuator_id=light.actuator_id,
                role=ActuatorRole.GROW_LIGHT,
                turn_on=ctx.light_decision.turn_on if standby_insp_allowed else False,
                level_pct=ctx.light_decision.level_pct if standby_insp_allowed else 0.0,
                priority=(
                    ctx.light_decision.priority
                    if standby_insp_allowed
                    else PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
                    if standby_insp_leak_cancel
                    else PriorityTier.P1_CROP_AND_MOLD_GUARD
                    if ctx.inspection_dark_cancelled
                    else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
                ),
                reason_key=(
                    ctx.light_decision.reason_key
                    if standby_insp_allowed
                    else "emergency_leak_lockout"
                    if standby_insp_leak_cancel
                    else "dark_period_light_leak_guard"
                    if ctx.inspection_dark_cancelled
                    else "inspection_light_expired"
                ),
            )
            for light in ctx.light_actuators
        )

    standby_insp_on = (
        standby_insp_allowed and bool(ctx.light_actuators) and ctx.light_decision.turn_on
    )
    standby_live_light_on = (
        standby_insp_on
        or any(a.is_on for a in ctx.light_actuators)
        or (
            ctx.photo_win.is_lights_on
            and snapshot.growbox.ppfd_umol is not None
            and snapshot.growbox.ppfd_umol > 0.0
        )
    )
    standby_light_pct = (
        ctx.light_decision.level_pct
        if standby_insp_on
        else (0.0 if ctx.current_light_pct is None else ctx.current_light_pct)
    )
    standby_exhaust_on = any(a.is_on for a in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN))
    # Even in Standby, a physically running humidifier/dehumidifier invalidates passive equilibrium.
    standby_moisture_on = any(
        a.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER) and a.is_on
        for a in snapshot.actuators
    )
    updated_counters, stability_breakdown = update_counters(
        snapshot,
        CounterUpdateInput(
            dt_seconds=ctx.dt_seconds,
            crossed_lights_on=ctx.crossed_lights_on,
            elapsed_since_lights_on_s=ctx.elapsed_since_lights_on_s,
            elapsed_into_dark_s=ctx.elapsed_into_dark_s,
            prev_light_level_pct=ctx.current_light_pct,
            is_lights_on=standby_live_light_on,
            photo_is_day=ctx.photo_win.is_lights_on,
            light_level_pct=standby_light_pct,
            grow_metrics=ctx.grow_metrics,
            exhaust_on=standby_exhaust_on,
            new_pi_integral=0.0,
            new_exhaust_saturated_seconds=0.0,
            new_room_to_tent_gain=snapshot.counters.room_to_tent_gain,
            minutes_into_period=ctx.photo_win.minutes_into_period,
            active_moisture_intervention=standby_moisture_on,
            # Suppress run-stability and unmet-demand accumulation while actuators are released.
            tending_active=True,
            last_door_open=ctx.last_door_open,
            ppfd_target_dim_pct=snapshot.counters.ppfd_target_dim_pct,
            thermal_shutoff_latched=ctx.light_decision.thermal_shutoff_active,
        ),
    )
    updated_counters = replace(
        updated_counters,
        lights_on_shift=ctx.updated_lights_on_shift,
    )
    standby_drying_eq = (
        targets.phase is GrowthPhase.DRYING
        and updated_counters.drying_equilibrium_hours >= DEFAULT_DRYING_EQUILIBRIUM_HOURS
    )
    thermal_insp_cutoff = ctx.manual_inspection_active and ctx.light_decision.thermal_shutoff_active
    standby_status = (
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT
        if ctx.leak_detected
        else ControllerStatus.EMERGENCY_THERMAL_CUTOFF
        if thermal_insp_cutoff
        else ControllerStatus.INSPECTION_LIGHT
        if standby_insp_on
        else ControllerStatus.STANDBY
    )
    standby_reason = (
        "water_leak_detected"
        if ctx.leak_detected
        else "critical_over_temperature"
        if thermal_insp_cutoff
        else "inspection_light_active"
        if standby_insp_on
        else "standby_monitoring"
    )
    standby_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (ctx.leak_detected or thermal_insp_cutoff)
        else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
        if standby_insp_on
        else PriorityTier.P4_COMFORT_AND_EFFICIENCY
    )
    standby_result = TickResult(
        status=standby_status,
        reason_key=standby_reason,
        active_priority=standby_prio,
        commands=tuple(standby_cmd_list),
        safety_events=tuple(ctx.safety_events),
        next_wakeup_utc=ctx.next_wakeup,
        counters=updated_counters,
        growbox_metrics=ctx.grow_metrics,
        lung_room_metrics=ctx.lung_metrics,
        lung_room_demand=standby_lung_demand(
            ctx.growbox_id,
            targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=ctx.debounced_lung_window_open,
        ),
        is_lights_on=standby_insp_on or ctx.photo_win.is_lights_on,
        next_light_transition_utc=ctx.next_light_transition_utc,
        planned_commands=tuple(standby_cmd_list),
        drying_equilibrium_reached=standby_drying_eq,
        active_moisture_intervention=standby_moisture_on,
        curing_burp_container_ids=ctx.burp_ids,
        stability_breakdown=stability_breakdown,
        completed_lights_on_time=ctx.completed_lights_on_time,
    )
    hints, hinted_counters = compute_action_hints(snapshot, standby_result)
    return replace(standby_result, action_hints=hints, counters=hinted_counters)


def _resolve_observed_operating_state(
    ctx: TickContext,
    plan: ClimatePlanResult,
) -> tuple[bool, float, bool, bool]:
    """Return actual actuator state in Advisor mode (no dispatch) or planned state in Autopilot."""
    snapshot = ctx.snapshot
    if snapshot.operating_mode is OperatingMode.ADVISOR:
        observed_light_on = (
            any(a.is_on for a in ctx.light_actuators)
            if ctx.light_actuators
            else ctx.light_decision.turn_on
        )
        observed_light_level = (
            (0.0 if ctx.current_light_pct is None else ctx.current_light_pct)
            if ctx.light_actuators
            else ctx.light_decision.level_pct
        )
        observed_exhaust_on = any(
            a.is_on for a in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
        )
        # Advisor never dispatches commands, so rely on actual humidifier/dehumidifier state.
        observed_moisture_on = any(
            a.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER) and a.is_on
            for a in snapshot.actuators
        )
        return observed_light_on, observed_light_level, observed_exhaust_on, observed_moisture_on

    observed_exhaust_on = any(
        c.role is ActuatorRole.EXHAUST_FAN and c.turn_on and (c.level_pct or 0.0) > 0.0
        for c in plan.commands
    )
    # Count both controller-commanded and manually-held/excluded active moisture appliances.
    observed_moisture_on = plan.active_moisture_intervention or any(
        a.role in (ActuatorRole.HUMIDIFIER, ActuatorRole.DEHUMIDIFIER)
        and a.is_on
        and (
            a.excluded
            or (a.manual_hold_until is not None and a.manual_hold_until > snapshot.now_utc)
        )
        for a in snapshot.actuators
    )
    return (
        ctx.light_decision.turn_on,
        (
            plan.effective_light_level_pct
            if plan.effective_light_level_pct is not None
            else ctx.light_decision.level_pct
        ),
        observed_exhaust_on,
        observed_moisture_on,
    )


def evaluate_tick(snapshot: TickSnapshot, *, growbox_id: str = "growbox") -> TickResult:
    """Evaluate a complete deterministic controller tick without I/O or wall-clock calls."""
    ctx = _build_tick_context(snapshot, growbox_id=growbox_id)

    # Standby / Curing mode: release actuators & track telemetry only (P0 leak still locks valves,
    # and explicit Inspection Light button still works safely with automatic turn-off on expiry)
    if (
        snapshot.operating_mode is OperatingMode.STANDBY
        or snapshot.targets.phase is GrowthPhase.CURING
    ):
        return _evaluate_standby_tick(ctx)

    plan = compute_climate_and_fan_plan(ctx)
    # Skip power-fault checks in Advisor mode since planned commands are not dispatched.
    power_fault_events = (
        evaluate_actuator_power_faults(
            snapshot.actuators,
            plan.commands,
            snapshot.now_utc,
            zone=ZoneKind.GROWBOX,
        )
        if snapshot.operating_mode is not OperatingMode.ADVISOR
        else ()
    )
    all_safety_events = (*ctx.safety_events, *plan.safety_events, *power_fault_events)

    observed_light_on, observed_light_level, observed_exhaust_on, observed_moisture_on = (
        _resolve_observed_operating_state(ctx, plan)
    )
    is_advisor = snapshot.operating_mode is OperatingMode.ADVISOR
    prev_c = snapshot.counters
    updated_counters, stability_breakdown = update_counters(
        snapshot,
        CounterUpdateInput(
            dt_seconds=ctx.dt_seconds,
            crossed_lights_on=ctx.crossed_lights_on,
            elapsed_since_lights_on_s=ctx.elapsed_since_lights_on_s,
            elapsed_into_dark_s=ctx.elapsed_into_dark_s,
            prev_light_level_pct=ctx.current_light_pct,
            is_lights_on=observed_light_on,
            photo_is_day=ctx.photo_win.is_lights_on,
            light_level_pct=observed_light_level,
            grow_metrics=ctx.grow_metrics,
            exhaust_on=observed_exhaust_on,
            # Keep all closed-loop controller state frozen in Advisor mode (commands are not sent).
            new_pi_integral=prev_c.pi_integral_error if is_advisor else plan.pi_integral,
            new_exhaust_saturated_seconds=(
                prev_c.exhaust_saturated_seconds if is_advisor else plan.exhaust_saturated_seconds
            ),
            new_cooler_latched=prev_c.cooler_latched if is_advisor else plan.cooler_latched,
            new_heater_latched=prev_c.heater_latched if is_advisor else plan.heater_latched,
            new_dehumidifier_latched=(
                prev_c.dehumidifier_latched if is_advisor else plan.dehumidifier_latched
            ),
            new_humidifier_latched=(
                prev_c.humidifier_latched if is_advisor else plan.humidifier_latched
            ),
            new_lung_cool_assist_latched=(
                prev_c.lung_cool_assist_latched if is_advisor else plan.lung_cool_assist_latched
            ),
            new_lung_dehum_assist_latched=(
                prev_c.lung_dehum_assist_latched if is_advisor else plan.lung_dehum_assist_latched
            ),
            new_lung_cool_setpoint_offset_c=(
                prev_c.lung_cool_setpoint_offset_c
                if is_advisor
                else plan.lung_cool_setpoint_offset_c
            ),
            new_room_to_tent_gain=(
                prev_c.room_to_tent_gain if is_advisor else plan.room_to_tent_gain
            ),
            new_lung_cool_baseline_room_temp_c=(
                prev_c.lung_cool_baseline_room_temp_c
                if is_advisor
                else plan.lung_cool_baseline_room_temp_c
            ),
            new_lung_cool_baseline_tent_temp_c=(
                prev_c.lung_cool_baseline_tent_temp_c
                if is_advisor
                else plan.lung_cool_baseline_tent_temp_c
            ),
            new_lung_cool_no_benefit=(
                prev_c.lung_cool_no_benefit if is_advisor else plan.lung_cool_no_benefit
            ),
            new_heat_limited_light_cut_pct=(
                prev_c.heat_limited_light_cut_pct if is_advisor else plan.heat_limited_light_cut_pct
            ),
            minutes_into_period=ctx.photo_win.minutes_into_period,
            new_limit_binding_seconds=plan.limit_binding_seconds,
            new_saturation_active_seconds=(
                prev_c.saturation_active_seconds if is_advisor else plan.saturation_active_seconds
            ),
            new_role_load=prev_c.role_load if is_advisor else plan.role_load,
            active_moisture_intervention=observed_moisture_on,
            tending_active=ctx.tending_active,
            last_door_open=ctx.last_door_open,
            ppfd_target_dim_pct=(
                prev_c.ppfd_target_dim_pct if is_advisor else ctx.light_decision.ppfd_target_dim_pct
            ),
            thermal_shutoff_latched=ctx.light_decision.thermal_shutoff_active,
            unmet_flags=plan.unmet_flags,
        ),
    )
    updated_counters = replace(
        updated_counters,
        lights_on_shift=ctx.updated_lights_on_shift,
    )
    drying_eq = (
        snapshot.targets.phase is GrowthPhase.DRYING
        and updated_counters.drying_equilibrium_hours >= DEFAULT_DRYING_EQUILIBRIUM_HOURS
    )

    if snapshot.operating_mode is OperatingMode.ADVISOR:
        recommendation = format_advisor_summary(plan.status, plan.headline_reason, plan.commands)
        # Safety invariant: Advisor still dispatches P0 shutoffs (cutoffs only, never turn-on).
        p0_cutoffs = tuple(
            c
            for c in plan.commands
            if c.priority is PriorityTier.P0_LIFE_AND_FLOOD_SAFETY and not c.turn_on
        )
        advisor_status = (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT
            if ctx.leak_detected
            else ControllerStatus.EMERGENCY_THERMAL_CUTOFF
            if ctx.light_decision.thermal_shutoff_active
            else ControllerStatus.ADVISOR_OBSERVING
        )
        advisor_result = TickResult(
            status=advisor_status,
            reason_key=plan.headline_reason,
            active_priority=plan.active_priority,
            commands=p0_cutoffs,
            safety_events=all_safety_events,
            next_wakeup_utc=ctx.next_wakeup,
            counters=updated_counters,
            advisor_recommendation=recommendation,
            growbox_metrics=ctx.grow_metrics,
            lung_room_metrics=ctx.lung_metrics,
            lung_room_demand=plan.lung_demand,
            is_lights_on=ctx.photo_win.is_lights_on,
            next_light_transition_utc=ctx.next_light_transition_utc,
            planned_commands=plan.commands,
            drying_equilibrium_reached=drying_eq,
            active_moisture_intervention=observed_moisture_on,
            curing_burp_container_ids=ctx.burp_ids,
            stability_breakdown=stability_breakdown,
            climate_conflict=plan.climate_conflict,
            limited_actuators=plan.limited_actuators,
            capacity_states=plan.capacity_states,
            completed_lights_on_time=ctx.completed_lights_on_time,
        )
        hints, hinted_counters = compute_action_hints(snapshot, advisor_result)
        return replace(advisor_result, action_hints=hints, counters=hinted_counters)

    autopilot_result = TickResult(
        status=plan.status,
        reason_key=plan.headline_reason,
        active_priority=plan.active_priority,
        commands=plan.commands,
        safety_events=all_safety_events,
        next_wakeup_utc=ctx.next_wakeup,
        counters=updated_counters,
        growbox_metrics=ctx.grow_metrics,
        lung_room_metrics=ctx.lung_metrics,
        lung_room_demand=plan.lung_demand,
        is_lights_on=ctx.photo_win.is_lights_on,
        next_light_transition_utc=ctx.next_light_transition_utc,
        planned_commands=plan.commands,
        drying_equilibrium_reached=drying_eq,
        active_moisture_intervention=observed_moisture_on,
        curing_burp_container_ids=ctx.burp_ids,
        stability_breakdown=stability_breakdown,
        climate_conflict=plan.climate_conflict,
        limited_actuators=plan.limited_actuators,
        capacity_states=plan.capacity_states,
        completed_lights_on_time=ctx.completed_lights_on_time,
    )
    hints, hinted_counters = compute_action_hints(snapshot, autopilot_result)
    return replace(autopilot_result, action_hints=hints, counters=hinted_counters)
