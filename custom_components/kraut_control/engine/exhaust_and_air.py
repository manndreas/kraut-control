"""Pure PI exhaust modulation, conflict balancing, and canopy circulation control."""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final

from ..coercion import clamp_pct, finite_or, strict_finite_float
from ..const import (
    DEFAULT_BREEZE_VARIATION_AMPLITUDE_PCT,
    DEFAULT_BREEZE_VARIATION_PERIOD_SECONDS,
    DEFAULT_BREEZE_VARIATION_STEP_PCT,
    DEFAULT_DRYING_CIRCULATION_PCT,
    DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS,
    DEFAULT_EXHAUST_SATURATION_RATIO,
    DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT,
    DEFAULT_LEVEL_DEADBAND_PCT,
    DEFAULT_LIMIT_MIN_DELTA_PCT,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MISSING_TEMP_EXHAUST_FLOOR_PCT,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_STRATIFICATION_BOOST_MAX_STEP_PCT,
    DEFAULT_STRATIFICATION_BOOST_STEP_PCT,
    DEFAULT_STRATIFICATION_RH_DELTA_PCT,
    DEFAULT_STRATIFICATION_TEMP_DELTA_C,
    DEFAULT_TICK_INTERVAL_SECONDS,
    MANUAL_RH_BOOST_CEILING_MARGIN_PCT,
)
from .climate_needs import PRE_DARK_PURGE_FULL_RH_EXCESS_PCT, ClimateNeeds
from .fusion import is_zone_stratified
from .models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    GrowthPhase,
    LimitInfo,
    PriorityTier,
    TickSnapshot,
    ZoneEnvironment,
    by_role,
)
from .tick_status import TickContext

# Exhaust PI gains: % fan per °C, kPa, or %RH error; integral ceiling scales dynamically to usable
# fan headroom so sustained errors reach effective_fan_cap without a fixed dead zone.
_KP_TEMP: Final = 16.0
_KP_VPD_LOW: Final = 90.0
_KP_RH_EXCESS: Final = 4.0
_KP_MOLD_APPROACH: Final = 8.0
_VPD_HEADROOM_COOL_GAIN_SCALE: Final = 0.75
_KI_EXHAUST: Final = 2.0
_PI_INTEGRATION_STEP: Final = 0.25
_PI_VPD_ERR_WEIGHT: Final = 3.0
_PI_RH_EXCESS_WEIGHT: Final = 0.2
_PI_MOLD_APPROACH_WEIGHT: Final = 0.35
_PI_MAX_DT_SCALE: Final = 4.0
_PI_BALANCE_BLEED_SHARE_THRESHOLD: Final = 0.35
_PI_BALANCE_BLEED_FACTOR: Final = 0.8
_PI_IDLE_DECAY_FACTOR: Final = 0.6
_PI_IDLE_LINEAR_DECAY: Final = 0.5
_MOLD_PURGE_FULL_BREACH_RH_PCT: Final = 3.0
_MOLD_PURGE_BASE_SPAN_RATIO: Final = 0.45
_MOLD_PURGE_RAMP_SPAN_RATIO: Final = 0.55
_MOLD_PURGE_HANDOFF_PCT: Final = 18.0
_EXHAUST_SLEW_UP_PCT_PER_TICK: Final = 15.0
_EXHAUST_SLEW_DOWN_PCT_PER_TICK: Final = 10.0
_CAP_CLAMP_EPSILON_PCT: Final = 0.1
_PRE_DARK_PURGE_MAX_FLOOR_PCT: Final = 70.0
_EXHAUST_SATURATION_RELEASE_RATIO: Final = 0.90
_CIRC_HEAT_BOOST_ENTER_TEMP_ERR_C: Final = 1.0
_CIRC_HEAT_BOOST_RELEASE_TEMP_ERR_C: Final = 0.5
_CIRC_RH_BOOST_HYSTERESIS_PCT: Final = 3.0
_CIRC_RH_BOOST_RELEASE_HYSTERESIS_PCT: Final = 2.0
_CIRC_STRAT_RELEASE_TEMP_DELTA_C: Final = 2.5
_CIRC_STRAT_RELEASE_RH_DELTA_PCT: Final = 8.0
_CIRC_ANTI_STAGNATION_RELEASE_HYSTERESIS_PCT: Final = 1.5
_CIRC_MOLD_FULL_BREACH_RH_PCT: Final = 2.0
_CIRC_MOLD_BASE_PCT: Final = 45.0
_CIRC_MOLD_RAMP_PCT: Final = 55.0

# Flowering phases share Botrytis sensitivity regardless of photoperiod vs. autoflower genetics.
_FLOWER_PHASES: Final[frozenset[GrowthPhase]] = frozenset(
    {GrowthPhase.STRETCH, GrowthPhase.EARLY_FLOWER, GrowthPhase.LATE_FLOWER}
)


@dataclass(frozen=True, slots=True)
class ExhaustPlan:
    """Computed exhaust fan commands, PI state, and authority/hold diagnostics."""

    commands: list[ActuatorCommand]
    desired_exhaust: float
    effective_fan_cap: float
    pi_integral: float
    exhaust_reason: str
    dry_cooling_constrained: bool
    hot_intake_drying_constrained: bool
    hold_constrained: bool
    last_exhaust_pct: float | None = None


@dataclass(frozen=True, slots=True)
class CirculationPlan:
    """Computed circulation commands, limit-OOB flag, and updated hysteresis latches."""

    commands: list[ActuatorCommand]
    limit_oob: bool
    heat_boost_latched: bool = False
    rh_boost_latched: bool = False
    stratification_latched: bool = False
    anti_stagnation_latched: bool = False


@dataclass(frozen=True, slots=True)
class _ExhaustRegime:
    """Resolved P3 conflict-balancing share and heat/moisture retention flags."""

    balance_share: float | None
    balance_reason: str | None
    dry_cooling_balance: bool
    hot_intake_drying_balance: bool
    retain_heat_or_moisture: bool


def _sanitize_share(share: float | None) -> float | None:
    """Clamp a conflict-balancing share into ``[0.0, 1.0]``, ignoring non-finite values."""
    if share is None or not math.isfinite(share):
        return None
    return min(1.0, max(0.0, share))


def _passive_exhaust_reason(needs: ClimateNeeds) -> str:
    cooling_active = needs.need_cooling and needs.can_vent_cool
    drying_active = (needs.need_drying or needs.mold_approach_excess > 0.0) and needs.can_vent_dry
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
    temp_err = finite_or(needs.temp_err, 0.0)
    if needs.need_cooling and needs.can_vent_cool:
        terms.append(temp_err * _KP_TEMP)
    if needs.need_drying and needs.can_vent_dry and not needs.vpd_headroom_warm:
        vpd_err = finite_or(needs.vpd_err, 0.0)
        terms.append(abs(min(0.0, vpd_err)) * _KP_VPD_LOW)
        terms.append(rh_excess * _KP_RH_EXCESS)
    mold_approach = finite_or(needs.mold_approach_excess, 0.0)
    if mold_approach > 0.0 and needs.can_vent_dry:
        terms.append(mold_approach * _KP_MOLD_APPROACH)
    if needs.passive_heat_allowed:
        terms.append(abs(temp_err) * _KP_TEMP)
    if needs.vpd_headroom_cool:
        terms.append(
            finite_or(needs.vpd_headroom_cool_err, 0.0) * _KP_TEMP * _VPD_HEADROOM_COOL_GAIN_SCALE
        )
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
    *,
    desired_exhaust: float,
    unslewed_exhaust: float,
    exhaust_reason: str,
    min_exhaust: float,
    max_exhaust: float,
    comfort_max_exhaust: float,
    is_safety_override: bool,
    raw_pi_demand: float,
    unconstrained_floor: float | None,
    scaled_proportional: float,
    balance_share: float | None,
    balance_cap: float,
    clamped_at_cap: bool,
    proportional: float,
) -> LimitInfo | None:
    """Return user-limit metadata when exhaust is clipped by >= 5 pp."""
    if exhaust_reason == "retain_heat_or_moisture":
        # Suppress user_min while downward slew coasting keeps exhaust above min_exhaust.
        if desired_exhaust > min_exhaust + _CAP_CLAMP_EPSILON_PCT:
            return None
        return (
            LimitInfo(kind="user_min", unconstrained_pct=0.0, applied_pct=desired_exhaust)
            if desired_exhaust >= DEFAULT_LIMIT_MIN_DELTA_PCT
            else None
        )
    if exhaust_reason == "odor_baseline":
        return None
    # Suppress upper-cap LimitInfo while upward slew-rate limiting holds exhaust below target.
    if desired_exhaust < unslewed_exhaust - _CAP_CLAMP_EPSILON_PCT:
        return None
    if exhaust_reason in ("emergency_thermal_purge", "mold_guard_purge"):
        purge_unconstrained = 100.0 if unconstrained_floor is None else unconstrained_floor
        if purge_unconstrained - desired_exhaust >= DEFAULT_LIMIT_MIN_DELTA_PCT:
            return LimitInfo(
                kind="user_max",
                unconstrained_pct=round(purge_unconstrained, 1),
                applied_pct=desired_exhaust,
                safety_purge_capped=True,
            )
        return None

    quiet_tighter = not is_safety_override and comfort_max_exhaust < max_exhaust
    unconstrained_cap = (
        min_exhaust + balance_share * (100.0 - min_exhaust) if balance_share is not None else 100.0
    )
    max_balance_cap = (
        min_exhaust + balance_share * (max_exhaust - min_exhaust)
        if balance_share is not None
        else max_exhaust
    )

    if proportional > 0.0:
        # When conditional-integration anti-windup freezes PI at the cap, project unconstrained
        # demand past balance_cap so sustained user-limited runs remain transparent.
        if (
            clamped_at_cap
            and desired_exhaust >= balance_cap - _CAP_CLAMP_EPSILON_PCT
            and balance_cap < unconstrained_cap
        ):
            projected_pi = min(
                unconstrained_cap,
                max(
                    raw_pi_demand,
                    balance_cap + max(DEFAULT_LIMIT_MIN_DELTA_PCT, scaled_proportional),
                ),
            )
        else:
            projected_pi = min(unconstrained_cap, raw_pi_demand)
    else:
        # Stale decaying integral is inactive when P-term is zero; do not report a phantom cap.
        projected_pi = 0.0

    if unconstrained_floor is not None:
        return _resolve_upper_cap_limit(
            unconstrained=min(100.0, max(unconstrained_floor, projected_pi)),
            applied=desired_exhaust,
            quiet_tighter=quiet_tighter,
            max_cap=max_exhaust,
        )

    return _resolve_upper_cap_limit(
        unconstrained=projected_pi,
        applied=desired_exhaust,
        quiet_tighter=quiet_tighter,
        max_cap=max_balance_cap,
    )


def _compute_graduated_mold_purge(
    needs: ClimateNeeds,
    *,
    min_exhaust: float,
    max_exhaust: float,
    proportional: float,
    raw_pi_demand: float,
) -> tuple[float, float]:
    """Return ``(p1_target, unconstrained_p1)`` for graduated RH-only or fail-closed P1 purge."""
    breach = strict_finite_float(needs.mold_rh_breach_pct)
    if breach is None or breach >= _MOLD_PURGE_FULL_BREACH_RH_PCT:
        return max_exhaust, 100.0
    eff_breach = max(0.0, breach)
    graduated = min_exhaust + (
        _MOLD_PURGE_BASE_SPAN_RATIO
        + _MOLD_PURGE_RAMP_SPAN_RATIO * (eff_breach / _MOLD_PURGE_FULL_BREACH_RH_PCT)
    ) * (100.0 - min_exhaust)
    base_demand = raw_pi_demand if proportional > 0.0 else min_exhaust
    unconstrained_p1 = min(100.0, max(base_demand, graduated))
    return min(max_exhaust, unconstrained_p1), unconstrained_p1


def _select_exhaust_setpoint(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    min_exhaust: float,
    max_exhaust: float,
    effective_fan_cap: float,
    proportional: float,
    proportional_exhaust: float,
    raw_pi_demand: float,
    retain_heat_or_moisture: bool,
    balance_reason: str | None,
) -> tuple[float, PriorityTier, str, float | None]:
    if ctx.light_decision.thermal_shutoff_active:
        return max_exhaust, PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "emergency_thermal_purge", 100.0
    if needs.mold_risk and needs.can_vent_dry:
        p1_target, unconstrained_p1 = _compute_graduated_mold_purge(
            needs,
            min_exhaust=min_exhaust,
            max_exhaust=max_exhaust,
            proportional=proportional,
            raw_pi_demand=raw_pi_demand,
        )
        return p1_target, PriorityTier.P1_CROP_AND_MOLD_GUARD, "mold_guard_purge", unconstrained_p1
    if needs.high_temp_override and (proportional > 0.0 or needs.can_vent_cool):
        override_exhaust = proportional_exhaust if proportional > 0.0 else max_exhaust
        override_floor = None if proportional > 0.0 else 100.0
        return (
            override_exhaust,
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
            _passive_exhaust_reason(needs),
            override_floor,
        )
    if needs.missing_temp_failsafe:
        # P1 fail-safe floor prevents exhaust from dropping to odor baseline while temp is blind.
        failsafe_cfg = clamp_pct(
            ctx.snapshot.config.missing_temp_exhaust_floor_pct,
            default=DEFAULT_MISSING_TEMP_EXHAUST_FLOOR_PCT,
        )
        raw_failsafe = max(min_exhaust, failsafe_cfg)
        failsafe_floor = min(max_exhaust, raw_failsafe)
        return (
            max(failsafe_floor, proportional_exhaust),
            PriorityTier.P1_CROP_AND_MOLD_GUARD,
            "missing_temp_failsafe_exhaust",
            raw_failsafe,
        )
    if needs.pre_dark_purge_active:
        # Scale preventive purge floor proportionally to predicted night RH excess,
        # respecting quiet-hours comfort_max_exhaust via effective_fan_cap.
        rh_excess = max(0.0, finite_or(needs.pre_dark_purge_rh_excess, 0.0))
        excess_scale = min(1.0, rh_excess / PRE_DARK_PURGE_FULL_RH_EXCESS_PCT)
        raw_purge = min_exhaust + max(0.0, _PRE_DARK_PURGE_MAX_FLOOR_PCT - min_exhaust) * (
            excess_scale
        )
        purge_floor = min(effective_fan_cap, max(min_exhaust, round(raw_purge, 1)))
        return (
            max(purge_floor, proportional_exhaust),
            PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            "pre_dark_purge",
            raw_purge,
        )
    if needs.missing_temp_pending:
        # Hold the previous exhaust level within [min_exhaust, effective_fan_cap] while a brief
        # temp dropout or startup grace is pending so airflow neither drops to baseline nor jumps.
        prev_exhaust = strict_finite_float(ctx.snapshot.counters.climate_loop.last_exhaust_pct)
        held_pct = (
            min(effective_fan_cap, max(min_exhaust, prev_exhaust))
            if prev_exhaust is not None
            else min_exhaust
        )
        return held_pct, PriorityTier.P3_AGRONOMIC_TARGET, "odor_baseline", None
    if retain_heat_or_moisture:
        return min_exhaust, PriorityTier.P3_AGRONOMIC_TARGET, "retain_heat_or_moisture", None
    if proportional > 0.0:
        return (
            proportional_exhaust,
            PriorityTier.P3_AGRONOMIC_TARGET,
            balance_reason or _passive_exhaust_reason(needs),
            None,
        )
    return proportional_exhaust, PriorityTier.P3_AGRONOMIC_TARGET, "odor_baseline", None


def _classify_exhaust_regime(
    needs: ClimateNeeds,
    *,
    is_safety_override: bool,
    has_heating_or_dehum: bool,
) -> _ExhaustRegime:
    """Classify P3 conflict-balancing and heat/moisture retention regimes before PI update."""
    p3_normal = not is_safety_override and not needs.pre_dark_purge_active
    cool_hum_share = _sanitize_share(needs.cooling_vs_humidity_share)
    dry_therm_share = _sanitize_share(needs.drying_vs_thermal_share)

    dry_cooling_balance = (
        p3_normal
        and needs.need_cooling
        and needs.can_vent_cool
        and needs.need_humidifying
        and needs.intake_worsens_dryness
        and cool_hum_share is not None
    )
    hot_intake_drying_balance = (
        p3_normal
        and needs.need_drying
        and needs.can_vent_dry
        and needs.need_cooling
        and needs.can_vent_heat
        and dry_therm_share is not None
    )
    cold_drying_bare_balance = (
        p3_normal
        and needs.need_heating
        and not needs.can_vent_heat
        and needs.need_drying
        and needs.can_vent_dry
        and not has_heating_or_dehum
        and dry_therm_share is not None
    )
    retain_for_heating = p3_normal and (
        (needs.need_heating and not needs.can_vent_heat and not cold_drying_bare_balance)
        or (needs.vpd_headroom_warm and not needs.can_vent_heat)
    )
    retain_for_humidifying = (
        p3_normal
        and needs.need_humidifying
        and not needs.need_cooling
        and not needs.need_drying
        and not needs.vpd_headroom_cool
    )

    balance_share: float | None = None
    balance_reason: str | None = None
    if dry_cooling_balance:
        balance_share = cool_hum_share
        balance_reason = "balanced_exhaust_cooling_vs_humidity"
    elif hot_intake_drying_balance:
        balance_share = dry_therm_share
        balance_reason = "balanced_exhaust_drying_vs_heat"
    elif cold_drying_bare_balance:
        balance_share = dry_therm_share
        balance_reason = "balanced_exhaust_drying_vs_cold"

    return _ExhaustRegime(
        balance_share=balance_share,
        balance_reason=balance_reason,
        dry_cooling_balance=dry_cooling_balance,
        hot_intake_drying_balance=hot_intake_drying_balance,
        retain_heat_or_moisture=retain_for_heating or retain_for_humidifying,
    )


def _resolve_pi_dt_scale(ctx: TickContext) -> float:
    """Scale PI integration/decay to elapsed seconds (1.0 on initial tick, 0.0 on non-positive dt)."""
    if ctx.snapshot.counters.last_tick_utc is None:
        return 1.0
    if not math.isfinite(ctx.dt_seconds) or ctx.dt_seconds <= 0.0:
        return 0.0
    return min(_PI_MAX_DT_SCALE, ctx.dt_seconds / DEFAULT_TICK_INTERVAL_SECONDS)


def _compute_pi_raw_error(
    needs: ClimateNeeds,
    *,
    can_integrate_cool: bool,
    can_integrate_heat: bool,
    can_integrate_dry: bool,
    rh_excess: float,
    mold_approach: float,
) -> float:
    """Return weighted peak error feeding exhaust PI integral across active axes."""
    temp_err = finite_or(needs.temp_err, 0.0)
    vpd_err = finite_or(needs.vpd_err, 0.0)
    return max(
        temp_err if can_integrate_cool else 0.0,
        abs(temp_err) if can_integrate_heat else 0.0,
        abs(min(0.0, vpd_err)) * _PI_VPD_ERR_WEIGHT if can_integrate_dry else 0.0,
        rh_excess * _PI_RH_EXCESS_WEIGHT if can_integrate_dry else 0.0,
        mold_approach * _PI_MOLD_APPROACH_WEIGHT if can_integrate_dry else 0.0,
    )


def _advance_exhaust_pi_integral(
    ctx: TickContext,
    needs: ClimateNeeds,
    *,
    prev_integral: float,
    min_exhaust: float,
    comfort_max_exhaust: float,
    balance_cap: float,
    balance_share: float | None,
    retain_heat_or_moisture: bool,
    proportional: float,
    scaled_proportional: float,
    rh_excess: float,
    exhaust_held: bool,
) -> tuple[float, bool]:
    """Update exhaust PI integral with conditional anti-windup, balance bleed, and in-band decay."""
    pi_integral = prev_integral if (math.isfinite(prev_integral) and prev_integral > 0.0) else 0.0
    pre_step_target = min_exhaust + scaled_proportional + pi_integral * _KI_EXHAUST
    # Conditional-integration anti-windup: stop growing integral once output already hits cap.
    clamped_at_cap = pre_step_target >= balance_cap - _CAP_CLAMP_EPSILON_PCT
    dt_scale = _resolve_pi_dt_scale(ctx)
    if dt_scale <= 0.0:
        return pi_integral, clamped_at_cap
    if needs.missing_temp_pending:
        return pi_integral, False

    mold_approach = finite_or(needs.mold_approach_excess, 0.0)
    can_integrate_cool = (
        needs.need_cooling and needs.can_vent_cool and not needs.cooling_gradient_exhausted
    )
    can_integrate_dry = (
        (needs.need_drying or mold_approach > 0.0)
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
        and not retain_heat_or_moisture
    )
    clamped_by_balance = (
        balance_share is not None and balance_share < _PI_BALANCE_BLEED_SHARE_THRESHOLD
    )
    target_cap_integral = max(0.0, (balance_cap - min_exhaust - scaled_proportional) / _KI_EXHAUST)

    # Freeze integral when ventilation lacks authority, is held, retains heat, or hits cap;
    # gently bleed integral when conflict strongly favors preserving moisture/temp.
    if clamped_by_balance:
        pi_integral = max(0.0, pi_integral * (_PI_BALANCE_BLEED_FACTOR**dt_scale))
    elif proportional > 0.0 and can_integrate and not exhaust_held and not clamped_at_cap:
        raw_err = _compute_pi_raw_error(
            needs,
            can_integrate_cool=can_integrate_cool,
            can_integrate_heat=can_integrate_heat,
            can_integrate_dry=can_integrate_dry,
            rh_excess=rh_excess,
            mold_approach=mold_approach,
        )
        if balance_share is not None:
            raw_err *= balance_share
        # Dynamic headroom cap removes the ~1.2 °C dead zone while preventing windup past cap.
        pi_integral = min(
            target_cap_integral,
            pi_integral + raw_err * _PI_INTEGRATION_STEP * dt_scale,
        )
    elif (
        not needs.need_cooling
        and not needs.need_drying
        and not needs.passive_heat_allowed
        and mold_approach <= 0.0
    ):
        pi_integral = max(
            0.0,
            pi_integral * (_PI_IDLE_DECAY_FACTOR**dt_scale) - _PI_IDLE_LINEAR_DECAY * dt_scale,
        )

    # Bumpless transfer during P1 mold_guard_purge: keep a floor on pi_integral so exiting P1
    # hands off to P3 smoothly instead of collapsing straight to odor baseline.
    if (
        not ctx.light_decision.thermal_shutoff_active
        and needs.mold_risk
        and needs.can_vent_dry
        and not needs.drying_gradient_exhausted
        and not needs.lung_temp_unknown
        and not exhaust_held
    ):
        handoff_floor = min(
            target_cap_integral,
            min(_MOLD_PURGE_HANDOFF_PCT, max(0.0, comfort_max_exhaust - min_exhaust)) / _KI_EXHAUST,
        )
        pi_integral = max(pi_integral, handoff_floor)

    return pi_integral, clamped_at_cap


def _apply_exhaust_slew_limit(
    ctx: TickContext,
    *,
    unslewed_exhaust: float,
    safe_min: float,
    effective_fan_cap: float,
    is_safety_override: bool,
) -> float:
    """Rate-limit exhaust setpoint changes in active control (P0/P1 upward stays unthrottled)."""
    snapshot = ctx.snapshot
    prev_exhaust = strict_finite_float(snapshot.counters.climate_loop.last_exhaust_pct)
    if (
        not snapshot.operating_mode.is_active_control
        or prev_exhaust is None
        or snapshot.counters.last_tick_utc is None
    ):
        return unslewed_exhaust
    # Do not cap slew_dt_scale at 4.0: ctx.dt_seconds is already capped at 600s, so reboots
    # synchronize immediately while dt=0 event ticks hold steady.
    slew_dt_scale = (
        max(0.0, ctx.dt_seconds / DEFAULT_TICK_INTERVAL_SECONDS)
        if math.isfinite(ctx.dt_seconds)
        else 0.0
    )
    lower_bound = prev_exhaust - _EXHAUST_SLEW_DOWN_PCT_PER_TICK * slew_dt_scale
    if is_safety_override:
        slewed = max(unslewed_exhaust, lower_bound)
    else:
        upper_bound = prev_exhaust + _EXHAUST_SLEW_UP_PCT_PER_TICK * slew_dt_scale
        slewed = min(upper_bound, max(lower_bound, unslewed_exhaust))
    return min(effective_fan_cap, max(safe_min, slewed))


def _resolve_held_exhaust_pct(
    active_exhaust: tuple[ActuatorStateSnapshot, ...],
) -> float | None:
    """Seed post-hold slew ramp from the observed finite speed of manually held exhaust fans."""
    held_levels: list[float] = []
    for exh in active_exhaust:
        if not exh.is_on:
            held_levels.append(0.0)
        elif exh.level_pct is not None and math.isfinite(exh.level_pct):
            held_levels.append(min(100.0, max(0.0, float(exh.level_pct))))
    if not held_levels:
        return None
    return round(max(held_levels), 3)


def _is_exhaust_hold_constrained(
    exhaust_actuators: tuple[ActuatorStateSnapshot, ...],
    *,
    now_utc: datetime,
    exhaust_prio: PriorityTier,
    desired_exhaust: float,
    unslewed_exhaust: float,
) -> bool:
    """Return True when a P2/P3 manual hold caps an active exhaust fan below desired speed."""
    # P0/P1 exhaust commands bypass manual holds in adapters/base.py; P2/P3 holds cap airflow.
    if exhaust_prio.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD):
        return False
    required_exhaust = max(desired_exhaust, unslewed_exhaust)
    for exh in exhaust_actuators:
        if exh.is_excluded_active(now_utc) or not exh.is_manual_hold_active(now_utc):
            continue
        held_pct = (
            (
                100.0
                if (exh.level_pct is None or not math.isfinite(exh.level_pct))
                else max(0.0, exh.level_pct)
            )
            if exh.is_on
            else 0.0
        )
        if held_pct < required_exhaust - DEFAULT_LEVEL_DEADBAND_PCT:
            return True
    return False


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

    # Normalize bounds defensively so inverted caps never breach the odor negative-pressure floor.
    safe_min = clamp_pct(min_exhaust, default=0.0)
    safe_max = max(safe_min, clamp_pct(max_exhaust, default=100.0))
    safe_comfort_max = min(
        safe_max, max(safe_min, clamp_pct(comfort_max_exhaust, default=safe_max))
    )

    rh_excess = (
        max(0.0, needs.rh_tent - targets.target_rh_pct.high)
        if (
            needs.need_drying
            and needs.can_vent_dry
            and targets.control_rh
            and needs.rh_tent is not None
            and math.isfinite(needs.rh_tent)
        )
        else 0.0
    )
    proportional = _compute_exhaust_proportional(needs, rh_excess=rh_excess)

    is_safety_override = (
        ctx.light_decision.thermal_shutoff_active
        or needs.high_temp_override
        or needs.mold_risk
        or needs.missing_temp_failsafe
    )
    effective_fan_cap = safe_max if is_safety_override else safe_comfort_max

    # Determine P3 conflict-balancing regimes before advancing PI integral to prevent windup.
    regime = _classify_exhaust_regime(
        needs,
        is_safety_override=is_safety_override,
        has_heating_or_dehum=has_heating_or_dehum,
    )
    balance_share = regime.balance_share
    balance_cap = (
        safe_min + balance_share * (effective_fan_cap - safe_min)
        if balance_share is not None
        else effective_fan_cap
    )

    exhaust_actuators = by_role(snapshot.actuators, ActuatorRole.EXHAUST_FAN)
    active_exhaust = tuple(a for a in exhaust_actuators if not a.is_excluded_active(now))
    # Only freeze PI when all configured exhaust fans are excluded or an active fan is held;
    # an excluded spare fan must not freeze closed-loop control of the active exhaust fan.
    exhaust_held = bool(exhaust_actuators) and (
        not active_exhaust or any(a.is_manual_hold_active(now) for a in active_exhaust)
    )
    scaled_proportional = (
        proportional * balance_share if balance_share is not None else proportional
    )
    pi_integral, clamped_at_cap = _advance_exhaust_pi_integral(
        ctx,
        needs,
        prev_integral=snapshot.counters.climate_loop.pi_integral_error,
        min_exhaust=safe_min,
        comfort_max_exhaust=safe_comfort_max,
        balance_cap=balance_cap,
        balance_share=balance_share,
        retain_heat_or_moisture=regime.retain_heat_or_moisture,
        proportional=proportional,
        scaled_proportional=scaled_proportional,
        rh_excess=rh_excess,
        exhaust_held=exhaust_held,
    )

    mold_approach = finite_or(needs.mold_approach_excess, 0.0)
    # Apply decaying PI integral at P=0 only during true P3 in-band recovery with permissible
    # intake; safety overrides (e.g. sensor-blind failsafe) and out-of-band frozen integrals
    # (e.g. hot attic can_vent_cool=False) must stay at safe_min.
    in_band_pi_decay = (
        not is_safety_override
        and not needs.need_cooling
        and not needs.need_drying
        and not needs.passive_heat_allowed
        and mold_approach <= 0.0
        and not regime.retain_heat_or_moisture
        and (
            needs.can_vent_cool
            or needs.can_vent_dry
            or (
                needs.can_vent_heat
                and (needs.t_tent is None or needs.t_tent <= needs.temp_band.midpoint)
            )
        )
    )
    raw_pi_demand = safe_min + scaled_proportional + pi_integral * _KI_EXHAUST
    if proportional > 0.0:
        proportional_exhaust = min(balance_cap, max(safe_min, raw_pi_demand))
    elif in_band_pi_decay and pi_integral > 0.0:
        proportional_exhaust = min(balance_cap, max(safe_min, safe_min + pi_integral * _KI_EXHAUST))
    else:
        proportional_exhaust = safe_min

    unslewed_exhaust, exhaust_prio, exhaust_reason, unconstrained_floor = _select_exhaust_setpoint(
        ctx,
        needs,
        min_exhaust=safe_min,
        max_exhaust=safe_max,
        effective_fan_cap=effective_fan_cap,
        proportional=proportional,
        proportional_exhaust=proportional_exhaust,
        raw_pi_demand=raw_pi_demand,
        retain_heat_or_moisture=regime.retain_heat_or_moisture,
        balance_reason=regime.balance_reason,
    )
    is_emerg_exhaust = exhaust_prio.outranks_or_equals(PriorityTier.P1_CROP_AND_MOLD_GUARD)
    slewed_exhaust = _apply_exhaust_slew_limit(
        ctx,
        unslewed_exhaust=unslewed_exhaust,
        safe_min=safe_min,
        effective_fan_cap=effective_fan_cap,
        is_safety_override=is_emerg_exhaust,
    )
    desired_exhaust = round(slewed_exhaust, 1)
    all_active_exhaust_held = bool(active_exhaust) and all(
        a.is_manual_hold_active(now) for a in active_exhaust
    )
    held_seed = (
        _resolve_held_exhaust_pct(active_exhaust)
        if (all_active_exhaust_held and not is_emerg_exhaust)
        else None
    )
    next_last_exhaust_pct: float | None = (
        (held_seed if held_seed is not None else round(slewed_exhaust, 3))
        if snapshot.operating_mode.is_active_control
        else None
    )
    exhaust_limit = _compute_exhaust_limit(
        desired_exhaust=desired_exhaust,
        unslewed_exhaust=unslewed_exhaust,
        exhaust_reason=exhaust_reason,
        min_exhaust=safe_min,
        max_exhaust=safe_max,
        comfort_max_exhaust=safe_comfort_max,
        is_safety_override=is_safety_override,
        raw_pi_demand=raw_pi_demand,
        unconstrained_floor=unconstrained_floor,
        scaled_proportional=scaled_proportional,
        balance_share=balance_share,
        balance_cap=balance_cap,
        clamped_at_cap=clamped_at_cap,
        proportional=proportional,
    )

    hold_constrained = _is_exhaust_hold_constrained(
        exhaust_actuators,
        now_utc=now,
        exhaust_prio=exhaust_prio,
        desired_exhaust=desired_exhaust,
        unslewed_exhaust=unslewed_exhaust,
    )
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
        dry_cooling_constrained=regime.dry_cooling_balance,
        hot_intake_drying_constrained=regime.hot_intake_drying_balance,
        hold_constrained=hold_constrained,
        last_exhaust_pct=next_last_exhaust_pct,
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
    safe_prev = (
        min(DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS, prev_saturated_seconds)
        if (math.isfinite(prev_saturated_seconds) and prev_saturated_seconds > 0.0)
        else 0.0
    )
    safe_dt = dt_seconds if (math.isfinite(dt_seconds) and dt_seconds > 0.0) else 0.0
    exhaust_calling_for_cap = (
        has_exhaust
        and needs_cooling_or_drying
        and not exhaust_retaining
        and not hold_constrained
        and math.isfinite(effective_fan_cap)
        and math.isfinite(desired_exhaust)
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
            safe_prev + safe_dt,
        )
    elif exhaust_in_sat_hysteresis:
        saturated_seconds = safe_prev
    else:
        saturated_seconds = max(0.0, safe_prev - safe_dt)
    fan_saturated = (
        exhaust_at_cap or exhaust_in_sat_hysteresis
    ) and saturated_seconds >= DEFAULT_EXHAUST_SATURATION_DEBOUNCE_SECONDS
    return saturated_seconds, fan_saturated


def _quantize_step(value: float, step: float = DEFAULT_BREEZE_VARIATION_STEP_PCT) -> float:
    """Round ``value`` to the nearest multiple of ``step`` (half-up)."""
    return math.floor((value / step) + 0.5) * step


def _stratification_axis_severity(delta: float | None, threshold: float) -> float:
    """Map one vertical gradient axis to normalized severity in ``[0.0, 1.0]``."""
    if delta is None or not math.isfinite(delta):
        return 0.0
    return min(1.0, max(0.0, (abs(delta) - threshold) / threshold))


def _compute_stratification_boost_step_pct(env: ZoneEnvironment) -> float:
    """Scale P3 stratification circulation boost (+15..+30 pp, 5% steps) with ΔT/ΔRH severity."""
    severity = max(
        _stratification_axis_severity(
            env.stratification_temp_delta_c, DEFAULT_STRATIFICATION_TEMP_DELTA_C
        ),
        _stratification_axis_severity(
            env.stratification_rh_delta_pct, DEFAULT_STRATIFICATION_RH_DELTA_PCT
        ),
    )
    span = DEFAULT_STRATIFICATION_BOOST_MAX_STEP_PCT - DEFAULT_STRATIFICATION_BOOST_STEP_PCT
    raw_step = DEFAULT_STRATIFICATION_BOOST_STEP_PCT + severity * span
    # Quantize to 5% steps so minor sensor noise does not trigger continuous bus writes.
    return round(_quantize_step(raw_step), 1)


def _compute_breeze_variation_pct(
    *,
    now_utc: datetime,
    base_pct: float,
    min_pct: float,
    max_pct: float,
) -> float:
    """Compute deterministic sinusoidal P3 breeze speed quantized to 5% steps."""
    lo = clamp_pct(min_pct, default=0.0)
    hi = max(lo, clamp_pct(max_pct, default=lo))
    base = min(hi, max(lo, clamp_pct(base_pct, default=lo)))
    period = DEFAULT_BREEZE_VARIATION_PERIOD_SECONDS
    utc_dt = now_utc if now_utc.tzinfo is not None else now_utc.replace(tzinfo=UTC)
    phase = (2.0 * math.pi * (utc_dt.timestamp() % period)) / period
    # Modulate unipolarly within [base, min(hi, base + amplitude)] so a baseline
    # equal to lo varies smoothly across the entire period instead of flat-clipping 50%.
    span = min(DEFAULT_BREEZE_VARIATION_AMPLITUDE_PCT, max(0.0, hi - base))
    raw = base + span * 0.5 * (1.0 + math.sin(phase))
    quantized = _quantize_step(raw)
    return round(min(hi, max(lo, quantized)), 1)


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
            unconstrained=unconstrained_boost_pct,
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


@dataclass(frozen=True, slots=True)
class _CirculationBounds:
    """Resolved circulation fan speed bounds and regime eligibility flags."""

    raw_max_circ: float
    quiet_circ_cap: float
    effective_min_circ: float
    comfort_max_circ: float
    raw_drying_cap: float
    p1_override: bool
    is_drying_locked: bool
    rh_boost: bool
    rh_boost_latched: bool
    anti_stagnation_latched: bool


@dataclass(frozen=True, slots=True)
class _CirculationRegime:
    """Selected circulation setpoint, priority, reason, and optional breeze speed."""

    circ_pct: float
    circ_reason: str
    circ_prio: PriorityTier
    unconstrained_boost_pct: float = 100.0
    breeze_pct: float | None = None


def _resolve_p1_mold_circulation(
    bounds: _CirculationBounds,
    *,
    mold_rh_breach_pct: float | None,
) -> tuple[float, float]:
    """Return ``(circ_pct, unconstrained_p1_circ)`` for graduated or fail-closed P1 mold boost."""
    breach = strict_finite_float(mold_rh_breach_pct)
    if breach is not None and breach < _CIRC_MOLD_FULL_BREACH_RH_PCT:
        eff_breach = max(0.0, breach)
        unconstrained_p1_circ = round(
            max(
                bounds.effective_min_circ,
                _CIRC_MOLD_BASE_PCT
                + _CIRC_MOLD_RAMP_PCT * (eff_breach / _CIRC_MOLD_FULL_BREACH_RH_PCT),
            ),
            1,
        )
        circ_pct = round(
            max(bounds.effective_min_circ, min(bounds.raw_max_circ, unconstrained_p1_circ)),
            1,
        )
        return circ_pct, unconstrained_p1_circ
    return round(max(bounds.effective_min_circ, bounds.raw_max_circ), 1), 100.0


def _resolve_circulation_bounds(
    snapshot: TickSnapshot,
    *,
    rh_tent: float | None,
    mold_risk: bool,
    in_quiet: bool,
    high_temp_override: bool,
) -> _CirculationBounds:
    """Normalize circulation bounds, flowering anti-stagnation floor, and drying/RH flags."""
    cfg = snapshot.config
    targets = snapshot.targets
    is_active_control = snapshot.operating_mode.is_active_control
    prev_loop = snapshot.counters.climate_loop
    raw_min_circ = clamp_pct(cfg.min_circulation_pct, default=DEFAULT_MIN_CIRCULATION_PCT)
    raw_max_circ = max(
        raw_min_circ, clamp_pct(cfg.max_circulation_pct, default=DEFAULT_MAX_CIRCULATION_PCT)
    )
    quiet_circ_cap = clamp_pct(
        cfg.quiet_max_circulation_pct, default=DEFAULT_QUIET_MAX_CIRCULATION_PCT
    )
    anti_stagnation_rh_floor = (
        targets.target_rh_pct.high
        if targets.control_rh
        else targets.effective_max_rh_pct - MANUAL_RH_BOOST_CEILING_MARGIN_PCT
    )
    anti_stagnation_eligible = (
        targets.phase in _FLOWER_PHASES
        or targets.dark_period_light_leak_guard
        or not targets.allow_circulation_humidity_boost
    )
    # Apply the 20% anti-stagnation floor across all flowering phases (including autoflowers
    # where dark_period_light_leak_guard is False) with -1.5 %RH release hysteresis.
    anti_stagnation_rh_active = (
        anti_stagnation_eligible
        and rh_tent is not None
        and (
            rh_tent >= anti_stagnation_rh_floor
            or (
                is_active_control
                and prev_loop.circ_anti_stagnation_latched
                and rh_tent
                > anti_stagnation_rh_floor - _CIRC_ANTI_STAGNATION_RELEASE_HYSTERESIS_PCT
            )
        )
    )
    anti_stagnation_needed = mold_risk or anti_stagnation_rh_active
    effective_min_circ = (
        max(raw_min_circ, DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT)
        if anti_stagnation_needed
        else raw_min_circ
    )
    p1_override = mold_risk or high_temp_override
    comfort_max_circ = (
        max(effective_min_circ, min(raw_max_circ, quiet_circ_cap))
        if (in_quiet and not p1_override)
        else max(effective_min_circ, raw_max_circ)
    )
    # Drying caps airflow to avoid case-hardening buds; mold_risk still enforces minimum
    # anti-stagnation breeze to prevent botrytis pockets.
    is_drying_locked = (
        targets.phase is GrowthPhase.DRYING or not targets.allow_circulation_humidity_boost
    )
    rh_boost_threshold = (
        targets.target_rh_pct.high + _CIRC_RH_BOOST_HYSTERESIS_PCT
        if targets.control_rh
        else targets.effective_max_rh_pct - MANUAL_RH_BOOST_CEILING_MARGIN_PCT
    )
    rh_boost = rh_tent is not None and (
        rh_tent > rh_boost_threshold
        or (
            is_active_control
            and prev_loop.circ_rh_boost_latched
            and rh_tent > rh_boost_threshold - _CIRC_RH_BOOST_RELEASE_HYSTERESIS_PCT
        )
    )
    raw_drying_cap = min(
        raw_max_circ,
        clamp_pct(cfg.drying_circulation_pct, default=DEFAULT_DRYING_CIRCULATION_PCT),
    )
    return _CirculationBounds(
        raw_max_circ=raw_max_circ,
        quiet_circ_cap=quiet_circ_cap,
        effective_min_circ=effective_min_circ,
        comfort_max_circ=comfort_max_circ,
        raw_drying_cap=raw_drying_cap,
        p1_override=p1_override,
        is_drying_locked=is_drying_locked,
        rh_boost=rh_boost,
        rh_boost_latched=rh_boost and is_active_control,
        anti_stagnation_latched=anti_stagnation_rh_active and is_active_control,
    )


def _classify_circulation_regime(
    snapshot: TickSnapshot,
    bounds: _CirculationBounds,
    *,
    mold_risk: bool,
    mold_rh_breach_pct: float | None,
    in_quiet: bool,
    heat_boost: bool,
    high_temp_override: bool,
    stratification_boost: bool,
) -> _CirculationRegime:
    """Classify the active circulation regime, target speed, priority, and breeze modulation."""
    if bounds.is_drying_locked:
        drying_cap = (
            min(bounds.raw_drying_cap, bounds.quiet_circ_cap)
            if (in_quiet and not mold_risk)
            else bounds.raw_drying_cap
        )
        circ_pct = round(
            max(DEFAULT_FLOWER_MIN_SAFE_CIRCULATION_PCT, drying_cap) if mold_risk else drying_cap,
            1,
        )
        _, p1_unconstrained = (
            _resolve_p1_mold_circulation(bounds, mold_rh_breach_pct=mold_rh_breach_pct)
            if (mold_risk and not high_temp_override)
            else (circ_pct, 100.0)
        )
        return _CirculationRegime(
            circ_pct=circ_pct,
            circ_reason="drying_gentle_anti_case_hardening",
            circ_prio=(
                PriorityTier.P1_CROP_AND_MOLD_GUARD
                if mold_risk
                else PriorityTier.P3_AGRONOMIC_TARGET
            ),
            unconstrained_boost_pct=p1_unconstrained,
        )
    if mold_risk or high_temp_override:
        if high_temp_override:
            return _CirculationRegime(
                circ_pct=round(max(bounds.effective_min_circ, bounds.raw_max_circ), 1),
                circ_reason=(
                    "humidity_spike_canopy_boost" if mold_risk else "heat_spike_canopy_boost"
                ),
                circ_prio=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                unconstrained_boost_pct=100.0,
            )
        circ_pct, unconstrained_p1_circ = _resolve_p1_mold_circulation(
            bounds,
            mold_rh_breach_pct=mold_rh_breach_pct,
        )
        return _CirculationRegime(
            circ_pct=circ_pct,
            circ_reason="humidity_spike_canopy_boost",
            circ_prio=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            unconstrained_boost_pct=unconstrained_p1_circ,
        )
    # +3% RH entry / -2% RH release hysteresis prevents hunting between baseline and canopy boost.
    if bounds.rh_boost or heat_boost:
        return _CirculationRegime(
            circ_pct=round(bounds.comfort_max_circ, 1),
            circ_reason=(
                "humidity_spike_canopy_boost" if bounds.rh_boost else "heat_spike_canopy_boost"
            ),
            circ_prio=PriorityTier.P3_AGRONOMIC_TARGET,
        )
    if stratification_boost:
        # Proportional P3 mixing boost (+15..+30 pp) on vertical ΔT/ΔRH; respects quiet cap.
        strat_step = _compute_stratification_boost_step_pct(snapshot.growbox)
        unconstrained = round(min(100.0, bounds.effective_min_circ + strat_step), 1)
        return _CirculationRegime(
            circ_pct=round(min(bounds.comfort_max_circ, unconstrained), 1),
            circ_reason="stratification_mixing_boost",
            circ_prio=PriorityTier.P3_AGRONOMIC_TARGET,
            unconstrained_boost_pct=unconstrained,
        )

    baseline_pct = round(bounds.effective_min_circ, 1)
    breeze_pct: float | None = None
    if (
        snapshot.config.circulation_breeze_variation
        and baseline_pct > 0.0
        and (bounds.comfort_max_circ - bounds.effective_min_circ)
        >= DEFAULT_BREEZE_VARIATION_STEP_PCT
    ):
        breeze_pct = _compute_breeze_variation_pct(
            now_utc=snapshot.now_utc,
            base_pct=baseline_pct,
            min_pct=bounds.effective_min_circ,
            max_pct=bounds.comfort_max_circ,
        )
    return _CirculationRegime(
        circ_pct=baseline_pct,
        circ_reason="canopy_baseline_breeze",
        circ_prio=PriorityTier.P3_AGRONOMIC_TARGET,
        breeze_pct=breeze_pct,
    )


def compute_circulation_commands(
    snapshot: TickSnapshot,
    *,
    rh_tent: float | None,
    mold_risk: bool,
    in_quiet: bool,
    cooling_authority_used_up: bool = False,
    temp_err: float = 0.0,
    mold_rh_breach_pct: float | None = None,
    high_temp_override: bool = False,
    stratification_boost: bool = False,
) -> CirculationPlan:
    """Compute canopy circulation commands, OOB limit flag, and updated hysteresis latches."""
    is_active_control = snapshot.operating_mode.is_active_control
    prev_loop = snapshot.counters.climate_loop
    safe_temp_err = finite_or(temp_err, 0.0)
    heat_boost = cooling_authority_used_up and (
        safe_temp_err >= _CIRC_HEAT_BOOST_ENTER_TEMP_ERR_C
        or (
            is_active_control
            and prev_loop.circ_heat_boost_latched
            and safe_temp_err >= _CIRC_HEAT_BOOST_RELEASE_TEMP_ERR_C
        )
    )
    stratification_active = stratification_boost or (
        is_active_control
        and prev_loop.circ_stratification_latched
        and is_zone_stratified(
            snapshot.growbox,
            temp_threshold_c=_CIRC_STRAT_RELEASE_TEMP_DELTA_C,
            rh_threshold_pct=_CIRC_STRAT_RELEASE_RH_DELTA_PCT,
        )
    )
    bounds = _resolve_circulation_bounds(
        snapshot,
        rh_tent=rh_tent,
        mold_risk=mold_risk,
        in_quiet=in_quiet,
        high_temp_override=high_temp_override,
    )
    regime = _classify_circulation_regime(
        snapshot,
        bounds,
        mold_risk=mold_risk,
        mold_rh_breach_pct=mold_rh_breach_pct,
        in_quiet=in_quiet,
        heat_boost=heat_boost,
        high_temp_override=high_temp_override,
        stratification_boost=stratification_active,
    )
    circ_limit = _compute_circulation_limit(
        is_drying_locked=bounds.is_drying_locked,
        boost_needed=(
            mold_risk
            or high_temp_override
            or bounds.rh_boost
            or heat_boost
            or stratification_active
        ),
        unconstrained_boost_pct=regime.unconstrained_boost_pct,
        in_quiet=in_quiet,
        p1_override=bounds.p1_override,
        mold_risk=mold_risk,
        raw_max_circ=bounds.raw_max_circ,
        raw_drying_cap=bounds.raw_drying_cap,
        circ_pct=regime.circ_pct,
    )

    commands: list[ActuatorCommand] = []
    for circ in by_role(snapshot.actuators, ActuatorRole.CIRCULATION_FAN):
        # Never duty-cycle pure on/off switch fans for breeze variation (relay wear + mold safety).
        use_breeze = regime.breeze_pct is not None and not circ.is_binary
        cmd_pct = (
            regime.breeze_pct if use_breeze and regime.breeze_pct is not None else regime.circ_pct
        )
        cmd_reason = "canopy_breeze_variation" if use_breeze else regime.circ_reason
        commands.append(
            ActuatorCommand(
                actuator_id=circ.actuator_id,
                role=ActuatorRole.CIRCULATION_FAN,
                turn_on=cmd_pct > 0.0,
                level_pct=cmd_pct,
                priority=regime.circ_prio,
                reason_key=cmd_reason,
                limit=circ_limit,
            )
        )
    circ_limit_oob = (
        bool(commands)
        and circ_limit is not None
        and (mold_risk or high_temp_override or heat_boost or bounds.rh_boost)
    )
    return CirculationPlan(
        commands=commands,
        limit_oob=circ_limit_oob,
        heat_boost_latched=heat_boost and is_active_control,
        rh_boost_latched=bounds.rh_boost_latched,
        stratification_latched=stratification_active and is_active_control,
        anti_stagnation_latched=bounds.anti_stagnation_latched,
    )
