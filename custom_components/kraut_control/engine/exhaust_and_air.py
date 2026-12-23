"""Pure PI exhaust modulation, conflict balancing, and canopy circulation control."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime
from typing import Final

from ..const import (
    DEFAULT_BREEZE_VARIATION_AMPLITUDE_PCT,
    DEFAULT_BREEZE_VARIATION_PERIOD_SECONDS,
    DEFAULT_BREEZE_VARIATION_STEP_PCT,
    DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
    DEFAULT_EXHAUST_SATURATION_RATIO,
    DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT,
    DEFAULT_LEVEL_DEADBAND_PCT,
    DEFAULT_LIMIT_MIN_DELTA_PCT,
    DEFAULT_STRATIFICATION_BOOST_MAX_STEP_PCT,
    DEFAULT_STRATIFICATION_BOOST_STEP_PCT,
    DEFAULT_STRATIFICATION_RH_DELTA_PCT,
    DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    DEFAULT_TICK_INTERVAL_SECONDS,
    MANUAL_RH_BOOST_CEILING_MARGIN_PCT,
)
from .climate_needs import PRE_DARK_PURGE_FULL_RH_EXCESS_PCT, ClimateNeeds
from .models import (
    ActuatorCommand,
    ActuatorRole,
    GrowthPhase,
    LimitInfo,
    PriorityTier,
    TickSnapshot,
    ZoneEnvironment,
)
from .tick_status import TickContext, by_role

# Exhaust PI gains: % fan per °C or kPa error; integral ceiling scales dynamically to usable
# fan headroom so sustained errors reach effective_fan_cap without a fixed dead zone.
_KP_TEMP: Final = 16.0
_KP_VPD_LOW: Final = 90.0
_KI_EXHAUST: Final = 2.0
_EXHAUST_SATURATION_RELEASE_RATIO: Final = 0.90


@dataclass(frozen=True, slots=True)
class ExhaustPlan:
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


def _passive_exhaust_reason(needs: ClimateNeeds) -> str:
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


def _compute_exhaust_proportional(needs: ClimateNeeds, *, rh_excess: float) -> float:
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
    needs: ClimateNeeds,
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
            1.0, max(0.0, needs.pre_dark_purge_rh_excess) / PRE_DARK_PURGE_FULL_RH_EXCESS_PCT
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
    # demand past balance_cap so sustained user-limited runs remain transparent.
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
    needs: ClimateNeeds,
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
        # Scale preventive purge floor proportionally to predicted night RH excess,
        # respecting quiet-hours comfort_max_exhaust via effective_fan_cap.
        excess_scale = min(
            1.0, max(0.0, needs.pre_dark_purge_rh_excess) / PRE_DARK_PURGE_FULL_RH_EXCESS_PCT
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


def compute_exhaust_plan(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    min_exhaust: float,
    max_exhaust: float,
    comfort_max_exhaust: float,
    has_heating_or_dehum: bool,
) -> ExhaustPlan:
    """Compute PI-modulated exhaust fan commands with conflict balancing and anti-windup."""
    snapshot = ctx.snapshot
    targets = snapshot.targets
    now = snapshot.now_utc
    pi_integral = snapshot.counters.climate_loop.pi_integral_error
    rh_excess = (
        max(0.0, (needs.rh_tent or 0.0) - targets.target_rh_pct.high)
        if (needs.need_drying and needs.can_vent_dry and targets.control_rh)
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
    # never winds up blindly while the P-term keeps holding steady airflow.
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
    return ExhaustPlan(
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


def update_exhaust_saturation(
    prev_saturated_seconds: float,
    *,
    has_exhaust: bool,
    needs_cooling_or_drying: bool,
    exhaust_retaining: bool,
    hold_constrained: bool,
    desired_exhaust: float,
    effective_fan_cap: float,
    dt_seconds: float,
) -> tuple[float, bool]:
    """Debounce sustained exhaust saturation at >= 95% cap with [90%, 95%) hysteresis."""
    exhaust_calling_for_cap = (
        has_exhaust
        and needs_cooling_or_drying
        and not exhaust_retaining
        and not hold_constrained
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
        saturated_seconds = min(
            DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
            prev_saturated_seconds + dt_seconds,
        )
    elif exhaust_in_sat_hysteresis:
        saturated_seconds = min(
            DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
            max(0.0, prev_saturated_seconds),
        )
    else:
        saturated_seconds = max(0.0, prev_saturated_seconds - dt_seconds)
    fan_saturated = (
        exhaust_at_cap or exhaust_in_sat_hysteresis
    ) and saturated_seconds >= DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS
    return saturated_seconds, fan_saturated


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


def compute_circulation_commands(
    snapshot: TickSnapshot,
    *,
    rh_tent: float | None,
    mold_risk: bool,
    in_quiet: bool,
    heat_boost: bool = False,
    high_temp_override: bool = False,
    stratification_boost: bool = False,
) -> list[ActuatorCommand]:
    """Compute canopy circulation breeze commands with Drying anti-case-hardening lock."""
    cfg = snapshot.config
    targets = snapshot.targets
    raw_min_circ = min(100.0, max(0.0, cfg.min_circulation_pct))
    raw_max_circ = min(100.0, max(raw_min_circ, cfg.max_circulation_pct))
    anti_stagnation_rh_floor = (
        targets.target_rh_pct.high
        if targets.control_rh
        else targets.effective_max_rh_pct - MANUAL_RH_BOOST_CEILING_MARGIN_PCT
    )
    anti_stagnation_needed = mold_risk or (
        (targets.dark_period_light_leak_guard or not targets.allow_circulation_humidity_boost)
        and rh_tent is not None
        and rh_tent >= anti_stagnation_rh_floor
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
    rh_boost_threshold = (
        targets.target_rh_pct.high + 3.0
        if targets.control_rh
        else targets.effective_max_rh_pct - MANUAL_RH_BOOST_CEILING_MARGIN_PCT
    )
    rh_boost = rh_tent is not None and rh_tent > rh_boost_threshold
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
