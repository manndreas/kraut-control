"""Pure climate, exhaust PI, circulation, tending, and appliance-interlock planner."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final

from ..const import (
    DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT,
    DEFAULT_LIGHT_POWER_SETTLE_SECONDS,
    DEFAULT_TICK_INTERVAL_SECONDS,
)
from .lung_demand import LungDemandSignals, build_lung_room_demand, standby_lung_demand
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    GrowthPhase,
    LungRoomDemand,
    PriorityTier,
    RangeBand,
    SafetyEvent,
    TickSnapshot,
    UnmetDemandFlags,
    ZoneKind,
)
from .photoperiod import (
    LightScheduleDecision,
    PhotoperiodWindow,
    evaluate_light_and_dark_guards,
    is_time_in_window,
)
from .psychrometrics import (
    evaluate_ventilation_feasibility,
    would_dehumidifier_breach_temp_ceiling,
)
from .tick_status import HeadlineSignals, TickContext, by_role, resolve_headline_status

# Exhaust PI gains: % fan per °C or kPa error; integral cap yields at most +40% steady-state boost.
_DARK_LAMP_ON_GRACE_MINUTES: Final = 2.0
_KP_TEMP: Final = 16.0
_KP_VPD_LOW: Final = 90.0
_KI_EXHAUST: Final = 2.0
_MAX_PI_INTEGRAL: Final = 20.0


@dataclass(frozen=True, slots=True)
class ClimatePlanResult:
    """Coordinated tent actuator plan, headline status, and lung-room demand."""

    commands: tuple[ActuatorCommand, ...]
    status: ControllerStatus
    headline_reason: str
    active_priority: PriorityTier
    pi_integral: float
    lung_demand: LungRoomDemand | None
    active_moisture_intervention: bool
    unmet_flags: UnmetDemandFlags
    safety_events: tuple[SafetyEvent, ...] = ()


@dataclass(frozen=True, slots=True)
class _ClimateNeeds:
    """Evaluated thermal/moisture error signals and passive ventilation authority."""

    temp_band: RangeBand
    t_tent: float | None
    rh_tent: float | None
    temp_err: float
    vpd_err: float
    mold_risk: bool
    high_temp_override: bool
    need_cooling: bool
    need_heating: bool
    need_drying: bool
    need_humidifying: bool
    can_vent_cool: bool
    can_vent_dry: bool
    cooling_saturated: bool
    drying_saturated: bool


@dataclass(frozen=True, slots=True)
class _MutuallyExclusiveSpec:
    """Configuration for a cycle-guarded opposing actuator pair (e.g. heat/cool)."""

    primary_role: ActuatorRole
    secondary_role: ActuatorRole
    want_primary: bool
    want_secondary: bool
    primary_prio: PriorityTier
    secondary_prio: PriorityTier
    primary_active_reason: str
    secondary_active_reason: str
    target_level: float
    empty_tank_ids: frozenset[str] = frozenset()
    primary_empty_reason: str | None = None
    secondary_empty_reason: str | None = None


def append_light_power_and_dark_guards(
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
        # Omit wattage during holds, transitions, settle delay, or inspection dim so smart-plug
        # lag or low dim wattage does not trigger false burnt-lamp or stuck-relay faults.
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
            in_dark_period=not photo_win.is_lights_on,
            target_level_pct=light_decision.level_pct,
            power_sensor_shared=light_power_shared,
        )
    )
    # Observed lamp state (not wattage) so relays without a power sensor are covered too. The 2 min
    # grace avoids a false alarm on the tick that still sees the lamp on at lights-off.
    if (
        snapshot.targets.dark_period_light_leak_guard
        and not photo_win.is_lights_on
        and photo_win.minutes_into_period >= _DARK_LAMP_ON_GRACE_MINUTES
        and not manual_maint_active
        and any(light.is_on for light in light_actuators)
    ):
        safety_events.append(
            SafetyEvent(
                code="flowering_dark_period_light_on",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="grow_light_on_during_flowering_dark_period",
            )
        )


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

    # P0/P1 safety commands bypass cycle guards; only P2+ commands honor min-on/min-off timers.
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
    # Bypass min-on cycle guard on empty-tank faults to stop dry-running elements immediately.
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
    for co2 in by_role(snapshot.actuators, ActuatorRole.CO2_VALVE):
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
        if ctx.manual_maint_active
        else ControllerStatus.PAUSED_DOOR_OPEN
    )
    return ClimatePlanResult(
        commands=tuple(commands),
        status=pause_status,
        headline_reason=(
            "maintenance_pause" if ctx.manual_maint_active else "door_open_auto_tending"
        ),
        active_priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
        pi_integral=0.0,
        lung_demand=standby_lung_demand(
            ctx.growbox_id,
            snapshot.targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=ctx.debounced_lung_window_open,
        ),
        active_moisture_intervention=False,
        unmet_flags=UnmetDemandFlags(),
    )


def _evaluate_climate_needs(
    ctx: TickContext,
    *,
    has_exhaust: bool,
    safety_events: list[SafetyEvent],
) -> _ClimateNeeds:
    snapshot = ctx.snapshot
    cfg = snapshot.config
    targets = snapshot.targets
    temp_band = targets.day_temp_c if ctx.photo_win.is_lights_on else targets.night_temp_c
    t_tent = snapshot.growbox.temperature_c
    rh_tent = snapshot.growbox.relative_humidity_pct

    feasibility = (
        evaluate_ventilation_feasibility(
            source_zone=ZoneKind.LUNG_ROOM,
            source_temp_c=ctx.lung_metrics.air_temp_c,
            source_rh_pct=ctx.lung_metrics.relative_humidity_pct,
            target_zone=ZoneKind.GROWBOX,
            target_temp_c=ctx.grow_metrics.air_temp_c,
            target_rh_pct=ctx.grow_metrics.relative_humidity_pct,
        )
        if ctx.grow_metrics is not None and ctx.lung_metrics is not None
        else None
    )

    mold_risk = False
    akf_ceiling_hit = False
    if ctx.grow_metrics is not None:
        mold_risk = (
            ctx.grow_metrics.condensation_risk
            or ctx.grow_metrics.relative_humidity_pct > targets.effective_max_rh_pct
        )
        akf_ceiling_hit = (
            targets.akf_rh_cap_active
            and ctx.grow_metrics.relative_humidity_pct > targets.effective_max_rh_pct
        )
        if mold_risk and targets.phase in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING):
            safety_events.append(
                SafetyEvent(
                    code="botrytis_mold_ceiling",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="high_humidity_or_dew_point_mold_guard",
                )
            )

    # Engage P1 thermal override even during lights-off or without grow lights, so quiet-hours
    # fan caps are lifted whenever tent temperature exceeds the thermal dimming threshold.
    high_temp_override = ctx.light_decision.thermal_dimming_active or (
        t_tent is not None
        and not ctx.light_decision.thermal_shutoff_active
        and t_tent > cfg.thermal_dim_start_c
        and cfg.thermal_critical_shutoff_c > cfg.thermal_dim_start_c
    )

    temp_err = temp_band.signed_error(t_tent) if t_tent is not None else 0.0
    vpd_err = (
        targets.target_leaf_vpd_kpa.signed_error(ctx.grow_metrics.leaf_vpd_kpa)
        if (ctx.grow_metrics is not None and targets.target_leaf_vpd_kpa is not None)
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
        and not ctx.photo_win.in_pre_dark_purge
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

    # Without lung-room sensors (feasibility is None), assume exhaust can help rather than stall.
    can_vent_cool = (
        False
        if not has_exhaust
        else (
            True
            if feasibility is None
            else (feasibility.can_cool_target and not feasibility.cooling_authority_exhausted)
        )
    )
    can_vent_dry = (
        False
        if not has_exhaust
        else (
            True
            if feasibility is None
            else (feasibility.can_dehumidify_target and not feasibility.drying_authority_exhausted)
        )
    )
    return _ClimateNeeds(
        temp_band=temp_band,
        t_tent=t_tent,
        rh_tent=rh_tent,
        temp_err=temp_err,
        vpd_err=vpd_err,
        mold_risk=mold_risk,
        high_temp_override=high_temp_override,
        need_cooling=need_cooling,
        need_heating=need_heating,
        need_drying=need_drying,
        need_humidifying=need_humidifying,
        can_vent_cool=can_vent_cool,
        can_vent_dry=can_vent_dry,
        cooling_saturated=need_cooling and not can_vent_cool,
        drying_saturated=need_drying and not can_vent_dry,
    )


def _compute_exhaust_plan(
    ctx: TickContext,
    needs: _ClimateNeeds,
    *,
    min_exhaust: float,
    max_exhaust: float,
    comfort_max_exhaust: float,
) -> tuple[list[ActuatorCommand], float, float, float, str]:
    """Compute PI-modulated exhaust fan commands with asymptotic anti-windup freeze."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    now = snapshot.now_utc
    pi_integral = snapshot.counters.pi_integral_error
    proportional = 0.0
    rh_excess = (
        max(0.0, (needs.rh_tent or 0.0) - targets.target_rh_pct.high)
        if needs.need_drying and needs.can_vent_dry
        else 0.0
    )
    if needs.need_cooling and needs.can_vent_cool:
        proportional = max(proportional, needs.temp_err * _KP_TEMP)
    if needs.need_drying and needs.can_vent_dry:
        vpd_deficit = abs(min(0.0, needs.vpd_err))
        proportional = max(proportional, vpd_deficit * _KP_VPD_LOW, rh_excess * 4.0)

    can_integrate = (needs.need_cooling and needs.can_vent_cool) or (
        needs.need_drying and needs.can_vent_dry
    )
    exhaust_held = any(
        a.excluded or (a.manual_hold_until is not None and a.manual_hold_until > now)
        for a in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    )
    dt_scale = (
        min(4.0, max(0.1, ctx.dt_seconds / DEFAULT_TICK_INTERVAL_SECONDS))
        if ctx.dt_seconds > 0.0
        else 1.0
    )
    # Freeze integral when ventilation lacks authority or exhaust is held (anti-windup);
    # decay exponentially plus linear tail drain once cooling/drying demand clears.
    if proportional > 0.0 and can_integrate and not exhaust_held:
        raw_err = max(
            needs.temp_err if needs.can_vent_cool else 0.0,
            abs(min(0.0, needs.vpd_err)) * 3.0 if needs.can_vent_dry else 0.0,
            rh_excess * 0.2 if needs.can_vent_dry else 0.0,
        )
        pi_integral = min(_MAX_PI_INTEGRAL, pi_integral + raw_err * 0.25 * dt_scale)
    elif not needs.need_cooling and not needs.need_drying:
        pi_integral = max(0.0, pi_integral * (0.6**dt_scale) - 0.5 * dt_scale)

    is_safety_override = (
        ctx.light_decision.thermal_shutoff_active or needs.high_temp_override or needs.mold_risk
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

    desired_exhaust, exhaust_prio, exhaust_reason = _select_exhaust_setpoint(
        ctx,
        needs,
        min_exhaust=min_exhaust,
        max_exhaust=max_exhaust,
        effective_fan_cap=effective_fan_cap,
        proportional=proportional,
        proportional_exhaust=proportional_exhaust,
    )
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
        for exh in by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    ]
    return exhaust_cmds, desired_exhaust, effective_fan_cap, pi_integral, exhaust_reason


def _select_exhaust_setpoint(
    ctx: TickContext,
    needs: _ClimateNeeds,
    *,
    min_exhaust: float,
    max_exhaust: float,
    effective_fan_cap: float,
    proportional: float,
    proportional_exhaust: float,
) -> tuple[float, PriorityTier, str]:
    if ctx.light_decision.thermal_shutoff_active:
        return max_exhaust, PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "emergency_thermal_purge"
    if needs.mold_risk and needs.can_vent_dry:
        return max_exhaust, PriorityTier.P1_CROP_AND_MOLD_GUARD, "mold_guard_purge"
    if needs.high_temp_override and proportional > 0.0:
        return (
            proportional_exhaust,
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
            "passive_exhaust_modulation",
        )
    if ctx.photo_win.in_pre_dark_purge and needs.can_vent_dry:
        # Preventive pre-dark purge intentionally respects quiet-hours comfort_max_exhaust
        # via effective_fan_cap unless an acute P0/P1 thermal or mold override is active.
        purge_floor = min(effective_fan_cap, max(min_exhaust, 70.0))
        return (
            max(purge_floor, proportional_exhaust),
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            "pre_dark_purge",
        )
    # Retain heat/moisture at odor baseline before P3 venting so exhaust does not fight heating.
    if (needs.need_heating and not needs.mold_risk) or (
        needs.need_humidifying and not needs.need_cooling and not needs.need_drying
    ):
        return min_exhaust, PriorityTier.P3_AGRONOMIC_TARGET, "retain_heat_or_moisture"
    if proportional > 0.0:
        return proportional_exhaust, PriorityTier.P3_AGRONOMIC_TARGET, "passive_exhaust_modulation"
    return min_exhaust, PriorityTier.P3_AGRONOMIC_TARGET, "odor_baseline"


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

    # Drying caps airflow to avoid case-hardening buds; mold_risk still enforces minimum
    # anti-stagnation breeze to prevent botrytis pockets.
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
    # +3% RH hysteresis prevents hunting between baseline and canopy boost on sensor noise.
    elif rh_tent is not None and rh_tent > targets.target_rh_pct.high + 3.0:
        circ_pct = round(comfort_max_circ, 1)
        circ_reason = "humidity_spike_canopy_boost"
    else:
        circ_pct = round(min(comfort_max_circ, effective_min_circ), 1)
        circ_reason = "canopy_baseline_breeze"

    circ_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD if mold_risk else PriorityTier.P3_AGRONOMIC_TARGET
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
        for circ in by_role(snapshot.actuators, ActuatorRole.CIRCULATION_FAN)
    ]


def _opposing_blocks_start(
    actuators: tuple[ActuatorStateSnapshot, ...],
    cmds: list[ActuatorCommand],
    *,
    now: datetime,
    requester_prio: PriorityTier,
) -> bool:
    """Return True if an opposing actuator remains ON (via cycle guard or P3 hold/exclusion)."""
    if any(c.turn_on for c in cmds):
        return True
    # P3 avoids fighting manually held/excluded opposing appliances; P0/P1 safety still engages.
    if requester_prio.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
        return False
    return any(
        act.is_on
        and (act.excluded or (act.manual_hold_until is not None and act.manual_hold_until > now))
        for act in actuators
    )


def _compute_mutually_exclusive_pair(
    snapshot: TickSnapshot,
    spec: _MutuallyExclusiveSpec,
) -> tuple[list[ActuatorCommand], list[ActuatorCommand]]:
    """Evaluate two opposing actuator roles with cycle-guard mutual exclusion."""
    cfg = snapshot.config
    now = snapshot.now_utc
    primaries = by_role(snapshot.actuators, spec.primary_role)
    secondaries = by_role(snapshot.actuators, spec.secondary_role)

    if spec.want_primary:
        secondary_cmds = [
            _guarded_appliance_command(
                act,
                desired_on=False,
                now_utc=now,
                min_on_s=cfg.min_cycle_on_seconds,
                min_off_s=cfg.min_cycle_off_seconds,
                priority=spec.secondary_prio,
                reason_key="idle",
                target_level=spec.target_level,
                empty_tank_ids=spec.empty_tank_ids,
                empty_tank_reason=spec.secondary_empty_reason,
            )
            for act in secondaries
        ]
        eff_primary = not _opposing_blocks_start(
            secondaries, secondary_cmds, now=now, requester_prio=spec.primary_prio
        )
        primary_cmds = [
            _guarded_appliance_command(
                act,
                desired_on=eff_primary,
                now_utc=now,
                min_on_s=cfg.min_cycle_on_seconds,
                min_off_s=cfg.min_cycle_off_seconds,
                priority=spec.primary_prio,
                reason_key=spec.primary_active_reason if eff_primary else "mutual_exclusion_guard",
                target_level=spec.target_level,
                empty_tank_ids=spec.empty_tank_ids,
                empty_tank_reason=spec.primary_empty_reason,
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
            priority=spec.primary_prio,
            reason_key="idle",
            target_level=spec.target_level,
            empty_tank_ids=spec.empty_tank_ids,
            empty_tank_reason=spec.primary_empty_reason,
        )
        for act in primaries
    ]
    eff_secondary = spec.want_secondary and not _opposing_blocks_start(
        primaries, primary_cmds, now=now, requester_prio=spec.secondary_prio
    )
    secondary_cmds = [
        _guarded_appliance_command(
            act,
            desired_on=eff_secondary,
            now_utc=now,
            min_on_s=cfg.min_cycle_on_seconds,
            min_off_s=cfg.min_cycle_off_seconds,
            priority=spec.secondary_prio,
            reason_key=(
                spec.secondary_active_reason
                if eff_secondary
                else ("mutual_exclusion_guard" if spec.want_secondary else "idle")
            ),
            target_level=spec.target_level,
            empty_tank_ids=spec.empty_tank_ids,
            empty_tank_reason=spec.secondary_empty_reason,
        )
        for act in secondaries
    ]
    return primary_cmds, secondary_cmds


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
    plan_safety_events: list[SafetyEvent] = []
    needs = _evaluate_climate_needs(ctx, has_exhaust=has_exhaust, safety_events=plan_safety_events)
    exhaust_cmds, desired_exhaust, effective_fan_cap, pi_integral, exhaust_reason = (
        _compute_exhaust_plan(
            ctx,
            needs,
            min_exhaust=min_exhaust,
            max_exhaust=max_exhaust,
            comfort_max_exhaust=comfort_max_exhaust,
        )
    )
    commands.extend(exhaust_cmds)
    commands.extend(
        _compute_circulation_commands(
            snapshot,
            rh_tent=needs.rh_tent,
            mold_risk=needs.mold_risk,
            in_quiet=in_quiet,
        )
    )

    # Stage passive exhaust first; engage cooler (>=85% cap) or dehum (>=75% cap) only when
    # venting is unavailable or near saturation (mold_risk bypasses dehum staging).
    want_cooler = needs.need_cooling and (
        not needs.can_vent_cool or desired_exhaust >= effective_fan_cap * 0.85
    )
    want_heater = needs.need_heating and not want_cooler
    # Block non-emergency dehumidification if compressor waste heat would breach ceiling + 0.8 °C.
    dehum_heat_blocked = (
        needs.t_tent is not None
        and not needs.mold_risk
        and would_dehumidifier_breach_temp_ceiling(needs.t_tent, needs.temp_band.high + 0.8)
    )
    want_dehum = (
        needs.need_drying
        and (
            needs.mold_risk or not needs.can_vent_dry or desired_exhaust >= effective_fan_cap * 0.75
        )
        and not dehum_heat_blocked
        and not ctx.light_decision.thermal_shutoff_active
    )
    # Suspend misting and CO2 dosing (>15% above baseline exhaust) so airflow does not waste them.
    want_hum = needs.need_humidifying and not want_dehum and desired_exhaust <= (min_exhaust + 15.0)
    want_co2 = (
        ctx.light_decision.turn_on
        and not snapshot.growbox.contact_open
        and snapshot.growbox.co2_ppm is not None
        and snapshot.growbox.co2_ppm < 800.0
        and desired_exhaust <= (min_exhaust + 15.0)
    )

    # Elevate OFF commands to P0/P1 during safety events so _guarded_binary_command bypasses
    # min-on cycle guards and kills opposing heat/moisture sources immediately.
    hum_prio = (
        PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (needs.mold_risk and not want_hum)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    dehum_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (ctx.light_decision.thermal_shutoff_active and not want_dehum)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (needs.mold_risk and want_dehum)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    hum_cmds, dehum_cmds = _compute_mutually_exclusive_pair(
        snapshot,
        _MutuallyExclusiveSpec(
            primary_role=ActuatorRole.HUMIDIFIER,
            secondary_role=ActuatorRole.DEHUMIDIFIER,
            want_primary=want_hum,
            want_secondary=want_dehum,
            primary_prio=hum_prio,
            secondary_prio=dehum_prio,
            primary_active_reason="vpd_humidifying",
            secondary_active_reason="dehumidifying",
            target_level=targets.target_rh_pct.midpoint,
            empty_tank_ids=ctx.empty_tank_actuator_ids,
            primary_empty_reason="humidifier_tank_empty_or_idle",
            secondary_empty_reason="dehumidifier_tank_empty_or_idle",
        ),
    )
    commands.extend(hum_cmds)
    commands.extend(dehum_cmds)

    heater_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (ctx.light_decision.thermal_shutoff_active and not want_heater)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (needs.high_temp_override and not want_heater)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    cooler_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (ctx.light_decision.thermal_shutoff_active and want_cooler)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (needs.high_temp_override and want_cooler)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    heater_cmds, cooler_cmds = _compute_mutually_exclusive_pair(
        snapshot,
        _MutuallyExclusiveSpec(
            primary_role=ActuatorRole.HEATER,
            secondary_role=ActuatorRole.COOLER,
            want_primary=want_heater,
            want_secondary=want_cooler,
            primary_prio=heater_prio,
            secondary_prio=cooler_prio,
            primary_active_reason="heating",
            secondary_active_reason="active_cooling",
            target_level=needs.temp_band.midpoint,
        ),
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
        for co2 in by_role(snapshot.actuators, ActuatorRole.CO2_VALVE)
    )

    lung_demand = build_lung_room_demand(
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
            dehum_heat_blocked=dehum_heat_blocked,
            cooling_saturated=needs.cooling_saturated,
            drying_saturated=needs.drying_saturated,
            high_temp_override=(
                needs.high_temp_override or ctx.light_decision.thermal_shutoff_active
            ),
        ),
        plan_safety_events,
    )

    has_cooler = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.COOLER))
    has_heater = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.HEATER))
    has_dehum = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.DEHUMIDIFIER))
    has_hum = any(not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.HUMIDIFIER))

    actual_cooler_on = any(c.turn_on for c in cooler_cmds)
    actual_heater_on = any(c.turn_on for c in heater_cmds)
    actual_dehum_on = any(c.turn_on for c in dehum_cmds)
    actual_hum_on = any(c.turn_on for c in hum_cmds)
    # Do not report passive cooling/drying when exhaust is held at baseline to retain heat/RH.
    exhaust_retaining = exhaust_reason == "retain_heat_or_moisture"

    status, reason, prio = resolve_headline_status(
        HeadlineSignals(
            snapshot=snapshot,
            light_thermal_shutoff=ctx.light_decision.thermal_shutoff_active,
            leak_detected=ctx.leak_detected,
            empty_tank_detected=ctx.empty_tank_detected,
            manual_inspection_active=ctx.manual_inspection_active,
            lung_window_open=ctx.debounced_lung_window_open,
            in_pre_dark_purge=ctx.photo_win.in_pre_dark_purge and needs.can_vent_dry,
            want_cooler=has_cooler and (want_cooler or actual_cooler_on),
            need_cooling=needs.need_cooling,
            can_vent_cool=needs.can_vent_cool and not exhaust_retaining,
            want_heater=has_heater and (want_heater or actual_heater_on),
            need_heating=needs.need_heating,
            want_dehum=has_dehum and (want_dehum or actual_dehum_on),
            need_drying=needs.need_drying,
            can_vent_dry=needs.can_vent_dry and not exhaust_retaining,
            mold_risk=needs.mold_risk,
            want_hum=has_hum and (want_hum or actual_hum_on),
            need_humidifying=needs.need_humidifying,
            has_grow_metrics=ctx.grow_metrics is not None,
        )
    )
    return ClimatePlanResult(
        commands=tuple(commands),
        status=status,
        headline_reason=reason,
        active_priority=prio,
        pi_integral=round(pi_integral, 4),
        lung_demand=lung_demand,
        active_moisture_intervention=actual_hum_on or actual_dehum_on,
        unmet_flags=UnmetDemandFlags(
            dehum=(needs.drying_saturated or needs.mold_risk) and not actual_dehum_on,
            hum=needs.need_humidifying and not actual_hum_on,
            heat=needs.need_heating and not actual_heater_on,
            cool=(
                (needs.cooling_saturated and not actual_cooler_on)
                or needs.high_temp_override
                or ctx.light_decision.thermal_shutoff_active
            ),
        ),
        safety_events=tuple(plan_safety_events),
    )
