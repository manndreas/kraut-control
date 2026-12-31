"""Pure tent appliance latch/interlock planning and heat-limited light dimming."""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Final

from ..coercion import clamp_finite_float, is_finite_number, strict_finite_float
from ..const import (
    DEFAULT_HEAT_LIMITED_LIGHT_STEP_PCT,
    DEFAULT_HEAT_LIMITED_LIGHT_TRIGGER_ERR_C,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES,
    DEFAULT_THERMAL_DIM_START_TEMP_C,
    DEFAULT_TICK_INTERVAL_SECONDS,
    MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
)
from .climate_needs import (
    VPD_HEADROOM_HEATER_RELEASE_OFFSET_C,
    VPD_HEADROOM_MARGIN_C,
    ClimateNeeds,
)
from .cycle_guards import (
    MutuallyExclusiveSpec,
    compute_mutually_exclusive_pair,
)
from .exhaust_and_air import ExhaustPlan
from .models import (
    ActuatorCommand,
    ActuatorRole,
    PriorityTier,
    by_role,
    has_active_role,
)
from .psychrometrics import rh_pct_for_leaf_vpd, would_dehumidifier_breach_temp_ceiling
from .tick_status import TickContext

_HUMIDIFIER_EXHAUST_HYSTERESIS_PCT: Final = 5.0
_HUMIDIFIER_EXHAUST_OFF_MARGIN_PCT: Final = 35.0
_HUMIDIFIER_EXHAUST_MIN_ON_MARGIN_PCT: Final = 15.0
_HUMIDIFIER_EXHAUST_CAP_RATIO: Final = 0.65
_DEHUM_SPARE_EXHAUST_CAP_RATIO: Final = 0.65
_DEHUM_EXHAUST_STAGING_RATIO: Final = 0.75
_COOLER_EXHAUST_STAGING_RATIO: Final = 0.85
_PASSIVE_HEAT_EXHAUST_STAGING_RATIO: Final = 0.75
_DEHUM_TEMP_CEILING_MARGIN_C: Final = 0.8
_DEHUM_CEILING_HYSTERESIS_RH_PCT: Final = 3.0
_HUMIDIFIER_MOLD_BLOCK_MARGIN_RH_PCT: Final = 2.0
_MIN_MOISTURE_TARGET_RH_PCT: Final = 30.0
_COOLER_DEHUM_LOW_BAND_MARGIN_C: Final = 0.5
_COOLER_DEHUM_UNCONTROLLED_FLOOR_C: Final = 18.0
_VPD_HEADROOM_HEATER_OFFSET_C: Final = 0.35
_VPD_HEADROOM_MILD_ERR_KPA: Final = 0.15
_PASSIVE_HEAT_STAGING_ERR_C: Final = -1.5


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


@dataclass(frozen=True, slots=True)
class _ThermalApplianceOutcome:
    """Internal thermal appliance command and intent bundle."""

    heater_cmds: list[ActuatorCommand]
    cooler_cmds: list[ActuatorCommand]
    want_heater: bool
    want_cooler: bool
    cooler_for_dehum: bool


@dataclass(frozen=True, slots=True)
class _MoistureApplianceOutcome:
    """Internal moisture appliance command and intent bundle."""

    hum_cmds: list[ActuatorCommand]
    dehum_cmds: list[ActuatorCommand]
    want_hum: bool
    want_dehum: bool
    hum_exhaust_blocked: bool
    vpd_headroom_defers_hum: bool


def _sanitize_thermal_dim_start_c(value: float) -> float:
    """Return finite thermal dimming threshold or safe default when non-finite."""
    return float(value) if is_finite_number(value) else DEFAULT_THERMAL_DIM_START_TEMP_C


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
            max_rh_pct=max(_MIN_MOISTURE_TARGET_RH_PCT, targets.effective_max_rh_pct - 2.0),
        )
    if targets.control_rh:
        return targets.target_rh_pct.midpoint
    return round(max(_MIN_MOISTURE_TARGET_RH_PCT, targets.effective_max_rh_pct - 5.0), 1)


def _is_dehum_heat_mitigated(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_exhaust: bool,
    exhaust_plan: ExhaustPlan,
) -> bool:
    """Return True when compressor dehumidifier waste heat is helpful or safely removable."""
    # Never treat compressor waste heat as mitigated during P0/P1 canopy thermal emergencies.
    if needs.high_temp_override or ctx.light_decision.thermal_shutoff_active:
        return False
    if needs.need_heating:
        return True
    if (
        has_exhaust
        and needs.can_vent_cool
        and not needs.cooling_gradient_exhausted
        and not exhaust_plan.hold_constrained
        and exhaust_plan.effective_fan_cap > 0.0
        and exhaust_plan.desired_exhaust
        < exhaust_plan.effective_fan_cap * _DEHUM_SPARE_EXHAUST_CAP_RATIO
    ):
        return True
    return (
        not ctx.photo_win.is_lights_on
        and ctx.snapshot.targets.is_split_photoperiod
        and ctx.photo_win.minutes_into_period < DEFAULT_SUNSET_COOL_SUPPRESS_MINUTES
        and (needs.suppress_cooler or not ctx.snapshot.targets.control_temperature)
    )


def compute_heat_limited_light_cut(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    cooling_authority_used_up: bool,
) -> float:
    """Compute rate-limited P3 heat-limited light dimming cut % (opt-in)."""
    cfg = ctx.snapshot.config
    max_cut = clamp_finite_float(
        cfg.heat_limited_light_max_cut_pct,
        minimum=0.0,
        maximum=MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    )
    if (
        max_cut <= 0.0
        or not ctx.photo_win.is_lights_on
        or not ctx.light_decision.turn_on
        or ctx.light_decision.thermal_shutoff_active
    ):
        return 0.0
    prev_cut = clamp_finite_float(
        ctx.snapshot.counters.climate_loop.heat_limited_light_cut_pct,
        minimum=0.0,
        maximum=max_cut,
    )
    # Freeze P3 cut while P1 derating, pending temp debounce, inspection dim, or non-finite temp.
    if (
        ctx.light_decision.thermal_dimming_active
        or ctx.light_decision.missing_temp_derating_active
        or needs.missing_temp_pending
        or ctx.light_decision.reason_key == "inspection_light_dim"
        or not is_finite_number(needs.temp_err)
    ):
        return round(prev_cut, 2)
    # Scale per-tick cut step proportionally to dt_seconds so fast event-driven ticks cannot jump.
    dt_scale = (
        1.0
        if ctx.snapshot.counters.last_tick_utc is None
        else clamp_finite_float(
            ctx.dt_seconds / DEFAULT_TICK_INTERVAL_SECONDS,
            minimum=0.0,
            maximum=1.0,
        )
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
    effective_cut = clamp_finite_float(
        cut_pct,
        minimum=0.0,
        maximum=MAX_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    )
    if (
        effective_cut <= 0.0
        or not is_finite_number(base_level)
        or not ctx.light_decision.turn_on
        or ctx.light_decision.priority is not PriorityTier.P3_AGRONOMIC_TARGET
    ):
        return base_level
    safe_min_dim = (
        float(ctx.snapshot.config.min_dim_percent)
        if is_finite_number(ctx.snapshot.config.min_dim_percent)
        else DEFAULT_MIN_DIM_PERCENT
    )
    floor = min(100.0, max(1.0, safe_min_dim))
    dimmed_level = round(max(floor, base_level - effective_cut), 1)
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


def _resolve_moisture_latch_edges(
    ctx: TickContext,
    needs: ClimateNeeds,
) -> tuple[bool, bool]:
    """Return ``(dehum_above_midpoint, hum_below_midpoint)`` latch release checks."""
    targets = ctx.snapshot.targets
    ceiling_release_rh = max(
        _MIN_MOISTURE_TARGET_RH_PCT,
        targets.effective_max_rh_pct - _DEHUM_CEILING_HYSTERESIS_RH_PCT,
    )
    # In pure temp_only mode (control_rh=False) or cold-tent low-VPD conditions, use RH hysteresis
    # instead of cold-skewed Leaf VPD so latched dehumidifiers neither strip cold air nor chatter.
    rh_dehum_above = needs.rh_tent is not None and (
        needs.rh_tent > targets.target_rh_pct.midpoint
        if targets.control_rh
        else needs.rh_tent > ceiling_release_rh
    )
    if (
        needs.vpd_control_active
        and ctx.grow_metrics is not None
        and targets.target_leaf_vpd_kpa is not None
    ):
        if needs.need_heating and not needs.mold_risk:
            dehum_above_midpoint = rh_dehum_above
        else:
            dehum_above_midpoint = (
                ctx.grow_metrics.leaf_vpd_kpa < targets.target_leaf_vpd_kpa.midpoint
                or (
                    targets.control_rh
                    and needs.rh_tent is not None
                    and needs.rh_tent > targets.target_rh_pct.midpoint
                    and ctx.grow_metrics.leaf_vpd_kpa < targets.target_leaf_vpd_kpa.high
                )
                or (
                    not targets.control_rh
                    and needs.rh_tent is not None
                    and needs.rh_tent > ceiling_release_rh
                )
            )
        hum_below_midpoint = ctx.grow_metrics.leaf_vpd_kpa > targets.target_leaf_vpd_kpa.midpoint
        return dehum_above_midpoint, hum_below_midpoint
    hum_below_midpoint = (
        targets.control_rh
        and needs.rh_tent is not None
        and needs.rh_tent < targets.target_rh_pct.midpoint
    )
    return rh_dehum_above, hum_below_midpoint


def _evaluate_cooler_intent(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_cooler: bool,
    exhaust_plan: ExhaustPlan,
    cooling_authority_used_up: bool,
    dehum_heat_blocked: bool,
    dehum_staging_demanded: bool,
) -> tuple[bool, bool, bool]:
    """Evaluate tent cooler demand ``(want_cooler, cooler_for_temp, cooler_for_dehum)``."""
    targets = ctx.snapshot.targets
    prev_loop = ctx.snapshot.counters.climate_loop
    cooler_continue_latch = (
        targets.control_temperature
        and has_cooler
        and prev_loop.cooler_latched
        and needs.t_tent is not None
        and needs.t_tent > needs.temp_band.midpoint
        and not needs.need_heating
        and not needs.suppress_cooler
    )
    cooler_for_temp = cooler_continue_latch or (
        needs.need_cooling
        and not needs.suppress_cooler
        and (
            cooling_authority_used_up
            or exhaust_plan.dry_cooling_constrained
            or exhaust_plan.desired_exhaust
            >= exhaust_plan.effective_fan_cap * _COOLER_EXHAUST_STAGING_RATIO
        )
    )
    # Use tent cooler as latent dehumidifier when active drying is staged and in-tent
    # dehumidifier is heat-trapped; honor passive exhaust staging and VPD-headroom deferral.
    cooler_dehum_floor = (
        needs.temp_band.low + _COOLER_DEHUM_LOW_BAND_MARGIN_C
        if targets.control_temperature
        else _COOLER_DEHUM_UNCONTROLLED_FLOOR_C
    )
    cooler_for_dehum = (
        dehum_staging_demanded
        and dehum_heat_blocked
        and has_cooler
        and not needs.need_heating
        and not needs.suppress_cooler
        and needs.t_tent is not None
        and needs.t_tent >= cooler_dehum_floor
    )
    return (cooler_for_temp or cooler_for_dehum), cooler_for_temp, cooler_for_dehum


def _evaluate_heater_intent(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_heater: bool,
    exhaust_plan: ExhaustPlan,
    exhaust_retaining: bool,
    want_cooler: bool,
) -> tuple[bool, bool]:
    """Evaluate tent heater demand ``(want_heater, vpd_headroom_heater)``."""
    targets = ctx.snapshot.targets
    prev_loop = ctx.snapshot.counters.climate_loop
    heater_continue_latch = (
        targets.control_temperature
        and has_heater
        and prev_loop.heater_latched
        and needs.t_tent is not None
        and needs.t_tent < needs.temp_band.midpoint
        and not needs.need_cooling
    )
    # Stage tent heater behind passive warm-intake exhaust only while exhaust is actively
    # venting warm air (not retaining moisture) and Lung Room can reach band.
    passive_heat_defers_heater = (
        needs.passive_heat_sufficient
        and not exhaust_retaining
        and not exhaust_plan.hold_constrained
        and exhaust_plan.desired_exhaust
        < exhaust_plan.effective_fan_cap * _PASSIVE_HEAT_EXHAUST_STAGING_RATIO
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
        and not ctx.light_decision.thermal_shutoff_active
        and not needs.high_temp_override
    )
    return want_heater, vpd_headroom_heater


def _resolve_thermal_priorities(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    want_heater: bool,
    want_cooler: bool,
) -> tuple[PriorityTier, PriorityTier]:
    """Resolve P0/P1 safety-escalated ``(heater_prio, cooler_prio)`` tiers."""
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
    return heater_prio, cooler_prio


def _plan_thermal_appliances(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_cooler: bool,
    has_heater: bool,
    exhaust_plan: ExhaustPlan,
    exhaust_retaining: bool,
    cooling_authority_used_up: bool,
    dehum_heat_blocked: bool,
    dehum_staging_demanded: bool,
) -> _ThermalApplianceOutcome:
    """Compute mutually exclusive tent heater/cooler commands and latches."""
    snapshot = ctx.snapshot
    want_cooler, cooler_for_temp, cooler_for_dehum = _evaluate_cooler_intent(
        ctx,
        needs,
        has_cooler=has_cooler,
        exhaust_plan=exhaust_plan,
        cooling_authority_used_up=cooling_authority_used_up,
        dehum_heat_blocked=dehum_heat_blocked,
        dehum_staging_demanded=dehum_staging_demanded,
    )
    want_heater, vpd_headroom_heater = _evaluate_heater_intent(
        ctx,
        needs,
        has_heater=has_heater,
        exhaust_plan=exhaust_plan,
        exhaust_retaining=exhaust_retaining,
        want_cooler=want_cooler,
    )
    heater_prio, cooler_prio = _resolve_thermal_priorities(
        ctx,
        needs,
        want_heater=want_heater,
        want_cooler=want_cooler,
    )
    cooler_active_reason = (
        "active_cooling_dehumidify"
        if (cooler_for_dehum and not cooler_for_temp)
        else "active_cooling"
    )
    heater_active_reason = (
        "vpd_thermal_headroom_heating"
        if (vpd_headroom_heater and not needs.need_heating)
        else "heating"
    )
    uncontrolled_cool_target = round(
        _sanitize_thermal_dim_start_c(snapshot.config.thermal_dim_start_c) - 2.0, 1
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
                    if snapshot.targets.control_temperature
                    else uncontrolled_cool_target
                )
            ),
        ),
    )
    return _ThermalApplianceOutcome(
        heater_cmds=heater_cmds,
        cooler_cmds=cooler_cmds,
        want_heater=want_heater,
        want_cooler=want_cooler,
        cooler_for_dehum=cooler_for_dehum,
    )


def _build_implausible_rh_moisture_outcome(
    ctx: TickContext,
    needs: ClimateNeeds,
) -> _MoistureApplianceOutcome:
    """Pause moisture appliances safely when all control RH probes are implausible."""
    hum_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if ctx.light_decision.thermal_shutoff_active
        else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    )
    dehum_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if ctx.light_decision.thermal_shutoff_active
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if needs.high_temp_override
        else PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD
    )
    hum_cmds, dehum_cmds = compute_mutually_exclusive_pair(
        ctx.snapshot,
        MutuallyExclusiveSpec(
            primary_role=ActuatorRole.HUMIDIFIER,
            secondary_role=ActuatorRole.DEHUMIDIFIER,
            want_primary=False,
            want_secondary=False,
            primary_prio=hum_prio,
            secondary_prio=dehum_prio,
            primary_active_reason="vpd_humidifying",
            secondary_active_reason="dehumidifying",
            target_level=_resolve_moisture_target_rh(ctx, needs),
            empty_tank_ids=ctx.empty_tank_actuator_ids,
            primary_empty_reason="humidifier_tank_empty_or_idle",
            secondary_empty_reason="dehumidifier_tank_empty_or_idle",
            primary_blocked_reason="sensor_implausible_rh_paused",
            secondary_blocked_reason="sensor_implausible_rh_paused",
        ),
    )
    return _MoistureApplianceOutcome(
        hum_cmds=hum_cmds,
        dehum_cmds=dehum_cmds,
        want_hum=False,
        want_dehum=False,
        hum_exhaust_blocked=False,
        vpd_headroom_defers_hum=False,
    )


def _evaluate_humidifier_intent(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_exhaust: bool,
    has_hum: bool,
    min_exhaust: float,
    exhaust_plan: ExhaustPlan,
    hum_below_midpoint: bool,
    want_dehum: bool,
) -> tuple[bool, bool, bool]:
    """Evaluate humidifier demand ``(want_hum, hum_exhaust_blocked, vpd_headroom_defers_hum)``."""
    snapshot = ctx.snapshot
    # Allow in-tent humidification up to moderate exhaust (leveraging evaporative cooling) with a
    # 5% hysteresis band; suspend only during high-throughput exhaust or purge so mist isn't wasted.
    any_hum_currently_on = any(
        a.is_on and not a.is_excluded_at(snapshot.now_utc)
        for a in by_role(snapshot.actuators, ActuatorRole.HUMIDIFIER)
    )
    hum_off_cap = max(
        min_exhaust + _HUMIDIFIER_EXHAUST_OFF_MARGIN_PCT,
        exhaust_plan.effective_fan_cap * _HUMIDIFIER_EXHAUST_CAP_RATIO,
    )
    hum_exhaust_cap = (
        hum_off_cap
        if any_hum_currently_on
        else max(
            min_exhaust + _HUMIDIFIER_EXHAUST_MIN_ON_MARGIN_PCT,
            hum_off_cap - _HUMIDIFIER_EXHAUST_HYSTERESIS_PCT,
        )
    )
    mold_rh_candidates = [
        v
        for v in (
            strict_finite_float(ctx.grow_metrics.relative_humidity_pct)
            if ctx.grow_metrics is not None
            else strict_finite_float(needs.rh_tent),
            strict_finite_float(snapshot.growbox.mold_relative_humidity_pct),
        )
        if v is not None
    ]
    mold_rh = max(mold_rh_candidates) if mold_rh_candidates else None
    near_mold_ceiling = needs.mold_approach_excess > 0.0 or (
        mold_rh is not None
        and mold_rh >= snapshot.targets.effective_max_rh_pct - _HUMIDIFIER_MOLD_BLOCK_MARGIN_RH_PCT
    )
    hum_continue_latch = (
        has_hum
        and snapshot.counters.climate_loop.humidifier_latched
        and hum_below_midpoint
        and not needs.mold_risk
        and not needs.akf_ceiling_hit
        and not near_mold_ceiling
        and not needs.pre_dark_humidity_risk
        and not needs.need_drying
    )
    vpd_headroom_defers_hum = (
        needs.vpd_headroom_cool
        and not exhaust_plan.hold_constrained
        and needs.vpd_err <= _VPD_HEADROOM_MILD_ERR_KPA
    )
    hum_demanded = hum_continue_latch or (needs.need_humidifying and not vpd_headroom_defers_hum)
    hum_exhaust_blocked = (
        has_exhaust
        and hum_demanded
        and not want_dehum
        and not ctx.light_decision.thermal_shutoff_active
        and exhaust_plan.desired_exhaust > hum_exhaust_cap
    )
    want_hum = (
        hum_demanded
        and not want_dehum
        and not ctx.light_decision.thermal_shutoff_active
        and not hum_exhaust_blocked
    )
    return want_hum, hum_exhaust_blocked, vpd_headroom_defers_hum


def _resolve_moisture_priorities(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    want_hum: bool,
    want_dehum: bool,
) -> tuple[PriorityTier, PriorityTier]:
    """Elevate OFF commands to P0/P1 during safety events so cycle guards bypass min-on timers."""
    hum_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (ctx.light_decision.thermal_shutoff_active and not want_hum)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (needs.mold_risk and not want_hum)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    dehum_prio = (
        PriorityTier.P0_LIFE_AND_FLOOD_SAFETY
        if (ctx.light_decision.thermal_shutoff_active and not want_dehum)
        else PriorityTier.P1_CROP_AND_MOLD_GUARD
        if (needs.mold_risk and want_dehum) or (needs.high_temp_override and not want_dehum)
        else PriorityTier.P3_AGRONOMIC_TARGET
    )
    return hum_prio, dehum_prio


def _plan_moisture_appliances(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    has_exhaust: bool,
    has_dehum: bool,
    has_hum: bool,
    min_exhaust: float,
    exhaust_plan: ExhaustPlan,
    dehum_heat_blocked: bool,
    dehum_staging_demanded: bool,
) -> _MoistureApplianceOutcome:
    """Compute mutually exclusive tent humidifier/dehumidifier commands and latches."""
    if ctx.rh_sensor_implausible:
        return _build_implausible_rh_moisture_outcome(ctx, needs)

    snapshot = ctx.snapshot
    dehum_above_midpoint, hum_below_midpoint = _resolve_moisture_latch_edges(ctx, needs)
    dehum_continue_latch = (
        has_dehum
        and snapshot.counters.climate_loop.dehumidifier_latched
        and dehum_above_midpoint
        and not needs.need_humidifying
    )
    want_dehum = (
        (dehum_continue_latch or dehum_staging_demanded)
        and not dehum_heat_blocked
        and not ctx.light_decision.thermal_shutoff_active
    )
    want_hum, hum_exhaust_blocked, vpd_headroom_defers_hum = _evaluate_humidifier_intent(
        ctx,
        needs,
        has_exhaust=has_exhaust,
        has_hum=has_hum,
        min_exhaust=min_exhaust,
        exhaust_plan=exhaust_plan,
        hum_below_midpoint=hum_below_midpoint,
        want_dehum=want_dehum,
    )
    hum_blocked_reason: str | None = (
        "pre_dark_purge"
        if needs.pre_dark_humidity_risk
        else ("humidifier_suspended_for_exhaust" if hum_exhaust_blocked else None)
    )
    dehum_blocked_reason: str | None = (
        "dehumidifier_heat_trap_guard" if (needs.need_drying and dehum_heat_blocked) else None
    )
    hum_prio, dehum_prio = _resolve_moisture_priorities(
        ctx,
        needs,
        want_hum=want_hum,
        want_dehum=want_dehum,
    )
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
            target_level=_resolve_moisture_target_rh(ctx, needs),
            empty_tank_ids=ctx.empty_tank_actuator_ids,
            primary_empty_reason="humidifier_tank_empty_or_idle",
            secondary_empty_reason="dehumidifier_tank_empty_or_idle",
            primary_blocked_reason=hum_blocked_reason,
            secondary_blocked_reason=dehum_blocked_reason,
        ),
    )
    return _MoistureApplianceOutcome(
        hum_cmds=hum_cmds,
        dehum_cmds=dehum_cmds,
        want_hum=want_hum,
        want_dehum=want_dehum,
        hum_exhaust_blocked=hum_exhaust_blocked,
        vpd_headroom_defers_hum=vpd_headroom_defers_hum,
    )


def compute_tent_appliance_plan(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    exhaust_plan: ExhaustPlan,
    min_exhaust: float,
    exhaust_retaining: bool,
    cooling_authority_used_up: bool,
    drying_authority_used_up: bool,
) -> TentAppliancePlan:
    """Compute mutually exclusive tent appliance commands, latches, and heat-trap guards."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    now = snapshot.now_utc
    has_exhaust = has_active_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN, now)
    has_cooler = has_active_role(snapshot.actuators, ActuatorRole.COOLER, now)
    has_heater = has_active_role(snapshot.actuators, ActuatorRole.HEATER, now)
    has_dehum = has_active_role(snapshot.actuators, ActuatorRole.DEHUMIDIFIER, now)
    has_hum = has_active_role(snapshot.actuators, ActuatorRole.HUMIDIFIER, now)

    # Block non-emergency dehumidification when canopy is in P1 thermal override or waste heat
    # cannot be absorbed by heating demand, spare cool exhaust, or post-lights-off cooldown.
    dehum_heat_mitigated = _is_dehum_heat_mitigated(
        ctx,
        needs,
        has_exhaust=has_exhaust,
        exhaust_plan=exhaust_plan,
    )
    dehum_temp_ceiling = (
        needs.temp_band.high + _DEHUM_TEMP_CEILING_MARGIN_C
        if targets.control_temperature
        else _sanitize_thermal_dim_start_c(snapshot.config.thermal_dim_start_c)
    )
    dehum_heat_blocked = not needs.mold_risk and (
        needs.missing_temp_pending
        or needs.missing_temp_failsafe
        or (
            (
                needs.high_temp_override
                or (
                    needs.t_tent is not None
                    and would_dehumidifier_breach_temp_ceiling(needs.t_tent, dehum_temp_ceiling)
                )
            )
            and not dehum_heat_mitigated
        )
    )

    vpd_headroom_defers_dehum = (
        needs.vpd_headroom_warm and abs(needs.vpd_err) <= _VPD_HEADROOM_MILD_ERR_KPA
    )
    dehum_staging_demanded = (
        needs.need_drying
        and not vpd_headroom_defers_dehum
        and (
            drying_authority_used_up
            or exhaust_retaining
            or exhaust_plan.hot_intake_drying_constrained
            or exhaust_plan.desired_exhaust
            >= exhaust_plan.effective_fan_cap * _DEHUM_EXHAUST_STAGING_RATIO
        )
    )

    thermal = _plan_thermal_appliances(
        ctx,
        needs,
        has_cooler=has_cooler,
        has_heater=has_heater,
        exhaust_plan=exhaust_plan,
        exhaust_retaining=exhaust_retaining,
        cooling_authority_used_up=cooling_authority_used_up,
        dehum_heat_blocked=dehum_heat_blocked,
        dehum_staging_demanded=dehum_staging_demanded,
    )
    moisture = _plan_moisture_appliances(
        ctx,
        needs,
        has_exhaust=has_exhaust,
        has_dehum=has_dehum,
        has_hum=has_hum,
        min_exhaust=min_exhaust,
        exhaust_plan=exhaust_plan,
        dehum_heat_blocked=dehum_heat_blocked,
        dehum_staging_demanded=dehum_staging_demanded,
    )

    # Ignore actively excluded actuators when summarizing ON/latch state because adapters skip
    # ON commands for excluded devices (keeping unmet-demand and drying-equilibrium accurate).
    excluded_ids = {a.actuator_id for a in snapshot.actuators if a.is_excluded_at(now)}
    actual_cooler_on = any(
        c.turn_on and c.actuator_id not in excluded_ids for c in thermal.cooler_cmds
    )
    actual_heater_on = any(
        c.turn_on and c.actuator_id not in excluded_ids for c in thermal.heater_cmds
    )
    actual_dehum_on = any(
        c.turn_on and c.actuator_id not in excluded_ids for c in moisture.dehum_cmds
    )
    actual_hum_on = any(c.turn_on and c.actuator_id not in excluded_ids for c in moisture.hum_cmds)
    # Only latch when an appliance exists, was wanted, and is commanded ON (not min-on tail).
    return TentAppliancePlan(
        commands=(
            *moisture.hum_cmds,
            *moisture.dehum_cmds,
            *thermal.heater_cmds,
            *thermal.cooler_cmds,
        ),
        cooler_latched=has_cooler and thermal.want_cooler and actual_cooler_on,
        heater_latched=has_heater and thermal.want_heater and actual_heater_on,
        dehumidifier_latched=has_dehum and moisture.want_dehum and actual_dehum_on,
        humidifier_latched=has_hum and moisture.want_hum and actual_hum_on,
        actual_cooler_on=actual_cooler_on,
        actual_heater_on=actual_heater_on,
        actual_dehum_on=actual_dehum_on,
        actual_hum_on=actual_hum_on,
        want_cooler=thermal.want_cooler,
        want_heater=thermal.want_heater,
        want_dehum=moisture.want_dehum,
        want_hum=moisture.want_hum,
        cooler_for_dehum=thermal.cooler_for_dehum,
        dehum_heat_blocked=dehum_heat_blocked,
        hum_exhaust_blocked=moisture.hum_exhaust_blocked,
        vpd_headroom_defers_hum=moisture.vpd_headroom_defers_hum,
    )
