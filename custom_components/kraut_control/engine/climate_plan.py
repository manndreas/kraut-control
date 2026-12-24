"""Slim orchestrator combining climate needs, exhaust/air, appliances, and lung demand."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Final

from .appliances import (
    apply_heat_limited_light_dimming,
    compute_heat_limited_light_cut,
    compute_tent_appliance_plan,
)
from .capacity import CapacityTickSignals, evaluate_capacity_diagnostics
from .climate_needs import ClimateNeeds, evaluate_climate_needs
from .counters import evaluate_limited_actuators
from .cycle_guards import guarded_binary_command
from .exhaust_and_air import (
    compute_circulation_commands,
    compute_exhaust_plan,
    update_exhaust_saturation,
)
from .fusion import is_zone_stratified
from .lung_demand import LungDemandSignals, build_lung_room_demand, standby_lung_demand
from .models import (
    ActuatorCommand,
    ActuatorRole,
    CapacityState,
    ClimateConflict,
    ClimateLoopState,
    ControllerStatus,
    GrowthPhase,
    LightIntensityMode,
    LimitedActuatorSummary,
    LungRoomDemand,
    OperatingMode,
    PriorityTier,
    RoleLoadCounters,
    SafetyEvent,
    UnmetDemandFlags,
)
from .photoperiod import is_time_in_window
from .tick_status import HeadlineSignals, TickContext, by_role, resolve_headline_status

_DRYING_PASSIVE_EXHAUST_MARGIN_PCT: Final = 10.0
_DRYING_PASSIVE_PI_INTEGRAL_LIMIT: Final = 2.0


@dataclass(frozen=True, slots=True)
class ClimatePlanResult:
    """Coordinated tent actuator plan, headline status, and lung-room demand."""

    commands: tuple[ActuatorCommand, ...]
    status: ControllerStatus
    headline_reason: str
    active_priority: PriorityTier
    lung_demand: LungRoomDemand | None
    active_moisture_intervention: bool
    unmet_flags: UnmetDemandFlags
    climate_loop: ClimateLoopState = field(default_factory=ClimateLoopState)
    effective_light_level_pct: float | None = None
    safety_events: tuple[SafetyEvent, ...] = ()
    climate_conflict: ClimateConflict | None = None
    limited_actuators: tuple[LimitedActuatorSummary, ...] = ()
    limit_binding_seconds: tuple[tuple[str, float], ...] = ()
    saturation_active_seconds: tuple[tuple[str, float], ...] = ()
    role_load: tuple[tuple[str, RoleLoadCounters], ...] = ()
    capacity_states: tuple[tuple[str, CapacityState], ...] = ()


def _build_tending_plan(
    ctx: TickContext,
    *,
    base_commands: list[ActuatorCommand],
    min_exhaust: float,
) -> ClimatePlanResult:
    """Build gentle odor-safe exhaust/breeze and paused-appliance plan during tending."""
    snapshot = ctx.snapshot
    cfg = snapshot.config
    now = snapshot.now_utc
    commands = list(base_commands)
    for exh in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN):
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
    for circ in by_role(snapshot.actuators, ActuatorRole.CIRCULATION_FAN):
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
        for act in by_role(snapshot.actuators, role):
            commands.append(
                guarded_binary_command(
                    act,
                    desired_on=False,
                    now_utc=now,
                    min_on_s=cfg.min_cycle_on_seconds,
                    min_off_s=cfg.min_cycle_off_seconds,
                    priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
                    reason_key="paused_tending",
                )
            )
    prev_loop = snapshot.counters.climate_loop
    return ClimatePlanResult(
        commands=tuple(commands),
        status=(
            ControllerStatus.PAUSED_MAINTENANCE
            if ctx.manual_maint_active
            else ControllerStatus.PAUSED_DOOR_OPEN
        ),
        headline_reason=(
            "maintenance_pause" if ctx.manual_maint_active else "door_open_auto_tending"
        ),
        active_priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        lung_demand=standby_lung_demand(
            ctx.growbox_id,
            snapshot.targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=ctx.debounced_lung_window_open,
        ),
        active_moisture_intervention=False,
        unmet_flags=UnmetDemandFlags(),
        climate_loop=ClimateLoopState(
            lung_cool_setpoint_offset_c=prev_loop.lung_cool_setpoint_offset_c,
            room_to_tent_gain=prev_loop.room_to_tent_gain,
            lung_cool_no_benefit=prev_loop.lung_cool_no_benefit,
            heat_limited_light_cut_pct=prev_loop.heat_limited_light_cut_pct,
        ),
        saturation_active_seconds=tuple(
            sorted(
                (k, v)
                for k, v in snapshot.counters.saturation_active_seconds
                if k.startswith("room_assist:") and v > 0.0
            )
        ),
        role_load=snapshot.counters.role_load,
    )


def _evaluate_plan_diagnostics(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    commands: tuple[ActuatorCommand, ...],
    min_exhaust: float,
    desired_exhaust: float,
    exhaust_fan_saturated: bool,
    circ_limit_oob: bool,
    effective_light_level_pct: float,
    climate_conflict: ClimateConflict | None,
) -> tuple[
    tuple[LimitedActuatorSummary, ...],
    tuple[tuple[str, float], ...],
    tuple[tuple[str, RoleLoadCounters], ...],
    tuple[tuple[str, float], ...],
    tuple[tuple[str, CapacityState], ...],
    bool,
    bool,
]:
    """Evaluate per-role limit relevance timers and capacity/oversizing diagnostics."""
    snapshot = ctx.snapshot
    cfg = snapshot.config
    targets = snapshot.targets

    exhaust_upper_oob = (
        needs.need_cooling
        or needs.need_drying
        or needs.mold_risk
        or needs.high_temp_override
        or ctx.light_decision.thermal_shutoff_active
    )
    exhaust_lower_oob = needs.need_heating or needs.need_humidifying
    exhaust_has_min_limit = any(
        cmd.role is ActuatorRole.EXHAUST_FAN
        and cmd.limit is not None
        and cmd.limit.kind == "user_min"
        for cmd in commands
    )
    exhaust_has_upper_limit = any(
        cmd.role is ActuatorRole.EXHAUST_FAN
        and cmd.limit is not None
        and cmd.limit.kind != "user_min"
        for cmd in commands
    )
    exhaust_user_capped = exhaust_has_upper_limit and exhaust_upper_oob
    exhaust_limit_oob = exhaust_user_capped or (exhaust_has_min_limit and exhaust_lower_oob)
    light_limit_oob = (
        any(cmd.role is ActuatorRole.GROW_LIGHT and cmd.limit is not None for cmd in commands)
        and ctx.light_decision.ppfd_out_of_band
    )
    limited_actuators, limit_binding_seconds = evaluate_limited_actuators(
        commands,
        prev_binding_seconds=snapshot.counters.limit_binding_seconds,
        out_of_band_by_role={
            ActuatorRole.EXHAUST_FAN.value: exhaust_limit_oob,
            ActuatorRole.CIRCULATION_FAN.value: circ_limit_oob,
            ActuatorRole.GROW_LIGHT.value: light_limit_oob,
        },
        dt_seconds=ctx.dt_seconds,
        managed_roles=frozenset(
            {
                ActuatorRole.EXHAUST_FAN.value,
                ActuatorRole.CIRCULATION_FAN.value,
                ActuatorRole.GROW_LIGHT.value,
            }
        ),
    )

    # Keep P1 ceiling excess visible for capacity diagnostics even when P3 RH targeting is off.
    if needs.rh_tent is None:
        rh_excess = 0.0
    elif targets.control_rh:
        rh_excess = max(0.0, needs.rh_tent - targets.target_rh_pct.high)
    else:
        rh_excess = max(0.0, needs.rh_tent - targets.effective_max_rh_pct)
    light_ppfd_saturated = (
        cfg.light_intensity_mode is LightIntensityMode.PPFD_TARGET
        and ctx.photo_win.is_lights_on
        and ctx.light_decision.turn_on
        and ctx.light_decision.limit is None
        and not ctx.light_decision.thermal_dimming_active
        and not ctx.light_decision.thermal_shutoff_active
        and not ctx.light_decision.missing_temp_derating_active
        and not ctx.light_decision.ppfd_occluded
        and effective_light_level_pct >= 99.5
        and snapshot.growbox.ppfd_umol is not None
        and targets.target_ppfd_umol is not None
        and snapshot.growbox.ppfd_umol < targets.target_ppfd_umol.low
    )
    exhaust_in_band = (
        not needs.need_cooling
        and not needs.need_heating
        and not needs.need_drying
        and not needs.need_humidifying
    )
    if snapshot.operating_mode is OperatingMode.ADVISOR:
        # Advisor never dispatches planned commands; skip command-based capacity/cycle counting.
        return (
            limited_actuators,
            limit_binding_seconds,
            snapshot.counters.role_load,
            snapshot.counters.saturation_active_seconds,
            (),
            exhaust_user_capped,
            light_limit_oob,
        )

    capacity_outcome = evaluate_capacity_diagnostics(
        snapshot.counters,
        CapacityTickSignals(
            commands=commands,
            actuators=snapshot.actuators,
            limited_actuators=limited_actuators,
            climate_conflict=climate_conflict,
            has_grow_metrics=ctx.grow_metrics is not None,
            is_lights_on=ctx.photo_win.is_lights_on,
            need_cooling=needs.need_cooling,
            need_heating=needs.need_heating,
            need_drying=needs.need_drying,
            need_humidifying=needs.need_humidifying,
            temp_err=needs.temp_err,
            vpd_err=needs.vpd_err,
            vpd_control_active=needs.vpd_control_active,
            rh_excess=rh_excess,
            rh_deficit=needs.rh_deficit,
            can_vent_cool=needs.can_vent_cool,
            can_vent_dry=needs.can_vent_dry,
            exhaust_fan_saturated=exhaust_fan_saturated,
            exhaust_at_min_in_band=(
                min_exhaust > 0.0 and desired_exhaust <= min_exhaust + 0.1 and exhaust_in_band
            ),
            exhaust_above_baseline=desired_exhaust > min_exhaust + 0.5,
            exhaust_user_capped=exhaust_user_capped,
            circ_user_capped=circ_limit_oob,
            light_user_capped=light_limit_oob,
            light_ppfd_saturated=light_ppfd_saturated,
            light_thermal_dimming=(
                ctx.light_decision.thermal_dimming_active
                or ctx.light_decision.thermal_shutoff_active
            ),
            tending_active=ctx.tending_active,
            dt_seconds=ctx.dt_seconds,
        ),
    )
    return (
        limited_actuators,
        limit_binding_seconds,
        capacity_outcome.role_load,
        capacity_outcome.saturation_active_seconds,
        capacity_outcome.capacity_states,
        exhaust_user_capped,
        light_limit_oob,
    )


def _derive_climate_conflict(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_dehum: bool,
    dehum_heat_blocked: bool,
    dry_cooling_constrained: bool,
    hot_intake_drying_constrained: bool,
) -> ClimateConflict | None:
    """Classify the highest-priority active thermodynamic conflict for diagnostics."""
    if has_dehum and needs.need_drying and dehum_heat_blocked:
        return "dehumidifying_heat_trap"
    if dry_cooling_constrained or (
        needs.need_cooling
        and needs.need_humidifying
        and needs.intake_worsens_dryness
        and (needs.high_temp_override or ctx.light_decision.thermal_shutoff_active)
    ):
        return "cooling_vs_humidifying"
    if hot_intake_drying_constrained:
        return "drying_vs_hot_intake"
    if needs.need_heating and needs.need_drying and not needs.mold_risk and not needs.can_vent_heat:
        return "heating_vs_dehumidifying"
    return None


def compute_climate_and_fan_plan(ctx: TickContext) -> ClimatePlanResult:
    """Compute coordinated grow-light, exhaust, circulation, appliance, and lung-room plan."""
    snapshot = ctx.snapshot
    cfg = snapshot.config
    targets = snapshot.targets
    commands: list[ActuatorCommand] = [
        ActuatorCommand(
            actuator_id=light.actuator_id,
            role=ActuatorRole.GROW_LIGHT,
            turn_on=ctx.light_decision.turn_on,
            level_pct=ctx.light_decision.level_pct,
            priority=ctx.light_decision.priority,
            reason_key=ctx.light_decision.reason_key,
            limit=ctx.light_decision.limit,
        )
        for light in ctx.light_actuators
    ]

    if ctx.leak_detected:
        commands.extend(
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

    # P0 emergencies override tending pauses so leak lockouts and thermal purges stay active.
    if (
        ctx.tending_active
        and not ctx.light_decision.thermal_shutoff_active
        and not ctx.leak_detected
    ):
        return _build_tending_plan(ctx, base_commands=commands, min_exhaust=min_exhaust)

    has_exhaust = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN))
    has_cooler = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.COOLER))
    has_heater = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.HEATER))
    has_dehum = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.DEHUMIDIFIER))
    has_hum = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.HUMIDIFIER))
    has_heating_or_dehum = has_heater or has_dehum or cfg.lung_room_has_heater

    plan_safety_events: list[SafetyEvent] = []
    needs = evaluate_climate_needs(
        ctx,
        has_exhaust=has_exhaust,
        has_heater=has_heater,
        safety_events=plan_safety_events,
    )
    exhaust_plan = compute_exhaust_plan(
        ctx,
        needs,
        min_exhaust=min_exhaust,
        max_exhaust=max_exhaust,
        comfort_max_exhaust=comfort_max_exhaust,
        has_heating_or_dehum=has_heating_or_dehum,
    )
    desired_exhaust = exhaust_plan.desired_exhaust
    effective_fan_cap = exhaust_plan.effective_fan_cap
    pi_integral = exhaust_plan.pi_integral
    commands.extend(exhaust_plan.commands)

    # Do not report passive cooling/drying when exhaust is held at baseline to retain heat/RH.
    exhaust_retaining = exhaust_plan.exhaust_reason == "retain_heat_or_moisture"
    exhaust_saturated_seconds, exhaust_fan_saturated = update_exhaust_saturation(
        snapshot.counters.climate_loop.exhaust_saturated_seconds,
        has_exhaust=has_exhaust,
        needs_cooling_or_drying=needs.need_cooling or needs.need_drying,
        exhaust_retaining=exhaust_retaining,
        hold_constrained=exhaust_plan.hold_constrained,
        desired_exhaust=desired_exhaust,
        effective_fan_cap=effective_fan_cap,
        dt_seconds=ctx.dt_seconds,
    )

    cooling_authority_used_up = needs.need_cooling and (
        needs.cooling_gradient_exhausted
        or needs.high_temp_override
        or ctx.light_decision.thermal_shutoff_active
        or exhaust_fan_saturated
        or (exhaust_plan.hold_constrained and needs.can_vent_cool)
    )
    drying_authority_used_up = needs.need_drying and (
        needs.drying_gradient_exhausted
        or needs.mold_risk
        or exhaust_fan_saturated
        or (exhaust_plan.hold_constrained and needs.can_vent_dry)
    )

    heat_limited_light_cut_pct = compute_heat_limited_light_cut(
        ctx,
        needs,
        cooling_authority_used_up=cooling_authority_used_up,
    )
    effective_light_level_pct = apply_heat_limited_light_dimming(
        commands,
        ctx,
        heat_limited_light_cut_pct,
    )
    stratified_now = is_zone_stratified(snapshot.growbox)
    circ_cmds, circ_limit_oob = compute_circulation_commands(
        snapshot,
        rh_tent=needs.rh_tent,
        mold_risk=needs.mold_risk,
        in_quiet=in_quiet,
        heat_boost=cooling_authority_used_up,
        high_temp_override=(needs.high_temp_override or ctx.light_decision.thermal_shutoff_active),
        stratification_boost=stratified_now,
    )
    commands.extend(circ_cmds)

    app_plan = compute_tent_appliance_plan(
        ctx,
        needs,
        exhaust_plan=exhaust_plan,
        min_exhaust=min_exhaust,
        exhaust_retaining=exhaust_retaining,
        cooling_authority_used_up=cooling_authority_used_up,
        drying_authority_used_up=drying_authority_used_up,
    )
    commands.extend(app_plan.commands)

    lung_outcome = build_lung_room_demand(
        snapshot,
        LungDemandSignals(
            growbox_id=ctx.growbox_id,
            is_lights_on=ctx.photo_win.is_lights_on,
            lung_metrics=ctx.lung_metrics,
            window_open=ctx.debounced_lung_window_open,
            need_cooling=needs.need_cooling,
            need_heating=needs.need_heating,
            need_drying=needs.need_drying,
            need_humidifying=needs.need_humidifying,
            mold_risk=needs.mold_risk,
            dehum_heat_blocked=app_plan.dehum_heat_blocked,
            cooling_saturated=cooling_authority_used_up,
            drying_saturated=drying_authority_used_up,
            high_temp_override=(
                needs.high_temp_override or ctx.light_decision.thermal_shutoff_active
            ),
            dry_cooling_constrained=exhaust_plan.dry_cooling_constrained,
            cooling_vs_humidity_share=needs.cooling_vs_humidity_share,
            temp_err=needs.temp_err,
            dt_seconds=ctx.dt_seconds,
            effective_temp_band=needs.temp_band,
            suppress_room_heat=needs.suppress_heater,
            suppress_room_cool=needs.suppress_cooler,
            has_tent_heater=has_heater,
            has_tent_humidifier=has_hum,
            tent_humidifier_blocked=app_plan.hum_exhaust_blocked,
            vpd_err=needs.vpd_err,
            rh_deficit=needs.rh_deficit,
            co2_ppm=snapshot.growbox.co2_ppm,
        ),
        plan_safety_events,
    )

    climate_conflict = _derive_climate_conflict(
        ctx,
        needs,
        has_dehum=has_dehum,
        dehum_heat_blocked=app_plan.dehum_heat_blocked,
        dry_cooling_constrained=exhaust_plan.dry_cooling_constrained,
        hot_intake_drying_constrained=exhaust_plan.hot_intake_drying_constrained,
    )

    # Drying equilibrium requires passive exhaust effort as well as idle appliances.
    exhaust_active_drying = (
        targets.phase is GrowthPhase.DRYING
        and needs.need_drying
        and needs.can_vent_dry
        and not exhaust_retaining
        and (
            desired_exhaust > min_exhaust + _DRYING_PASSIVE_EXHAUST_MARGIN_PCT
            or pi_integral > _DRYING_PASSIVE_PI_INTEGRAL_LIMIT
        )
    )

    status, reason, prio = resolve_headline_status(
        HeadlineSignals(
            snapshot=snapshot,
            light_thermal_shutoff=ctx.light_decision.thermal_shutoff_active,
            leak_detected=ctx.leak_detected,
            empty_tank_detected=ctx.empty_tank_detected,
            manual_inspection_active=ctx.manual_inspection_active,
            lung_window_open=ctx.debounced_lung_window_open,
            in_pre_dark_purge=needs.pre_dark_purge_active,
            want_cooler=has_cooler and (app_plan.want_cooler or app_plan.actual_cooler_on),
            need_cooling=needs.need_cooling,
            can_vent_cool=needs.can_vent_cool and not exhaust_retaining,
            want_heater=has_heater and (app_plan.want_heater or app_plan.actual_heater_on),
            need_heating=needs.need_heating,
            can_vent_heat_sufficient=needs.passive_heat_sufficient and not exhaust_retaining,
            want_dehum=has_dehum and (app_plan.want_dehum or app_plan.actual_dehum_on),
            need_drying=needs.need_drying,
            can_vent_dry=needs.can_vent_dry and not exhaust_retaining,
            mold_risk=needs.mold_risk,
            want_hum=has_hum and (app_plan.want_hum or app_plan.actual_hum_on),
            need_humidifying=needs.need_humidifying,
            has_grow_metrics=ctx.grow_metrics is not None,
            missing_temp_failsafe=needs.missing_temp_failsafe,
        )
    )

    final_commands = tuple(commands)
    (
        limited_actuators,
        limit_binding_seconds,
        cap_role_load,
        cap_sat_sec,
        cap_states,
        exhaust_user_capped,
        light_limit_oob,
    ) = _evaluate_plan_diagnostics(
        ctx,
        needs,
        commands=final_commands,
        min_exhaust=min_exhaust,
        desired_exhaust=desired_exhaust,
        exhaust_fan_saturated=exhaust_fan_saturated,
        circ_limit_oob=circ_limit_oob,
        effective_light_level_pct=effective_light_level_pct,
        climate_conflict=climate_conflict,
    )

    return ClimatePlanResult(
        commands=final_commands,
        status=status,
        headline_reason=reason,
        active_priority=prio,
        climate_loop=ClimateLoopState(
            pi_integral_error=round(pi_integral, 4),
            exhaust_saturated_seconds=round(exhaust_saturated_seconds, 2),
            cooler_latched=app_plan.cooler_latched,
            heater_latched=app_plan.heater_latched,
            dehumidifier_latched=app_plan.dehumidifier_latched,
            humidifier_latched=app_plan.humidifier_latched,
            lung_cool_assist_latched=lung_outcome.cool_assist_latched,
            lung_dehum_assist_latched=lung_outcome.dehum_assist_latched,
            lung_cool_setpoint_offset_c=lung_outcome.cool_setpoint_offset_c,
            room_to_tent_gain=lung_outcome.room_to_tent_gain,
            lung_cool_baseline_room_temp_c=lung_outcome.cool_baseline_room_temp_c,
            lung_cool_baseline_tent_temp_c=lung_outcome.cool_baseline_tent_temp_c,
            lung_cool_no_benefit=lung_outcome.cool_no_benefit,
            heat_limited_light_cut_pct=heat_limited_light_cut_pct,
        ),
        effective_light_level_pct=effective_light_level_pct,
        lung_demand=lung_outcome.demand,
        active_moisture_intervention=(
            app_plan.actual_hum_on or app_plan.actual_dehum_on or exhaust_active_drying
        ),
        unmet_flags=UnmetDemandFlags(
            dehum=drying_authority_used_up
            and not app_plan.actual_dehum_on
            and not (app_plan.cooler_for_dehum and app_plan.actual_cooler_on),
            hum=(
                needs.need_humidifying
                and not app_plan.actual_hum_on
                and not app_plan.vpd_headroom_defers_hum
            ),
            heat=(
                needs.need_heating
                and not app_plan.actual_heater_on
                and not (needs.passive_heat_sufficient and not exhaust_retaining)
            ),
            cool=(
                (cooling_authority_used_up and not app_plan.actual_cooler_on)
                or needs.high_temp_override
                or ctx.light_decision.thermal_shutoff_active
            ),
            heat_humidity_conflict=climate_conflict == "cooling_vs_humidifying",
            user_capped_exhaust=exhaust_user_capped,
            user_capped_circulation=circ_limit_oob,
            user_capped_light=light_limit_oob,
            stratified=stratified_now,
        ),
        safety_events=tuple(plan_safety_events),
        climate_conflict=climate_conflict,
        limited_actuators=limited_actuators,
        limit_binding_seconds=limit_binding_seconds,
        saturation_active_seconds=cap_sat_sec,
        role_load=cap_role_load,
        capacity_states=cap_states,
    )
