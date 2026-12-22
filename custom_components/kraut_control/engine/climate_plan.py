"""Pure climate, exhaust PI, circulation, tending, and appliance-interlock planner."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Final

from ..const import (
    DEFAULT_BREEZE_VARIATION_AMPLITUDE_PCT,
    DEFAULT_BREEZE_VARIATION_PERIOD_SECONDS,
    DEFAULT_BREEZE_VARIATION_STEP_PCT,
    DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
    DEFAULT_EXHAUST_SATURATION_RATIO,
    DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT,
    DEFAULT_HEAT_LIMITED_LIGHT_STEP_PCT,
    DEFAULT_HEAT_LIMITED_LIGHT_TRIGGER_ERR_C,
    DEFAULT_LEVEL_DEADBAND_PCT,
    DEFAULT_LIGHT_POWER_SETTLE_SECONDS,
    DEFAULT_LIMIT_MIN_DELTA_PCT,
    DEFAULT_ROOM_TO_TENT_GAIN,
    DEFAULT_STRATIFICATION_BOOST_MAX_STEP_PCT,
    DEFAULT_STRATIFICATION_BOOST_STEP_PCT,
    DEFAULT_STRATIFICATION_RH_DELTA_PCT,
    DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES,
    DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES,
    DEFAULT_TICK_INTERVAL_SECONDS,
    DEFAULT_TRANSITION_WINDOW_MINUTES,
    DEFAULT_VENT_TEMP_DEADBAND_C,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
)
from .capacity import CapacityTickSignals, evaluate_capacity_diagnostics
from .fusion import is_zone_stratified
from .lung_demand import LungDemandSignals, build_lung_room_demand, standby_lung_demand
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    CapacityState,
    ClimateConflict,
    ControllerStatus,
    GrowthPhase,
    LightIntensityMode,
    LimitedActuatorSummary,
    LimitInfo,
    LungRoomDemand,
    OperatingMode,
    PriorityTier,
    RangeBand,
    RoleLoadCounters,
    SafetyEvent,
    TickSnapshot,
    UnmetDemandFlags,
    ZoneEnvironment,
    ZoneKind,
    is_vpd_control_active,
)
from .photoperiod import (
    LightScheduleDecision,
    PhotoperiodWindow,
    evaluate_light_and_dark_guards,
    is_time_in_window,
)
from .psychrometrics import (
    compute_psychrometrics,
    does_intake_worsen_dryness,
    estimate_rh_at_temperature_pct,
    evaluate_ventilation_feasibility,
    would_dehumidifier_breach_temp_ceiling,
)
from .tick_status import (
    HeadlineSignals,
    TickContext,
    by_role,
    evaluate_limited_actuators,
    resolve_headline_status,
    resolve_transition_temp_band,
)

# Exhaust PI gains: % fan per °C or kPa error; integral ceiling scales dynamically to usable
# fan headroom so sustained errors reach effective_fan_cap without a fixed dead zone.
_KP_TEMP: Final = 16.0
_KP_VPD_LOW: Final = 90.0
_KI_EXHAUST: Final = 2.0
# Penalty weights match compute_stability_breakdown so P3 trade-offs agree with stability scoring.
_TEMP_URGENCY_WEIGHT: Final = 18.0
_VPD_URGENCY_WEIGHT: Final = 120.0
_RH_URGENCY_WEIGHT: Final = 4.0
_HUMIDIFIER_EXHAUST_HYSTERESIS_PCT: Final = 5.0
_SUNRISE_HEATER_BYPASS_DEFICIT_C: Final = -3.0
_SUNRISE_HEATER_HARD_FLOOR_MARGIN_C: Final = 1.0
_SUNSET_COOLER_BYPASS_EXCESS_C: Final = 2.5
_LAMP_WARMUP_EXTRA_HORIZON_MINUTES: Final = 15.0
_PRE_DARK_PURGE_FULL_RH_EXCESS_PCT: Final = 10.0
_PRE_DARK_PURGE_COLD_ABORT_MARGIN_C: Final = 0.3
_EXHAUST_SATURATION_RELEASE_RATIO: Final = 0.90
_DEHUM_SPARE_EXHAUST_CAP_RATIO: Final = 0.65
_COOLER_DEHUM_LOW_BAND_MARGIN_C: Final = 0.5
_DRYING_PASSIVE_EXHAUST_MARGIN_PCT: Final = 10.0
_DRYING_PASSIVE_PI_INTEGRAL_LIMIT: Final = 2.0
_VPD_HEADROOM_MIN_BAND_WIDTH_C: Final = 0.4
_VPD_HEADROOM_MARGIN_C: Final = 0.1
_VPD_HEADROOM_ACTIVE_OFFSET_C: Final = 0.25
_VPD_HEADROOM_HEATER_OFFSET_C: Final = 0.35
_VPD_HEADROOM_HEATER_RELEASE_OFFSET_C: Final = 0.15
_VPD_HEADROOM_MILD_ERR_KPA: Final = 0.15
_PASSIVE_HEAT_AUTHORITY_MARGIN_C: Final = 0.5
_PASSIVE_HEAT_STAGING_ERR_C: Final = -1.5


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
    exhaust_saturated_seconds: float = 0.0
    cooler_latched: bool = False
    heater_latched: bool = False
    dehumidifier_latched: bool = False
    humidifier_latched: bool = False
    lung_cool_assist_latched: bool = False
    lung_dehum_assist_latched: bool = False
    lung_cool_setpoint_offset_c: float = 0.0
    room_to_tent_gain: float = DEFAULT_ROOM_TO_TENT_GAIN
    lung_cool_baseline_room_temp_c: float | None = None
    lung_cool_baseline_tent_temp_c: float | None = None
    lung_cool_no_benefit: bool = False
    heat_limited_light_cut_pct: float = 0.0
    effective_light_level_pct: float | None = None
    safety_events: tuple[SafetyEvent, ...] = ()
    climate_conflict: ClimateConflict | None = None
    limited_actuators: tuple[LimitedActuatorSummary, ...] = ()
    limit_binding_seconds: tuple[tuple[str, float], ...] = ()
    saturation_active_seconds: tuple[tuple[str, float], ...] = ()
    role_load: tuple[tuple[str, RoleLoadCounters], ...] = ()
    capacity_states: tuple[tuple[str, CapacityState], ...] = ()


@dataclass(frozen=True, slots=True)
class _ClimateNeeds:
    """Evaluated thermal/moisture error signals and passive ventilation authority."""

    temp_band: RangeBand
    t_tent: float | None
    rh_tent: float | None
    temp_err: float
    vpd_err: float
    vpd_control_active: bool
    rh_deficit: float
    mold_risk: bool
    akf_ceiling_hit: bool
    high_temp_override: bool
    missing_temp_failsafe: bool
    lung_temp_unknown: bool
    need_cooling: bool
    need_heating: bool
    need_drying: bool
    need_humidifying: bool
    can_vent_cool: bool
    can_vent_heat: bool
    can_vent_dry: bool
    cooling_gradient_exhausted: bool
    drying_gradient_exhausted: bool
    intake_worsens_dryness: bool
    cooling_vs_humidity_share: float | None
    drying_vs_thermal_share: float | None
    pre_dark_humidity_risk: bool = False
    pre_dark_purge_active: bool = False
    pre_dark_purge_rh_excess: float = 0.0
    suppress_heater: bool = False
    suppress_cooler: bool = False
    passive_heat_allowed: bool = False
    passive_heat_sufficient: bool = False
    vpd_headroom_warm: bool = False
    vpd_headroom_cool: bool = False
    vpd_headroom_cool_err: float = 0.0


@dataclass(frozen=True, slots=True)
class _ExhaustPlan:
    """Computed exhaust fan commands, PI state, and authority/hold diagnostics."""

    commands: list[ActuatorCommand]
    desired_exhaust: float
    effective_fan_cap: float
    pi_integral: float
    exhaust_reason: str
    exhaust_priority: PriorityTier
    dry_cooling_constrained: bool
    hot_intake_drying_constrained: bool
    hold_constrained: bool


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
    primary_blocked_reason: str | None = None
    secondary_blocked_reason: str | None = None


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
    observed_any_light_on = any(light.is_on for light in light_actuators)
    emitted_codes: set[str] = set()
    # Evaluate dark-period guards once (door open + any observed light on) via photoperiod SSOT.
    for ev in evaluate_light_and_dark_guards(
        scheduled_on=light_decision.turn_on,
        observed_power_w=None,
        dark_period_light_leak_guard=snapshot.targets.dark_period_light_leak_guard,
        tent_door_open=snapshot.growbox.contact_open,
        maintenance_pause_active=manual_maint_active,
        in_dark_period=not photo_win.is_lights_on,
        target_level_pct=light_decision.level_pct,
        observed_light_on=observed_any_light_on,
        minutes_into_period=photo_win.minutes_into_period,
    ):
        emitted_codes.add(ev.code)
        safety_events.append(ev)

    # Check wattage plausibility across every bound grow-light actuator so a burnt second lamp
    # or stuck secondary relay is never masked by light_actuators[0]. Omit wattage during holds,
    # transitions, settle delay, or inspection dim to prevent false smart-plug lag faults.
    if light_decision.reason_key == "inspection_light_dim":
        return
    for light in light_actuators:
        if light.power_w is None:
            continue
        light_held = light.excluded or (
            light.manual_hold_until is not None and light.manual_hold_until > now
        )
        just_transitioned = light.is_on != light_decision.turn_on and (
            photo_win.minutes_into_period < 2.0
            or light_decision.thermal_shutoff_active
            or inspection_just_expired
            or maint_just_expired
            or phase_just_changed
        )
        recently_switched = (
            light.last_changed_at is not None
            and 0.0
            <= (now - light.last_changed_at).total_seconds()
            < DEFAULT_LIGHT_POWER_SETTLE_SECONDS
        )
        if light_held or just_transitioned or recently_switched:
            continue
        for ev in evaluate_light_and_dark_guards(
            scheduled_on=light_decision.turn_on,
            observed_power_w=light.power_w,
            dark_period_light_leak_guard=False,
            tent_door_open=False,
            in_dark_period=not photo_win.is_lights_on,
            target_level_pct=light_decision.level_pct,
            power_sensor_shared=light.power_sensor_shared,
        ):
            if ev.code not in emitted_codes:
                emitted_codes.add(ev.code)
                safety_events.append(ev)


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
        lung_cool_setpoint_offset_c=snapshot.counters.lung_cool_setpoint_offset_c,
        room_to_tent_gain=snapshot.counters.room_to_tent_gain,
        lung_cool_no_benefit=snapshot.counters.lung_cool_no_benefit,
        heat_limited_light_cut_pct=snapshot.counters.heat_limited_light_cut_pct,
        saturation_active_seconds=tuple(
            sorted(
                (k, v)
                for k, v in snapshot.counters.saturation_active_seconds
                if k.startswith("room_assist:") and v > 0.0
            )
        ),
        role_load=snapshot.counters.role_load,
    )


def _has_split_photoperiod(ctx: TickContext) -> bool:
    targets = ctx.snapshot.targets
    return not targets.lock_light_off and 0.0 < targets.hours_on < 24.0


def _resolve_transition_temp_band(ctx: TickContext) -> RangeBand:
    """Interpolate day/night temperature bands over the 45-min transition window."""
    return resolve_transition_temp_band(
        ctx.snapshot.targets,
        is_lights_on=ctx.photo_win.is_lights_on,
        minutes_into_period=ctx.photo_win.minutes_into_period,
    )


def _transition_feedforward_suppression(
    ctx: TickContext,
    *,
    t_tent: float | None,
    temp_err: float,
    high_temp_override: bool,
) -> tuple[bool, bool]:
    """Suppress post-lights-on heating and post-lights-off active cooling while lamp heat shifts."""
    if not _has_split_photoperiod(ctx) or t_tent is None:
        return False, False
    snapshot = ctx.snapshot
    targets = snapshot.targets
    cfg = snapshot.config
    mins = ctx.photo_win.minutes_into_period

    if ctx.photo_win.is_lights_on:
        # Bypass hold if error vs. interpolated band is large or tent falls below night hard floor.
        hard_cold_bypass = temp_err < _SUNRISE_HEATER_BYPASS_DEFICIT_C or (
            t_tent < targets.night_temp_c.low - _SUNRISE_HEATER_HARD_FLOOR_MARGIN_C
        )
        if hard_cold_bypass:
            return False, False
        hold_minutes = (
            max(0.0, cfg.sunrise_ramp_minutes) + DEFAULT_SUNRISE_HEATER_HOLD_EXTRA_MINUTES
        )
        if mins < hold_minutes:
            return True, False
        learned_rise = snapshot.counters.lamp_warmup_rise_c
        warmup_horizon = max(
            DEFAULT_TRANSITION_WINDOW_MINUTES,
            hold_minutes + _LAMP_WARMUP_EXTRA_HORIZON_MINUTES,
        )
        if learned_rise is not None and learned_rise > 0.0 and mins < warmup_horizon:
            remaining_rise = learned_rise * max(0.0, 1.0 - mins / warmup_horizon)
            if t_tent + remaining_rise >= targets.day_temp_c.low:
                return True, False
        return False, False

    # Post-lights-off: let lamp heat dissipate passively via exhaust before engaging active cooler.
    hard_hot_bypass = (
        high_temp_override
        or ctx.light_decision.thermal_shutoff_active
        or temp_err > _SUNSET_COOLER_BYPASS_EXCESS_C
    )
    if not hard_hot_bypass and mins < DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES:
        return False, True
    return False, False


def _evaluate_pre_dark_purge_need(
    ctx: TickContext,
    *,
    can_vent_dry: bool,
    t_tent: float | None,
) -> tuple[bool, bool, float]:
    """Evaluate pre-dark night-RH risk (blocks humidifying) and dry-exhaust purge need."""
    targets = ctx.snapshot.targets
    cold_abort = (
        t_tent is not None and t_tent < targets.day_temp_c.low - _PRE_DARK_PURGE_COLD_ABORT_MARGIN_C
    )
    if not ctx.photo_win.in_pre_dark_purge or cold_abort:
        return False, False, 0.0
    if ctx.grow_metrics is None:
        return True, can_vent_dry, _PRE_DARK_PURGE_FULL_RH_EXCESS_PCT
    predicted_night_rh = estimate_rh_at_temperature_pct(
        ctx.grow_metrics.air_temp_c,
        ctx.grow_metrics.relative_humidity_pct,
        targets.night_temp_c.midpoint,
    )
    rh_excess = predicted_night_rh - targets.target_rh_pct.high
    if rh_excess <= 0.0:
        return False, False, 0.0
    return True, can_vent_dry, round(rh_excess, 3)


def _is_dehum_heat_mitigated(
    ctx: TickContext,
    needs: _ClimateNeeds,
    *,
    has_exhaust: bool,
    exhaust_hold_constrained: bool,
    desired_exhaust: float,
    effective_fan_cap: float,
) -> bool:
    """Return True when compressor dehumidifier waste heat is helpful or safely removable (CG-09)."""
    if needs.need_heating:
        return True
    if (
        has_exhaust
        and needs.can_vent_cool
        and not needs.cooling_gradient_exhausted
        and not exhaust_hold_constrained
        and effective_fan_cap > 0.0
        and desired_exhaust < effective_fan_cap * _DEHUM_SPARE_EXHAUST_CAP_RATIO
    ):
        return True
    return (
        not ctx.photo_win.is_lights_on
        and _has_split_photoperiod(ctx)
        and ctx.photo_win.minutes_into_period < DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES
    )


def _evaluate_vpd_temp_headroom(
    *,
    vpd_active: bool,
    t_tent: float | None,
    rh_tent: float | None,
    temp_band: RangeBand,
    temp_err: float,
    vpd_err: float,
    target_rh_low: float,
    target_rh_high: float,
    can_vent_cool: bool,
    intake_worsens_dryness: bool,
    has_heat_source: bool,
    heater_headroom_latched: bool,
    blocked: bool,
) -> tuple[bool, bool, float]:
    """Use in-band temperature headroom to steer Leaf VPD before moving moisture."""
    if (
        blocked
        or not vpd_active
        or t_tent is None
        or temp_err != 0.0
        or (temp_band.high - temp_band.low) < _VPD_HEADROOM_MIN_BAND_WIDTH_C
    ):
        return False, False, 0.0
    warm_cutoff_offset = (
        _VPD_HEADROOM_HEATER_RELEASE_OFFSET_C
        if heater_headroom_latched
        else _VPD_HEADROOM_ACTIVE_OFFSET_C
    )
    if (
        has_heat_source
        and vpd_err < 0.0
        and rh_tent is not None
        and rh_tent <= target_rh_high
        and t_tent < temp_band.high - warm_cutoff_offset
    ):
        return True, False, 0.0
    if (
        vpd_err > 0.0
        and rh_tent is not None
        and rh_tent >= target_rh_low
        and can_vent_cool
        and not intake_worsens_dryness
        and t_tent > temp_band.low + _VPD_HEADROOM_ACTIVE_OFFSET_C
    ):
        cool_err = max(0.0, t_tent - (temp_band.low + _VPD_HEADROOM_MARGIN_C))
        return False, True, round(cool_err, 3)
    return False, False, 0.0


def _compute_heat_limited_light_cut(
    ctx: TickContext,
    needs: _ClimateNeeds,
    *,
    cooling_authority_used_up: bool,
) -> float:
    """Compute rate-limited P3 heat-limited light dimming cut % (opt-in)."""
    cfg = ctx.snapshot.config
    max_cut = max(0.0, min(MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT, cfg.heat_limited_light_max_cut_pct))
    if (
        max_cut <= 0.0
        or not ctx.photo_win.is_lights_on
        or not ctx.light_decision.turn_on
        or ctx.light_decision.thermal_shutoff_active
    ):
        return 0.0
    prev_cut = max(0.0, min(max_cut, ctx.snapshot.counters.heat_limited_light_cut_pct))
    # Freeze P3 cut while P1 thermal/missing-temp derating or temporary inspection dim owns the light.
    if (
        ctx.light_decision.thermal_dimming_active
        or ctx.light_decision.missing_temp_derating_active
        or ctx.light_decision.reason_key == "inspection_light_dim"
    ):
        return round(prev_cut, 2)
    # Scale per-tick cut step proportionally to dt_seconds so fast event-driven ticks cannot jump.
    dt_scale = (
        1.0
        if ctx.snapshot.counters.last_tick_utc is None
        else min(1.0, max(0.0, ctx.dt_seconds / DEFAULT_TICK_INTERVAL_SECONDS))
    )
    step = DEFAULT_HEAT_LIMITED_LIGHT_STEP_PCT * dt_scale
    if cooling_authority_used_up and needs.temp_err >= DEFAULT_HEAT_LIMITED_LIGHT_TRIGGER_ERR_C:
        return round(min(max_cut, prev_cut + step), 2)
    if needs.temp_err <= 0.0:
        return round(max(0.0, prev_cut - step), 2)
    return round(prev_cut, 2)


def _apply_heat_limited_light_dimming(
    commands: list[ActuatorCommand],
    ctx: TickContext,
    cut_pct: float,
) -> float:
    """Apply P3 heat-limited dim cut to grow-light commands without touching P0/P1 tiers."""
    base_level = ctx.light_decision.level_pct
    if (
        cut_pct <= 0.0
        or not ctx.light_decision.turn_on
        or ctx.light_decision.priority is not PriorityTier.P3_AGRONOMIC_TARGET
    ):
        return base_level
    floor = min(100.0, max(1.0, ctx.snapshot.config.min_dim_percent))
    dimmed_level = round(max(floor, base_level - cut_pct), 1)
    if dimmed_level >= base_level:
        return base_level
    for idx, cmd in enumerate(commands):
        if cmd.role is ActuatorRole.GROW_LIGHT and cmd.turn_on:
            commands[idx] = replace(
                cmd,
                level_pct=dimmed_level,
                reason_key="heat_limited_light_dimming",
                limit=None,
            )
    return dimmed_level


def _evaluate_climate_needs(
    ctx: TickContext,
    *,
    has_exhaust: bool,
    has_heater: bool,
    safety_events: list[SafetyEvent],
) -> _ClimateNeeds:
    snapshot = ctx.snapshot
    cfg = snapshot.config
    targets = snapshot.targets
    temp_band = _resolve_transition_temp_band(ctx)
    t_tent = snapshot.growbox.temperature_c
    rh_tent = snapshot.growbox.relative_humidity_pct

    lung_temp_c = snapshot.lung_room.temperature_c if snapshot.lung_room is not None else None
    lung_rh_pct = (
        snapshot.lung_room.relative_humidity_pct if snapshot.lung_room is not None else None
    )
    lung_temp_unknown = snapshot.lung_room is not None and lung_temp_c is None
    feasibility = (
        evaluate_ventilation_feasibility(
            source_zone=ZoneKind.LUNG_ROOM,
            source_temp_c=lung_temp_c,
            source_rh_pct=lung_rh_pct,
            target_zone=ZoneKind.GROWBOX,
            target_temp_c=t_tent,
            target_rh_pct=rh_tent,
        )
        if t_tent is not None and lung_temp_c is not None
        else None
    )

    mold_risk = False
    akf_ceiling_hit = False
    gb = snapshot.growbox
    # Decouple pure RH mold/AKF ceilings from grow_metrics so a temperature-sensor dropout
    # never blinds P1 mold protection; dew-point condensation still requires full psychrometrics.
    rh_candidates = [
        v
        for v in (
            ctx.grow_metrics.relative_humidity_pct if ctx.grow_metrics is not None else rh_tent,
            gb.mold_relative_humidity_pct,
        )
        if v is not None and math.isfinite(v)
    ]
    mold_rh = max(rh_candidates) if rh_candidates else None
    mold_condensation = False
    if ctx.grow_metrics is not None and mold_rh is not None:
        # P1 mold/dew-point always evaluates worst-case across canopy + lower (never less
        # conservative than fused grow_metrics regardless of P3 fusion_strategy).
        mold_temp = (
            min(ctx.grow_metrics.air_temp_c, gb.mold_temperature_c)
            if gb.mold_temperature_c is not None
            else ctx.grow_metrics.air_temp_c
        )
        mold_condensation = ctx.grow_metrics.condensation_risk
        if not mold_condensation and (
            mold_rh > ctx.grow_metrics.relative_humidity_pct
            or mold_temp < ctx.grow_metrics.air_temp_c
        ):
            leaf_delta = ctx.grow_metrics.leaf_temp_c - ctx.grow_metrics.air_temp_c
            mold_psych = compute_psychrometrics(
                mold_temp,
                mold_rh,
                leaf_temp_c=min(mold_temp, mold_temp + leaf_delta),
                min_dew_point_spread_c=targets.min_dew_point_spread_c,
            )
            mold_condensation = mold_psych.condensation_risk
    if mold_rh is not None:
        rh_breach = mold_rh > targets.effective_max_rh_pct
        mold_risk = mold_condensation or rh_breach
        akf_ceiling_hit = targets.akf_rh_cap_active and rh_breach
    if mold_risk and targets.phase in (GrowthPhase.LATE_FLOWER, GrowthPhase.DRYING):
        safety_events.append(
            SafetyEvent(
                code="botrytis_mold_ceiling",
                priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                message_key="high_humidity_or_dew_point_mold_guard",
            )
        )

    # Engage P1 thermal override even during lights-off or without grow lights, so quiet-hours
    # fan caps are lifted whenever canopy thermal temperature exceeds the thermal dimming start.
    thermal_temp_c = (
        snapshot.growbox.thermal_temperature_c
        if snapshot.growbox.thermal_temperature_c is not None
        else t_tent
    )
    high_temp_override = ctx.light_decision.thermal_dimming_active or (
        thermal_temp_c is not None
        and not ctx.light_decision.thermal_shutoff_active
        and thermal_temp_c > cfg.thermal_dim_start_c
        and cfg.thermal_critical_shutoff_c > cfg.thermal_dim_start_c
    )
    thermal_emergency = high_temp_override or ctx.light_decision.thermal_shutoff_active

    base_temp_err = temp_band.signed_error(t_tent) if t_tent is not None else 0.0
    if thermal_emergency:
        # Under vertical stratification, canopy thermal_temp_c can breach P1/P0 while fused
        # t_tent remains in band; drive cooling error from the hotter thermal channel so exhaust,
        # cooler, and Lung-Room AC engage together with light dimming/shutoff.
        thermal_over_band = (
            max(0.0, thermal_temp_c - temp_band.high) if thermal_temp_c is not None else 0.0
        )
        temp_err = max(base_temp_err, thermal_over_band)
    else:
        temp_err = base_temp_err
    vpd_active = is_vpd_control_active(
        is_lights_on=ctx.photo_win.is_lights_on,
        phase=targets.phase,
        target_vpd=targets.target_leaf_vpd_kpa,
    )
    vpd_err = (
        targets.target_leaf_vpd_kpa.signed_error(ctx.grow_metrics.leaf_vpd_kpa)
        if (ctx.grow_metrics is not None and vpd_active and targets.target_leaf_vpd_kpa is not None)
        else 0.0
    )
    rh_deficit = max(0.0, targets.target_rh_pct.low - rh_tent) if rh_tent is not None else 0.0
    rh_excess = max(0.0, rh_tent - targets.target_rh_pct.high) if rh_tent is not None else 0.0

    need_cooling = temp_err > 0.0 or thermal_emergency
    need_heating = temp_err < 0.0 and not thermal_emergency
    # When the tent is too cold and RH is at or below target_rh.high, low VPD is a purely thermal
    # artifact — heating back to target temperature raises VPD without stripping moisture.
    cold_low_vpd_only = (
        need_heating
        and not mold_risk
        and rh_tent is not None
        and rh_tent <= targets.target_rh_pct.high
    )
    need_drying = (
        mold_risk
        or (vpd_active and vpd_err < 0.0 and not cold_low_vpd_only)
        or (rh_tent is not None and rh_tent > targets.target_rh_pct.high)
    )

    # Without lung-room sensors on an axis, assume exhaust can help rather than stall.
    # Keep physical feasibility (can_vent_*) separate from the asymptotic authority floor
    # (*_gradient_exhausted) so the P-term holds steady airflow instead of dropping to
    # min_exhaust, while freezing PI windup and triggering appliance/room assist.
    can_vent_cool = (
        False
        if not has_exhaust
        else (
            True
            if (feasibility is None or not feasibility.temp_axis_known)
            else (
                feasibility.can_cool_target
                or (
                    thermal_emergency
                    and thermal_temp_c is not None
                    and lung_temp_c is not None
                    and lung_temp_c < thermal_temp_c - DEFAULT_VENT_TEMP_DEADBAND_C
                )
            )
        )
    )
    cooling_gradient_exhausted = not can_vent_cool or (
        feasibility is not None
        and feasibility.temp_axis_known
        and feasibility.cooling_authority_exhausted
    )
    can_vent_heat = (
        has_exhaust
        and feasibility is not None
        and feasibility.temp_axis_known
        and feasibility.can_heat_target
    )
    can_vent_dry = (
        False
        if not has_exhaust
        else (
            True
            if (feasibility is None or not feasibility.humidity_axis_known)
            else feasibility.can_dehumidify_target
        )
    )
    drying_gradient_exhausted = not can_vent_dry or (
        feasibility is not None
        and feasibility.humidity_axis_known
        and feasibility.drying_authority_exhausted
    )
    pre_dark_humidity_risk, pre_dark_purge_active, pre_dark_purge_rh_excess = (
        _evaluate_pre_dark_purge_need(
            ctx,
            can_vent_dry=can_vent_dry,
            t_tent=t_tent,
        )
    )
    suppress_heater, suppress_cooler = _transition_feedforward_suppression(
        ctx,
        t_tent=t_tent,
        temp_err=temp_err,
        high_temp_override=high_temp_override,
    )
    need_humidifying = (
        not mold_risk
        and not akf_ceiling_hit
        and not pre_dark_humidity_risk
        and not need_drying
        and (
            (vpd_active and vpd_err > 0.0)
            or (not vpd_active and rh_tent is not None and rh_tent < targets.target_rh_pct.low)
        )
    )
    intake_worsens_dryness = False
    if need_cooling and need_humidifying:
        if ctx.grow_metrics is not None and ctx.lung_metrics is not None:
            intake_worsens_dryness = does_intake_worsen_dryness(
                tent_temp_c=ctx.grow_metrics.air_temp_c,
                tent_rh_pct=ctx.grow_metrics.relative_humidity_pct,
                tent_leaf_temp_c=ctx.grow_metrics.leaf_temp_c,
                source_temp_c=ctx.lung_metrics.air_temp_c,
                source_rh_pct=ctx.lung_metrics.relative_humidity_pct,
                vpd_active=vpd_active,
                target_vpd_high_kpa=(
                    targets.target_leaf_vpd_kpa.high
                    if targets.target_leaf_vpd_kpa is not None
                    else None
                ),
            )
        else:
            intake_worsens_dryness = True

    cooling_vs_humidity_share: float | None = None
    if (
        need_cooling
        and need_humidifying
        and not high_temp_override
        and not ctx.light_decision.thermal_shutoff_active
    ):
        cool_urgency = temp_err * _TEMP_URGENCY_WEIGHT
        dry_urgency = max(
            vpd_err * _VPD_URGENCY_WEIGHT if vpd_active else 0.0,
            rh_deficit * _RH_URGENCY_WEIGHT,
        )
        if cool_urgency + dry_urgency > 0.0:
            cooling_vs_humidity_share = round(cool_urgency / (cool_urgency + dry_urgency), 4)

    drying_vs_thermal_share: float | None = None
    if need_drying and not mold_risk and (need_heating or (need_cooling and can_vent_heat)):
        humid_urgency = max(
            abs(min(0.0, vpd_err)) * _VPD_URGENCY_WEIGHT if vpd_active else 0.0,
            rh_excess * _RH_URGENCY_WEIGHT,
        )
        thermal_urgency = abs(temp_err) * _TEMP_URGENCY_WEIGHT
        if humid_urgency + thermal_urgency > 0.0:
            drying_vs_thermal_share = round(humid_urgency / (humid_urgency + thermal_urgency), 4)

    # CG-17: Use warm Lung-Room intake to passively heat a cold tent unless intake worsens high RH.
    passive_heat_allowed = (
        need_heating and can_vent_heat and not mold_risk and not (need_drying and not can_vent_dry)
    )
    passive_heat_sufficient = (
        passive_heat_allowed
        and lung_temp_c is not None
        and lung_temp_c >= temp_band.low + _PASSIVE_HEAT_AUTHORITY_MARGIN_C
    )
    # CG-23: Use in-band temperature headroom to nudge Leaf VPD before moving moisture.
    vpd_headroom_intake_dry = (
        does_intake_worsen_dryness(
            tent_temp_c=ctx.grow_metrics.air_temp_c,
            tent_rh_pct=ctx.grow_metrics.relative_humidity_pct,
            tent_leaf_temp_c=ctx.grow_metrics.leaf_temp_c,
            source_temp_c=ctx.lung_metrics.air_temp_c,
            source_rh_pct=ctx.lung_metrics.relative_humidity_pct,
            vpd_active=vpd_active,
            target_vpd_high_kpa=(
                targets.target_leaf_vpd_kpa.high
                if targets.target_leaf_vpd_kpa is not None
                else None
            ),
        )
        if (ctx.grow_metrics is not None and ctx.lung_metrics is not None)
        else True
    )
    vpd_headroom_warm, vpd_headroom_cool, vpd_headroom_cool_err = _evaluate_vpd_temp_headroom(
        vpd_active=vpd_active,
        t_tent=t_tent,
        rh_tent=rh_tent,
        temp_band=temp_band,
        temp_err=temp_err,
        vpd_err=vpd_err,
        target_rh_low=targets.target_rh_pct.low,
        target_rh_high=targets.target_rh_pct.high,
        can_vent_cool=can_vent_cool,
        intake_worsens_dryness=vpd_headroom_intake_dry,
        has_heat_source=has_heater or can_vent_heat or ctx.photo_win.is_lights_on,
        heater_headroom_latched=has_heater
        and snapshot.counters.heater_latched
        and not can_vent_heat,
        blocked=(
            mold_risk
            or akf_ceiling_hit
            or pre_dark_purge_active
            or high_temp_override
            or ctx.light_decision.thermal_shutoff_active
        ),
    )

    return _ClimateNeeds(
        temp_band=temp_band,
        t_tent=t_tent,
        rh_tent=rh_tent,
        temp_err=temp_err,
        vpd_err=vpd_err,
        vpd_control_active=vpd_active,
        rh_deficit=rh_deficit,
        mold_risk=mold_risk,
        akf_ceiling_hit=akf_ceiling_hit,
        high_temp_override=high_temp_override,
        missing_temp_failsafe=ctx.light_decision.missing_temp_derating_active,
        lung_temp_unknown=lung_temp_unknown,
        need_cooling=need_cooling,
        need_heating=need_heating,
        need_drying=need_drying,
        need_humidifying=need_humidifying,
        can_vent_cool=can_vent_cool,
        can_vent_heat=can_vent_heat,
        can_vent_dry=can_vent_dry,
        cooling_gradient_exhausted=cooling_gradient_exhausted,
        drying_gradient_exhausted=drying_gradient_exhausted,
        intake_worsens_dryness=intake_worsens_dryness,
        cooling_vs_humidity_share=cooling_vs_humidity_share,
        drying_vs_thermal_share=drying_vs_thermal_share,
        pre_dark_humidity_risk=pre_dark_humidity_risk,
        pre_dark_purge_active=pre_dark_purge_active,
        pre_dark_purge_rh_excess=pre_dark_purge_rh_excess,
        suppress_heater=suppress_heater,
        suppress_cooler=suppress_cooler,
        passive_heat_allowed=passive_heat_allowed,
        passive_heat_sufficient=passive_heat_sufficient,
        vpd_headroom_warm=vpd_headroom_warm,
        vpd_headroom_cool=vpd_headroom_cool,
        vpd_headroom_cool_err=vpd_headroom_cool_err,
    )


def _passive_exhaust_reason(needs: _ClimateNeeds) -> str:
    cooling_active = needs.need_cooling and needs.can_vent_cool
    drying_active = needs.need_drying and needs.can_vent_dry
    if cooling_active and drying_active:
        return "passive_exhaust_cooling_and_drying"
    if cooling_active:
        return "passive_exhaust_cooling"
    if needs.passive_heat_allowed and not drying_active:
        return "passive_exhaust_heating"
    if needs.vpd_headroom_cool and not drying_active:
        return "vpd_thermal_headroom_cooling"
    return "passive_exhaust_dehumidifying"


def _compute_exhaust_proportional(needs: _ClimateNeeds, *, rh_excess: float) -> float:
    """Compute unsigned P-term exhaust demand across cooling, drying, warm intake, and VPD shift."""
    terms = [0.0]
    if needs.need_cooling and needs.can_vent_cool:
        terms.append(needs.temp_err * _KP_TEMP)
    if needs.need_drying and needs.can_vent_dry and not needs.vpd_headroom_warm:
        terms.append(abs(min(0.0, needs.vpd_err)) * _KP_VPD_LOW)
        terms.append(rh_excess * 4.0)
    if needs.passive_heat_allowed:
        terms.append(abs(needs.temp_err) * _KP_TEMP)
    if needs.vpd_headroom_cool:
        terms.append(needs.vpd_headroom_cool_err * _KP_TEMP * 0.75)
    return max(terms)


def _compute_exhaust_plan(
    ctx: TickContext,
    needs: _ClimateNeeds,
    *,
    min_exhaust: float,
    max_exhaust: float,
    comfort_max_exhaust: float,
    has_heating_or_dehum: bool,
) -> _ExhaustPlan:
    """Compute PI-modulated exhaust fan commands with conflict balancing and anti-windup."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    now = snapshot.now_utc
    pi_integral = snapshot.counters.pi_integral_error
    rh_excess = (
        max(0.0, (needs.rh_tent or 0.0) - targets.target_rh_pct.high)
        if needs.need_drying and needs.can_vent_dry
        else 0.0
    )
    proportional = _compute_exhaust_proportional(needs, rh_excess=rh_excess)

    is_safety_override = (
        ctx.light_decision.thermal_shutoff_active
        or needs.high_temp_override
        or needs.mold_risk
        or needs.missing_temp_failsafe
    )
    effective_fan_cap = max_exhaust if is_safety_override else comfort_max_exhaust

    # Determine P3 conflict-balancing regimes before advancing PI integral to prevent windup.
    dry_cooling_balance = (
        not is_safety_override
        and not needs.pre_dark_purge_active
        and needs.need_cooling
        and needs.can_vent_cool
        and needs.need_humidifying
        and needs.intake_worsens_dryness
        and needs.cooling_vs_humidity_share is not None
    )
    hot_intake_drying_balance = (
        not is_safety_override
        and not needs.pre_dark_purge_active
        and needs.need_drying
        and needs.can_vent_dry
        and needs.need_cooling
        and needs.can_vent_heat
        and needs.drying_vs_thermal_share is not None
    )
    cold_drying_bare_balance = (
        not is_safety_override
        and not needs.pre_dark_purge_active
        and needs.need_heating
        and not needs.can_vent_heat
        and needs.need_drying
        and needs.can_vent_dry
        and not has_heating_or_dehum
        and needs.drying_vs_thermal_share is not None
    )
    retain_for_heating = (
        not is_safety_override
        and not needs.pre_dark_purge_active
        and (
            (needs.need_heating and not needs.can_vent_heat and not cold_drying_bare_balance)
            or (needs.vpd_headroom_warm and not needs.can_vent_heat)
        )
    )
    retain_for_humidifying = (
        not is_safety_override
        and not needs.pre_dark_purge_active
        and needs.need_humidifying
        and not needs.need_cooling
        and not needs.need_drying
        and not needs.vpd_headroom_cool
    )

    balance_share: float | None = None
    balance_reason: str | None = None
    if dry_cooling_balance:
        balance_share = needs.cooling_vs_humidity_share
        balance_reason = "balanced_exhaust_cooling_vs_humidity"
    elif hot_intake_drying_balance:
        balance_share = needs.drying_vs_thermal_share
        balance_reason = "balanced_exhaust_drying_vs_heat"
    elif cold_drying_bare_balance:
        balance_share = needs.drying_vs_thermal_share
        balance_reason = "balanced_exhaust_drying_vs_cold"

    balance_cap = (
        min_exhaust + balance_share * (effective_fan_cap - min_exhaust)
        if balance_share is not None
        else effective_fan_cap
    )

    can_integrate_cool = (
        needs.need_cooling and needs.can_vent_cool and not needs.cooling_gradient_exhausted
    )
    can_integrate_dry = (
        needs.need_drying
        and needs.can_vent_dry
        and not needs.drying_gradient_exhausted
        and not needs.vpd_headroom_warm
    )
    can_integrate_heat = needs.passive_heat_allowed and not needs.need_cooling
    # Freeze integral when lung-room temp is unknown or the gradient floor is reached so PI
    # never winds up blindly while the P-term keeps holding steady airflow (CG-03 / CG-11).
    can_integrate = (
        (can_integrate_cool or can_integrate_dry or can_integrate_heat)
        and not needs.lung_temp_unknown
        and not retain_for_heating
        and not retain_for_humidifying
    )
    exhaust_actuators = by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    exhaust_held = any(
        a.excluded or (a.manual_hold_until is not None and a.manual_hold_until > now)
        for a in exhaust_actuators
    )
    dt_scale = (
        min(4.0, max(0.1, ctx.dt_seconds / DEFAULT_TICK_INTERVAL_SECONDS))
        if ctx.dt_seconds > 0.0
        else 1.0
    )

    scaled_proportional = (
        proportional * balance_share if balance_share is not None else proportional
    )
    pre_step_target = min_exhaust + scaled_proportional + pi_integral * _KI_EXHAUST
    # Conditional-integration anti-windup: stop growing integral once output already hits cap.
    clamped_at_cap = pre_step_target >= balance_cap - 0.1
    clamped_by_balance = balance_share is not None and balance_share < 0.35

    # Freeze integral when ventilation lacks authority, is held, retains heat, or hits cap;
    # gently bleed integral when conflict strongly favors preserving moisture/temp.
    if clamped_by_balance:
        pi_integral = max(0.0, pi_integral * (0.8**dt_scale))
    elif proportional > 0.0 and can_integrate and not exhaust_held and not clamped_at_cap:
        raw_err = max(
            needs.temp_err if can_integrate_cool else 0.0,
            abs(needs.temp_err) if can_integrate_heat else 0.0,
            abs(min(0.0, needs.vpd_err)) * 3.0 if can_integrate_dry else 0.0,
            rh_excess * 0.2 if can_integrate_dry else 0.0,
        )
        if balance_share is not None:
            raw_err *= balance_share
        # Dynamic headroom cap removes the ~1.2 °C dead zone while preventing windup past cap.
        target_cap_integral = max(
            0.0, (balance_cap - min_exhaust - scaled_proportional) / _KI_EXHAUST
        )
        pi_integral = min(target_cap_integral, pi_integral + raw_err * 0.25 * dt_scale)
    elif not needs.need_cooling and not needs.need_drying and not needs.passive_heat_allowed:
        pi_integral = max(0.0, pi_integral * (0.6**dt_scale) - 0.5 * dt_scale)

    proportional_exhaust = (
        min(
            balance_cap,
            max(min_exhaust, min_exhaust + scaled_proportional + pi_integral * _KI_EXHAUST),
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
        retain_heat_or_moisture=retain_for_heating or retain_for_humidifying,
        balance_reason=balance_reason,
    )
    desired_exhaust = round(desired_exhaust, 1)
    exhaust_limit = _compute_exhaust_limit(
        ctx,
        needs,
        desired_exhaust=desired_exhaust,
        exhaust_reason=exhaust_reason,
        min_exhaust=min_exhaust,
        max_exhaust=max_exhaust,
        comfort_max_exhaust=comfort_max_exhaust,
        is_safety_override=is_safety_override,
        scaled_proportional=scaled_proportional,
        pi_integral=pi_integral,
        balance_share=balance_share,
        balance_cap=balance_cap,
        clamped_at_cap=clamped_at_cap,
        proportional=proportional,
    )

    # P0/P1 exhaust commands bypass manual holds in adapters/base.py; P2/P3 holds cap airflow.
    hold_constrained = False
    if not exhaust_prio.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
        for exh in exhaust_actuators:
            if exh.excluded:
                continue
            if exh.manual_hold_until is not None and exh.manual_hold_until > now:
                held_pct = (
                    (100.0 if exh.level_pct is None else max(0.0, exh.level_pct))
                    if exh.is_on
                    else 0.0
                )
                if held_pct < desired_exhaust - DEFAULT_LEVEL_DEADBAND_PCT:
                    hold_constrained = True
                    break

    exhaust_cmds = [
        ActuatorCommand(
            actuator_id=exh.actuator_id,
            role=ActuatorRole.EXHAUST_FAN,
            turn_on=desired_exhaust > 0.0,
            level_pct=desired_exhaust,
            priority=exhaust_prio,
            reason_key=exhaust_reason,
            limit=exhaust_limit,
        )
        for exh in exhaust_actuators
    ]
    return _ExhaustPlan(
        commands=exhaust_cmds,
        desired_exhaust=desired_exhaust,
        effective_fan_cap=effective_fan_cap,
        pi_integral=pi_integral,
        exhaust_reason=exhaust_reason,
        exhaust_priority=exhaust_prio,
        dry_cooling_constrained=dry_cooling_balance,
        hot_intake_drying_constrained=hot_intake_drying_balance,
        hold_constrained=hold_constrained,
    )


def _resolve_upper_cap_limit(
    *,
    unconstrained: float,
    applied: float,
    quiet_tighter: bool,
    max_cap: float,
) -> LimitInfo | None:
    """Return ``quiet_hours`` or ``user_max`` LimitInfo when an upper bound clips by >= 5 pp."""
    if quiet_tighter:
        without_quiet = min(max_cap, unconstrained)
        if without_quiet - applied >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return LimitInfo(
                kind="quiet_hours",
                unconstrained_pct=round(without_quiet, 1),
                applied_pct=applied,
            )
    if unconstrained - applied >= DEFAULT_LIMIT_MIN_DELTA_PCT:
        return LimitInfo(
            kind="user_max",
            unconstrained_pct=round(unconstrained, 1),
            applied_pct=applied,
        )
    return None


def _compute_exhaust_limit(
    ctx: TickContext,
    needs: _ClimateNeeds,
    *,
    desired_exhaust: float,
    exhaust_reason: str,
    min_exhaust: float,
    max_exhaust: float,
    comfort_max_exhaust: float,
    is_safety_override: bool,
    scaled_proportional: float,
    pi_integral: float,
    balance_share: float | None,
    balance_cap: float,
    clamped_at_cap: bool,
    proportional: float,
) -> LimitInfo | None:
    """Return user-limit metadata when exhaust is clipped by >= 5 pp."""
    if exhaust_reason in ("emergency_thermal_purge", "mold_guard_purge"):
        if 100.0 - desired_exhaust >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return LimitInfo(
                kind="user_max",
                unconstrained_pct=100.0,
                applied_pct=desired_exhaust,
                safety_purge_capped=True,
            )
        return None
    if exhaust_reason == "retain_heat_or_moisture":
        return (
            LimitInfo(kind="user_min", unconstrained_pct=0.0, applied_pct=desired_exhaust)
            if desired_exhaust >= DEFAULT_LIMIT_MIN_DELTA_PCT
            else None
        )
    if exhaust_reason == "odor_baseline":
        return None

    quiet_tighter = not is_safety_override and comfort_max_exhaust < max_exhaust
    raw_pi_demand = min_exhaust + scaled_proportional + pi_integral * _KI_EXHAUST

    if exhaust_reason == "pre_dark_purge":
        excess_scale = min(
            1.0, max(0.0, needs.pre_dark_purge_rh_excess) / _PRE_DARK_PURGE_FULL_RH_EXCESS_PCT
        )
        raw_purge = min_exhaust + max(0.0, 70.0 - min_exhaust) * excess_scale
        return _resolve_upper_cap_limit(
            unconstrained=min(100.0, max(raw_purge, raw_pi_demand)),
            applied=desired_exhaust,
            quiet_tighter=quiet_tighter,
            max_cap=max_exhaust,
        )

    if exhaust_reason == "missing_temp_failsafe_exhaust":
        raw_failsafe = max(min_exhaust, ctx.snapshot.config.missing_temp_exhaust_floor_pct)
        return _resolve_upper_cap_limit(
            unconstrained=min(100.0, max(raw_failsafe, raw_pi_demand)),
            applied=desired_exhaust,
            quiet_tighter=False,
            max_cap=max_exhaust,
        )

    if proportional <= 0.0:
        return None

    unconstrained_cap = (
        min_exhaust + balance_share * (100.0 - min_exhaust) if balance_share is not None else 100.0
    )
    max_balance_cap = (
        min_exhaust + balance_share * (max_exhaust - min_exhaust)
        if balance_share is not None
        else max_exhaust
    )
    # When conditional-integration anti-windup freezes PI at the cap, project the unconstrained
    # demand past balance_cap so sustained user-limited runs remain transparent (#25).
    if clamped_at_cap and desired_exhaust >= balance_cap - 0.1 and balance_cap < unconstrained_cap:
        unconstrained = min(
            unconstrained_cap,
            max(raw_pi_demand, balance_cap + max(DEFAULT_LIMIT_MIN_DELTA_PCT, scaled_proportional)),
        )
    else:
        unconstrained = min(unconstrained_cap, raw_pi_demand)

    return _resolve_upper_cap_limit(
        unconstrained=unconstrained,
        applied=desired_exhaust,
        quiet_tighter=quiet_tighter,
        max_cap=max_balance_cap,
    )


def _select_exhaust_setpoint(
    ctx: TickContext,
    needs: _ClimateNeeds,
    *,
    min_exhaust: float,
    max_exhaust: float,
    effective_fan_cap: float,
    proportional: float,
    proportional_exhaust: float,
    retain_heat_or_moisture: bool,
    balance_reason: str | None,
) -> tuple[float, PriorityTier, str]:
    if ctx.light_decision.thermal_shutoff_active:
        return max_exhaust, PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "emergency_thermal_purge"
    if needs.mold_risk and needs.can_vent_dry:
        return max_exhaust, PriorityTier.P1_CROP_AND_MOLD_GUARD, "mold_guard_purge"
    if needs.high_temp_override and (proportional > 0.0 or needs.can_vent_cool):
        override_exhaust = proportional_exhaust if proportional > 0.0 else max_exhaust
        return (
            override_exhaust,
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
            _passive_exhaust_reason(needs),
        )
    if needs.missing_temp_failsafe:
        # P1 fail-safe floor prevents exhaust from dropping to odor baseline while temp is blind.
        failsafe_floor = min(
            max_exhaust,
            max(min_exhaust, ctx.snapshot.config.missing_temp_exhaust_floor_pct),
        )
        return (
            max(failsafe_floor, proportional_exhaust),
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
            "missing_temp_failsafe_exhaust",
        )
    if needs.pre_dark_purge_active:
        # Scale preventive purge floor proportionally to predicted night RH excess (CG-08),
        # respecting quiet-hours comfort_max_exhaust via effective_fan_cap.
        excess_scale = min(
            1.0, max(0.0, needs.pre_dark_purge_rh_excess) / _PRE_DARK_PURGE_FULL_RH_EXCESS_PCT
        )
        scaled_purge = min_exhaust + max(0.0, 70.0 - min_exhaust) * excess_scale
        purge_floor = min(effective_fan_cap, max(min_exhaust, round(scaled_purge, 1)))
        return (
            max(purge_floor, proportional_exhaust),
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            "pre_dark_purge",
        )
    if retain_heat_or_moisture:
        return min_exhaust, PriorityTier.P3_AGRONOMIC_TARGET, "retain_heat_or_moisture"
    if proportional > 0.0:
        return (
            proportional_exhaust,
            PriorityTier.P3_AGRONOMIC_TARGET,
            balance_reason or _passive_exhaust_reason(needs),
        )
    return min_exhaust, PriorityTier.P3_AGRONOMIC_TARGET, "odor_baseline"


def _compute_stratification_boost_step_pct(env: ZoneEnvironment) -> float:
    """Scale P3 stratification circulation boost (+15..+30 pp, 5% steps) with ΔT/ΔRH severity."""
    t_sev = (
        min(
            1.0,
            max(
                0.0,
                (abs(env.stratification_temp_delta_c) - DEFAULT_STRATIFICATION_TEMP_DELTA_C)
                / DEFAULT_STRATIFICATION_TEMP_DELTA_C,
            ),
        )
        if env.stratification_temp_delta_c is not None
        else 0.0
    )
    rh_sev = (
        min(
            1.0,
            max(
                0.0,
                (abs(env.stratification_rh_delta_pct) - DEFAULT_STRATIFICATION_RH_DELTA_PCT)
                / DEFAULT_STRATIFICATION_RH_DELTA_PCT,
            ),
        )
        if env.stratification_rh_delta_pct is not None
        else 0.0
    )
    severity = max(t_sev, rh_sev)
    span = DEFAULT_STRATIFICATION_BOOST_MAX_STEP_PCT - DEFAULT_STRATIFICATION_BOOST_STEP_PCT
    raw_step = DEFAULT_STRATIFICATION_BOOST_STEP_PCT + severity * span
    # Quantize to 5% steps so minor sensor noise does not trigger continuous bus writes.
    step = DEFAULT_BREEZE_VARIATION_STEP_PCT
    return round(math.floor((raw_step / step) + 0.5) * step, 1)


def _compute_breeze_variation_pct(
    *,
    now_utc: datetime,
    base_pct: float,
    min_pct: float,
    max_pct: float,
) -> float:
    """Compute deterministic sinusoidal P3 breeze speed quantized to 5% steps."""
    period = DEFAULT_BREEZE_VARIATION_PERIOD_SECONDS
    phase = (2.0 * math.pi * (now_utc.timestamp() % period)) / period
    # Modulate unipolarly within [base_pct, min(max_pct, base_pct + amplitude)] so a baseline
    # equal to min_pct varies smoothly across the entire period instead of flat-clipping 50%.
    span = min(DEFAULT_BREEZE_VARIATION_AMPLITUDE_PCT, max(0.0, max_pct - base_pct))
    raw = base_pct + span * 0.5 * (1.0 + math.sin(phase))
    step = DEFAULT_BREEZE_VARIATION_STEP_PCT
    quantized = math.floor((raw / step) + 0.5) * step
    return round(min(max_pct, max(min_pct, quantized)), 1)


def _compute_circulation_limit(
    *,
    is_drying_locked: bool,
    boost_needed: bool,
    unconstrained_boost_pct: float,
    in_quiet: bool,
    p1_override: bool,
    mold_risk: bool,
    raw_max_circ: float,
    raw_drying_cap: float,
    circ_pct: float,
) -> LimitInfo | None:
    """Return LimitInfo when circulation boost demand is clipped by >= 5 pp."""
    if not boost_needed:
        return None
    if is_drying_locked:
        if in_quiet and not mold_risk and raw_drying_cap - circ_pct >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return LimitInfo(
                kind="quiet_hours",
                unconstrained_pct=round(raw_drying_cap, 1),
                applied_pct=circ_pct,
            )
        if raw_max_circ - circ_pct >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return LimitInfo(
                kind="drying_cap",
                unconstrained_pct=round(raw_max_circ, 1),
                applied_pct=circ_pct,
            )
        return _resolve_upper_cap_limit(
            unconstrained=100.0,
            applied=circ_pct,
            quiet_tighter=False,
            max_cap=100.0,
        )
    return _resolve_upper_cap_limit(
        unconstrained=unconstrained_boost_pct,
        applied=circ_pct,
        quiet_tighter=in_quiet and not p1_override,
        max_cap=raw_max_circ,
    )


def _compute_circulation_commands(
    snapshot: TickSnapshot,
    *,
    rh_tent: float | None,
    mold_risk: bool,
    in_quiet: bool,
    heat_boost: bool = False,
    high_temp_override: bool = False,
    stratification_boost: bool = False,
) -> list[ActuatorCommand]:
    """Compute canopy circulation breeze commands with Drying anti-case-hardening lock (CG-16)."""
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
    p1_override = mold_risk or high_temp_override
    comfort_max_circ = (
        max(effective_min_circ, min(raw_max_circ, cfg.quiet_max_circulation_pct))
        if (in_quiet and not p1_override)
        else max(effective_min_circ, raw_max_circ)
    )

    # Drying caps airflow to avoid case-hardening buds; mold_risk still enforces minimum
    # anti-stagnation breeze to prevent botrytis pockets.
    is_drying_locked = (
        targets.phase is GrowthPhase.DRYING or not targets.allow_circulation_humidity_boost
    )
    rh_boost = rh_tent is not None and rh_tent > targets.target_rh_pct.high + 3.0
    raw_drying_cap = min(raw_max_circ, cfg.drying_circulation_pct)
    unconstrained_boost_pct = 100.0
    breeze_pct: float | None = None
    if is_drying_locked:
        drying_cap = (
            min(raw_drying_cap, max(0.0, cfg.quiet_max_circulation_pct))
            if (in_quiet and not mold_risk)
            else raw_drying_cap
        )
        circ_pct = round(
            max(DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT, drying_cap) if mold_risk else drying_cap,
            1,
        )
        circ_reason = "drying_gentle_anti_case_hardening"
        circ_prio = (
            PriorityTier.P1_CROP_AND_MOLD_GUARD if mold_risk else PriorityTier.P3_AGRONOMIC_TARGET
        )
    elif mold_risk or high_temp_override:
        circ_pct = round(max(effective_min_circ, raw_max_circ), 1)
        circ_reason = "humidity_spike_canopy_boost" if mold_risk else "heat_spike_canopy_boost"
        circ_prio = PriorityTier.P1_CROP_AND_MOLD_GUARD
    # +3% RH hysteresis prevents hunting between baseline and canopy boost on sensor noise.
    elif rh_boost or heat_boost:
        circ_pct = round(comfort_max_circ, 1)
        circ_reason = "humidity_spike_canopy_boost" if rh_boost else "heat_spike_canopy_boost"
        circ_prio = PriorityTier.P3_AGRONOMIC_TARGET
    elif stratification_boost:
        # Proportional P3 mixing boost (+15..+30 pp) on vertical ΔT/ΔRH; respects quiet cap.
        strat_step = _compute_stratification_boost_step_pct(snapshot.growbox)
        unconstrained_boost_pct = round(min(100.0, effective_min_circ + strat_step), 1)
        circ_pct = round(min(comfort_max_circ, unconstrained_boost_pct), 1)
        circ_reason = "stratification_mixing_boost"
        circ_prio = PriorityTier.P3_AGRONOMIC_TARGET
    else:
        circ_pct = round(min(comfort_max_circ, effective_min_circ), 1)
        circ_reason = "canopy_baseline_breeze"
        circ_prio = PriorityTier.P3_AGRONOMIC_TARGET
        if (
            cfg.circulation_breeze_variation
            and circ_pct > 0.0
            and (comfort_max_circ - effective_min_circ) >= DEFAULT_BREEZE_VARIATION_STEP_PCT
        ):
            breeze_pct = _compute_breeze_variation_pct(
                now_utc=snapshot.now_utc,
                base_pct=circ_pct,
                min_pct=effective_min_circ,
                max_pct=comfort_max_circ,
            )

    circ_limit = _compute_circulation_limit(
        is_drying_locked=is_drying_locked,
        boost_needed=(
            mold_risk or high_temp_override or rh_boost or heat_boost or stratification_boost
        ),
        unconstrained_boost_pct=unconstrained_boost_pct,
        in_quiet=in_quiet,
        p1_override=p1_override,
        mold_risk=mold_risk,
        raw_max_circ=raw_max_circ,
        raw_drying_cap=raw_drying_cap,
        circ_pct=circ_pct,
    )

    commands: list[ActuatorCommand] = []
    for circ in by_role(snapshot.actuators, ActuatorRole.CIRCULATION_FAN):
        # Never duty-cycle pure on/off switch fans for breeze variation (relay wear + mold safety).
        use_breeze = breeze_pct is not None and not circ.is_binary
        cmd_pct = breeze_pct if use_breeze and breeze_pct is not None else circ_pct
        cmd_reason = "canopy_breeze_variation" if use_breeze else circ_reason
        commands.append(
            ActuatorCommand(
                actuator_id=circ.actuator_id,
                role=ActuatorRole.CIRCULATION_FAN,
                turn_on=cmd_pct > 0.0,
                level_pct=cmd_pct,
                priority=circ_prio,
                reason_key=cmd_reason,
                limit=circ_limit,
            )
        )
    return commands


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
                reason_key=spec.secondary_blocked_reason or "idle",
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
            reason_key=spec.primary_blocked_reason or "idle",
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
                else (
                    "mutual_exclusion_guard"
                    if spec.want_secondary
                    else (spec.secondary_blocked_reason or "idle")
                )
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
    needs = _evaluate_climate_needs(
        ctx,
        has_exhaust=has_exhaust,
        has_heater=has_heater,
        safety_events=plan_safety_events,
    )
    exhaust_plan = _compute_exhaust_plan(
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
    exhaust_reason = exhaust_plan.exhaust_reason
    dry_cooling_constrained = exhaust_plan.dry_cooling_constrained
    hot_intake_drying_constrained = exhaust_plan.hot_intake_drying_constrained
    commands.extend(exhaust_plan.commands)

    # Do not report passive cooling/drying when exhaust is held at baseline to retain heat/RH.
    exhaust_retaining = exhaust_reason == "retain_heat_or_moisture"

    # Unified exhaust-authority tracking: debounce sustained fan saturation at >= 95% of
    # effective cap for 3 min before escalating to Lung-Room assist, hold in the [90%, 95%)
    # hysteresis band, and decay linearly below 90% instead of hard-resetting on brief dips.
    exhaust_calling_for_cap = (
        has_exhaust
        and (needs.need_cooling or needs.need_drying)
        and not exhaust_retaining
        and not exhaust_plan.hold_constrained
        and effective_fan_cap > 0.0
    )
    exhaust_at_cap = (
        exhaust_calling_for_cap
        and desired_exhaust >= effective_fan_cap * DEFAULT_EXHAUST_SATURATION_RATIO
    )
    exhaust_in_sat_hysteresis = (
        exhaust_calling_for_cap
        and not exhaust_at_cap
        and desired_exhaust >= effective_fan_cap * _EXHAUST_SATURATION_RELEASE_RATIO
    )
    if exhaust_at_cap:
        exhaust_saturated_seconds = min(
            DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
            snapshot.counters.exhaust_saturated_seconds + ctx.dt_seconds,
        )
    elif exhaust_in_sat_hysteresis:
        exhaust_saturated_seconds = min(
            DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
            max(0.0, snapshot.counters.exhaust_saturated_seconds),
        )
    else:
        exhaust_saturated_seconds = max(
            0.0, snapshot.counters.exhaust_saturated_seconds - ctx.dt_seconds
        )
    exhaust_fan_saturated = (
        exhaust_at_cap or exhaust_in_sat_hysteresis
    ) and exhaust_saturated_seconds >= DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS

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

    # CG-15: Optional P3 heat-limited light dimming when cooling authority is exhausted.
    heat_limited_light_cut_pct = _compute_heat_limited_light_cut(
        ctx,
        needs,
        cooling_authority_used_up=cooling_authority_used_up,
    )
    effective_light_level_pct = _apply_heat_limited_light_dimming(
        commands,
        ctx,
        heat_limited_light_cut_pct,
    )
    # CG-16 & #23: Canopy circulation reacts to heat spikes, mold risk, and vertical stratification.
    stratified_now = is_zone_stratified(snapshot.growbox)
    commands.extend(
        _compute_circulation_commands(
            snapshot,
            rh_tent=needs.rh_tent,
            mold_risk=needs.mold_risk,
            in_quiet=in_quiet,
            heat_boost=cooling_authority_used_up,
            high_temp_override=(
                needs.high_temp_override or ctx.light_decision.thermal_shutoff_active
            ),
            stratification_boost=stratified_now,
        )
    )

    # Stage passive exhaust first; engage cooler when exhaust authority is used up, constrained
    # by a dry-humidity conflict, or near saturation (>=85% cap). Engage dehum when authority
    # is used up, intentionally held low to retain heat (compressor waste heat helps), or >=75%.
    # Tent appliances stay latched ON until crossing the band midpoint to avoid short-cycling
    # at band edges (CG-06), while safety/conflict guards always override immediately.
    temp_mid = needs.temp_band.midpoint
    cooler_continue_latch = (
        has_cooler
        and snapshot.counters.cooler_latched
        and needs.t_tent is not None
        and needs.t_tent > temp_mid
        and not needs.need_heating
        and not needs.suppress_cooler
    )
    cooler_for_temp = cooler_continue_latch or (
        needs.need_cooling
        and not needs.suppress_cooler
        and (
            cooling_authority_used_up
            or dry_cooling_constrained
            or desired_exhaust >= effective_fan_cap * 0.85
        )
    )
    # Block non-emergency dehumidification only when waste heat cannot be absorbed by heating
    # demand, spare cool exhaust headroom, or post-lights-off cooldown (CG-09).
    dehum_heat_mitigated = _is_dehum_heat_mitigated(
        ctx,
        needs,
        has_exhaust=has_exhaust,
        exhaust_hold_constrained=exhaust_plan.hold_constrained,
        desired_exhaust=desired_exhaust,
        effective_fan_cap=effective_fan_cap,
    )
    dehum_heat_blocked = (
        needs.t_tent is not None
        and not needs.mold_risk
        and would_dehumidifier_breach_temp_ceiling(needs.t_tent, needs.temp_band.high + 0.8)
        and not dehum_heat_mitigated
    )
    # Use tent cooler as latent dehumidifier when in-tent dehumidifier is heat-trapped (CG-09).
    cooler_for_dehum = (
        needs.need_drying
        and dehum_heat_blocked
        and has_cooler
        and not needs.need_heating
        and not needs.suppress_cooler
        and (
            needs.t_tent is None
            or needs.t_tent >= needs.temp_band.low + _COOLER_DEHUM_LOW_BAND_MARGIN_C
        )
    )
    want_cooler = cooler_for_temp or cooler_for_dehum
    heater_continue_latch = (
        has_heater
        and snapshot.counters.heater_latched
        and needs.t_tent is not None
        and needs.t_tent < temp_mid
        and not needs.need_cooling
        and not needs.suppress_heater
        and not needs.pre_dark_purge_active
        and not ctx.light_decision.thermal_shutoff_active
        and not needs.high_temp_override
    )
    # CG-17: Stage tent heater behind passive warm-intake exhaust when Lung Room can reach band.
    passive_heat_defers_heater = (
        needs.passive_heat_sufficient
        and not exhaust_plan.hold_constrained
        and desired_exhaust < effective_fan_cap * 0.75
        and needs.temp_err > _PASSIVE_HEAT_STAGING_ERR_C
    )
    # Allow mild in-band warming to raise Leaf VPD before engaging compressor dehumidifier;
    # release hysteresis at high - 0.15 °C avoids short-cycling at the -0.35 °C engage edge.
    vpd_heater_cutoff_offset = (
        _VPD_HEADROOM_HEATER_RELEASE_OFFSET_C
        if snapshot.counters.heater_latched
        else _VPD_HEADROOM_HEATER_OFFSET_C
    )
    vpd_headroom_heater = (
        needs.vpd_headroom_warm
        and has_heater
        and not needs.can_vent_heat
        and needs.t_tent is not None
        and needs.t_tent < needs.temp_band.high - vpd_heater_cutoff_offset
    )
    want_heater = (
        (
            heater_continue_latch
            or (needs.need_heating and not passive_heat_defers_heater)
            or vpd_headroom_heater
        )
        and not want_cooler
        and not needs.suppress_heater
        and not needs.pre_dark_purge_active
    )
    if (
        needs.vpd_control_active
        and ctx.grow_metrics is not None
        and targets.target_leaf_vpd_kpa is not None
    ):
        dehum_above_midpoint = (
            ctx.grow_metrics.leaf_vpd_kpa < targets.target_leaf_vpd_kpa.midpoint
            or (
                needs.rh_tent is not None
                and needs.rh_tent > targets.target_rh_pct.midpoint
                and ctx.grow_metrics.leaf_vpd_kpa < targets.target_leaf_vpd_kpa.high
            )
        )
        hum_below_midpoint = ctx.grow_metrics.leaf_vpd_kpa > targets.target_leaf_vpd_kpa.midpoint
    else:
        dehum_above_midpoint = (
            needs.rh_tent is not None and needs.rh_tent > targets.target_rh_pct.midpoint
        )
        hum_below_midpoint = (
            needs.rh_tent is not None and needs.rh_tent < targets.target_rh_pct.midpoint
        )
    dehum_continue_latch = (
        has_dehum
        and snapshot.counters.dehumidifier_latched
        and dehum_above_midpoint
        and not needs.need_humidifying
    )
    vpd_headroom_defers_dehum = (
        needs.vpd_headroom_warm and abs(needs.vpd_err) <= _VPD_HEADROOM_MILD_ERR_KPA
    )
    want_dehum = (
        (
            dehum_continue_latch
            or (
                needs.need_drying
                and not vpd_headroom_defers_dehum
                and (
                    drying_authority_used_up
                    or exhaust_retaining
                    or hot_intake_drying_constrained
                    or desired_exhaust >= effective_fan_cap * 0.75
                )
            )
        )
        and not dehum_heat_blocked
        and not ctx.light_decision.thermal_shutoff_active
    )

    # Allow in-tent humidification up to moderate exhaust (leveraging evaporative cooling) with a
    # 5% hysteresis band; suspend only during high-throughput exhaust or purge so mist isn't wasted.
    any_hum_currently_on = any(
        a.is_on and not a.excluded for a in by_role(snapshot.actuators, ActuatorRole.HUMIDIFIER)
    )
    hum_off_cap = max(min_exhaust + 35.0, effective_fan_cap * 0.65)
    hum_exhaust_cap = (
        hum_off_cap
        if any_hum_currently_on
        else max(min_exhaust + 15.0, hum_off_cap - _HUMIDIFIER_EXHAUST_HYSTERESIS_PCT)
    )
    hum_continue_latch = (
        has_hum
        and snapshot.counters.humidifier_latched
        and hum_below_midpoint
        and not needs.mold_risk
        and not needs.akf_ceiling_hit
        and not needs.pre_dark_humidity_risk
        and not needs.need_drying
    )
    vpd_headroom_defers_hum = (
        needs.vpd_headroom_cool and needs.vpd_err <= _VPD_HEADROOM_MILD_ERR_KPA
    )
    hum_demanded = hum_continue_latch or (needs.need_humidifying and not vpd_headroom_defers_hum)
    hum_exhaust_blocked = (
        hum_demanded
        and not want_dehum
        and not ctx.light_decision.thermal_shutoff_active
        and desired_exhaust > hum_exhaust_cap
    )
    want_hum = (
        hum_demanded
        and not want_dehum
        and not ctx.light_decision.thermal_shutoff_active
        and not hum_exhaust_blocked
    )

    hum_blocked_reason: str | None = (
        "pre_dark_purge"
        if needs.pre_dark_humidity_risk
        else ("humidifier_suspended_for_exhaust" if hum_exhaust_blocked else None)
    )
    dehum_blocked_reason: str | None = (
        "dehumidifier_heat_trap_guard" if (needs.need_drying and dehum_heat_blocked) else None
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
            primary_blocked_reason=hum_blocked_reason,
            secondary_blocked_reason=dehum_blocked_reason,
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
    cooler_active_reason = (
        "active_cooling_dehumidify"
        if (cooler_for_dehum and not cooler_for_temp)
        else "active_cooling"
    )
    heater_active_reason = (
        "vpd_thermal_headroom_heating"
        if (vpd_headroom_heater and not needs.need_heating and not heater_continue_latch)
        else "heating"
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
            primary_active_reason=heater_active_reason,
            secondary_active_reason=cooler_active_reason,
            target_level=(
                round(needs.temp_band.high - _VPD_HEADROOM_MARGIN_C, 1)
                if heater_active_reason == "vpd_thermal_headroom_heating"
                else needs.temp_band.midpoint
            ),
        ),
    )
    commands.extend(heater_cmds)
    commands.extend(cooler_cmds)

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
            dehum_heat_blocked=dehum_heat_blocked,
            cooling_saturated=cooling_authority_used_up,
            drying_saturated=drying_authority_used_up,
            high_temp_override=(
                needs.high_temp_override or ctx.light_decision.thermal_shutoff_active
            ),
            dry_cooling_constrained=dry_cooling_constrained,
            cooling_vs_humidity_share=needs.cooling_vs_humidity_share,
            temp_err=needs.temp_err,
            dt_seconds=ctx.dt_seconds,
            effective_temp_band=needs.temp_band,
            suppress_room_heat=needs.suppress_heater,
            suppress_room_cool=needs.suppress_cooler,
            has_tent_heater=has_heater,
            has_tent_humidifier=has_hum,
            tent_humidifier_blocked=hum_exhaust_blocked,
            vpd_err=needs.vpd_err,
            rh_deficit=needs.rh_deficit,
            co2_ppm=snapshot.growbox.co2_ppm,
        ),
        plan_safety_events,
    )
    lung_demand = lung_outcome.demand

    actual_cooler_on = any(c.turn_on for c in cooler_cmds)
    actual_heater_on = any(c.turn_on for c in heater_cmds)
    actual_dehum_on = any(c.turn_on for c in dehum_cmds)
    actual_hum_on = any(c.turn_on for c in hum_cmds)
    # Only latch when an appliance exists, was wanted, and is commanded ON (not min-on tail).
    new_cooler_latched = has_cooler and want_cooler and actual_cooler_on
    new_heater_latched = has_heater and want_heater and actual_heater_on
    new_dehum_latched = has_dehum and want_dehum and actual_dehum_on
    new_hum_latched = has_hum and want_hum and actual_hum_on

    climate_conflict: ClimateConflict | None
    if has_dehum and needs.need_drying and dehum_heat_blocked:
        climate_conflict = "dehumidifying_heat_trap"
    elif dry_cooling_constrained or (
        needs.need_cooling
        and needs.need_humidifying
        and needs.intake_worsens_dryness
        and (needs.high_temp_override or ctx.light_decision.thermal_shutoff_active)
    ):
        climate_conflict = "cooling_vs_humidifying"
    elif hot_intake_drying_constrained:
        climate_conflict = "drying_vs_hot_intake"
    elif (
        needs.need_heating and needs.need_drying and not needs.mold_risk and not needs.can_vent_heat
    ):
        climate_conflict = "heating_vs_dehumidifying"
    else:
        climate_conflict = None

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
            want_cooler=has_cooler and (want_cooler or actual_cooler_on),
            need_cooling=needs.need_cooling,
            can_vent_cool=needs.can_vent_cool and not exhaust_retaining,
            want_heater=has_heater and (want_heater or actual_heater_on),
            need_heating=needs.need_heating,
            can_vent_heat_sufficient=needs.passive_heat_sufficient and not exhaust_retaining,
            want_dehum=has_dehum and (want_dehum or actual_dehum_on),
            need_drying=needs.need_drying,
            can_vent_dry=needs.can_vent_dry and not exhaust_retaining,
            mold_risk=needs.mold_risk,
            want_hum=has_hum and (want_hum or actual_hum_on),
            need_humidifying=needs.need_humidifying,
            has_grow_metrics=ctx.grow_metrics is not None,
            missing_temp_failsafe=needs.missing_temp_failsafe,
        )
    )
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
    exhaust_limit_oob = (exhaust_has_upper_limit and exhaust_upper_oob) or (
        exhaust_has_min_limit and exhaust_lower_oob
    )
    circ_limit_oob = any(
        cmd.role is ActuatorRole.CIRCULATION_FAN and cmd.limit is not None for cmd in commands
    ) and (
        needs.mold_risk
        or needs.high_temp_override
        or ctx.light_decision.thermal_shutoff_active
        or cooling_authority_used_up
        or (needs.rh_tent is not None and needs.rh_tent > targets.target_rh_pct.high + 3.0)
    )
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

    rh_excess = (
        max(0.0, needs.rh_tent - targets.target_rh_pct.high) if needs.rh_tent is not None else 0.0
    )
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
        cap_role_load = snapshot.counters.role_load
        cap_sat_sec = snapshot.counters.saturation_active_seconds
        cap_states: tuple[tuple[str, CapacityState], ...] = ()
    else:
        capacity_outcome = evaluate_capacity_diagnostics(
            snapshot.counters,
            CapacityTickSignals(
                commands=tuple(commands),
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
                exhaust_user_capped=exhaust_has_upper_limit and exhaust_upper_oob,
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
        cap_role_load = capacity_outcome.role_load
        cap_sat_sec = capacity_outcome.saturation_active_seconds
        cap_states = capacity_outcome.capacity_states

    return ClimatePlanResult(
        commands=tuple(commands),
        status=status,
        headline_reason=reason,
        active_priority=prio,
        pi_integral=round(pi_integral, 4),
        exhaust_saturated_seconds=round(exhaust_saturated_seconds, 2),
        cooler_latched=new_cooler_latched,
        heater_latched=new_heater_latched,
        dehumidifier_latched=new_dehum_latched,
        humidifier_latched=new_hum_latched,
        lung_cool_assist_latched=lung_outcome.cool_assist_latched,
        lung_dehum_assist_latched=lung_outcome.dehum_assist_latched,
        lung_cool_setpoint_offset_c=lung_outcome.cool_setpoint_offset_c,
        room_to_tent_gain=lung_outcome.room_to_tent_gain,
        lung_cool_baseline_room_temp_c=lung_outcome.cool_baseline_room_temp_c,
        lung_cool_baseline_tent_temp_c=lung_outcome.cool_baseline_tent_temp_c,
        lung_cool_no_benefit=lung_outcome.cool_no_benefit,
        heat_limited_light_cut_pct=heat_limited_light_cut_pct,
        effective_light_level_pct=effective_light_level_pct,
        lung_demand=lung_demand,
        active_moisture_intervention=actual_hum_on or actual_dehum_on or exhaust_active_drying,
        unmet_flags=UnmetDemandFlags(
            dehum=drying_authority_used_up
            and not actual_dehum_on
            and not (cooler_for_dehum and actual_cooler_on),
            hum=needs.need_humidifying and not actual_hum_on and not vpd_headroom_defers_hum,
            heat=(
                needs.need_heating
                and not actual_heater_on
                and not (needs.passive_heat_sufficient and not exhaust_retaining)
            ),
            cool=(
                (cooling_authority_used_up and not actual_cooler_on)
                or needs.high_temp_override
                or ctx.light_decision.thermal_shutoff_active
            ),
            heat_humidity_conflict=climate_conflict == "cooling_vs_humidifying",
            user_capped_exhaust=exhaust_has_upper_limit and exhaust_upper_oob,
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
