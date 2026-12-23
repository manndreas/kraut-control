"""Pure tent appliance latch/interlock planning, heat-limited light dimming, and tending pause."""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Final

from ..const import (
    DEFAULT_HEAT_LIMITED_LIGHT_STEP_PCT,
    DEFAULT_HEAT_LIMITED_LIGHT_TRIGGER_ERR_C,
    DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES,
    DEFAULT_TICK_INTERVAL_SECONDS,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
)
from .climate_needs import (
    VPD_HEADROOM_HEATER_RELEASE_OFFSET_C,
    VPD_HEADROOM_MARGIN_C,
    ClimateNeeds,
    has_split_photoperiod,
)
from .cycle_guards import (
    MutuallyExclusiveSpec,
    compute_mutually_exclusive_pair,
    guarded_binary_command,
)
from .lung_demand import standby_lung_demand
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ClimateLoopState,
    ControllerStatus,
    LungRoomDemand,
    PriorityTier,
    RoleLoadCounters,
)
from .psychrometrics import rh_pct_for_leaf_vpd, would_dehumidifier_breach_temp_ceiling
from .tick_status import TickContext, by_role

_HUMIDIFIER_EXHAUST_HYSTERESIS_PCT: Final = 5.0
_DEHUM_SPARE_EXHAUST_CAP_RATIO: Final = 0.65
_COOLER_DEHUM_LOW_BAND_MARGIN_C: Final = 0.5
_VPD_HEADROOM_HEATER_OFFSET_C: Final = 0.35
_VPD_HEADROOM_MILD_ERR_KPA: Final = 0.15
_PASSIVE_HEAT_STAGING_ERR_C: Final = -1.5


@dataclass(frozen=True, slots=True)
class TendingPlan:
    """Gentle odor-safe exhaust/breeze and paused-appliance output during tending."""

    commands: tuple[ActuatorCommand, ...]
    status: ControllerStatus
    headline_reason: str
    lung_demand: LungRoomDemand
    climate_loop: ClimateLoopState
    saturation_active_seconds: tuple[tuple[str, float], ...]
    role_load: tuple[tuple[str, RoleLoadCounters], ...]


@dataclass(frozen=True, slots=True)
class TentAppliancePlan:
    """Computed tent heater/cooler/humidifier/dehumidifier commands, latches, and guards."""

    commands: tuple[ActuatorCommand, ...]
    cooler_latched: bool
    heater_latched: bool
    dehumidifier_latched: bool
    humidifier_latched: bool
    actual_cooler_on: bool
    actual_heater_on: bool
    actual_dehum_on: bool
    actual_hum_on: bool
    want_cooler: bool
    want_heater: bool
    want_dehum: bool
    want_hum: bool
    cooler_for_dehum: bool
    dehum_heat_blocked: bool
    hum_exhaust_blocked: bool
    vpd_headroom_defers_hum: bool


def build_tending_plan(
    ctx: TickContext,
    *,
    base_commands: list[ActuatorCommand],
    min_exhaust: float,
) -> TendingPlan:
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
    pause_status = (
        ControllerStatus.PAUSED_MAINTENANCE
        if ctx.manual_maint_active
        else ControllerStatus.PAUSED_DOOR_OPEN
    )
    prev_loop = snapshot.counters.climate_loop
    return TendingPlan(
        commands=tuple(commands),
        status=pause_status,
        headline_reason=(
            "maintenance_pause" if ctx.manual_maint_active else "door_open_auto_tending"
        ),
        lung_demand=standby_lung_demand(
            ctx.growbox_id,
            snapshot.targets.phase,
            cfg.lung_room_max_rh_pct,
            window_open=ctx.debounced_lung_window_open,
        ),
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


def _resolve_moisture_target_rh(ctx: TickContext, needs: ClimateNeeds) -> float:
    """Resolve equivalent target RH% for smart humidifiers/dehumidifiers across target modes."""
    targets = ctx.snapshot.targets
    if (
        needs.vpd_control_active
        and not targets.control_rh
        and ctx.grow_metrics is not None
        and targets.target_leaf_vpd_kpa is not None
    ):
        return rh_pct_for_leaf_vpd(
            ctx.grow_metrics.air_temp_c,
            ctx.grow_metrics.leaf_temp_c,
            targets.target_leaf_vpd_kpa.midpoint,
            max_rh_pct=max(30.0, targets.effective_max_rh_pct - 2.0),
        )
    if targets.control_rh:
        return targets.target_rh_pct.midpoint
    return round(max(30.0, targets.effective_max_rh_pct - 5.0), 1)


def _is_dehum_heat_mitigated(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_exhaust: bool,
    exhaust_hold_constrained: bool,
    desired_exhaust: float,
    effective_fan_cap: float,
) -> bool:
    """Return True when compressor dehumidifier waste heat is helpful or safely removable."""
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
        and has_split_photoperiod(ctx)
        and ctx.photo_win.minutes_into_period < DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES
    )


def compute_heat_limited_light_cut(
    ctx: TickContext,
    needs: ClimateNeeds,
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
    prev_cut = max(0.0, min(max_cut, ctx.snapshot.counters.climate_loop.heat_limited_light_cut_pct))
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


def apply_heat_limited_light_dimming(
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


def compute_tent_appliance_plan(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_exhaust: bool,
    has_cooler: bool,
    has_heater: bool,
    has_dehum: bool,
    has_hum: bool,
    min_exhaust: float,
    desired_exhaust: float,
    effective_fan_cap: float,
    exhaust_retaining: bool,
    exhaust_hold_constrained: bool,
    dry_cooling_constrained: bool,
    hot_intake_drying_constrained: bool,
    cooling_authority_used_up: bool,
    drying_authority_used_up: bool,
) -> TentAppliancePlan:
    """Compute mutually exclusive tent appliance commands, latches, and heat-trap guards."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    prev_loop = snapshot.counters.climate_loop

    # Stage passive exhaust first; engage cooler when exhaust authority is used up, constrained
    # by a dry-humidity conflict, or near saturation (>=85% cap). Engage dehum when authority
    # is used up, intentionally held low to retain heat (compressor waste heat helps), or >=75%.
    # Tent appliances stay latched ON until crossing the band midpoint to avoid short-cycling
    # at band edges, while safety/conflict guards always override immediately.
    temp_mid = needs.temp_band.midpoint
    cooler_continue_latch = (
        targets.control_temperature
        and has_cooler
        and prev_loop.cooler_latched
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
    # demand, spare cool exhaust headroom, or post-lights-off cooldown.
    dehum_heat_mitigated = _is_dehum_heat_mitigated(
        ctx,
        needs,
        has_exhaust=has_exhaust,
        exhaust_hold_constrained=exhaust_hold_constrained,
        desired_exhaust=desired_exhaust,
        effective_fan_cap=effective_fan_cap,
    )
    dehum_temp_ceiling = (
        needs.temp_band.high + 0.8
        if targets.control_temperature
        else snapshot.config.thermal_dim_start_c
    )
    dehum_heat_blocked = (
        needs.t_tent is not None
        and not needs.mold_risk
        and would_dehumidifier_breach_temp_ceiling(needs.t_tent, dehum_temp_ceiling)
        and not dehum_heat_mitigated
    )
    # Use tent cooler as latent dehumidifier when in-tent dehumidifier is heat-trapped.
    cooler_dehum_floor = (
        needs.temp_band.low + _COOLER_DEHUM_LOW_BAND_MARGIN_C
        if targets.control_temperature
        else 18.0
    )
    cooler_for_dehum = (
        needs.need_drying
        and dehum_heat_blocked
        and has_cooler
        and not needs.need_heating
        and not needs.suppress_cooler
        and (needs.t_tent is None or needs.t_tent >= cooler_dehum_floor)
    )
    want_cooler = cooler_for_temp or cooler_for_dehum
    heater_continue_latch = (
        targets.control_temperature
        and has_heater
        and prev_loop.heater_latched
        and needs.t_tent is not None
        and needs.t_tent < temp_mid
        and not needs.need_cooling
        and not needs.suppress_heater
        and not needs.pre_dark_purge_active
        and not ctx.light_decision.thermal_shutoff_active
        and not needs.high_temp_override
    )
    # Stage tent heater behind passive warm-intake exhaust when Lung Room can reach band.
    passive_heat_defers_heater = (
        needs.passive_heat_sufficient
        and not exhaust_hold_constrained
        and desired_exhaust < effective_fan_cap * 0.75
        and needs.temp_err > _PASSIVE_HEAT_STAGING_ERR_C
    )
    # Allow mild in-band warming to raise Leaf VPD before engaging compressor dehumidifier;
    # release hysteresis at high - 0.15 °C avoids short-cycling at the -0.35 °C engage edge.
    vpd_heater_cutoff_offset = (
        VPD_HEADROOM_HEATER_RELEASE_OFFSET_C
        if prev_loop.heater_latched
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
                targets.control_rh
                and needs.rh_tent is not None
                and needs.rh_tent > targets.target_rh_pct.midpoint
                and ctx.grow_metrics.leaf_vpd_kpa < targets.target_leaf_vpd_kpa.high
            )
        )
        hum_below_midpoint = ctx.grow_metrics.leaf_vpd_kpa > targets.target_leaf_vpd_kpa.midpoint
    else:
        # In pure temp_only mode (control_rh=False), hold a 3 %RH hysteresis below the P1 ceiling
        # so compressor dehumidifiers do not short-cycle across the mold/AKF threshold edge.
        dehum_above_midpoint = needs.rh_tent is not None and (
            needs.rh_tent > targets.target_rh_pct.midpoint
            if targets.control_rh
            else needs.rh_tent > max(30.0, targets.effective_max_rh_pct - 3.0)
        )
        hum_below_midpoint = (
            targets.control_rh
            and needs.rh_tent is not None
            and needs.rh_tent < targets.target_rh_pct.midpoint
        )
    dehum_continue_latch = (
        has_dehum
        and prev_loop.dehumidifier_latched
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
        and prev_loop.humidifier_latched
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

    # Elevate OFF commands to P0/P1 during safety events so cycle guards bypass min-on timers
    # and kill opposing heat/moisture sources immediately.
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
    moisture_target_level = _resolve_moisture_target_rh(ctx, needs)
    hum_cmds, dehum_cmds = compute_mutually_exclusive_pair(
        snapshot,
        MutuallyExclusiveSpec(
            primary_role=ActuatorRole.HUMIDIFIER,
            secondary_role=ActuatorRole.DEHUMIDIFIER,
            want_primary=want_hum,
            want_secondary=want_dehum,
            primary_prio=hum_prio,
            secondary_prio=dehum_prio,
            primary_active_reason="vpd_humidifying",
            secondary_active_reason="dehumidifying",
            target_level=moisture_target_level,
            empty_tank_ids=ctx.empty_tank_actuator_ids,
            primary_empty_reason="humidifier_tank_empty_or_idle",
            secondary_empty_reason="dehumidifier_tank_empty_or_idle",
            primary_blocked_reason=hum_blocked_reason,
            secondary_blocked_reason=dehum_blocked_reason,
        ),
    )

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
    heater_cmds, cooler_cmds = compute_mutually_exclusive_pair(
        snapshot,
        MutuallyExclusiveSpec(
            primary_role=ActuatorRole.HEATER,
            secondary_role=ActuatorRole.COOLER,
            want_primary=want_heater,
            want_secondary=want_cooler,
            primary_prio=heater_prio,
            secondary_prio=cooler_prio,
            primary_active_reason=heater_active_reason,
            secondary_active_reason=cooler_active_reason,
            target_level=(
                round(needs.temp_band.high - VPD_HEADROOM_MARGIN_C, 1)
                if heater_active_reason == "vpd_thermal_headroom_heating"
                else (
                    needs.temp_band.midpoint
                    if targets.control_temperature
                    else round(snapshot.config.thermal_dim_start_c - 2.0, 1)
                )
            ),
        ),
    )

    actual_cooler_on = any(c.turn_on for c in cooler_cmds)
    actual_heater_on = any(c.turn_on for c in heater_cmds)
    actual_dehum_on = any(c.turn_on for c in dehum_cmds)
    actual_hum_on = any(c.turn_on for c in hum_cmds)
    # Only latch when an appliance exists, was wanted, and is commanded ON (not min-on tail).
    return TentAppliancePlan(
        commands=(*hum_cmds, *dehum_cmds, *heater_cmds, *cooler_cmds),
        cooler_latched=has_cooler and want_cooler and actual_cooler_on,
        heater_latched=has_heater and want_heater and actual_heater_on,
        dehumidifier_latched=has_dehum and want_dehum and actual_dehum_on,
        humidifier_latched=has_hum and want_hum and actual_hum_on,
        actual_cooler_on=actual_cooler_on,
        actual_heater_on=actual_heater_on,
        actual_dehum_on=actual_dehum_on,
        actual_hum_on=actual_hum_on,
        want_cooler=want_cooler,
        want_heater=want_heater,
        want_dehum=want_dehum,
        want_hum=want_hum,
        cooler_for_dehum=cooler_for_dehum,
        dehum_heat_blocked=dehum_heat_blocked,
        hum_exhaust_blocked=hum_exhaust_blocked,
        vpd_headroom_defers_hum=vpd_headroom_defers_hum,
    )
